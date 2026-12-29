import readSheets, { readSheet } from "read-excel-file/node"
import writeExcel from "write-excel-file/node"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { csvOf, lines } from "../../src/workbench/export.js"
import { coming, headingRow, isNumber } from "../../src/workbench/sheets.js"
import { ORIGIN } from "../start.js"
import { stock, type World, world } from "../safety/world.js"

let w: World, me: string, n = 0
beforeAll(async () => { w = await world(); await stock(w); me = await w.person("super-admin") }, 60_000)
afterAll(() => w?.stop())
const post = (path: string, body: unknown = {}, method = "POST") => w.sendAs(me, `/workbench${path}`, body, method), get = async (path: string) => (await w.as(me, `/workbench${path}`)).json
const file = (name: string, body: string | Buffer) => w.as(me, `/workbench/files?name=${encodeURIComponent(name)}`, { method: "POST", body: typeof body === "string" ? body : new Uint8Array(body), headers: { origin: ORIGIN } })
const next = () => `save-number-${++n}`
/** A list of tools, typed as a file. */
async function tools(name = "Tools") {
  const f = await file("tools.csv", "Code,Name,Price\n001,Drill,10\n002,Saw,20\n003,Grinder,30\n004,Hammer,40\n"), { json } = await post(`/files/${f.json.id}/bring`, { into: { name }, sheets: [{ sheet: 0, heading: 0 }] })
  return get(`/lists/${json.id}`)
}
const change = async (l: { id: number; revision: number }, c: object) => { const a = await post(`/lists/${l.id}/save`, { save: next(), revision: l.revision, ...c }); if (a.status === 201) l.revision = a.json.revision; return a }

it("saves large changes one at a time, and small ones always", async () => {
  const [one, two] = [await tools("One"), await tools("Two")], [a, b] = one.ids, large = { fresh: Array.from({ length: 80 }, (_, i) => ({ id: two.next + i, source: null, cells: { c2: "x".repeat(30_000) } })), order: { at: 4, gone: 0, put: Array.from({ length: 80 }, (_, i) => two.next + i) } }
  // A large change that is still on its way.
  let end!: () => void; const body = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new TextEncoder().encode(`{"save":"${next()}","revision":${one.revision},${" ".repeat(2_100_000)}`)); end = () => { c.enqueue(new TextEncoder().encode(`"cells":[[${b},{"c2":"Late"}]]}`)); c.close() } } })
  const first = w.as(me, `/workbench/lists/${one.id}/save`, { method: "POST", body, duplex: "half", headers: { origin: ORIGIN, "content-type": "application/json" } } as RequestInit); await new Promise((r) => setTimeout(r, 300))
  expect((await change(two, large)).status).toBe(429); expect((await change(two, { cells: [[a, { c2: "Small" }]] })).status).toBe(201)
  end(); expect((await first).status).toBe(201); expect((await change(two, large)).status).toBe(201); expect((await get(`/lists/${two.id}`)).ids).toHaveLength(84)
})

describe("files", () => {
  it("joins several worksheets into one list, column by column of the same name, and says where each row came from", async () => {
    const book = await writeExcel([{ data: [["Stock of March"], ["Code", "Name", "Price"], ["A1", "Drill", 10.5], ["A2", "Saw", 20]] as never, sheet: "First" }, { data: [["name", "CODE", "Colour"], ["Hammer", "A3", "Red"], [null, null, null], ["Drill", "A1", null]] as never, sheet: "Second" }]).toBuffer(), f = await file("two.xlsx", book)
    expect(f.json.sheets.map((s: Record<string, unknown>) => [s.name, s.heading, s.rows])).toEqual([["First", 1, 4], ["Second", 0, 4]])
    const { json } = await post(`/files/${f.json.id}/bring`, { into: { name: "All" }, sheets: [{ sheet: 0, heading: 1 }, { sheet: 1, heading: 0 }], mark: true }), l = await get(`/lists/${json.id}`)
    expect(l.columns.map((c: { name: string }) => c.name)).toEqual(["Code", "Name", "Price", "Worksheet", "Colour"])
    expect(l.cells).toEqual([["A1", "Drill", 10.5, "First", null], ["A2", "Saw", 20, "First", null], ["A3", "Hammer", null, "Second", "Red"], ["A1", "Drill", null, "Second", null]])
    expect(l.sources.map((s: Record<string, unknown>) => [s.kind, s.name, s.about, s.rows])).toEqual([["file", "two.xlsx", "worksheet First", 2], ["file", "two.xlsx", "worksheet Second", 2]]); expect(l.from).toEqual([1, 1, 2, 2])
    const g = await file("two.xlsx", book), apart = await post(`/files/${g.json.id}/bring`, { into: { name: "Apart" }, sheets: [{ sheet: 0, heading: 1, columns: [1] }, { sheet: 1, heading: null }], apart: true })
    expect(apart.json).toMatchObject({ lists: 2, name: "Apart: First", added: 5 })
  })
  it("keeps codes and amounts as they were written", () => {
    expect(["0012", "1.50", "12345678901234", "1e5", "-0", "+5", "", "1,000"].filter(isNumber)).toEqual([]); expect(["0", "-5", "1.5", "12345678901"].every(isNumber)).toBe(true)
    const c = coming({ name: "x", rows: [["code", "count", "price", "mixed", null], ["001", "1", "1.50", "1"], ["002", "", "2.00", "x"]] }, { heading: 0 }, 1)
    expect(c.heads.map((h) => Boolean(h.number))).toEqual([false, true, true, false]); expect(c.rows).toEqual([["001", 1, 1.5, "1"], ["002", null, 2, "x"]])
    expect(headingRow([["Title"], [], ["a", "b", "c"], ["1", "2", "3"]])).toBe(2)
  })
  it("refuses what is no table, in words", async () => {
    for (const [name, body] of [["a.exe", "x"], ["a.xlsx", "PK\u0003\u0004 no"], ["a.csv", '"a"b,c'], ["a.json", "{"]] as const) { const a = await file(name, body); expect(a.status, name).toBe(400); expect(a.json.error).toMatch(/[a-z]\.?$/i) }
  })
})

describe("changes", () => {
  it("edit, add, take out, move and undo", async () => {
    const l = await tools(), [a, b, c, d] = l.ids
    expect((await change(l, { cells: [[a, { c2: "Cordless drill", c3: null }]], fresh: [{ id: l.next, source: null, cells: { c2: "New" } }], order: { at: 1, gone: 3, put: [d, l.next, b] } })).status).toBe(201)
    let now = await get(`/lists/${l.id}`)
    expect(now.cells).toEqual([["001", "Cordless drill", null], ["004", "Hammer", 40], [null, "New", null], ["002", "Saw", 20]]); expect(now.from).toEqual([1, 1, null, 1])
    // Opened anew, so the row that was taken out is gone for good and can't come back by its number.
    expect((await change(l, { order: { at: 0, gone: 0, put: [c] } })).status).toBe(409)
    // Without opening, it can: that is how undoing works.
    await change(l, { order: { at: 0, gone: 1, put: [] } }); expect((await change(l, { order: { at: 0, gone: 0, put: [a] } })).status).toBe(201)
    now = await get(`/lists/${l.id}`); expect(now.ids).toEqual([a, d, 5, b])
    await change(l, { columns: [{ id: "c3", name: "Price", number: true }, { id: "c9", name: "Group" }, { id: "c2", name: "Name", width: 300 }], groups: ["c9", "c1"], cells: [[a, { c9: "Drills" }]] })
    now = await get(`/lists/${l.id}`); expect([now.columns.map((x: { id: string }) => x.id), now.groups, now.cells[0]]).toEqual([["c3", "c9", "c2"], ["c9"], [null, "Drills", "Cordless drill"]])
  })
  it("bring nothing back in a new column of what stood in one that was taken out", async () => {
    const l = await tools(); expect((await get(`/lists/${l.id}`)).nextColumn).toBe(4)
    await change(l, { columns: [...l.columns, { id: "c4", name: "Secret" }], cells: [[l.ids[0], { c4: "x" }]] }); await change(l, { columns: l.columns }); const { json: to } = await post(`/lists/${l.id}/send`, { rows: [l.ids[0]], into: { name: "x" } })
    expect((await get(`/lists/${l.id}`)).nextColumn).toBe(5); expect(JSON.stringify(await get(`/lists/${to.id}`))).not.toContain('"x"]')
  })
  it("count once when sent twice, and never over a newer change", async () => {
    const l = await tools(), save = next(), body = { save, revision: l.revision, order: { at: 0, gone: 1, put: [] } }
    const [one, two] = [await post(`/lists/${l.id}/save`, body), await post(`/lists/${l.id}/save`, body)]
    expect([one.status, two.status, two.json.revision]).toEqual([201, 201, one.json.revision]); expect((await get(`/lists/${l.id}`)).ids).toHaveLength(3)
    const late = await post(`/lists/${l.id}/save`, { ...body, save: next() }); expect(late.status).toBe(409); expect(late.json.error).toContain("another window")
  })
  it("refuse what doesn't fit, all or nothing", async () => {
    const l = await tools(), [a, b] = l.ids
    for (const c of [{ order: { at: 9, gone: 0, put: [] } }, { order: { at: 0, gone: 0, put: [a] } }, { order: { at: 0, gone: 0, put: [99] } }, { cells: [[99, { c1: "x" }]] }, { cells: [[a, { name: "x" }]] }, { cells: [[a, { c1: { x: 1 } }]] }, { cells: [[a, { c1: "x" }]], order: { at: 0, gone: 1, put: [b] } }, { fresh: [{ id: a, source: null, cells: {} }] }, { fresh: [{ id: 50, source: 7, cells: {} }] }, { columns: [{ id: "c1", name: "" }] }, { columns: [{ id: "c1", name: "a" }, { id: "c1", name: "b" }] }, { columns: [{ id: "x", name: "a" }] }, { groups: ["c1", "c1"] }, { revision: "1" }, { save: "x" }]) { const r = await post(`/lists/${l.id}/save`, { save: next(), revision: l.revision, ...c }); expect([400, 409], `${JSON.stringify(c)} ${r.text}`).toContain(r.status) }
    expect((await w.as(me, `/workbench/lists/${l.id}/save`, { method: "POST", body: "{", headers: { origin: ORIGIN } })).status).toBe(400)
    expect(await get(`/lists/${l.id}`)).toMatchObject({ cells: l.cells, revision: l.revision })
  })
  it("take a text with a character that PostgreSQL can't hold", async () => { const l = await tools(); expect((await change(l, { cells: [[l.ids[0], { c2: "a\0b" }]] })).status).toBe(201); expect((await get(`/lists/${l.id}`)).cells[0][1]).toBe("ab") })
})

describe("lists", () => {
  it("bring in chosen columns and records of the platform, with their source", async () => {
    const look = (await post("/offers/products/look", { columns: ["name", "price", "stock"], query: { category: "Category1" } })).json
    expect(look.whole).toBe(3); expect(look.columns.map((c: { name: string }) => c.name)).toEqual(["Product", "Price", "Stock"])
    const { json } = await post("/bring", { offer: "products", columns: ["price", "name"], query: { category: "Category1" }, only: [look.rows[0].key, look.rows[2].key], into: { name: "Two" } }), l = await get(`/lists/${json.id}`)
    expect(l.cells).toEqual([look.rows[0], look.rows[2]].map((r) => [r.cells[1], r.cells[0]])); expect(l.columns[0]).toMatchObject({ name: "Price", number: true }); expect(l.sources[0]).toMatchObject({ kind: "platform", name: "Products", rows: 2 }); expect(l.sources[0].about).toContain("category Category1")
    for (const o of await get("/offers")) { const a = await post(`/offers/${o.id}/look`, { query: { last: "all", ...(o.products ? { category: "Category1" } : {}), q: "a" } }); expect(a.status, `${o.id} ${a.text}`).toBe(201) }
    expect((await post("/bring", { offer: "constructor", into: { name: "x" } })).status).toBe(404); expect((await post("/bring", { offer: "products", columns: ["name; drop table x"], into: { name: "x" } })).status).toBe(403)
  })
  it("send rows to another list, new or there already, and leave the first as it was", async () => {
    const l = await tools(), { json: to } = await post(`/lists/${l.id}/send`, { rows: [l.ids[3], l.ids[1]], into: { name: "Some" } })
    let some = await get(`/lists/${to.id}`); expect(some.cells.map((r: string[]) => r[1])).toEqual(["Saw", "Hammer"]); expect(some.sources).toEqual([{ ...l.sources[0], rows: 2 }])
    await post(`/lists/${l.id}/send`, { rows: [l.ids[0]], into: { list: to.id } })
    some = await get(`/lists/${to.id}`); expect(some.cells).toHaveLength(3); expect(some.columns).toHaveLength(3); expect(some.sources).toMatchObject([{ rows: 3 }])
    expect(await get(`/lists/${l.id}`)).toMatchObject({ cells: l.cells, revision: l.revision }); expect((await post(`/lists/${l.id}/send`, { rows: [1], into: { list: l.id } })).status).toBe(400)
  })
  it("are named, copied, deleted, brought back and deleted for good", async () => {
    const l = await tools("One"), { json: { id } } = await post(`/lists/${l.id}/copy`, { name: "Two" })
    await post(`/lists/${id}/name`, { name: "Three" }); await change(await get(`/lists/${id}`), { order: { at: 0, gone: 4, put: [] } })
    expect((await get(`/lists/${l.id}`)).cells).toEqual(l.cells)
    const of = async () => (await get("/lists")).lists.find((x: { id: number }) => x.id === id)
    expect(await of()).toMatchObject({ name: "Three", rows: 0, columns: 3, deleted_at: null })
    await post(`/lists/${id}`, {}, "DELETE"); expect((await of()).deleted_at).not.toBeNull(); expect((await w.as(me, `/workbench/lists/${id}`)).status).toBe(404)
    await post(`/lists/${id}/back`); expect((await of()).deleted_at).toBeNull()
    await post(`/lists/${id}`, {}, "DELETE"); await post(`/lists/${id}`, {}, "DELETE"); expect(await of()).toBeUndefined()
  })
  it("go back to an earlier version, and from there forward again", async () => {
    const l = await tools(), at = `/lists/${l.id}`
    await change(l, { cells: [[l.ids[0], { c2: "Other" }]], order: { at: 1, gone: 3, put: [] } }); await post(`${at}/versions`, { name: "One left" }); await change(l, { order: { at: 0, gone: 1, put: [] } })
    let v = await get(`${at}/versions`); expect(v.map((x: Record<string, unknown>) => [x.kind, x.name, x.count])).toEqual([["named", "One left", 1], ["first", null, 4]])
    await post(`${at}/versions/${v[1].id}/restore`); expect(await get(at)).toMatchObject({ cells: l.cells, ids: l.ids })
    v = await get(`${at}/versions`); expect(v[0]).toMatchObject({ kind: "auto", count: 0 })
    await post(`${at}/versions/${v[1].id}/restore`); expect((await get(at)).cells).toEqual([["001", "Other", 10]])
    // The first one can't be removed.
    await post(`${at}/versions/${v[2].id}`, {}, "DELETE"); await post(`${at}/versions/${v[1].id}`, {}, "DELETE"); expect((await get(`${at}/versions`)).map((x: { kind: string }) => x.kind)).not.toContain("named"); expect((await get(`${at}/versions`)).at(-1).kind).toBe("first")
  })
  it("keep a version by themselves before a change, half an hour after the last one", async () => {
    const l = await tools(); await change(l, { cells: [[l.ids[0], { c2: "a" }]] }); await w.db.query("update bench.versions set at = now() - interval '31 minutes' where list_id = $1", [l.id])
    await change(l, { order: { at: 0, gone: 4, put: [] } }); expect((await get(`/lists/${l.id}/versions`))[0]).toMatchObject({ kind: "auto", count: 4 })
  })
})

describe("exports", () => {
  it("are the list as it stands: columns, order, edits and chosen rows", async () => {
    const l = await tools("Tools: the best/of [all]"), [a, b, c, d] = l.ids
    await change(l, { columns: [{ id: "c2", name: "Tool" }, { id: "c1", name: "Code" }, { id: "c3", name: "Price", number: true }], order: { at: 0, gone: 4, put: [d, a, b, c] }, cells: [[a, { c2: "=1+1", c1: "-10°C" }], [b, { c1: "+233 24 000" }]] })
    const csv = (await post(`/lists/${l.id}/export`, { as: "csv" })).text
    expect(csv).toBe("\ufeffTool,Code,Price\r\nHammer,004,40\r\n'=1+1,'-10°C,10\r\nSaw,+233 24 000,20\r\nGrinder,003,30\r\n")
    const x = await post(`/lists/${l.id}/export`, { as: "xlsx", rows: [a, d], sources: true }); expect(x.headers.get("content-disposition")).toBe('attachment; filename="Tools the bestof all.xlsx"')
    const [book, ...rest] = await readSheets(x.bytes); expect(rest).toEqual([]); expect(book!.sheet).toBe("Tools the best of all")
    expect(book!.data).toEqual([["Tool", "Code", "Price", "Came from"], ["Hammer", "004", 40, "tools.csv"], ["=1+1", "-10°C", 10, "tools.csv"]])
  })
  it("can carry the headings of the groups", async () => {
    const heads = [{ name: "Name" }, { name: "Kind" }, { name: "Power" }], rows = [["a", "Drills", "Cord"], ["b", "drills", "Cord"], ["c", "Drills", "Battery"], ["d", "Saws", "Battery"], ["e", null, null]]
    expect(lines({ heads, rows }, [1, 2]).map((l) => ("cells" in l ? l.cells[0] : `${l.level} ${l.heading} ${l.count}`))).toEqual(["0 Drills 3", "1 Cord 2", "a", "b", "1 Battery 1", "c", "0 Saws 1", "1 Battery 1", "d", "0 No Kind 1", "1 No Power 1", "e"])
    expect(csvOf({ heads, rows: rows.slice(0, 1) }, [1]).toString()).toContain("Drills,,\r\na,Drills,Cord")
    const l = await tools(); await change(l, { groups: ["c2"] }); expect((await readSheet((await post(`/lists/${l.id}/export`, { as: "xlsx", headings: true })).bytes)).map((r) => r[0])).toEqual(["Code", "Drill (1)", "001", "Saw (1)", "002", "Grinder (1)", "003", "Hammer (1)", "004"])
  })
})

it("stays quick with a large list", async () => {
  const rows = Array.from({ length: 50_000 }, (_, i) => `${i},Product number ${i},Group ${i % 40},A longer text about this product ${i},${i % 100},x,y,z`), f = await file("large.csv", `Code,Name,Group,About,Price,A,B,C\n${rows.join("\n")}\n`), took: Record<string, number> = {}
  const timed = async <T>(what: string, work: Promise<T>) => { const t = Date.now(), r = await work; took[what] = Date.now() - t; return r }
  const { json } = await timed("bring", post(`/files/${f.json.id}/bring`, { into: { name: "Large" }, sheets: [{ sheet: 0, heading: 0 }] })), l = await timed("open", get(`/lists/${json.id}`))
  expect(l.ids).toHaveLength(50_000)
  await timed("one cell", change(l, { cells: [[l.ids[0], { c2: "x" }]] })); await timed("whole order", change(l, { order: { at: 0, gone: 50_000, put: l.ids.toReversed() } })); await timed("a column", change(l, { cells: l.ids.map((i: number) => [i, { c3: "y" }]) }))
  await timed("csv", post(`/lists/${l.id}/export`, { as: "csv" })); await timed("xlsx", post(`/lists/${l.id}/export`, { as: "xlsx" }))
  expect(took["one cell"]).toBeLessThan(1500); for (const [what, ms] of Object.entries(took)) expect(ms, what).toBeLessThan(20_000)
}, 120_000)
