/**
 * One working list in the browser: its rows, what was done to them, and what the server hasn't got yet.
 * Everything a person does is one step, so that every step can be undone.
 */
export type Cell = string | number | boolean | null
export type Column = { id: string; name: string; number?: boolean; width?: number }
export type Source = { id: number; kind: "platform" | "file"; name: string; at: string; rows: number; about?: string }
export type Row = { source: number | null; cells: Record<string, Cell> }
export type Loaded = { id: number; name: string; columns: Column[]; groups: string[]; sources: Source[]; revision: number; next: number; nextColumn: number; changed_at: string; ids: number[]; from: (number | null)[]; cells: Cell[][] }
export type Change = { save: string; revision: number; columns?: Column[]; groups?: string[]; order?: { at: number; gone: number; put: number[] }; fresh?: ({ id: number } & Row)[]; cells?: [number, Record<string, Cell>][] }
type Edit = [row: number, column: string, was: Cell, now: Cell]
type Step = { words: string; order?: [number[], number[]]; columns?: [Column[], Column[]]; groups?: [string[], string[]]; edits?: Edit[]; /** Several steps that count as one. */ parts?: Step[] }
const MOST_STEPS = 200

export class Sheet {
  columns: Column[]; groups: string[]; order: number[]; readonly rows = new Map<number, Row>(); readonly sources: Source[]
  revision: number; /** Grows with every step, so that the screen knows when to draw again. */ turn = 0
  private next: number; private nextColumn: number; private done: Step[] = []; private undone: Step[] = []
  private savedOrder: number[]; private fresh = new Set<number>(); private touched = new Map<number, Set<string>>(); private columnsTouched = false; private groupsTouched = false
  private hearing = new Set<() => void>()
  constructor(l: Loaded) {
    this.columns = l.columns; this.groups = l.groups; this.order = this.savedOrder = l.ids; this.sources = l.sources; this.revision = l.revision; this.next = l.next; this.nextColumn = l.nextColumn
    l.ids.forEach((id, i) => { const cells: Record<string, Cell> = {}; l.columns.forEach((c, j) => { const v = l.cells[i]![j]; if (v !== null && v !== undefined) cells[c.id] = v }); this.rows.set(id, { source: l.from[i] ?? null, cells }) })
  }
  hear = (f: () => void) => { this.hearing.add(f); return () => { this.hearing.delete(f) } }
  now = () => this.turn
  value = (row: number, column: string): Cell => this.rows.get(row)?.cells[column] ?? null
  text = (row: number, column: string) => String(this.value(row, column) ?? "")
  column = (id: string) => this.columns.find((c) => c.id === id)

  // Doing and undoing -------------------------------------------------------------------------------------------------
  private play(s: Step, forward: boolean) {
    if (s.parts) { for (const p of forward ? s.parts : [...s.parts].reverse()) this.play(p, forward); return }
    const side = forward ? 1 : 0
    if (s.order) this.order = s.order[side]
    if (s.columns) { this.columns = s.columns[side]; this.columnsTouched = true }
    if (s.groups) { this.groups = s.groups[side]; this.groupsTouched = true }
    // Backwards from the last one, should one cell stand here twice.
    if (s.edits) for (let i = 0; i < s.edits.length; i++) { const [row, column, was, now] = s.edits[forward ? i : s.edits.length - 1 - i]!, r = this.rows.get(row); if (!r) continue; const v = forward ? now : was; if (v === null) delete r.cells[column]; else r.cells[column] = v; let t = this.touched.get(row); if (!t) this.touched.set(row, t = new Set()); t.add(column) }
    this.turn++; for (const f of this.hearing) f()
  }
  private step(s: Step) {
    if (!s.order && !s.columns && !s.groups && !s.edits?.length) return
    this.play(s, true)
    if (this.several) { this.several.push(s); return }
    this.done.push(s); if (this.done.length > MOST_STEPS) this.done.shift(); this.undone = []
  }
  private several: Step[] | null = null
  /** Everything `work` does is undone by one press. */
  batch(words: string, work: () => void) { if (this.several) return work(); const parts: Step[] = this.several = []; try { work() } finally { this.several = null; if (parts.length) { this.done.push({ words, parts }); this.undone = [] } } }
  get undoes() { return this.done.at(-1)?.words ?? null }
  get redoes() { return this.undone.at(-1)?.words ?? null }
  undo() { const s = this.done.pop(); if (s) { this.play(s, false); this.undone.push(s) } }
  redo() { const s = this.undone.pop(); if (s) { this.play(s, true); this.done.push(s) } }

  /** Sets cells. Those that stay as they are are no change. */
  edit(cells: [row: number, column: string, value: Cell][], words = "Edit") {
    this.step({ words, edits: cells.flatMap(([row, column, given]): Edit[] => { const now = given === "" ? null : given, was = this.value(row, column); return was === now ? [] : [[row, column, was, now]] }) })
  }
  arrange(order: number[], words: string) { if (order.length !== this.order.length || order.some((x, i) => x !== this.order[i])) this.step({ words, order: [this.order, order] }) }
  remove(rows: ReadonlySet<number>, words = `Delete ${rows.size} rows`) { this.arrange(this.order.filter((r) => !rows.has(r)), words) }
  /** New rows at this place of the order, from 0. */
  insert(at: number, rows: Row[], words = "Add rows"): number[] {
    const ids = rows.map((r) => { const id = this.next++; this.rows.set(id, { source: r.source, cells: { ...r.cells } }); this.fresh.add(id); return id })
    this.arrange([...this.order.slice(0, at), ...ids, ...this.order.slice(at)], words); return ids
  }
  copyOf(row: number): Row { const r = this.rows.get(row)!; return { source: r.source, cells: { ...r.cells } } }
  /** Puts these rows, in the order they have, before another one; null: at the end. */
  move(rows: ReadonlySet<number>, before: number | null, words = "Move rows") {
    // The place may itself be one of them: then the next row that stays.
    let at = before === null ? this.order.length : this.order.indexOf(before); while (at < this.order.length && rows.has(this.order[at]!)) at++
    const anchor = this.order[at], rest = this.order.filter((r) => !rows.has(r)), i = anchor === undefined ? rest.length : rest.indexOf(anchor)
    this.arrange([...rest.slice(0, i), ...this.order.filter((r) => rows.has(r)), ...rest.slice(i)], words)
  }
  /** Gives the rows that are shown a new order. Rows that a filter hides keep their places. */
  rearrange(shown: number[], words: string) { const set = new Set(shown); let i = 0; this.arrange(this.order.map((r) => (set.has(r) ? shown[i++]! : r)), words) }
  shape(columns: Column[], words: string, more: { groups?: string[]; edits?: [number, string, Cell][] } = {}) {
    const groups = (more.groups ?? this.groups).filter((g) => columns.some((c) => c.id === g)), same = groups.join() === this.groups.join()
    this.step({ words, columns: [this.columns, columns], ...(same ? {} : { groups: [this.groups, groups] }), ...(more.edits ? { edits: more.edits.map(([r, c, v]): Edit => [r, c, this.value(r, c), v === "" ? null : v]) } : {}) })
  }
  group(groups: string[], order?: number[]) { this.step({ words: groups.length ? "Group" : "Take groups away", groups: [this.groups, groups], ...(order ? { order: [this.order, order] } : {}) }) }
  /** Its number was never used in this list, so nothing of a column that was taken away comes back in it. */
  newColumn(name: string, number = false): Column { return { id: `c${this.nextColumn++}`, name: this.freeName(name), ...(number ? { number } : {}) } }
  /** Several rows as one, in the place of the first. */
  join(rows: number[], cells: [string, Cell][]) { this.batch("Join rows into one", () => { this.edit(cells.map(([c, v]) => [rows[0]!, c, v])); this.remove(new Set(rows.slice(1))) }) }
  freeName(name: string, but?: string) { const all = new Set(this.columns.filter((c) => c.id !== but).map((c) => c.name.trim().toLowerCase())), base = name.trim() || "Column"; let n = 1, x = base; while (all.has(x.toLowerCase())) x = `${base} (${++n})`; return x }

  // Saving --------------------------------------------------------------------------------------------------------------
  get unsaved() { return this.columnsTouched || this.groupsTouched || this.fresh.size > 0 || this.touched.size > 0 || this.order !== this.savedOrder }
  /** Everything since the last time, as one change for the server. */
  take(save: string): Change | null {
    if (!this.unsaved) return null
    const c: Change = { save, revision: this.revision }
    if (this.columnsTouched) c.columns = this.columns
    if (this.groupsTouched || this.columnsTouched) c.groups = this.groups
    if (this.fresh.size) c.fresh = [...this.fresh].map((id) => ({ id, ...this.rows.get(id)! }))
    const cells = [...this.touched].filter(([id]) => !this.fresh.has(id)).map(([id, columns]): [number, Record<string, Cell>] => [id, Object.fromEntries([...columns].map((k) => [k, this.value(id, k)]))])
    if (cells.length) c.cells = cells
    const order = splice(this.savedOrder, this.order); if (order) c.order = order
    // Copied, because the person goes on working while this is on its way.
    const out = structuredClone(c)
    this.columnsTouched = this.groupsTouched = false; this.fresh.clear(); this.touched.clear(); this.savedOrder = this.order; this.revision++
    return out
  }
}
/** The one stretch in which two orders differ. */
export function splice(was: number[], now: number[]) {
  let a = 0; while (a < was.length && a < now.length && was[a] === now[a]) a++
  let z = 0; while (z < was.length - a && z < now.length - a && was[was.length - 1 - z] === now[now.length - 1 - z]) z++
  return was.length === now.length && a === was.length ? null : { at: a, gone: was.length - a - z, put: now.slice(a, now.length - z) }
}
