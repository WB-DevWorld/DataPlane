import { parse } from "csv-parse/sync"
import readSheets, { readSheet } from "read-excel-file/node"
import { gunzipSync, gzipSync, inflateRawSync } from "node:zlib"
import { Trouble } from "./connector.js"
import type { Given, Row } from "./records.js"

export const MOST_BYTES = 50 * 1024 * 1024
export type Table = { columns: string[]; rows: Given[] }

/** Reads a table out of a CSV, Excel or JSON file. `line` is the line, row or place in the file. */
export async function readTable(name: string, bytes: Buffer): Promise<Table> {
  if (/\.xlsx$/i.test(name) || bytes.subarray(0, 4).equals(Buffer.from("PK\u0003\u0004"))) {
    fitsUnpacked(bytes)
    const sheet = await readSheet(bytes).catch(() => { throw new Trouble("This Excel file can't be read. Save it again as .xlsx or CSV.") })
    return table(sheet.map((r) => [...r]))
  }
  const text = decode(bytes), start = text.trimStart()[0]
  if (/\.json$/i.test(name) || start === "[" || start === "{") return fromJson(text)
  const rows = lines(text)
  return table(rows.map((r) => r.record), rows.map((r) => r.info.lines))
}
function lines(text: string) {
  const first = text.slice(0, text.indexOf("\n") < 0 ? undefined : text.indexOf("\n"))
  const delimiter = [",", ";", "\t"].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0]![0]
  try { return parse(text, { delimiter, info: true, relax_column_count: true, skip_empty_lines: true, max_record_size: 5_000_000 }) as unknown as { record: string[]; info: { lines: number } }[] }
  // The reader's own words quote the cell, which may be a total.
  catch (error) { const at = (error as { lines?: number }).lines; throw new Trouble(`This file can't be read as a table${at ? `: line ${at} has a quotation mark in the wrong place or is far too long` : ""}.`) }
}
/** Every worksheet of a file with its rows just as they stand, the names of the columns among them. A CSV or JSON file has one. */
export async function readBook(name: string, bytes: Buffer): Promise<{ name: string; rows: unknown[][] }[]> {
  if (/\.xlsx$/i.test(name) || bytes.subarray(0, 4).equals(Buffer.from("PK\u0003\u0004"))) {
    fitsUnpacked(bytes)
    const sheets = await readSheets(bytes).catch(() => { throw new Trouble("This Excel file can't be read. Save it again as .xlsx or CSV.") })
    return sheets.map((s) => ({ name: s.sheet, rows: s.data }))
  }
  const text = decode(bytes), start = text.trimStart()[0], whole = name.replace(/\.\w+$/, "")
  if (/\.json$/i.test(name) || start === "[" || start === "{") { const { columns, rows } = fromJson(text); return [{ name: whole, rows: [columns, ...rows.map(({ row }) => columns.map((c) => (row as Record<string, unknown>)[c] ?? null))] }] }
  return [{ name: whole, rows: lines(text).map((r) => r.record) }]
}
function decode(bytes: Buffer) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString("utf16le")
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes) } catch { return new TextDecoder("windows-1252").decode(bytes) }
}
const TOO_MUCH = "This Excel file is too large once it is unpacked. Save it as CSV, or in parts."
/** A small Excel file can unpack to any size. Every part is unpacked here once, with a limit, because the sizes it names can be wrong. */
function fitsUnpacked(zip: Buffer) {
  let left = MOST_BYTES
  const end = zip.lastIndexOf("PK\u0005\u0006")
  if (end < 0 || end + 22 > zip.length) throw new Trouble("This Excel file can't be read. Save it again as .xlsx or CSV.")
  try {
    for (let at = zip.readUInt32LE(end + 16), n = zip.readUInt16LE(end + 10); n > 0; n--) {
      if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error("no entry")
      const way = zip.readUInt16LE(at + 10), size = zip.readUInt32LE(at + 20), start = zip.readUInt32LE(at + 42), data = start + 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28)
      left -= way === 8 ? inflateRawSync(zip.subarray(data, data + size), { maxOutputLength: Math.max(left, 1) }).length : size
      if (left <= 0) throw new Trouble(TOO_MUCH)
      at += 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
    }
  } catch (error) {
    if (error instanceof Trouble) throw error
    throw new Trouble((error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" ? TOO_MUCH : "This Excel file can't be read. Save it again as .xlsx or CSV.")
  }
}
const MOST_COLUMNS = 1000, MOST_CELLS = 5_000_000
function table(all: unknown[][], lines?: number[]): Table {
  const [head, ...rest] = all
  if (!head?.some((c) => c !== null && c !== "")) throw new Trouble("The first row must hold the names of the columns.")
  // Short rows are filled up to all columns below, so a small file with a long first row would take all memory.
  if (head.length > MOST_COLUMNS || head.length * rest.length > MOST_CELLS && head.length > 100) throw new Trouble(`This table has too many columns: ${head.length} for ${rest.length} rows. Leave out those you don't need.`)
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
