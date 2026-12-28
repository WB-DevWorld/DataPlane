import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { gzipSync } from "node:zlib"
import { afterAll, beforeAll, expect, it } from "vitest"
import { Runner } from "../src/intake/runner.js"
import { start, type Started } from "./start.js"

let s: Started
beforeAll(async () => { s = await start() }, 60_000)
afterAll(() => s?.stop())
const pack = (files: Record<string, string>) => {
  const folder = mkdtempSync(join(tmpdir(), "package-"))
  for (const [name, text] of Object.entries(files)) { mkdirSync(dirname(join(folder, name)), { recursive: true }); writeFileSync(join(folder, name), text) }
  return execFileSync("tar", ["--format=ustar", "-czf", "-", "-C", folder, "."])
}
const store = (body: Buffer, who: Parameters<Started["ask"]>[0] = "super-admin") => s.ask(who, "/uploads/package", { method: "POST", headers: { "content-type": "application/octet-stream" }, body: new Uint8Array(body) })
const PLAN = { source: "Old till", shop: "main", reading: { currency: "GHS" }, steps: [
  { record: "products", files: "goods", columns: { number: "id", name: "name" } },
  { record: "orders", files: "orders/", columns: { number: "nr", placed_at: "at", status: "state", channel: "where", total: "sum" } },
] }
const GOOD = { "plan.json": JSON.stringify(PLAN), "goods.csv": "id,name\n1,Rope\n", "orders/a.csv": "nr,at,state,where,sum\n1,2026-04-01 10:00:00,completed,pos,5\n", "orders/b.csv": "nr,at,state,where,sum\n2,2026-04-02 10:00:00,completed,pos,6\n", "orders/note.txt": "left alone" }

it("stores every file by the plan, and nothing new the second time", async () => {
  for (const fresh of [1, 0]) {
    const { status, json } = await store(pack(GOOD)); expect(status).toBe(201); expect(json).toMatchObject([{ name: "Old till", files: 3 }])
    while (await s.app.get(Runner).next());
    expect((await s.db.query("select record, state, fresh from intake.runs order by id desc limit 3")).reverse()).toEqual([{ record: "products", state: "done", fresh }, { record: "orders", state: "done", fresh }, { record: "orders", state: "done", fresh }])
  }
  expect((await s.db.query("select count(*)::int as n, sum(total) as total from facts.orders"))[0]).toEqual({ n: 2, total: 11 })
  expect(await s.db.query("select 1 from intake.sources")).toHaveLength(1)
})
it("stores nothing at all of a package with a mistake, and says where it is", async () => {
  const n = async () => (await s.db.query<{ n: number }>("select count(*)::int as n from intake.files"))[0]!.n, was = await n()
  const wrong = (change: object, files: object = {}) => pack({ ...GOOD, "plan.json": JSON.stringify({ ...PLAN, ...change }), ...files })
  for (const [body, words] of [
    [Buffer.from("no package"), /isn't a package/], [gzipSync(Buffer.alloc(2048, 65)), /broken/], [pack({ "goods.csv": "id\n" }), /no plan/], [pack({ ...GOOD, "plan.json": "{" }), /can't be read/],
    [wrong({ shop: "Not A Name" }), /wrong at shop/], [wrong({ steps: [...PLAN.steps, { record: "orders", files: "nowhere/", columns: PLAN.steps[1]!.columns }] }), /no file begins/],
    [wrong({ steps: [{ record: "orders", files: "orders/", columns: { number: "nr" } }] }), /needs a column/], [wrong({ steps: [{ record: "products", files: "goods", columns: { number: "id", constructor: "x" } }] }), /no field/], [wrong({ shop: "other" }), /another source/],
  ] as const) { const { status, text } = await store(body); expect(status, String(words)).toBe(400); expect(text).toMatch(words) }
  expect(await n()).toBe(was)
})
it("takes a whole export whose days stand beside the file, alone or in a package", async () => {
  const reading = { property: "example.com", span: "period", first_day: "2026-01-01", last_day: "2026-03-31" }, columns = { word: "q", clicks: "c", impressions: "i", position: "p" }
  const { status } = await store(pack({ "plan.json": JSON.stringify({ source: "Old search", shop: "main", steps: [{ record: "search_words", files: "words", columns, reading }] }), "words.csv": "q,c,i,p\nrope,1,2,3\n" })); expect(status).toBe(201)
  while (await s.app.get(Runner).next());
  expect(await s.db.query("select state, fresh from intake.runs order by id desc limit 1")).toEqual([{ state: "done", fresh: 1 }])
  const [source] = await s.db.query<{ id: number }>("select id from intake.sources where name = 'Old search'"), more = { method: "POST", headers: { "content-type": "application/octet-stream" }, body: "q,c,i,p\nnail,1,2,3\n" }
  const { json: { id } } = await s.ask("super-admin", `/uploads?source=${source!.id}&name=w.csv`, more), look = (r: object) => s.ask("super-admin", `/uploads/${id}/check`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ record: "search_words", columns, reading: r }) })
  expect((await look(reading)).json).toMatchObject({ good: 1, refused: 0 }); expect((await look({ ...reading, first_day: undefined })).status).toBe(400)
})
it("is only for people who look after sources", async () => { for (const who of ["viewer", "marketing", "owner"] as const) expect((await store(pack(GOOD), who)).status).toBe(403) })
