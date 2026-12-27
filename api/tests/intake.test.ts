import { afterAll, beforeAll, expect, it } from "vitest"
import { check } from "../src/intake/records.js"
import { isInner, network } from "../src/intake/network.js"
import { fill, start, type Started } from "./start.js"

let s: Started, source: number
beforeAll(async () => { s = await start(); source = await fill(s) }, 60_000)
afterAll(() => s?.stop())
const ORDERS = "number,placed_at,status,channel,total\n"
const sum = async () => (await s.db.query<{ n: number; total: number }>("select count(*)::int as n, sum(total) as total from facts.orders"))[0]!

it("adds nothing when the same rows come again, and says that the file was here before", async () => {
  const text = `${ORDERS}200,2026-04-01 10:00:00,completed,pos,7\n201,2026-04-02 10:00:00,completed,pos,8\n`
  expect((await s.upload(source, "april.csv", text, "orders")).run).toMatchObject({ state: "done", fresh: 2 })
  const was = await sum(), again = await s.upload(source, "april again.csv", text, "orders")
  expect(again.up.json.before).toMatchObject({ name: "april.csv" })
  expect(again.run).toMatchObject({ state: "done", received: 2, fresh: 0, changed: 0, same: 2 }); expect(await sum()).toEqual(was)
})
it("keeps how a record was before it changed, and leaves alone what the file doesn't speak of", async () => {
  const { run } = await s.upload(source, "prices.csv", "number,name,price\n2,Rope,12\n", "products")
  expect(run).toMatchObject({ changed: 1 })
  expect((await s.db.query("select price, brand, kind, state, (select count(*)::int from facts.product_categories where product_id = p.id) as categories from facts.products p where number = '2'"))[0]).toEqual({ price: 12, brand: "Strong", kind: "simple", state: "publish", categories: 2 })
  expect((await s.db.query<{ was: { price: number } }>("select was from intake.before where run_id = $1", [run!.id]))[0]!.was.price).toBe(10)
})
it("refuses wrong rows one by one with a reason, and keeps the good ones", async () => {
  const { run, look } = await s.upload(source, "mixed.csv", `${ORDERS}300,2026-04-05 10:00:00,completed,pos,1\n301,not a day,completed,pos,1\n302,2026-04-05 10:00:00,completed,fax,1\n303,2026-04-05 10:00:00,completed,pos,abc\n`, "orders")
  expect(look!.json).toMatchObject({ good: 1, refused: 3 }); expect(run).toMatchObject({ state: "partly", fresh: 1, refused: 3 })
  expect((await s.ask("super-admin", `/sources/runs/${run!.id}/refused`)).json.map((r: { line: number; reason: string }) => r.reason)).toEqual(["placed_at is no date", "channel is neither till nor online", "total is no number"])
  expect((await s.ask("owner", `/sources/runs/${run!.id}/refused`)).status).toBe(403)
})
it("doesn't guess what 03/04 means, nor take an old number for a new sale, nor store a phone number", async () => {
  expect((await s.upload(source, "a.csv", `${ORDERS}400,03/04/2026 10:00,completed,pos,1\n`, "orders")).run).toMatchObject({ state: "failed", refused: 1 })
  expect((await s.upload(source, "a.csv", `${ORDERS}400,03/04/2026 10:00,completed,pos,1\n`, "orders", { dates: "day first" })).run).toMatchObject({ state: "done" })
  expect((await s.db.query("select day from facts.orders where number = '400'"))[0]).toEqual({ day: "2026-04-03" })
  expect((await s.upload(source, "b.csv", `${ORDERS}100,2026-05-01 10:00:00,completed,pos,5\n`, "orders")).run).toMatchObject({ state: "failed" })
  expect((await s.upload(source, "c.csv", "number,placed_at,status,channel,total,buyer\n401,2026-04-03,completed,pos,1,+233241234567\n", "orders")).run).toMatchObject({ refused: 1 })
})
it("knows a comma inside a category's name, as WooCommerce writes it", () => {
  expect(check("products", [{ line: 1, row: { number: "1", name: "x", categories: "Tools, Care\\, Parts & More, Home > Lights" } }], { currency: "GHS", counted: [] }).clean[0]!.row.categories).toEqual(["Tools", "Care, Parts & More", "Home > Lights"])
})
it("refuses files that are none", async () => {
  for (const [name, content] of [["x.exe", "MZ"], ["empty.csv", ""], ["x.xlsx", "no zip"], ["x.json", "{"]] as const) expect((await s.upload(source, name, content)).up.status, name).toBe(400)
  expect((await s.ask("marketing", `/uploads?source=${source}&name=a.csv`, { method: "POST", body: "a,b\n1,2" })).status).toBe(403)
})
it("shows no key again, keeps it sealed, and asks for it when the address changes", async () => {
  const settings = { address: "https://shop.example" }, made = await s.send("super-admin", "/sources", { kind: "woocommerce", name: "Web shop", shop: "web", settings, secrets: { key: "ck_VERYSECRET", secret: "cs_VERYSECRET" } })
  expect(made.status, made.text).toBe(201)
  const { id } = made.json, everywhere = await Promise.all(["/sources", `/sources/${id}`, "/people/actions", "/sources/runs"].map((a) => s.ask("super-admin", a)))
  for (const a of everywhere) { expect(a.status).toBe(200); expect(a.text).not.toContain("VERYSECRET") }
  expect(everywhere[1]!.json.secretsSet.sort()).toEqual(["key", "secret"])
  expect((await s.db.query<{ secret: Buffer }>("select secret from intake.sources where id = $1", [id]))[0]!.secret.toString("latin1")).not.toContain("VERYSECRET")
  expect((await s.send("super-admin", `/sources/${id}`, { settings: { address: "https://evil.example" } }, "PATCH")).status).toBe(400)
})
it("reaches no address inside our own network", async () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.1.1", "::1", "::ffff:10.0.0.1", "fd00::1"]) expect(isInner(ip), ip).toBe(true)
  expect(isInner("8.8.8.8")).toBe(false)
  const go = network(async () => new Response("inside"))
  for (const a of ["http://shop.example/", "https://127.0.0.1/", "https://[::1]/", "https://169.254.169.254/latest", "https://localhost/", "file:///etc/passwd", "https://u:p@shop.example/"]) await expect(go(a), a).rejects.toThrow()
})
