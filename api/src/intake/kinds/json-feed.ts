import { type Connector, type Setting, Trouble, type Work } from "../connector.js"
import { readTable, rename, type Table } from "../files.js"
import { fieldsOf, guessColumns, isRecord, type RecordKind, RECORDS } from "../records.js"
import { slices } from "./ask.js"

const MOST = 50 * 1024 * 1024
/** The whole answer of the address, asked with the key if there is one. */
export async function fetchList(work: Work, accept: string): Promise<Buffer> {
  const address = work.settings.address!.trim(), header = work.settings.header?.trim() || "Authorization", key = work.secrets.key?.trim()
  // The address can be seen on the screen and in logs.
  if ([...new URL(address).searchParams.keys()].some((k) => /key|token|secret|pass|auth|sig/i.test(k))) throw new Trouble("The address holds a key. Take it out and put it in the box for the key.")
  if (key && !/^[A-Za-z0-9-]+$/.test(header)) throw new Trouble("The name of the header may hold only letters, digits and lines, such as X-Api-Key.")
  const answer = await work.fetch(address, { headers: { accept, ...(key && { [header]: key }) } }), bytes = Buffer.from(await answer.arrayBuffer())
  if (bytes.length > MOST) throw new Trouble("The answer is too large.")
  return bytes
}
async function read(work: Work): Promise<Table> {
  const bytes = await fetchList(work, "application/json, text/csv")
  const start = bytes.toString("utf8", 0, 200).replace(/^\uFEFF/, "").trimStart()
  if (!start) return { columns: [], rows: [] }
  if (start.startsWith("<")) throw new Trouble("The address gives a web page, not JSON or CSV.")
  if (!/^[[{]/.test(start)) return readTable("feed.csv", bytes)
  let data: unknown
  try { data = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")) } catch { throw new Trouble("The address gives JSON with a mistake in it.") }
  for (const part of (work.settings.list?.trim() || "").split(".").filter(Boolean)) data = (data as Record<string, unknown> | null)?.[part]
  if (data === null || data === undefined) throw new Trouble(`The answer has no part named ${work.settings.list}.`)
  const list = Array.isArray(data) ? data : Object.values(data as object).find(Array.isArray)
  // An empty list is an answer too.
  return list && !list.length ? { columns: [], rows: [] } : readTable("feed.json", Buffer.from(JSON.stringify(data)))
}

/** Lines such as "placed_at = order date". Without any, columns are known by their usual names. */
export function columnsFor(work: Work, record: RecordKind, columns: string[]): Record<string, string> {
  const typed = (work.settings.columns ?? "").split("\n").map((l) => l.trim()).filter(Boolean)
  const map = typed.length ? Object.fromEntries(typed.map((l) => { const at = l.indexOf("="); if (at < 1) throw new Trouble(`This line of the column list can't be read: ${l.slice(0, 80)}. Write: our name = their column.`); return [l.slice(0, at).trim(), l.slice(at + 1).trim()] })) : guessColumns(record, columns)
  for (const [ours, theirs] of Object.entries(map)) {
    if (!Object.hasOwn(fieldsOf(record), ours)) throw new Trouble(`${RECORDS[record].name} has no field named ${ours}.`)
    if (!columns.includes(theirs)) throw new Trouble(`The answer has no column named ${theirs}. It has: ${columns.slice(0, 40).join(", ")}.`)
  }
  const missing = Object.entries(fieldsOf(record)).filter(([name, f]) => f.needed && !map[name]).map(([name]) => name)
  if (missing.length) throw new Trouble(`${RECORDS[record].name} needs a column for: ${missing.join(", ")}.`)
  return map
}

/** Says for a person what was found, and which of our lists it fits. */
export function fitting(work: Work, columns: string[]): string {
  const fit = (Object.keys(RECORDS) as RecordKind[]).filter((r) => { try { columnsFor(work, r, columns); return true } catch { return false } })
  return `the columns: ${columns.slice(0, 40).join(", ")}. ${fit.length ? `They fit: ${fit.map((r) => RECORDS[r].name).join(", ")}. Switch on only the one that is meant.` : "They fit none of our lists yet: name the columns."}`
}
export const offersOf = (delay: string) => (Object.keys(RECORDS) as RecordKind[]).map((record) => ({ name: record, label: RECORDS[record].name, record, everyMinutes: 1440, delay }))
export const COLUMNS: Setting = { name: "columns", label: "Which column is what", type: "long text", leads: true, help: "One on each line, our name first: placed_at = order date. Leave empty when the columns already have our names or usual ones." }
export const KEY: Setting[] = [
  { name: "key", label: "Key, if one is needed", type: "secret", help: "Sent exactly as typed. If the other side wants the word Bearer or Token before it, type that too." },
  { name: "header", label: "Name of the header for the key", type: "text", usual: "Authorization", help: "Some want another one, such as X-Api-Key." },
]
/** How a list from an address is tried and fetched, whatever it is written in. */
export const feed = (read: (work: Work) => Promise<Table>): Pick<Connector, "test" | "pull" | "offers"> => ({
  offers: offersOf("As old as the list itself"),
  async test(work) {
    const { columns, rows } = await read(work)
    return rows.length ? `Found ${rows.length} rows with ${fitting(work, columns)}` : "The address answers, but its list is empty."
  },
  async *pull(work, offer) {
    const { columns, rows } = await read(work)
    if (!rows.length || !isRecord(offer.record)) return
    for (const some of slices(rename(rows, columnsFor(work, offer.record, columns)), 1000)) yield { rows: some }
  },
})

export const jsonFeed: Connector = {
  kind: "json-feed", name: "Other web address (JSON or CSV)", about: "Any https address that gives one whole list as JSON or CSV. Only the columns you name are kept. Never name a column with names, phones or emails of customers.", group: "Files and other", shop: true,
  settings: [
    { name: "address", label: "Address of the list", type: "address", needed: true, help: "It must start with https:// and hold no key." },
    ...KEY,
    { name: "list", label: "Where the list stands in the JSON", type: "text", leads: true, help: "Such as data.items. Leave empty when the answer is the list, or holds only one." },
    COLUMNS,
  ],
  ...feed(read),
}
