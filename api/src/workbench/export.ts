import writeExcel from "write-excel-file/node"
import type { Cell, Coming } from "./lists.js"

type Line = { heading: string; level: number; count: number } | { cells: Cell[] }
/** The rows in their order, with a heading wherever a group begins, as on the screen. A group that stands in two places has two headings. */
export function lines({ heads, rows }: Pick<Coming, "heads" | "rows">, groups: number[]): Line[] {
  if (!groups.length) return rows.map((cells) => ({ cells }))
  const out: Line[] = [], value = (r: Cell[], g: number) => String(r[g] ?? "").trim() || `No ${heads[g]!.name}`, key = (r: Cell[], level: number) => JSON.stringify(groups.slice(0, level + 1).map((g) => value(r, g).toLowerCase()))
  rows.forEach((r, i) => {
    groups.forEach((g, level) => {
      if (i && key(rows[i - 1]!, level) === key(r, level)) return
      let count = 1; while (i + count < rows.length && key(rows[i + count]!, level) === key(r, level)) count++
      out.push({ heading: value(r, g), level, count })
    })
    out.push({ cells: r })
  })
  return out
}
/** A spreadsheet runs text that begins like a formula when it opens a CSV file. A number or a phone number can't be one. */
const harmless = (x: string) => (/^[=+\-@\t\r]/.test(x) && !/^[+-]?[\d\s.,()/-]+$/.test(x) ? `'${x}` : x)

export function csvOf(c: Pick<Coming, "heads" | "rows">, groups: number[]) {
  const cell = (v: Cell) => { if (v === null) return ""; const s = typeof v === "string" ? harmless(v) : String(v); return /[",\n\r]|^\s|\s$/.test(s) ? `"${s.replaceAll('"', '""')}"` : s }
  return Buffer.from(`\ufeff${[c.heads.map((h) => cell(h.name)).join(","), ...lines(c, groups).map((l) => ("cells" in l ? l.cells.map(cell).join(",") : [cell(l.heading), ...c.heads.slice(1).map(() => "")].join(",")))].join("\r\n")}\r\n`)
}
/** One worksheet, as the list stands. Every text is written as text, so Excel runs nothing in it and it needs no mark in front. */
export function excelOf(c: Pick<Coming, "heads" | "rows">, groups: number[], name: string): Promise<Buffer> {
  const some = c.rows.slice(0, 200), wide = c.heads.map((h, j) => ({ width: h.width ? Math.round(h.width / 7) : Math.min(60, Math.max(8, h.name.length + 2, ...some.map((r) => Math.max(...String(r[j] ?? "").split("\n").map((x) => x.length)) + 1))) }))
  const text = (value: string) => ({ value, type: String, alignVertical: "top" as const, ...(value.includes("\n") ? { wrap: true } : {}) })
  const data = [c.heads.map((h) => ({ value: h.name, type: String, fontWeight: "bold" as const, backgroundColor: "#e8eef7" })), ...lines(c, groups).map((l) => ("cells" in l
    ? l.cells.map((v) => (v === null || v === "" ? null : typeof v === "string" ? text(v) : { value: v, alignVertical: "top" as const }))
    : [{ value: `${l.heading} (${l.count})`, type: String, fontWeight: "bold" as const, backgroundColor: l.level ? "#f4f4f1" : "#dfe5ee" }, ...c.heads.slice(1).map(() => ({ value: "", type: String, backgroundColor: l.level ? "#f4f4f1" : "#dfe5ee" }))]))]
  return writeExcel([{ data: data as never, sheet: sheetName(name), stickyRowsCount: 1, columns: wide }]).toBuffer()
}
/** Excel allows 31 letters for a worksheet, and not these. */
const sheetName = (x: string) => x.replace(/[[\]:*?/\\]/g, " ").replace(/^'+|'+$/g, "").replace(/\s+/g, " ").trim().slice(0, 31).trim() || "List"
