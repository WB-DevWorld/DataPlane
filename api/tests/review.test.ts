import { afterAll, beforeAll, expect, it } from "vitest"
import { rightsOf } from "../src/access/rights.js"
import { look, LookShape } from "../src/insight/look.js"
import { products } from "../src/insight/products.js"
import { network } from "../src/intake/network.js"
import { type Started, fill, start } from "./start.js"
import { dropRefunds } from "../src/intake/store.js"

// What a second look at the code found. Each stays found.
let s: Started, files = 0
const MARCH = "from=2026-03-01&to=2026-03-31"
beforeAll(async () => { s = await start(); await fill(s); files = (await s.db.query<{ id: number }>("select id from intake.sources where name = 'Test shop'"))[0]!.id }, 60_000)
afterAll(() => s.stop())
const idOf = async (number: string) => (await s.db.query<{ id: number }>("select id from facts.products where number = $1", [number]))[0]!.id

it("shows the ranking's sales side only to people who see both channels", async () => {
  for (const role of ["online-manager", "store-manager"] as const) for (const a of ["/tables/ranking", "/download/ranking?as=csv", `/products/${await idOf("2")}`, "/tables/products"]) {
    const { status, text } = await s.ask(role, `${a}${a.includes("?") ? "&" : "?"}${MARCH}`)
    expect(status, a).toBe(200); expect(text, a).not.toMatch(/SECRET-SALES|"(sales_score|shop_action)":[^n]/)
  }
  expect((await s.ask("online-manager", `/tables/products?${MARCH}&sort=place`)).status).toBe(403)
  expect((await s.ask("management", `/tables/ranking?${MARCH}`)).json.data?.rows[0] ?? (await s.ask("management", `/tables/ranking?${MARCH}`)).json.rows[0]).toHaveProperty("why_sales")
  const reach = { sales: "money", channels: ["online"], costs: false, ranking: false, measures: [] } as const
  await expect(s.db.read(reach, (tx) => tx.query("select why_sales from facts.ranked"))).rejects.toThrow(/permission denied/)
  expect(await s.db.read(reach, (tx) => tx.query("select * from facts.ranked_money"))).toEqual([])
})
it("reads no upload before it knows who sends it, and none that is too large", async () => {
  const large = new Uint8Array(51 * 1024 * 1024).fill(65)
  const no = await s.ask(null, `/uploads?source=${files}&name=a.csv`, { method: "POST", body: large }).catch(() => null)
  expect(no?.status ?? 401).toBe(401)
  const big = await s.ask("super-admin", `/uploads?source=${files}&name=a.csv`, { method: "POST", body: large }).catch(() => null)
  expect(big?.status ?? 413).toBe(413)
  // Without a size named beforehand, as it comes through the dashboard.
  expect((await s.ask("super-admin", `/uploads?source=${files}&name=a.csv`, { method: "POST", body: new Blob([large]).stream(), duplex: "half" } as RequestInit)).status).toBe(413)
  // A JSON file keeps its own content type and is still a file.
  expect((await s.ask("super-admin", `/uploads?source=${files}&name=a.json`, { method: "POST", headers: { "content-type": "application/json" }, body: '[{"number":"9"}]' })).status).toBe(201)
})
it("shows raw sales and costs to nobody who may not see them elsewhere", async () => {
  const { up, run } = await s.upload(files, "bad.csv", "number,placed_at,status,channel,total,buyer\n900,no day,completed,pos,777,\n901,2026-03-01,completed,pos,5,someone@example.com\n", "orders")
  const seen = (await s.ask("data-admin", `/sources/runs/${run!.id}/refused`)).json
  expect(seen).toMatchObject([{ reason: "placed_at is no date", given: null }, { given: null }])
  const whole = (await s.ask("super-admin", `/sources/runs/${run!.id}/refused`)).text
  expect(whole).toContain("777"); expect(whole).not.toContain("someone@")
  expect((await s.ask("data-admin", `/uploads/${up.json.id}/columns?record=orders`)).status).toBe(404)
  expect((await s.send("data-admin", `/uploads/${up.json.id}/check`, { record: "orders", columns: {} })).status).toBe(404)
})
it("takes a figure of an unknown kind for money", async () => {
  await s.upload(files, "m.csv", "name,at,value\nTotal,2026-03-05,4321\n", "measures")
  expect((await s.ask("viewer", `/measures?${MARCH}`)).text).not.toContain("4321")
  expect((await s.ask("management", `/measures?${MARCH}`)).text).toContain("4321")
})
it("adds warehouses together, and never replaces a count by an older one", async () => {
  await s.upload(files, "w.csv", "number,quantity,state,place\n11,6,instock,north\n2,5,instock,north\n", "stock", { first_day: "2026-04-01" })
  const lamp = (await s.ask("management", `/products/${await idOf("1")}?${MARCH}`)).json, p = lamp.data ?? lamp
  expect(p.choices.filter((c: { number: string }) => c.number === "11")).toMatchObject([{ stock: 10 }])
  const old = await s.upload(files, "old.csv", "number,quantity,state\n2,1,instock\n", "stock", { first_day: "2026-01-01" })
  expect(old.run).toMatchObject({ refused: 1, changed: 0 })
  const rope = (await s.ask("management", `/products/${await idOf("2")}?${MARCH}`)).json
  expect((rope.data ?? rope).stock.quantity).toBe(105)
  await s.upload(files, "same.csv", "number,quantity,state\n2,100,instock\n", "stock", { first_day: "2026-05-01" })
  expect(await s.db.query("select at::date from facts.stock where product_id = $1 and place = 'shop'", [await idOf("2")])).toEqual([{ at: "2026-05-01" }])
})
it("keeps currencies apart on a product's page", async () => {
  const all = (await s.ask("management", `/tables/products?${MARCH}&q=rope`)).json, row = (all.data ?? all).rows[0], one = (await s.ask("management", `/products/${row.id}?${MARCH}`)).json
  expect((one.data ?? one).sales.gross).toBe(row.gross)
})
it("counts a day's total and the same day split only once", async () => {
  await s.db.query("insert into facts.visits (site, day, country, device, came_from, visits, run_id) values ('v.example','2026-03-09','','','',10000,1), ('v.example','2026-03-09','GH','','',9000,1), ('v.example','2026-03-09','','','',10000,1) on conflict do nothing")
  const v = (await s.ask("marketing", `/visits?${MARCH}`)).json, d = v.data ?? v
  expect(d.site).toBe("v.example"); expect(d.points).toMatchObject([{ visits: 10000 }]); expect(d.countries).toEqual([{ name: "GH", visits: 9000 }])
})
it("takes out a refund that the shop deleted, and keeps how it was", async () => {
  const [r] = await s.db.query<{ number: string; order: string; shop: string; run_id: number }>(`select r.number, o.number as "order", r.shop, r.run_id from facts.refunds r join facts.orders o on o.id = r.order_id limit 1`)
  const at = { sourceId: files, runId: r!.run_id, shop: r!.shop, reading: { currency: "GHS", counted: [] } }, left = () => s.db.query("select 1 from facts.refunds where number = $1", [r!.number])
  await s.db.whole((c) => dropRefunds(c, [r!.order], [r!.number], at)); expect(await left()).toHaveLength(1)
  await s.db.whole((c) => dropRefunds(c, [r!.order], [], at)); expect(await left()).toHaveLength(0)
  expect(await s.db.query("select 1 from intake.before where record = 'refunds'")).toHaveLength(1)
})
it("never leaves the business without somebody who can give rights", async () => {
  await s.ask("super-admin", "/me")
  const me = (await s.ask("super-admin", "/me")).json.id, body = { name: "x", role: "viewer" }, other = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
  expect((await s.send("super-admin", `/people/${me.toUpperCase()}`, body, "PUT")).status).toBe(400)
  expect((await s.send("super-admin", `/people/${other.toUpperCase()}`, { name: "Other", role: "super-admin" }, "PUT")).status).toBe(200)
  await s.db.query("update app.people set active = false where id = $1", [me])
  expect((await s.send("super-admin", `/people/${other}`, body, "PUT")).status).toBe(400)
})
it("asks again only for the keys that are there when an address changes", async () => {
  const settings = { address: "https://erp.example", others: "online" }, made = await s.send("super-admin", "/sources", { kind: "erpnext", name: "ERP", shop: "erp", settings, secrets: { key: "k", secret: "s" } })
  expect(made.status, made.text).toBe(201)
  const next = { settings: { ...settings, address: "https://erp2.example" } }
  expect((await s.send("super-admin", `/sources/${made.json.id}`, { ...next, secrets: { key: "k" } }, "PATCH")).status).toBe(400)
  expect((await s.send("super-admin", `/sources/${made.json.id}`, { ...next, secrets: { key: "k", secret: "s" } }, "PATCH")).status).toBe(200)
})
it("stops reading an answer that is larger than it says", async () => {
  const part = new Uint8Array(1024 * 1024); let n = 0
  const go = network(async () => new Response(new ReadableStream({ pull(c) { if (n++ > 60) c.close(); else c.enqueue(part) } })))
  await expect((await go("https://8.8.8.8/")).text()).rejects.toThrow("too large")
})
it("joins Google's pages to products that come later, also when the export leaves out where the shop begins", async () => {
  const google = { property: "copy.example", span: "day" }
  await s.upload(files, "short.csv", "date,page,clicks,impressions\n2026-03-03,/buy/ladder/,7,70\n2026-03-03,https://shop.example/buy/ladder/,1,10\n", "search_pages", { ...google, below: "/shop/" })
  const pages = () => s.db.query("select g.path, p.number, g.sure from facts.search_pages g left join facts.products p on p.id = g.product_id where g.property = 'copy.example' order by g.path")
  expect(await pages()).toEqual([{ path: "/buy/ladder", number: null, sure: false }, { path: "/shop/buy/ladder", number: null, sure: false }])
  await s.upload(files, "later.csv", "number,name,address\n50,Ladder,https://shop.example/shop/buy/ladder/\n", "products")
  expect(await pages()).toEqual([{ path: "/buy/ladder", number: null, sure: false }, { path: "/shop/buy/ladder", number: "50", sure: true }])
})
it("keeps Google's figures from a person whose right to them was taken away", async () => {
  const me = { id: "x", name: "X", role: "management", rights: rightsOf("management", [], ["search.see"]) } as never, asked = LookShape.parse({ from: "2026-03-01", to: "2026-03-31" })
  const ask = (more: object) => look(s.db, me, asked, (tx, l) => products(tx, l, { page: 1, size: 50, ...more }, me))
  expect((await ask({})).rows.map((r) => (r as { clicks: unknown }).clicks).every((c) => c === null)).toBe(true)
  for (const more of [{ sort: "clicks" }, { show: "sought" }]) await expect(ask(more)).rejects.toMatchObject({ status: 403 })
})
