import { parse } from "csv-parse/sync"
import { readSheet } from "read-excel-file/node"
import { gunzipSync, gzipSync } from "node:zlib"
import { Trouble } from "./connector.js"
import type { Given, Row } from "./records.js"

export const MOST_BYTES = 100 * 1024 * 1024
export type Table = { columns: string[]; rows: Given[] }

/** Reads a table out of a CSV, Excel or JSON file. `line` is the line, row or place in the file. */
export async function readTable(name: string, bytes: Buffer): Promise<Table> {
  if (/\.xlsx$/i.test(name) || bytes.subarray(0, 4).equals(Buffer.from("PK\u0003\u0004"))) {
    const sheet = await readSheet(bytes).catch(() => { throw new Trouble("This Excel file can't be read. Save it again as .xlsx or CSV.") })
    return table(sheet.map((r) => [...r]))
  }
  const text = decode(bytes), start = text.trimStart()[0]
  if (/\.json$/i.test(name) || start === "[" || start === "{") return fromJson(text)
  const first = text.slice(0, text.indexOf("\n") < 0 ? undefined : text.indexOf("\n"))
  const delimiter = [",", ";", "\t"].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0]![0]
  let rows: { record: string[]; info: { lines: number } }[]
  try { rows = parse(text, { delimiter, info: true, relax_column_count: true, skip_empty_lines: true, max_record_size: 5_000_000 }) as never }
  catch (error) { throw new Trouble(`This file can't be read as a table: ${(error as Error).message.slice(0, 200)}`) }
  return table(rows.map((r) => r.record), rows.map((r) => r.info.lines))
}
function decode(bytes: Buffer) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString("utf16le")
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes) } catch { return new TextDecoder("windows-1252").decode(bytes) }
}
function table(all: unknown[][], lines?: number[]): Table {
  const [head, ...rest] = all
  if (!head?.some((c) => c !== null && c !== "")) throw new Trouble("The first row must hold the names of the columns.")
  const seen = new Map<string, number>()
  const columns = head.map((c, i) => { const n = String(c ?? "").trim() || `Column ${i + 1}`, k = (seen.get(n) ?? 0) + 1; seen.set(n, k); return k > 1 ? `${n} (${k})` : n })
  return { columns, rows: rest.map((r, i) => ({ line: lines?.[i + 1] ?? i + 2, row: Object.fromEntries(columns.map((c, j) => [c, r[j] ?? null])) })).filter((r) => Object.values(r.row).some((v) => v !== null && v !== "")) }
}
function fromJson(text: string): Table {
  let data: unknown
  try { data = JSON.parse(text) } catch { throw new Trouble("This is no valid JSON file.") }
  // Either a list, or an object whose first list is meant: {"data": [...]}.
  const list = Array.isArray(data) ? data : Object.values((data ?? {}) as object).find(Array.isArray)
  if (!list?.length || list.some((x: unknown) => typeof x !== "object" || x === null)) throw new Trouble("The JSON file holds no list of records.")
  const flat = (list as object[]).map((x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, typeof v === "object" && v !== null ? JSON.stringify(v) : v])) as Row)
  return { columns: [...new Set(flat.flatMap((r) => Object.keys(r)))], rows: flat.map((row, i) => ({ line: i + 1, row })) }
}
/** Gives the rows the names of our fields. */
export const rename = (rows: Given[], columns: Record<string, string>): Given[] => rows.map(({ line, row }) => ({ line, row: Object.fromEntries(Object.entries(columns).map(([field, column]) => [field, row[column]])) }))
export const pack = (bytes: Uint8Array) => gzipSync(bytes)
export const unpack = (packed: Buffer) => gunzipSync(packed, { maxOutputLength: MOST_BYTES })
