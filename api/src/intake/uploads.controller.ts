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
import { check, fieldsOf, guessColumns, isRecord, type RecordKind, RECORDS } from "./records.js"
import { COUNTED, Runner } from "./runner.js"

const day = z.iso.date()
export const ReadingShape = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3}$/).optional(), channel: z.enum(["till", "online"]).optional(), property: z.string().trim().min(1).max(200).optional(), span: z.enum(["day", "month", "period"]).optional(),
  dates: z.enum(["day first", "month first"]).optional(), counted: z.array(z.string().max(60)).max(60).optional(), first_day: day.optional(), last_day: day.optional(),
})
const Choice = z.strictObject({ record: z.string().refine(isRecord), columns: z.record(z.string(), z.string()), reading: ReadingShape.default({}) })
type Choice = { record: RecordKind; columns: Record<string, string>; reading: z.output<typeof ReadingShape> }
const inWords = <T>(work: Promise<T>) => work.catch((e: unknown) => { if (e instanceof Trouble) refuse(e.message); throw e })

@Controller("uploads") @Needs("sources.manage")
export class UploadsController {
  constructor(@Inject(Database) private readonly db: Database, @Inject(Runner) private readonly runner: Runner, @Inject(Actions) private readonly actions: Actions) {}

  @Get("records") records() { return Object.entries(RECORDS).map(([id, r]) => ({ id, name: r.name, key: r.key, fields: Object.entries(fieldsOf(id as RecordKind)).map(([name, f]) => ({ name, about: f.about, type: f.type, needed: Boolean(f.needed) })) })) }

  /** The file itself, as the body. Nothing of it counts yet. */
  @Post() async add(@Me() me: Person, @Req() request: Request, @Query("source", ParseIntPipe) sourceId: number, @Query("name") name: string) {
    const bytes = request.body as unknown
    if (!Buffer.isBuffer(bytes) || !bytes.length) refuse("The file is empty.")
    if (bytes.length > MOST_BYTES) refuse("The file is too large. The limit is 100 MB.")
    if (!/\.(csv|tsv|txt|xlsx|json)$/i.test(String(name))) refuse("Use a CSV, Excel (.xlsx) or JSON file.")
    const source = await this.runner.source(sourceId)
    if (source?.kind !== "files") refuse("Files can only be added to a source for uploaded files.")
    const clean = String(name ?? "file").replace(/[^\w .()-]+/g, "_").slice(-120), table = await inWords(readTable(clean, bytes)), print = createHash("sha256").update(bytes).digest("hex")
    const [before] = await this.db.query<{ name: string; created_at: string }>("select f.name, f.created_at from intake.files f join intake.runs r on r.id = f.run_id where f.source_id = $1 and f.print = $2 and r.state in ('done', 'partly') order by f.id desc limit 1", [sourceId, print])
    const [file] = await this.db.query<{ id: number }>("insert into intake.files (source_id, name, print, size, packed, person) values ($1, $2, $3, $4, $5, $6) returning id", [sourceId, clean, print, bytes.length, pack(bytes), me.id])
    // The kind whose fields the columns name best.
    const guess = (Object.keys(RECORDS) as RecordKind[]).map((record) => { const columns = guessColumns(record, table.columns), needed = Object.entries(fieldsOf(record)).filter(([, f]) => f.needed); return { record, columns, whole: needed.every(([n]) => columns[n]), found: Object.keys(columns).length } })
      .sort((a, b) => Number(b.whole) - Number(a.whole) || b.found - a.found)[0]!
    return { id: file!.id, name: clean, rows: table.rows.length, columns: table.columns, first: table.rows.slice(0, 10).map((r) => r.row), guess: { record: guess.record, columns: guess.columns }, before: before ?? null }
  }
  @Get(":id/columns") async columns(@Param("id", ParseIntPipe) id: number, @Query("record") record: string) {
    if (!isRecord(record)) refuse("Choose what the file holds.")
    return guessColumns(record, (await this.table(id)).columns)
  }
  private async table(id: number) {
    const [file] = await this.db.query<{ source_id: number; name: string; packed: Buffer; run_id: number | null }>("select source_id, name, packed, run_id from intake.files where id = $1", [id])
    if (!file) refuse("This file is gone.", 404)
    return { ...file, ...await inWords(readTable(file.name, unpack(file.packed))) }
  }
  private known({ record, columns }: Choice, there: string[]) {
    const fields = fieldsOf(record), wrong = Object.entries(columns).find(([f, c]) => !Object.hasOwn(fields, f) || !there.includes(c))
    if (wrong) refuse(`There is no such column: ${wrong[1]}`)
    const lacking = Object.entries(fields).filter(([n, f]) => f.needed && !columns[n]).map(([n]) => n)
    if (lacking.length) refuse(`Choose a column for: ${lacking.join(", ")}`)
  }
  /** What would happen, without storing anything. */
  @Post(":id/check") async look(@Param("id", ParseIntPipe) id: number, @Body(new Shape(Choice)) given: z.output<typeof Choice>) {
    const choice = given as Choice, file = await this.table(id), source = (await this.runner.source(file.source_id))!
    this.known(choice, file.columns)
    const { clean, refused } = check(choice.record, rename(file.rows, choice.columns), this.runner.readingOf(source, stripped(choice.reading)))
    const reasons = new Map<string, number>(); for (const r of refused) reasons.set(r.reason, (reasons.get(r.reason) ?? 0) + 1)
    const statuses = new Map<string, { rows: number; counted: boolean }>()
    if (choice.record === "orders") for (const { row } of clean) { const s = statuses.get(String(row.status)) ?? { rows: 0, counted: Boolean(row.counted) }; s.rows++; statuses.set(String(row.status), s) }
    return { good: clean.length, refused: refused.length, reasons: [...reasons].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([reason, rows]) => ({ reason, rows })), first: clean.slice(0, 10).map((r) => r.row), statuses: [...statuses].map(([status, s]) => ({ status, ...s })), usuallyCounted: COUNTED }
  }
  @Post(":id/store") async keep(@Me() me: Person, @Param("id", ParseIntPipe) id: number, @Body(new Shape(Choice)) given: z.output<typeof Choice>) {
    const choice = given as Choice, file = await this.table(id)
    this.known(choice, file.columns)
    if (file.run_id) refuse("This file is already on its way.")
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
const stripped = <T extends object>(x: T) => Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined)) as { [K in keyof T]?: Exclude<T[K], undefined> }
