import { XMLParser } from "fast-xml-parser"
import { type Connector, Trouble, type Work } from "../connector.js"
import { readTable, type Table } from "../files.js"
import { COLUMNS, feed, fetchList, KEY } from "./json-feed.js"

const TEXT = "#text", RAW = "#cdata"
const SIGNS: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }
/** Only the five signs that XML itself knows, and characters by number; each is read once. Names that the file defines for itself stay as they are written, so nothing can grow. */
const plain = (x: string) => x.replace(/&(?:(amp|lt|gt|quot|apos)|#(\d{1,7})|#x([0-9a-f]{1,6}));/gi, (all, sign: string | undefined, ten: string | undefined, hex: string | undefined) => {
  if (sign) return SIGNS[sign] ?? all
  const code = ten ? Number(ten) : parseInt(hex!, 16)
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all
})
function decode(bytes: Buffer) {
  const told = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : /^[^<]*<\?xml[^>]*encoding\s*=\s*["']([\w-]+)["']/i.exec(bytes.toString("latin1", 0, 200))?.[1] ?? "utf-8"
  try { return new TextDecoder(told).decode(bytes) } catch { throw new Trouble("The XML is written in letters we don't know. Ask for UTF-8.") }
}
/** The text of an element, or its parts by name. An attribute is a part with @ before its name. */
function tidy(x: unknown): unknown {
  if (typeof x === "string") return plain(x)
  if (Array.isArray(x)) return x.map(tidy)
  if (typeof x !== "object" || x === null) return x
  const { [TEXT]: text, [RAW]: raw, ...rest } = x as Record<string, unknown>
  const words = [text === undefined ? "" : plain(String(text)), ...[raw ?? []].flat().map((r) => String(typeof r === "object" && r !== null ? (r as Record<string, unknown>)[TEXT] ?? "" : r))].join("").trim(), parts = Object.entries(rest)
  if (!parts.length) return words
  return Object.fromEntries([...parts.map(([k, v]) => [k, tidy(v)]), ...(words ? [["text", words]] : [])])
}

async function read(work: Work): Promise<Table> {
  const xml = decode(await fetchList(work, "application/xml, text/xml")), name = work.settings.element!.trim()
  if (!xml.trim()) return { columns: [], rows: [] }
  if (/^\s*<(!doctype\s+html|html)\b/i.test(xml)) throw new Trouble("The address gives a web page, not XML.")
  if (!xml.trimStart().startsWith("<")) throw new Trouble("The address gives something else than XML.")
  let tree: unknown
  // The reader's own words can hold a piece of the file, so they are not passed on.
  try { tree = new XMLParser({ processEntities: false, ignoreAttributes: false, attributeNamePrefix: "@", parseTagValue: false, parseAttributeValue: false, textNodeName: TEXT, cdataPropName: RAW, ignoreDeclaration: true, ignorePiTags: true }).parse(xml, true) }
  catch { throw new Trouble("The address gives XML with a mistake in it, or with something in it that we don't accept.") }
  const found: unknown[] = [], seen = new Set<string>()
  const walk = (x: unknown) => { if (Array.isArray(x)) x.forEach(walk); else if (typeof x === "object" && x !== null) for (const [k, v] of Object.entries(x)) if (k === name) for (const one of [v].flat()) found.push(one); else { if (!/^[@#]/.test(k)) seen.add(k); walk(v) } }
  walk(tree)
  // One empty element around everything is an empty list. Anything else without our element is more likely a wrong name.
  if (!found.length && seen.size > 1) throw new Trouble(`The answer has no element named ${name}. It has: ${[...seen].slice(0, 40).join(", ")}.`)
  if (!found.length) return { columns: [], rows: [] }
  return readTable("feed.json", Buffer.from(JSON.stringify(found.map((x) => { const row = tidy(x); return typeof row === "object" && row !== null ? row : { text: row } }))))
}

export const xmlFeed: Connector = {
  kind: "xml-feed", name: "Other web address (XML)", about: "Any https address that gives one whole list as XML. Only the columns you name are kept. Never name a column with names, phones or emails of customers.", group: "Files and other", shop: true,
  settings: [
    { name: "address", label: "Address of the list", type: "address", needed: true, help: "It must start with https:// and hold no key." },
    ...KEY,
    { name: "element", label: "Name of the element that is repeated", type: "text", needed: true, leads: true, help: "Such as item, for a list written <item>…</item><item>…</item>. Exactly as in the file, with what stands before a colon." },
    { ...COLUMNS, help: `${COLUMNS.help} An attribute has @ before its name: number = @id.` },
  ],
  ...feed(read),
}
