import { gunzipSync, gzipSync } from "node:zlib"
import type { Tx } from "../base/database.js"
import { refuse } from "../base/refuse.js"

/** Working lists. Everything here runs as `data_bench` (Database.bench), so it reaches this person's lists and nothing else. */
export type Cell = string | number | boolean | null
export type Column = { id: string; name: string; number?: boolean; width?: number }
export type Source = { id: number; kind: "platform" | "file"; name: string; at: string; rows: number; about?: string }
export type List = { id: number; name: string; columns: Column[]; groups: string[]; rows: number[]; next_row: number; next_column: number; sources: Source[]; needs: string[]; revision: number; last_save: string | null; changed_at: string }
/** Rows on their way into a list. `source` is an entry of `sources`, or null for rows typed in by hand. */
export type Coming = { heads: { name: string; number?: boolean; width?: number }[]; rows: Cell[][]; from: (number | null)[]; sources: Source[]; needs: string[] }

export const MOST_LISTS = 300, MOST_ROWS = 100_000, MOST_COLUMNS = 200, MOST_CELLS = 2_000_000, LONGEST = 32_000
const AUTO_KEPT = 20, AUTO_EVERY = 30 * 60_000, PIECE = 5000
const GONE = "This list isn't there. It may have been deleted, or it holds data that your role no longer includes."
const FULL = `This is too much for one list. The limit is ${MOST_ROWS.toLocaleString("en")} rows, ${MOST_COLUMNS} columns and ${MOST_CELLS.toLocaleString("en")} cells. Take fewer columns or rows.`

export async function listOf(tx: Tx, id: number, lock = false): Promise<List> {
  const [l] = await tx.query<List>(`select id, name, columns, groups, rows, next_row, next_column, sources, needs, revision, last_save, changed_at from bench.lists where id = $1 and deleted_at is null${lock ? " for update" : ""}`, [id])
  return l ?? refuse(GONE, 404)
}
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
export const nameOf = (x: string) => x.trim().slice(0, 120) || "List"

export async function create(tx: Tx, owner: string, name: string): Promise<List> {
  const [n] = await tx.query<{ n: number }>("select count(*)::int as n from bench.lists")
  if (n!.n >= MOST_LISTS) refuse(`You have ${MOST_LISTS} lists. Delete some for good first.`)
  const [l] = await tx.query<{ id: number }>("insert into bench.lists (owner, name) values ($1, $2) returning id", [owner, nameOf(name)])
  return listOf(tx, l!.id)
}
async function write(tx: Tx, list: number, ids: number[], sources: (number | null)[], cells: Record<string, Cell>[]) {
  for (let i = 0; i < ids.length; i += PIECE) await tx.query("insert into bench.rows (list_id, id, source, cells) select $1, * from unnest($2::int[], $3::smallint[], $4::jsonb[])", [list, ids.slice(i, i + PIECE), sources.slice(i, i + PIECE), cells.slice(i, i + PIECE).map((c) => JSON.stringify(c))])
}
const fits = (rows: number, columns: number) => { if (rows > MOST_ROWS || columns > MOST_COLUMNS || rows * columns > MOST_CELLS) refuse(FULL) }

/** Puts rows at the end of a list. A column of the same name takes them; the others are added on the right. */
export async function append(tx: Tx, l: List, c: Coming): Promise<{ added: number; columns: number }> {
  const columns = [...l.columns], used = new Set<string>(), fresh = l.rows.length === 0 && !l.columns.length
  let n = l.next_column - 1
  const ids = c.heads.map((h) => {
    const there = columns.find((x) => same(x.name, h.name) && !used.has(x.id))
    if (there) { used.add(there.id); if (there.number && !h.number) delete there.number; return there.id }
    const made: Column = { id: `c${++n}`, name: h.name.trim().slice(0, 200) || `Column ${n}`, ...(h.number ? { number: true } : {}), ...(h.width ? { width: h.width } : {}) }
    columns.push(made); used.add(made.id); return made.id
  })
  fits(l.rows.length + c.rows.length, columns.length)
  // The same source twice stays one entry.
  const sources = l.sources.map((s) => ({ ...s })), known = new Map(c.sources.map((s) => {
    const there = sources.find((x) => x.kind === s.kind && x.name === s.name && x.at === s.at && x.about === s.about)
    if (there) { there.rows += s.rows; return [s.id, there.id] }
    const id = Math.max(0, ...sources.map((x) => x.id)) + 1
    sources.push({ ...s, id }); return [s.id, id]
  }))
  if (sources.length > 1000) refuse("This list has too many sources. Start a new one.")
  const rows = c.rows.map((_, i) => l.next_row + i)
  await write(tx, l.id, rows, c.from.map((s) => (s === null ? null : known.get(s) ?? null)), c.rows.map((r) => Object.fromEntries(ids.flatMap((id, j) => (r[j] === null || r[j] === undefined || r[j] === "" ? [] : [[id, r[j]!]])))))
  await tx.query("update bench.lists set columns = $2, rows = rows || $3::int[], next_row = next_row + $4, sources = $5, needs = $6, next_column = $7, revision = revision + 1, changed_at = now() where id = $1", [l.id, JSON.stringify(columns), rows, rows.length, JSON.stringify(sources), [...new Set([...l.needs, ...c.needs])], n + 1])
  if (fresh) await keep(tx, l.id, "first")
  return { added: rows.length, columns: columns.length }
}

/** The whole list for the screen: cells row by row, in the order of the columns, so that no name of a column is repeated. */
export async function open(tx: Tx, id: number) {
  const l = await listOf(tx, id)
  // Rows that were taken out stay for undoing, until the list is opened anew.
  await tx.query("delete from bench.rows where list_id = $1 and id not in (select unnest(rows) from bench.lists where id = $1)", [id])
  const by = await cellsOf(tx, id), rows = l.rows.map((r) => by.get(r)!)
  return { id: l.id, name: l.name, columns: l.columns, groups: l.groups, sources: l.sources, revision: l.revision, next: l.next_row, nextColumn: l.next_column, changed_at: l.changed_at, ids: l.rows, from: rows.map((r) => r.source), cells: rows.map((r) => l.columns.map((c) => r.cells[c.id] ?? null)) }
}
type Kept = { id: number; source: number | null; cells: Record<string, Cell> }
async function cellsOf(tx: Tx, id: number, only?: number[]) { return new Map((await tx.query<Kept>(`select id, source, cells from bench.rows where list_id = $1${only ? " and id = any($2)" : ""}`, only ? [id, only] : [id])).map((r) => [r.id, r])) }

export type Change = { save: string; revision: number; columns?: Column[]; groups?: string[]; order?: { at: number; gone: number; put: number[] }; fresh?: { id: number; source: number | null; cells: Record<string, Cell> }[]; cells?: [number, Record<string, Cell>][] }
const COLUMN = /^c[1-9]\d{0,5}$/, bad = (what: string): never => refuse(`Not what belongs here: ${what}`), int = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0 && (x as number) < 2 ** 31
export const clean = (v: unknown): Cell => (v === null || v === undefined ? null : typeof v === "string" ? v.replaceAll("\0", "").slice(0, LONGEST) : typeof v === "number" ? (Number.isFinite(v) ? v : null) : typeof v === "boolean" ? v : v instanceof Date ? (Number.isNaN(v.getTime()) ? null : v.toISOString().replace("T00:00:00.000Z", "").replace(/:00\.000Z$|\.\d+Z$/, "").replace("T", " ")) : JSON.stringify(v).slice(0, LONGEST))
const cellsFrom = (x: unknown) => (typeof x !== "object" || x === null || Array.isArray(x) ? bad("cells") : Object.fromEntries(Object.entries(x).map(([k, v]) => (COLUMN.test(k) && (v === null || ["string", "number", "boolean"].includes(typeof v)) ? [k, clean(v)] : bad("cells")))))
/** Read by hand: there can be a million cells. */
export function changeFrom(x: unknown): Change {
  if (typeof x !== "object" || x === null) return bad("the whole")
  const { save, revision, columns, groups, order, fresh, cells } = x as Record<string, unknown>, list = (y: unknown, what: string): unknown[] => (Array.isArray(y) ? y : bad(what))
  if (typeof save !== "string" || !/^[\w-]{8,64}$/.test(save)) return bad("save")
  if (!int(revision)) return bad("revision")
  const out: Change = { save, revision }
  if (columns !== undefined) {
    out.columns = list(columns, "columns").map((c) => { const { id, name, number, width } = (c ?? {}) as Record<string, unknown>; return typeof id === "string" && COLUMN.test(id) && typeof name === "string" && name.trim() && name.length <= 200 ? { id, name: name.replaceAll("\0", ""), ...(number === true ? { number: true } : {}), ...(int(width) && width >= 40 && width <= 1200 ? { width } : {}) } : bad("columns") })
    if (new Set(out.columns.map((c) => c.id)).size !== out.columns.length) bad("columns")
  }
  if (groups !== undefined) { out.groups = list(groups, "groups").map((g) => (typeof g === "string" && COLUMN.test(g) ? g : bad("groups"))); if (out.groups.length > 3 || new Set(out.groups).size !== out.groups.length) bad("groups") }
  if (order !== undefined) { const { at, gone, put } = (order ?? {}) as Record<string, unknown>; if (!int(at) || !int(gone)) return bad("order"); out.order = { at, gone, put: list(put, "order").map((n) => (int(n) ? n : bad("order"))) } }
  if (fresh !== undefined) out.fresh = list(fresh, "fresh").map((r) => { const { id, source, cells } = (r ?? {}) as Record<string, unknown>; return int(id) && (source === null || int(source)) ? { id, source, cells: cellsFrom(cells) } : bad("fresh") })
  if (cells !== undefined) out.cells = list(cells, "cells").map((r) => (Array.isArray(r) && r.length === 2 && int(r[0]) ? [r[0], cellsFrom(r[1])] : bad("cells")))
  return out
}

export const OTHER_WINDOW = "This list was changed in another window or tab. Load it again to go on from there."
/** One change from the screen. All of it counts or nothing. */
export async function save(tx: Tx, id: number, c: Change): Promise<{ revision: number }> {
  const l = await listOf(tx, id, true)
  // The answer to this very save got lost on the way: it counts already.
  if (l.last_save === c.save) return { revision: l.revision }
  if (l.revision !== c.revision) refuse(OTHER_WINDOW, 409)
  if (l.rows.length) await now_and_then(tx, l)
  if (c.fresh?.length) {
    if (c.fresh.some((r) => r.id < l.next_row || r.source !== null && !l.sources.some((s) => s.id === r.source)) || new Set(c.fresh.map((r) => r.id)).size !== c.fresh.length) bad("fresh")
    fits(c.fresh.length, 1)
    await write(tx, id, c.fresh.map((r) => r.id), c.fresh.map((r) => r.source), c.fresh.map((r) => r.cells))
  }
  for (let i = 0; i < (c.cells?.length ?? 0); i += PIECE) {
    const part = c.cells!.slice(i, i + PIECE), done = await tx.query("update bench.rows r set cells = jsonb_strip_nulls(r.cells || x.cells) from unnest($2::int[], $3::jsonb[]) x (id, cells) where r.list_id = $1 and r.id = x.id returning r.id", [id, part.map((r) => r[0]), part.map((r) => JSON.stringify(r[1]))])
    if (done.length !== part.length) refuse(OTHER_WINDOW, 409)
  }
  let rows = l.rows
  if (c.order) {
    const { at, gone, put } = c.order
    if (at + gone > rows.length) bad("order")
    rows = [...rows.slice(0, at), ...put, ...rows.slice(at + gone)]
    if (new Set(rows).size !== rows.length) bad("order")
    const [n] = await tx.query<{ n: number }>("select count(*)::int as n from bench.rows where list_id = $1 and id = any($2::int[])", [id, put])
    if (n!.n !== put.length) refuse(OTHER_WINDOW, 409)
  }
  const columns = c.columns ?? l.columns, groups = (c.groups ?? l.groups).filter((g) => columns.some((x) => x.id === g))
  fits(rows.length, columns.length)
  const [r] = await tx.query<{ revision: number }>(`update bench.lists set columns = $2, groups = $3, ${c.order ? "rows = $6::int[]," : ""} next_row = greatest(next_row, $4), next_column = greatest(next_column, (select max(substr(x->>'id', 2)::int) + 1 from jsonb_array_elements($2::jsonb) x)), last_save = $5, revision = revision + 1, changed_at = now() where id = $1 returning revision`,
    [id, JSON.stringify(columns), JSON.stringify(groups), Math.max(0, ...(c.fresh ?? []).map((r) => r.id + 1)), c.save, ...(c.order ? [rows] : [])])
  return { revision: r!.revision }
}

// Versions ------------------------------------------------------------------------------------------------------------
type Packed = { columns: Column[]; groups: string[]; rows: [number, number | null, Record<string, Cell>][] }
/** Keeps the list as it is now. `first`: as it was brought in, kept for good. `named`: by the person, too. `auto`: the newest twenty. */
export async function keep(tx: Tx, id: number, kind: "first" | "named" | "auto", name: string | null = null) {
  const l = await listOf(tx, id), by = await cellsOf(tx, id), whole: Packed = { columns: l.columns, groups: l.groups, rows: l.rows.map((r) => { const x = by.get(r)!; return [r, x.source, x.cells] }) }
  if (kind === "named") { const [n] = await tx.query<{ n: number }>("select count(*)::int as n from bench.versions where list_id = $1 and kind = 'named'", [id]); if (n!.n >= 50) refuse("This list has 50 versions with a name. Remove one first.") }
  await tx.query("insert into bench.versions (list_id, name, kind, count, revision, packed) values ($1, $2, $3, $4, $5, $6)", [id, name, kind, l.rows.length, l.revision, gzipSync(JSON.stringify(whole), { level: 4 })])
  if (kind === "auto") await tx.query("delete from bench.versions where list_id = $1 and kind = 'auto' and id not in (select id from bench.versions where list_id = $1 and kind = 'auto' order by id desc limit $2)", [id, AUTO_KEPT])
}
/** Before a change, when the newest version is half an hour old and something changed since. */
async function now_and_then(tx: Tx, l: List) {
  const [v] = await tx.query<{ at: Date; revision: number }>("select at, revision from bench.versions where list_id = $1 order by id desc limit 1", [l.id])
  if (!v || v.revision !== l.revision && Date.now() - v.at.getTime() > AUTO_EVERY) await keep(tx, l.id, "auto")
}
/** Before something large: always, unless exactly this is kept already. */
export async function keepNow(tx: Tx, id: number) {
  const [v] = await tx.query<{ same: boolean }>("select v.revision = l.revision as same from bench.lists l join bench.versions v on v.list_id = l.id where l.id = $1 order by v.id desc limit 1", [id])
  if (!v?.same) await keep(tx, id, "auto")
}
export async function restore(tx: Tx, id: number, version: number) {
  await listOf(tx, id, true)
  const [v] = await tx.query<{ packed: Buffer }>("select packed from bench.versions where id = $1 and list_id = $2", [version, id])
  if (!v) refuse("This version isn't there any more.", 404)
  await keepNow(tx, id)
  const { columns, groups, rows } = JSON.parse(gunzipSync(v.packed).toString()) as Packed
  await tx.query("delete from bench.rows where list_id = $1", [id])
  await write(tx, id, rows.map((r) => r[0]), rows.map((r) => r[1]), rows.map((r) => r[2]))
  await tx.query("update bench.lists set columns = $2, groups = $3, rows = $4::int[], revision = revision + 1, changed_at = now() where id = $1", [id, JSON.stringify(columns), JSON.stringify(groups), rows.map((r) => r[0])])
}

// Between lists -------------------------------------------------------------------------------------------------------
/** These rows of a list, in the order of the list, ready for another one. They keep saying where they first came from, and what they need. */
export async function taken(tx: Tx, id: number, ids?: number[]): Promise<Coming & { name: string }> {
  const l = await listOf(tx, id), wanted = ids && new Set(ids), rows = wanted ? l.rows.filter((r) => wanted.has(r)) : l.rows
  if (wanted && rows.length !== wanted.size) refuse(OTHER_WINDOW, 409)
  const by = await cellsOf(tx, id, ids && rows), all = rows.map((r) => by.get(r)!), counts = new Map<number, number>()
  for (const r of all) if (r.source !== null) counts.set(r.source, (counts.get(r.source) ?? 0) + 1)
  return { name: l.name, heads: l.columns.map(({ name, number, width }) => ({ name, ...(number ? { number } : {}), ...(width ? { width } : {}) })), rows: all.map((r) => l.columns.map((c) => r.cells[c.id] ?? null)), from: all.map((r) => r.source), sources: l.sources.filter((s) => counts.has(s.id)).map((s) => ({ ...s, rows: counts.get(s.id)! })), needs: l.needs }
}
export async function copy(tx: Tx, id: number, owner: string, name: string): Promise<number> {
  const from = await listOf(tx, id), to = await create(tx, owner, name)
  await tx.query("insert into bench.rows (list_id, id, source, cells) select $1, id, source, cells from bench.rows where list_id = $2 and id = any($3::int[])", [to.id, id, from.rows])
  await tx.query("update bench.lists set columns = $2, groups = $3, rows = $4::int[], next_row = $5, sources = $6, needs = $7, next_column = $8 where id = $1", [to.id, JSON.stringify(from.columns), JSON.stringify(from.groups), from.rows, from.next_row, JSON.stringify(from.sources), from.needs, from.next_column])
  await keep(tx, to.id, "first")
  return to.id
}
