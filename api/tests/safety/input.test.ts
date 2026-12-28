import { deflateRawSync } from "node:zlib"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { csv, excel } from "../../src/insight/download.js"
import { Trouble } from "../../src/intake/connector.js"
import { readTable } from "../../src/intake/files.js"
import { xmlFeed } from "../../src/intake/kinds/xml-feed.js"
import { fieldsOf, readValue } from "../../src/intake/records.js"
import { ORIGIN } from "../start.js"
import { stock, tableNames, type World, world } from "./world.js"

let w: World, files = 0
beforeAll(async () => { w = await world(); files = await stock(w) }, 60_000)
afterAll(() => w?.stop())

const NAMES = ["channel", "from", "to", "last", "compare", "category", "brand", "payment", "place", "status", "shop", "supplier", "currency", "step", "by", "q", "page", "size", "sort", "show", "product", "all", "chance", "property", "intent", "branded", "part", "top"]
const ODD = ["' or 1=1 --", "'; select pg_sleep(3); --", "x') union select number, total from facts.orders --", "${1}", "$1", "%_\\", "1e400", "-1", "constructor", "__proto__", "=cmd|' /C calc'!A0"]
describe("words from outside in a question", () => {
  it("never become part of a statement", async () => {
    const places = ["/filters", "/sales", "/sales/time", "/sales/by?by=category", "/sales/by?by=payment", "/products/1", "/search", "/search/words", "/visits", "/findings", "/measures", ...tableNames().map((t) => `/tables/${t}`), "/sources/runs", "/people/actions"]
    for (const at of places) await Promise.all([...NAMES, "source", "before"].map(async (name) => {
      for (const odd of ODD) {
        const began = Date.now(), a = await w.ask("super-admin", `${at}${at.includes("?") ? "&" : "?"}${name}=${encodeURIComponent(odd)}`)
        expect(a.status, `${at} ${name} ${odd} ${a.text}`).toBeLessThan(500)
        if (a.status >= 400) expect(a.text).not.toMatch(/syntax|postgres|select |facts\.|\/src\/|stack/i)
        expect(Date.now() - began, `${at} ${name} ${odd}`).toBeLessThan(2900)
      }
    }))
  }, 120_000)
  it("find nothing when they fit nothing", async () => {
    for (const name of ["category", "brand", "supplier", "payment", "place", "status", "shop", "q"]) expect((await w.ask("super-admin", `/tables/orders?last=all&${name}=${encodeURIComponent("' or ''='")}`)).json.data.whole, name).toBe(0)
    expect((await w.ask("super-admin", "/tables/products?q=%25")).json.data.whole).toBe(0)
  })
  it("in the path or given twice are refused", async () => {
    for (const p of ["/orders/1%20or%201=1", "/orders/1;select", "/products/1'", "/tables/__proto__", "/tables/constructor", "/download/toString?as=csv", "/products/NaN"]) expect((await w.ask("super-admin", p)).status, p).toBeGreaterThanOrEqual(400)
    for (const p of ["/tables/products?q=a&q=b", "/tables/products?q[x]=1", "/sales?category[]=a", "/sales?channel=till&channel=online"]) expect((await w.ask("super-admin", p)).status, p).toBeLessThan(500)
  })
  it("say nothing of the inside when the server fails", async () => {
    for (const p of ["/tables/products?q=%00", "/orders/99999999999999999999", "/sales?from=0001-01-01&to=0001-01-02"]) { const a = await w.ask("super-admin", p); expect(a.text, p).not.toMatch(/syntax|postgres|select |facts\.|bigint|0x00|\.ts/i) }
  })
})
describe("downloads", () => {
  it("run nothing in a spreadsheet", async () => {
    const odd = ["=1+1", "+1", "-1+1", "@SUM(A1)", "\t=1", "\r=1"], text = csv(odd.map((a) => ({ a })), ["a"]).toString()
    for (const line of text.split("\r\n").slice(1).filter(Boolean)) expect(line.replace(/^\ufeff?"?/, "")[0]).toBe("'")
    const { bytes } = { bytes: await excel(odd.map((a) => ({ a })), ["a"], [["By", "=1+1"]]) }
    expect(JSON.stringify((await readTable("a.xlsx", Buffer.from(bytes))).rows)).toContain("'=1+1")
    expect((await w.ask("marketing", "/download/search-words?as=csv&from=2026-03-01&to=2026-03-30")).text).toMatch(/'=cmd\|lamp/)
  })
  it("keep a harmless name, whatever was asked", async () => {
    for (const q of ["category=%0d%0aset-cookie:x=1", "brand=%22;x", "from=2026-03-01%0d%0ax:y"]) { const a = await w.ask("super-admin", `/download/products?as=csv&${q}`); expect(a.headers.get("set-cookie")).toBeNull(); expect(a.headers.get("content-disposition") ?? "").toMatch(/^(attachment; filename="[\w.-]+")?$/) }
  })
})
it("keeps only addresses of this application in a saved view", async () => {
  for (const address of ["javascript:alert(1)", "//other.example", "/\\other.example", "https://other.example", "/\t/other.example", "/%0a", " /x", "/x y"]) { const a = await w.send("viewer", "/views", { name: "x", address }); if (address !== "/%0a") expect(a.status, address).toBe(400) }
  const mine = await w.send("viewer", "/views", { name: "mine", address: "/products" })
  expect((await w.ask("marketing", "/views")).text).not.toContain("mine")
  await w.ask("marketing", `/views/${mine.json.id}`, { method: "DELETE" })
  expect((await w.ask("viewer", "/views")).text).toContain("mine")
})

/** A zip file by hand, so that it can be a hostile one. */
function zip(parts: Record<string, Buffer | string>) {
  const crcOf = (b: Buffer) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1 } return ~c >>> 0 }
  const local: Buffer[] = [], list: Buffer[] = []; let at = 0
  for (const [name, given] of Object.entries(parts)) {
    const data = Buffer.from(given), packed = deflateRawSync(data), n = Buffer.from(name), h = Buffer.alloc(30), c = Buffer.alloc(46), crc = crcOf(data)
    h.writeUInt32LE(0x04034b50); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(crc, 14); h.writeUInt32LE(packed.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26)
    c.writeUInt32LE(0x02014b50); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc, 16); c.writeUInt32LE(packed.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42)
    local.push(h, n, packed); list.push(c, n); at += 30 + n.length + packed.length
  }
  const dir = Buffer.concat(list), end = Buffer.alloc(22), count = Object.keys(parts).length
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16)
  return Buffer.concat([...local, dir, end])
}
const book = (sheet: string, more: Record<string, string> = {}) => zip({
  "[Content_Types].xml": `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/></Types>`,
  "_rels/.rels": `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  "xl/workbook.xml": `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="a" sheetId="1" r:id="r1"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
  "xl/worksheets/sheet1.xml": sheet, ...more })
const sheetOf = (rows: string, before = "") => `<?xml version="1.0"?>${before}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`
const cell = (at: string, text: string) => `<c r="${at}" t="inlineStr"><is><t>${text}</t></is></c>`
describe("hostile files", () => {
  it("reads an ordinary book made this way", async () => expect((await readTable("a.xlsx", book(sheetOf(`<row r="1">${cell("A1", "number")}</row><row r="2">${cell("A2", "5")}</row>`)))).rows).toMatchObject([{ row: { number: "5" } }]))
  it("follows no entity in a book", async () => {
    const at = book(sheetOf(`<row r="1">${cell("A1", "number")}</row><row r="2">${cell("A2", "&f;")}</row>`, `<!DOCTYPE x [<!ENTITY f SYSTEM "file:///etc/passwd">]>`)), read = await readTable("a.xlsx", at).catch((e: Error) => e)
    expect(read instanceof Error ? read.message : JSON.stringify(read)).not.toMatch(/root:/)
  })
  it("refuses an Excel file that unpacks to too much", async () => {
    const rows = Array.from({ length: 1000 }, (_, i) => `<row r="${i + 2}">${cell(`A${i + 2}`, "5".repeat(60_000))}</row>`).join(""), bomb = book(sheetOf(`<row r="1">${cell("A1", "number")}</row>${rows}`))
    expect(bomb.length).toBeLessThan(400_000)
    await expect(readTable("a.xlsx", bomb)).rejects.toThrow(Trouble)
  }, 60_000)
  it("refuses a small file with far too many columns", async () => {
    const wide = Buffer.from(`${Array.from({ length: 1500 }, (_, i) => `c${i}`).join(",")}\n${"1\n".repeat(1500)}`)
    expect(wide.length).toBeLessThan(15_000)
    await expect(readTable("a.csv", wide)).rejects.toThrow(Trouble)
  }, 60_000)
  it("reads a long cell quickly", () => {
    const began = Date.now(); readValue(fieldsOf("products").categories!, `a${" ".repeat(60_000)}b`, {}); expect(Date.now() - began).toBeLessThan(300)
  }, 60_000)
  it("says in words that a broken file can't be read, or reads it as text", async () => {
    for (const [name, bytes] of [["a.xlsx", Buffer.from("PK\u0003\u0004 no zip")], ["a.csv", Buffer.from([0xff, 0xfe, 0x61])], ["a.csv", Buffer.from([0, 0, 0, 0])], ["a.json", Buffer.from("{")], ["a.json", Buffer.from("[1]")], ["a.csv", Buffer.from('a,b\n"x"y,1')], ["a.csv", Buffer.from([0x6e, 0x0a, 0xc3, 0x28])]] as const) {
      const a = await w.ask("super-admin", `/uploads?source=${files}&name=${name}`, { method: "POST", body: new Uint8Array(bytes) }); expect([201, 400], `${name} ${a.text}`).toContain(a.status)
    }
  })
  it("makes nothing of odd names of columns", async () => {
    const a = await w.ask("super-admin", `/uploads?source=${files}&name=a.csv`, { method: "POST", body: "__proto__,constructor,number,name\nx,y,777,Odd\n" }); expect(a.status).toBe(201)
    expect((await w.send("super-admin", `/uploads/${a.json.id}/check`, { record: "products", columns: { number: "number", name: "toString" } })).status).toBe(400)
    expect((await w.ask("super-admin", `/uploads/${a.json.id}/check`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"record":"products","columns":{"__proto__":"number","number":"number"}}' })).status).toBeLessThan(500)
    expect(({} as Record<string, unknown>).number).toBeUndefined()
  })
  it("takes no path from the name of a file", async () => {
    for (const name of ["../../etc/x.csv", "C:\\x\\y.csv", "a\u0000.csv", "<img src=x onerror=1>.csv", "x\r\ny:z.csv"]) { const a = await w.ask("super-admin", `/uploads?source=${files}&name=${encodeURIComponent(name)}`, { method: "POST", body: "number\n1\n" }); if (name.includes("\0")) expect(a.status).toBe(400); else expect(a.json.name, name).toMatch(/^[\w .()-]+$/) }
    for (const name of ["x.html", "x.svg", "x.csv.exe", ""]) expect((await w.ask("super-admin", `/uploads?source=${files}&name=${name}`, { method: "POST", body: "number\n1\n" })).status).toBe(400)
  })
  it("grows no XML and follows no entity from a feed", async () => {
    const laugh = `<!DOCTYPE l [<!ENTITY a "ha"><!ENTITY b "${"&a;".repeat(1000)}"><!ENTITY c "${"&b;".repeat(1000)}"><!ENTITY f SYSTEM "file:///etc/passwd">]><l><item><number>1</number><name>&c;&f;</name></item><item><number>2</number><name>x</name></item></l>`
    const work = { settings: { address: "https://feed.example/x", element: "item" }, secrets: {}, now: () => new Date(), fetch: async () => new Response(laugh) }, rows: unknown[] = []
    const error = await (async () => { for await (const b of xmlFeed.pull(work, xmlFeed.offers.find((o) => o.name === "products")!, null)) rows.push(...b.rows) })().catch((e: Error) => e)
    expect(JSON.stringify(rows).length).toBeLessThan(2000); expect(`${JSON.stringify(rows)}${error}`).not.toContain("root:")
  })
})
describe("other websites", () => {
  it("can't ask or change anything with a person's browser", async () => {
    for (const site of ["cross-site", "same-site"]) for (const mode of ["cors", "no-cors"]) expect((await w.ask("super-admin", "/people", { headers: { "sec-fetch-site": site, "sec-fetch-mode": mode } })).status, `${site} ${mode}`).toBe(403)
    for (const origin of ["https://other.example", "null", "", `${ORIGIN}.other.example`, ORIGIN.replace("http:", "https:")]) expect((await w.ask("super-admin", "/views", { method: "POST", headers: { origin, "content-type": "application/json" }, body: '{"name":"x","address":"/x"}' })).status, origin).toBe(403)
    for (const type of ["text/plain", "application/x-www-form-urlencoded"]) expect((await w.ask("super-admin", "/views", { method: "POST", headers: { origin: ORIGIN, "content-type": type }, body: '{"name":"x","address":"/x"}' })).status, type).toBe(400)
  })
})
