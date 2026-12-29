import { type Cell, clean, type Coming } from "./lists.js"

/** Worksheets of a file as they came, on their way into a list. */
export type Sheet = { name: string; rows: unknown[][] }
export const FIRST_ROWS = 12
const filled = (r: unknown[]) => r.filter((v) => v !== null && v !== undefined && v !== "").length
const width = (rows: unknown[][]) => rows.reduce((n, r) => Math.max(n, r.length), 0)

/** The row with the names of the columns, from 0: the first one that is nearly as full as the fullest near the top. A title above the table is not it. */
export function headingRow(rows: unknown[][]) {
  const top = rows.slice(0, FIRST_ROWS).map(filled), most = Math.max(0, ...top)
  return Math.max(0, top.findIndex((n) => n >= Math.max(1, Math.ceil(most * 0.7))))
}
/** Names for every column, each only once. `heading` null: the sheet has no names, so they are called by their letter. */
export function columnNames(rows: unknown[][], heading: number | null) {
  const n = width(rows), head = heading === null ? [] : rows[heading] ?? [], seen = new Map<string, number>()
  return Array.from({ length: n }, (_, i) => {
    const name = String(clean(head[i]) ?? "").replace(/\s+/g, " ").trim().slice(0, 190) || `Column ${letter(i)}`, k = (seen.get(name.toLowerCase()) ?? 0) + 1
    seen.set(name.toLowerCase(), k); return k > 1 ? `${name} (${k})` : name
  })
}
export const letter = (i: number): string => (i < 26 ? "" : letter(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26))

/** Written so that it comes back the same: "0012", "1.50" and numbers too long for Excel stay text. */
export const isNumber = (x: string) => /^-?(0|[1-9]\d{0,10})(\.\d{1,6})?$/.test(x) && String(Number(x)) === x
/** A column of a text file holds numbers when every value is one, or every one is an amount with two decimals. */
function numbers(column: Cell[]) {
  const there = column.filter((v) => v !== null && v !== "")
  if (!there.length) return false
  return there.every((v) => typeof v === "number") || there.every((v) => typeof v === "string" && isNumber(v)) || there.every((v) => typeof v === "string" && /^-?(0|[1-9]\d{0,8})\.\d\d$/.test(v))
}
/** The chosen columns of one sheet, by their place. Empty rows are left out. */
export function coming(sheet: Sheet, o: { heading: number | null; columns?: number[] | undefined }, source: number): Pick<Coming, "heads" | "rows" | "from"> {
  const names = columnNames(sheet.rows, o.heading), body = sheet.rows.slice(o.heading === null ? 0 : o.heading + 1)
  // Without a choice: every column that has a name or holds something.
  const places = o.columns ?? names.map((_, i) => i).filter((i) => o.heading !== null && filled([sheet.rows[o.heading]?.[i]]) || body.some((r) => filled([r[i]])))
  const rows = body.map((r) => places.map((i) => clean(r[i]))).filter((r) => filled(r)), heads = places.map((p, j) => ({ name: names[p] ?? `Column ${letter(p)}`, ...(numbers(rows.map((r) => r[j]!)) ? { number: true } : {}) }))
  heads.forEach((h, j) => { if (h.number) for (const r of rows) if (typeof r[j] === "string") r[j] = r[j] === "" ? null : Number(r[j]) })
  return { heads, rows, from: rows.map(() => source) }
}
