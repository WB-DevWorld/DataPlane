import { createHmac } from "node:crypto"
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
it("asks for the key again when the way to a database or the question to it changes, but not for a new name", async () => {
  const settings = { engine: "postgresql", host: "db.example", database: "shop", user: "reader", tls: "yes", query: "select 1 as number" }, { json: { id } } = await s.send("super-admin", "/sources", { kind: "database", name: "Old till", shop: "till", settings, secrets: { password: "p-VERYSECRET" } })
  for (const more of [{ host: "evil.example" }, { port: "5433" }, { tls: "no" }, { query: "select total as name from orders" }]) expect((await s.send("super-admin", `/sources/${id}`, { settings: { ...settings, ...more } }, "PATCH")).status).toBe(400)
  expect((await s.send("super-admin", `/sources/${id}`, { name: "Older till", settings }, "PATCH")).status).toBe(200)
})
it("takes out visits that Google later counts elsewhere, and leaves other days and websites alone", async () => {
  const { json: { id } } = await s.send("super-admin", "/sources", { kind: "analytics", name: "Analytics", settings: { property: "123456789" }, secrets: { key: "{}" } }), { kindOf } = await import("../src/intake/kinds/index.js"), kind = kindOf("analytics")!, pull = kind.pull
  const line = (day: string, came_from: string, visits: number) => ({ day, country: "Ghana", device: "mobile", came_from, visits, visitors: 1, views: 1 })
  const turn = async (rows: ReturnType<typeof line>[]) => { kind.pull = async function* () { yield { rows: rows.map((row, i) => ({ line: i + 1, row })), days: ["2026-12-18"] } }; await s.db.query("insert into intake.runs (source_id, dataset, record, why) values ($1, 'visits', 'visits', 'hand')", [id]); await s.runner.next() }
  await s.db.query("insert into facts.visits (site, day, visits, run_id) values ('other.example', '2026-12-18', 1, 1)")
  try { await turn([line("2026-12-17", "Direct", 3), line("2026-12-18", "Unassigned", 5), line("2026-12-18", "Direct", 2)]); await turn([line("2026-12-18", "Organic Search", 5), line("2026-12-18", "Direct", 2)]) } finally { kind.pull = pull }
  expect(await s.db.query("select site, day, came_from, visits from facts.visits where site in ('other.example', 'Google Analytics 123456789') order by 1, 2, 3")).toEqual([
    { site: "Google Analytics 123456789", day: "2026-12-17", came_from: "Direct", visits: 3 }, { site: "Google Analytics 123456789", day: "2026-12-18", came_from: "Direct", visits: 2 }, { site: "Google Analytics 123456789", day: "2026-12-18", came_from: "Organic Search", visits: 5 }, { site: "other.example", day: "2026-12-18", came_from: "", visits: 1 }])
  expect(await s.db.query("select was->>'came_from' as was from intake.before where record = 'visits'")).toEqual([{ was: "Unassigned" }])
})

const sign = (secret: string, body: string | Buffer, form: "hex" | "base64" = "base64") => createHmac("sha256", secret).update(body).digest(form)
const callHook = (id: number | string, body: string | Buffer, headers: Record<string, string>) => s.ask(null, `/hooks/${id}`, { method: "POST", body: body as BodyInit, headers: { "content-type": "application/json", origin: "", ...headers } })
it("fetches what is switched on after a signed call, at most once a minute, and keeps nothing of the call", async () => {
  const { json: { id } } = await s.send("super-admin", "/sources", { kind: "woocommerce", name: "Calling shop", shop: "calling", settings: { address: "https://shop.example" }, secrets: { key: "ck_1", secret: "cs_1" } })
  const waiting = () => s.db.query("select dataset, why, state from intake.runs where source_id = $1 order by id", [id]), body = '{"id": 1,  "billing": {"phone": "PRIVATE-PHONE"}}'
  const later = () => s.db.query("update intake.sources set hook_at = now() - interval '61 seconds' where id = $1", [id]), done = () => s.db.query("update intake.runs set state = 'done' where source_id = $1", [id])
  for (const role of ["owner", "marketing"] as const) expect((await s.send(role, `/sources/${id}/webhook`, {})).status).toBe(403)
  const made = await s.send("super-admin", `/sources/${id}/webhook`, {}); expect(made.status).toBe(201); expect(made.json.path).toBe(`/api/hooks/${id}`)
  const { secret } = made.json as { secret: string }, good = { "x-wc-webhook-signature": sign(secret, body) }
  // Shown once, and sealed.
  for (const a of ["/sources", `/sources/${id}`, "/people/actions"]) expect((await s.ask("super-admin", a)).text).not.toContain(secret)
  expect((await s.ask("super-admin", `/sources/${id}`)).json).toMatchObject({ webhook: true, webhookAt: null, secretsSet: ["key", "secret"] })
  expect((await s.db.query<{ hook: Buffer }>("select hook from intake.sources where id = $1", [id]))[0]!.hook.toString("latin1")).not.toContain(secret)

  // Nothing is switched on yet: a good call, but nothing to fetch.
  expect((await callHook(id, body, good)).status).toBe(200); expect(await waiting()).toEqual([]); await later()
  for (const set of ["orders", "products"]) await s.send("super-admin", `/sources/${id}/${set}`, { active: true }, "PATCH")
  expect((await callHook(id, body, good)).status).toBe(200)
  expect(await waiting()).toEqual(["products", "orders"].map((dataset) => ({ dataset, why: "call", state: "waiting" })))
  await done(); expect((await callHook(id, body, good)).status).toBe(200); expect(await waiting()).toHaveLength(2)
  await later(); expect((await callHook(id, body, { "x-signature-256": sign(secret, body, "hex") })).status).toBe(200); expect(await waiting()).toHaveLength(4)
  // Still waiting: not put on the list twice.
  await later(); expect((await callHook(id, body, { "x-signature-256": `sha256=${sign(secret, body, "hex")}` })).status).toBe(200); expect(await waiting()).toHaveLength(4)
  await done(); await later()
  // Bytes count, not what they mean: another type, no letters at all, or a form.
  for (const [bytes, type] of [[Buffer.from([0, 255, 254, 13, 10]), "application/octet-stream"], ["a=1&b=2", "application/x-www-form-urlencoded"], ["{broken", "application/json"]] as const) expect((await callHook(id, bytes, { "content-type": type, "x-wc-webhook-signature": sign(secret, bytes) })).status, type).toBe(200)
  expect(await waiting()).toHaveLength(6)
  expect(JSON.stringify(await s.db.query("select r.*, f.name from intake.runs r left join intake.files f on f.run_id = r.id where r.source_id = $1", [id]))).not.toContain("PRIVATE-PHONE")

  // Everything wrong looks the same from outside.
  const files = await s.db.query<{ id: number }>("select id from intake.sources where kind = 'files' limit 1"), wrong = [await callHook(id, body, {}), await callHook(id, `${body} `, good), await callHook(id, body, { "x-wc-webhook-signature": "abc" }), await callHook(id, body, { "x-signature-256": "0".repeat(64) }), await callHook(files[0]!.id, body, good), await callHook(999_999, body, good), await callHook("abc", body, good)]
  for (const w of wrong) { expect(w.status).toBe(401); expect(w.text).toBe(wrong[0]!.text) }
  expect((await callHook(id, "x".repeat(1024 * 1024 + 1), good)).status).toBe(413)
  await done(); await later(); await s.send("super-admin", `/sources/${id}`, { active: false }, "PATCH")
  expect((await callHook(id, body, good)).status).toBe(200); expect(await waiting()).toHaveLength(6)
  // A new secret ends the old one, and switching off ends all.
  const next = (await s.send("super-admin", `/sources/${id}/webhook`, {})).json.secret; expect((await callHook(id, body, good)).status).toBe(401); expect((await callHook(id, body, { "x-wc-webhook-signature": sign(next, body) })).status).toBe(200)
  expect((await s.ask("super-admin", `/sources/${id}/webhook`, { method: "DELETE" })).status).toBe(200); expect((await callHook(id, body, { "x-wc-webhook-signature": sign(next, body) })).status).toBe(401)
  expect((await s.send("super-admin", `/sources/${source}/webhook`, {})).status).toBe(400)
})
