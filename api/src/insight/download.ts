import writeExcel from "write-excel-file/node"

type Row = Record<string, unknown>
/** A cell that begins like a formula would be run by Excel. Text from outside, such as a search word, must stay text. */
const harmless = (x: string) => (/^[=+\-@\t\r]/.test(x) ? `'${x}` : x)
const plain = (v: unknown): string | number | boolean | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : (v as string | number | boolean))

export function csv(rows: Row[], columns: string[]) {
  const cell = (v: unknown) => { const x = plain(v); if (x === null) return ""; const s = typeof x === "string" ? harmless(x) : String(x); return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s }
  return Buffer.from(`\ufeff${[columns.map(cell).join(","), ...rows.map((r) => columns.map((c) => cell(r[c])).join(","))].join("\r\n")}\r\n`)
}
/** The table, and a second sheet that says which filters made it. */
export async function excel(rows: Row[], columns: string[], about: [string, string][]) {
  const head = columns.map((value) => ({ value, fontWeight: "bold" as const })), sheet = rows.map((r) => columns.map((c) => { const v = plain(r[c]); return v === null ? null : typeof v === "string" ? { value: harmless(v).slice(0, 32_000), type: String } : { value: v } }))
  return writeExcel([{ data: [head, ...sheet] as never, sheet: "Table", stickyRowsCount: 1, columns: columns.map((c) => ({ width: /name|why|action|path|word/.test(c) ? 50 : 16 })) }, { data: about.map(([a, b]) => [{ value: a, fontWeight: "bold" as const }, { value: b }]) as never, sheet: "About", columns: [{ width: 24 }, { width: 80 }] }]).toBuffer()
}
