import { Body, Controller, Get, Inject, Param, ParseIntPipe, Post, Query, Req } from "@nestjs/common"
import type { Request } from "express"
import { createHash } from "node:crypto"
import { z } from "zod"
import { Actions } from "../access/actions.js"
import { Me, Needs } from "../access/guard.js"
import type { Person } from "../access/rights.js"
import { Database } from "../base/database.js"
import { refuse, Shape } from "../base/refuse.js"
import { Trouble } from "./connector.js"
import { MOST_BYTES, pack, readTable, rename, unpack } from "./files.js"
import { plansOf, unpackAll } from "./packages.js"
import { ReadingShape } from "./reading.js"
import { check, fieldsOf, guessColumns, isRecord, lacking, type RecordKind, RECORDS } from "./records.js"
import { COUNTED, Runner } from "./runner.js"

const Choice = z.strictObject({ record: z.string().refine(isRecord), columns: z.record(z.string(), z.string()), reading: ReadingShape.default({}) })
type Choice = { record: RecordKind; columns: Record<string, string>; reading: z.output<typeof ReadingShape> }
const inWords = <T>(work: Promise<T>) => work.catch((e: unknown) => { if (e instanceof Trouble) refuse(e.message); throw e })

@Controller("uploads") @Needs("sources.manage")
export class UploadsController {
  constructor(@Inject(Database) private readonly db: Database, @Inject(Runner) private readonly runner: Runner, @Inject(Actions) private readonly actions: Actions) {}

  @Get("records") records() { return Object.entries(RECORDS).map(([id, r]) => ({ id, name: r.name, key: r.key, fields: Object.entries(fieldsOf(id as RecordKind)).map(([name, f]) => ({ name, about: f.about, type: f.type, needed: Boolean(f.needed) })) })) }

  /** The file itself, as the body. Nothing of it counts yet. */
  @Post() async add(@Me() me: Person, @Req() request: Request, @Query("source", ParseIntPipe) sourceId: number, @Query("name") name: string) {
    if (!/\.(csv|tsv|txt|xlsx|json)$/i.test(String(name))) refuse("Use a CSV, Excel (.xlsx) or JSON file.")
    const source = await this.runner.source(sourceId)
    if (source?.kind !== "files") refuse("Files can only be added to a source for uploaded files.")
    // One at a time: a large file takes a good part of the server's memory while it is read.
    if (this.reading) refuse("Another file is being read at this moment. Try again in a minute.", 429)
    this.reading = true
    try { return await this.take(me, sourceId, String(name), await bodyOf(request)) } finally { this.reading = false }
  }
  private reading = false
  /** Many files with a plan that says what they hold, as docs/FIRST-FILLING.md describes. They wait in the order of the plan. */
  @Post("package") async many(@Me() me: Person, @Req() request: Request) {
    if (this.reading) refuse("Another file is being read at this moment. Try again in a minute.", 429)
    this.reading = true
    try {
      const plans = await inWords((async () => plansOf(unpackAll(await bodyOf(request))))())
      const said = await this.db.whole(async (c) => {
        const all: { source: number; name: string; files: number }[] = []
        for (const { plan, steps } of plans) {
          await c.query("insert into intake.sources (kind, name, shop, settings, created_by) values ('files', $1, $2, $3, $4) on conflict (name) do nothing", [plan.source, plan.shop, { reading: stripped(plan.reading) }, me.id])
          const { rows: [source] } = await c.query("select id, kind, shop from intake.sources where name = $1", [plan.source])
          if (source.kind !== "files" || source.shop !== plan.shop) refuse(`There is another source named ${plan.source}.`)
          for (const { record, columns, reading, name, bytes } of steps) {
            await c.query("insert into intake.datasets (source_id, name, record) values ($1, $2, $2) on conflict do nothing", [source.id, record])
            const { rows: [file] } = await c.query("insert into intake.files (source_id, name, print, size, packed, person) values ($1, $2, $3, $4, $5, $6) returning id", [source.id, name.replace(/[^\w .()-]+/g, "_").slice(-120), createHash("sha256").update(bytes).digest("hex"), bytes.length, pack(bytes), me.id])
            const { rows: [run] } = await c.query("insert into intake.runs (source_id, dataset, record, why, person, settings) values ($1, $2, $2, 'upload', $3, $4) returning id", [source.id, record, me.id, { file: file.id, columns, reading: stripped(reading) }])
            await c.query("update intake.files set run_id = $2 where id = $1", [file.id, run.id])
          }
          all.push({ source: source.id, name: plan.source, files: steps.length })
        }
        return all
      })
      await this.actions.note(me, "package stored", { sources: said.map((s) => s.name).join(", "), files: said.reduce((n, s) => n + s.files, 0) })
      return said
    } finally { this.reading = false }
  }
  private async take(me: Person, sourceId: number, name: string, bytes: Buffer) {
    const clean = String(name ?? "file").replace(/[^\w .()-]+/g, "_").slice(-120), table = await inWords(readTable(clean, bytes)), print = createHash("sha256").update(bytes).digest("hex")
    const [before] = await this.db.query<{ name: string; created_at: string }>("select f.name, f.created_at from intake.files f join intake.runs r on r.id = f.run_id where f.source_id = $1 and f.print = $2 and r.state in ('done', 'partly') order by f.id desc limit 1", [sourceId, print])
    const [file] = await this.db.query<{ id: number }>("insert into intake.files (source_id, name, print, size, packed, person) values ($1, $2, $3, $4, $5, $6) returning id", [sourceId, clean, print, bytes.length, pack(bytes), me.id])
    // The kind whose fields the columns name best.
    const guess = (Object.keys(RECORDS) as RecordKind[]).map((record) => { const columns = guessColumns(record, table.columns), needed = Object.entries(fieldsOf(record)).filter(([, f]) => f.needed); return { record, columns, whole: needed.every(([n]) => columns[n]), found: Object.keys(columns).length } })
      .sort((a, b) => Number(b.whole) - Number(a.whole) || b.found - a.found)[0]!
    return { id: file!.id, name: clean, rows: table.rows.length, columns: table.columns, first: table.rows.slice(0, 10).map((r) => r.row), guess: { record: guess.record, columns: guess.columns }, before: before ?? null }
  }
  @Get(":id/columns") async columns(@Me() me: Person, @Param("id", ParseIntPipe) id: number, @Query("record") record: string) {
    if (!isRecord(record)) refuse("Choose what the file holds.")
    return guessColumns(record, (await this.table(id, me)).columns)
  }
  /** Only for whoever sent it, and until it is stored: a stored file may hold sales, which not everybody who looks after sources may see. */
  private async table(id: number, me: Person) {
    const [file] = await this.db.query<{ source_id: number; name: string; packed: Buffer; run_id: number | null }>("select source_id, name, packed, run_id from intake.files where id = $1 and person = $2", [id, me.id])
    if (!file) refuse("This file is gone.", 404)
    if (file.run_id) refuse("This file is already on its way.")
    return { ...file, ...await inWords(readTable(file.name, unpack(file.packed))) }
  }
  private known({ record, columns, reading }: Choice, there: string[]) {
    const fields = fieldsOf(record), wrong = Object.entries(columns).find(([f, c]) => !Object.hasOwn(fields, f) || !there.includes(c))
    if (wrong) refuse(`There is no such column: ${wrong[1]}`)
    const none = lacking(record, columns, stripped(reading))
    if (none.length) refuse(`Choose a column for: ${none.join(", ")}`)
  }
  /** What would happen, without storing anything. */
  @Post(":id/check") async look(@Me() me: Person, @Param("id", ParseIntPipe) id: number, @Body(new Shape(Choice)) given: z.output<typeof Choice>) {
    const choice = given as Choice, file = await this.table(id, me), source = (await this.runner.source(file.source_id))!
    this.known(choice, file.columns)
    const { clean, refused } = check(choice.record, rename(file.rows, choice.columns), this.runner.readingOf(source, stripped(choice.reading)))
    const reasons = new Map<string, number>(); for (const r of refused) reasons.set(r.reason, (reasons.get(r.reason) ?? 0) + 1)
    const statuses = new Map<string, { rows: number; counted: boolean }>()
    if (choice.record === "orders") for (const { row } of clean) { const s = statuses.get(String(row.status)) ?? { rows: 0, counted: Boolean(row.counted) }; s.rows++; statuses.set(String(row.status), s) }
    return { good: clean.length, refused: refused.length, reasons: [...reasons].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([reason, rows]) => ({ reason, rows })), first: clean.slice(0, 10).map((r) => r.row), statuses: [...statuses].map(([status, s]) => ({ status, ...s })), usuallyCounted: COUNTED }
  }
  @Post(":id/store") async keep(@Me() me: Person, @Param("id", ParseIntPipe) id: number, @Body(new Shape(Choice)) given: z.output<typeof Choice>) {
    const choice = given as Choice, file = await this.table(id, me)
    this.known(choice, file.columns)
    const run = await this.db.whole(async (c) => {
      const { rowCount } = await c.query("update intake.files set run_id = null where id = $1 and run_id is null", [id])
      if (!rowCount) refuse("This file is already on its way.")
      await c.query("insert into intake.datasets (source_id, name, record) values ($1, $2, $2) on conflict do nothing", [file.source_id, choice.record])
      const { rows: [r] } = await c.query("insert into intake.runs (source_id, dataset, record, why, person, settings) values ($1, $2, $2, 'upload', $3, $4) returning id", [file.source_id, choice.record, me.id, { file: id, columns: choice.columns, reading: stripped(choice.reading) }])
      await c.query("update intake.files set run_id = $2 where id = $1", [id, r.id])
      return r.id as number
    })
    await this.actions.note(me, "file stored", { file: file.name, record: choice.record, run })
    return { run }
  }
}
/** The whole body, read by hand up to 50 MB: only after it is known who sends it. */
export async function bodyOf(request: Request, words = "The file is too large. The limit is 50 MB.", /** Is there room for this much? If not, the rest is read and thrown away, and somebody else's turn is said. */ room: (size: number) => boolean = () => true): Promise<Buffer> {
  const large = () => refuse(words, 413), parts: Buffer[] = []; let size = 0, full = false
  if (Number(request.headers["content-length"]) > MOST_BYTES) large()
  for await (const part of request as AsyncIterable<Buffer>) { size += part.length; full ||= !room(size); if (size <= MOST_BYTES && !full) parts.push(part); else { parts.length = 0; if (size > 4 * MOST_BYTES) large() } }
  // Read to its end first: whoever is still sending can't hear an answer.
  if (size > MOST_BYTES) large()
  if (full) refuse("Another large change is being saved at this moment.", 429)
  if (!size) refuse("The file is empty.")
  return Buffer.concat(parts, size)
}
const stripped = <T extends object>(x: T) => Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined)) as { [K in keyof T]?: Exclude<T[K], undefined> }
