import { Body, Controller, Delete, Get, Inject, Param, ParseIntPipe, Post, Query, Req, Res } from "@nestjs/common"
import type { Request, Response } from "express"
import { createHash } from "node:crypto"
import { z } from "zod"
import { Actions } from "../access/actions.js"
import { Me, Needs } from "../access/guard.js"
import type { Person } from "../access/rights.js"
import { Database } from "../base/database.js"
import { refuse, Shape } from "../base/refuse.js"
import { look } from "../insight/look.js"
import { MOST_ROWS as MOST_COPIED } from "../insight/insight.controller.js"
import { Trouble } from "../intake/connector.js"
import { pack, readBook, unpack } from "../intake/files.js"
import { bodyOf } from "../intake/uploads.controller.js"
import { csvOf, excelOf } from "./export.js"
import { append, changeFrom, clean, type Coming, copy, create, keep, keepNow, listOf, nameOf, open, restore, save, taken } from "./lists.js"
import { needsOf, offersFor, wanted } from "./offers.js"
import { columnNames, coming, FIRST_ROWS, headingRow } from "./sheets.js"

const name = z.string().trim().min(1).max(120), id = z.number().int().positive(), row = z.number().int().nonnegative()
const Name = z.strictObject({ name })
/** An open list, or a new one with this name. */
const Into = z.union([z.strictObject({ list: id }), z.strictObject({ name })])
const Asking = z.strictObject({ query: z.record(z.string().max(40), z.string().max(300)).default({}), columns: z.array(z.string().max(60)).max(100).optional() })
const Bring = Asking.extend({ offer: z.string().max(60), /** Only these rows, by the key that `look` gave them. */ only: z.array(z.string().max(64)).min(1).max(20_000).optional(), into: Into })
const FileBring = z.strictObject({ into: Into, sheets: z.array(z.strictObject({ sheet: z.number().int().min(0).max(1000), heading: z.number().int().min(0).max(FIRST_ROWS).nullable(), columns: z.array(z.number().int().min(0).max(16_384)).min(1).max(200).optional() })).min(1).max(200), /** A list of its own for every worksheet. */ apart: z.boolean().default(false), /** Adds a column that says from which worksheet a row came. */ mark: z.boolean().default(false) })
const Send = z.strictObject({ rows: z.array(row).min(1).max(100_000), into: Into })
const Export = z.strictObject({ as: z.enum(["csv", "xlsx"]), rows: z.array(row).max(100_000).optional(), headings: z.boolean().default(false), sources: z.boolean().default(false) })
const keyOf = (x: string) => createHash("sha256").update(x).digest("base64url").slice(0, 16)
const inWords = <T>(work: Promise<T>) => work.catch((e: unknown) => { if (e instanceof Trouble) refuse(e.message); throw e })

/** From how many bytes on a change waits for its turn. */
const LARGE_SAVE = 2_000_000
/**
 * The Data Workbench: working copies of data, one person's own. Data comes in from the screens' own functions and from
 * files, and leaves only as a download. Nothing here writes outside the schema `bench`, and PostgreSQL would refuse it.
 */
@Controller("workbench") @Needs("workbench.use")
export class WorkbenchController {
  constructor(@Inject(Database) private readonly db: Database, @Inject(Actions) private readonly actions: Actions) {}
  private busy = false
  /** Large files one at a time: each takes a good part of the server's memory. */
  private async alone<T>(work: () => Promise<T>): Promise<T> {
    if (this.busy) refuse("Another file is being read or made at this moment. Try again in a minute.", 429)
    this.busy = true
    try { return await work() } finally { this.busy = false }
  }

  private heavy = false
  /**
   * Large changes one at a time, for the same reason. The screen sends again what had to wait. Counted as it comes, because
   * the dashboard passes a body on without saying its length.
   */
  private async inTurn<T>(work: (room: (size: number) => boolean) => Promise<T>): Promise<T> {
    let mine = false
    try { return await work((size) => { if (mine || size <= LARGE_SAVE) return true; if (this.heavy) return false; return mine = this.heavy = true }) } finally { if (mine) this.heavy = false }
  }

  // Lists -------------------------------------------------------------------------------------------------------------
  @Get("lists") async lists(@Me() me: Person) {
    const lists = await this.db.bench(me, async (tx) => {
      await tx.query("delete from bench.lists where deleted_at < now() - interval '30 days'")
      await tx.query("delete from bench.files where created_at < now() - interval '1 day'")
      return tx.query("select id, name, cardinality(rows) as rows, jsonb_array_length(columns) as columns, sources, created_at, changed_at, deleted_at from bench.lists order by changed_at desc, id desc")
    })
    // Only their number: the rule on rows hides everything else of them.
    const [closed] = await this.db.query<{ n: number }>("select count(*)::int as n from bench.lists where owner = $1 and deleted_at is null and not needs <@ $2::text[]", [me.id, [...me.rights]])
    return { lists, closed: closed!.n }
  }
  @Post("lists") async add(@Me() me: Person, @Body(new Shape(Name)) g: z.output<typeof Name>) { return { id: (await this.db.bench(me, (tx) => create(tx, me.id, g.name))).id } }
  @Get("lists/:id") open(@Me() me: Person, @Param("id", ParseIntPipe) id: number) { return this.db.bench(me, (tx) => open(tx, id)) }
  /** The body is read by hand: undoing a large deletion can send thousands of rows. */
  @Post("lists/:id/save") async save(@Me() me: Person, @Param("id", ParseIntPipe) id: number, @Req() request: Request) {
    return this.inTurn(async (room) => {
    let given: unknown
    try { given = JSON.parse((await bodyOf(request, "This change is too large to save at once.", room)).toString()) } catch (e) { if (e instanceof SyntaxError) refuse("Not what belongs here: the whole"); throw e }
    return this.db.bench(me, (tx) => save(tx, id, changeFrom(given)))
    })
  }
  @Post("lists/:id/name") async rename(@Me() me: Person, @Param("id", ParseIntPipe) id: number, @Body(new Shape(Name)) g: z.output<typeof Name>) { await this.db.bench(me, async (tx) => { await listOf(tx, id); await tx.query("update bench.lists set name = $2 where id = $1", [id, nameOf(g.name)]) }); return { ok: true } }
  @Post("lists/:id/copy") async copy(@Me() me: Person, @Param("id", ParseIntPipe) id: number, @Body(new Shape(Name)) g: z.output<typeof Name>) { return { id: await this.db.bench(me, (tx) => copy(tx, id, me.id, g.name)) } }
  /** To the bin for 30 days, or, from the bin, for good. */
  @Delete("lists/:id") async drop(@Me() me: Person, @Param("id", ParseIntPipe) id: number) {
    await this.db.bench(me, async (tx) => { const gone = await tx.query("delete from bench.lists where id = $1 and deleted_at is not null returning id", [id]); if (!gone.length) { await listOf(tx, id); await tx.query("update bench.lists set deleted_at = now() where id = $1", [id]) } })
    return { ok: true }
  }
  @Post("lists/:id/back") async back(@Me() me: Person, @Param("id", ParseIntPipe) id: number) { await this.db.bench(me, async (tx) => { await tx.query("update bench.lists set deleted_at = null where id = $1", [id]); await listOf(tx, id) }); return { ok: true } }

  /** Copies rows into another list. Taking them out of this one is a change of its own, which can be undone. */
  @Post("lists/:id/send") send(@Me() me: Person, @Param("id", ParseIntPipe) id: number, @Body(new Shape(Send)) g: z.output<typeof Send>) {
    if ("list" in g.into && g.into.list === id) refuse("Choose another list than this one.")
    return this.db.bench(me, async (tx) => this.into(tx, me, g.into, await taken(tx, id, g.rows)))
  }
  private async into(tx: Parameters<typeof append>[0], me: Person, to: z.output<typeof Into>, c: Coming) {
    const l = "list" in to ? await listOf(tx, to.list, true) : await create(tx, me.id, to.name)
    if (l.rows.length) await keepNow(tx, l.id)
    return { id: l.id, name: l.name, ...await append(tx, l, c) }
  }

  // Versions ----------------------------------------------------------------------------------------------------------
  @Get("lists/:id/versions") versions(@Me() me: Person, @Param("id", ParseIntPipe) id: number) {
    return this.db.bench(me, async (tx) => { const l = await listOf(tx, id); return (await tx.query("select id, name, kind, at, count, revision from bench.versions where list_id = $1 order by id desc", [id])).map(({ revision, ...v }) => ({ ...v, now: revision === l.revision })) })
  }
  @Post("lists/:id/versions") async keep(@Me() me: Person, @Param("id", ParseIntPipe) id: number, @Body(new Shape(Name)) g: z.output<typeof Name>) { await this.db.bench(me, (tx) => keep(tx, id, "named", g.name)); return { ok: true } }
  @Post("lists/:id/versions/:version/restore") async restore(@Me() me: Person, @Param("id", ParseIntPipe) id: number, @Param("version", ParseIntPipe) version: number) { await this.db.bench(me, (tx) => restore(tx, id, version)); return { ok: true } }
  @Delete("lists/:id/versions/:version") async forget(@Me() me: Person, @Param("id", ParseIntPipe) id: number, @Param("version", ParseIntPipe) version: number) { await this.db.bench(me, (tx) => tx.query("delete from bench.versions where id = $1 and list_id = $2 and kind <> 'first'", [version, id])); return { ok: true } }

  // From the platform -------------------------------------------------------------------------------------------------
  @Get("offers") offers(@Me() me: Person) { return offersFor(me) }
  private take(me: Person, offer: string, query: Record<string, string>, columns: string[] | undefined, page: { page: number; size: number }) {
    const w = wanted(me, offer, { ...query, page: 1, size: 50 }, columns), asked = { ...w.asked, ...page }
    return look(this.db, me, asked, async (tx, l) => { const { whole, rows } = await w.offer.rows(tx, l, asked, me, w.heads.map((h) => h.id)); return { w, l, whole, rows: rows.map((r) => ({ key: keyOf(w.offer.key(r)), cells: w.heads.map((h) => { const v = clean(r[h.id]); return typeof v === "number" ? Number(v.toFixed(4)) : v }) })) } })
  }
  @Post("offers/:offer/look") async look(@Me() me: Person, @Param("offer") offer: string, @Body(new Shape(Asking)) g: z.output<typeof Asking>) {
    const page = Number(g.query.page ?? 1), { w, l, whole, rows } = await this.take(me, offer, g.query, g.columns, { page: Number.isInteger(page) && page > 0 && page <= 10_000 ? page : 1, size: 50 })
    return { whole, columns: w.heads.map(({ id, name }) => ({ id, name })), rows, dates: w.offer.dated ? { from: l.from, to: l.to } : null, most: MOST_COPIED }
  }
  @Post("bring") async bring(@Me() me: Person, @Body(new Shape(Bring)) g: z.output<typeof Bring>) {
    const { w, l, whole, rows } = await this.take(me, g.offer, g.query, g.columns, { page: 1, size: MOST_COPIED }), only = g.only && new Set(g.only), chosen = only ? rows.filter((r) => only.has(r.key)) : rows
    if (!only && whole > MOST_COPIED) refuse(`These are ${whole.toLocaleString("en")} rows. The limit is ${MOST_COPIED.toLocaleString("en")} at a time: choose fewer with the search, the category or the dates.`)
    if (!chosen.length) refuse("There are no rows to bring in.")
    const filters = [g.query.q && `search “${g.query.q}”`, g.query.show && `only ${g.query.show}`, ...(["channel", "category", "brand", "supplier", "payment", "place", "status", "shop", "part"] as const).map((k) => g.query[k] && g.query[k] !== "all" && `${k} ${g.query[k]}`), w.offer.dated && `${l.from} to ${l.to}`, only && "chosen rows"].filter(Boolean).join(", ")
    const source = { id: 1, kind: "platform" as const, name: w.offer.name, at: new Date().toISOString(), rows: chosen.length, ...(filters ? { about: filters } : {}) }
    const heads = w.heads.map((h, j) => { const there = chosen.filter((r) => r.cells[j] !== null); return { name: h.name, ...(there.length && there.every((r) => typeof r.cells[j] === "number") ? { number: true } : {}) } })
    const done = await this.db.bench(me, (tx) => this.into(tx, me, g.into, { heads, rows: chosen.map((r) => r.cells), from: chosen.map(() => 1), sources: [source], needs: needsOf(me, w, l) }))
    await this.actions.note(me, "copied into the workbench", { table: g.offer, rows: chosen.length })
    return done
  }

  // From a file -------------------------------------------------------------------------------------------------------
  /** The file itself, as the body. It is looked at, and waits a day for the next step. */
  @Post("files") file(@Me() me: Person, @Req() request: Request, @Query("name") given: string) {
    if (!/\.(csv|tsv|txt|xlsx|json)$/i.test(String(given))) refuse("Use a CSV, Excel (.xlsx) or JSON file.")
    return this.alone(async () => {
      const name = String(given).replace(/[\p{C}/\\:*?"<>|]+/gu, "_").slice(-120), bytes = await bodyOf(request), book = await inWords(readBook(name, bytes))
      const sheets = book.map((s, sheet) => { const heading = headingRow(s.rows); return { sheet, name: s.name, rows: s.rows.length, heading, columns: columnNames(s.rows, heading).length, first: s.rows.slice(0, FIRST_ROWS).map((r) => r.slice(0, 200).map((v) => { const c = clean(v); return typeof c === "string" ? c.slice(0, 200) : c })) } }).filter((s) => s.rows)
      if (!sheets.length) refuse("This file holds no rows.")
      const [f] = await this.db.bench(me, async (tx) => { await tx.query("delete from bench.files"); return tx.query<{ id: number }>("insert into bench.files (owner, name, packed) values ($1, $2, $3) returning id", [me.id, name, pack(bytes)]) })
      return { id: f!.id, name, sheets }
    })
  }
  @Post("files/:id/bring") async bringFile(@Me() me: Person, @Param("id", ParseIntPipe) id: number, @Body(new Shape(FileBring)) g: z.output<typeof FileBring>) {
    return this.alone(async () => {
      const [f] = await this.db.bench(me, (tx) => tx.query<{ name: string; packed: Buffer }>("select name, packed from bench.files where id = $1", [id]))
      if (!f) refuse("This file is gone. Choose it once more.", 404)
      const book = await inWords(readBook(f.name, unpack(f.packed))), at = new Date().toISOString(), several = book.length > 1
      const parts = g.sheets.map((s, i): Coming & { name: string } => {
        const sheet = book[s.sheet] ?? refuse("There is no such worksheet."), c = coming(sheet, s, i + 1)
        if (g.mark) { c.heads.push({ name: "Worksheet" }); for (const r of c.rows) r.push(sheet.name) }
        return { ...c, name: sheet.name, sources: [{ id: i + 1, kind: "file", name: f.name, at, rows: c.rows.length, ...(several ? { about: `worksheet ${sheet.name}` } : {}) }], needs: [] }
      }).filter((p) => p.rows.length)
      if (!parts.length) refuse("There are no rows to bring in.")
      return this.db.bench(me, async (tx) => {
        const base = "name" in g.into ? g.into.name : ""
        if (g.apart && base) { const made = []; for (const p of parts) made.push(await this.into(tx, me, { name: nameOf(parts.length > 1 ? `${base}: ${p.name}` : base) }, p)); await tx.query("delete from bench.files where id = $1", [id]); return { ...made[0]!, lists: made.length, added: made.reduce((n, m) => n + m.added, 0) } }
        let done = await this.into(tx, me, g.into, joined(parts))
        await tx.query("delete from bench.files where id = $1", [id])
        return { ...done, lists: 1 }
      })
    })
  }

  // Out again, only as a download -------------------------------------------------------------------------------------
  @Needs("workbench.use", "download") @Post("lists/:id/export") async out(@Me() me: Person, @Param("id", ParseIntPipe) id: number, @Body(new Shape(Export)) g: z.output<typeof Export>, @Res() answer: Response) {
    const { c, groups } = await this.db.bench(me, async (tx) => { const l = await listOf(tx, id); return { c: await taken(tx, id, g.rows), groups: g.headings ? l.groups.map((x) => l.columns.findIndex((y) => y.id === x)) : [] } })
    if (!c.heads.length) refuse("This list has no columns yet.")
    if (g.sources) { const said = new Map(c.sources.map((s) => [s.id, [s.name, s.about].filter(Boolean).join(", ")])); c.heads.push({ name: "Came from" }); c.rows.forEach((r, i) => r.push(c.from[i] === null ? "Typed in" : said.get(c.from[i]!) ?? null)) }
    const bytes = g.as === "csv" ? csvOf(c, groups) : await this.alone(() => excelOf(c, groups, c.name))
    await this.actions.note(me, "downloaded", { table: "workbench", as: g.as, rows: c.rows.length })
    answer.setHeader("content-type", g.as === "csv" ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    answer.setHeader("content-disposition", `attachment; filename="${c.name.normalize("NFKD").replace(/[^\w .()-]+/g, "").trim() || "list"}.${g.as}"`)
    answer.status(200).end(bytes)
  }
}
/** Several worksheets as one: columns of the same name fall together, in the order in which they first appear. */
function joined(parts: Coming[]): Coming {
  const heads: Coming["heads"] = [], place = new Map<string, number>(), rows: Coming["rows"] = [], from: Coming["from"] = []
  const at = parts.map((p) => p.heads.map((h) => { const k = h.name.trim().toLowerCase(), there = place.get(k); if (there !== undefined) { if (!h.number) delete heads[there]!.number; return there } place.set(k, heads.length); return heads.push({ ...h }) - 1 }))
  parts.forEach((p, i) => { for (const r of p.rows) { const out = new Array(heads.length).fill(null); r.forEach((v, j) => { out[at[i]![j]!] = v }); rows.push(out) } from.push(...p.from) })
  return { heads, rows, from, sources: parts.flatMap((p) => p.sources), needs: [] }
}
