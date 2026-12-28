import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { ROLES, type Role } from "../src/access/rights.js"
import { fill, start, type Started } from "./start.js"

let s: Started
beforeAll(async () => { s = await start(); await fill(s) }, 60_000)
afterAll(() => s?.stop())
const MARCH = "from=2026-03-01&to=2026-03-31&compare=before", get = async (path: string, role: Role = "management") => { const a = await s.ask(role, path); expect(a.status, a.text.slice(0, 300)).toBe(200); return a.json.data }

describe("figures counted by hand", () => {
  it.each([
    // gross, refunds in the month (also of older orders), net, orders, units
    ["all", 210, 25, 185, 4, 6], ["till", 130, 25, 105, 3, 5], ["online", 80, 0, 80, 1, 1],
  ])("March, %s", async (channel, gross, refunds, net, orders, units) => {
    expect((await get(`/sales?${MARCH}&channel=${channel}`)).now).toMatchObject({ gross, refunds, net, orders, units, average: Math.round((gross as number) / (orders as number) * 100) / 100 })
  })
  it("keeps the channels apart and adds up to the whole", async () => {
    const { by, now } = await get(`/sales?${MARCH}`)
    expect(by.till.net + by.online.net).toBe(now.net)
    expect((await get(`/sales?${MARCH}&channel=till`)).by).not.toHaveProperty("online")
  })
  it("counts the last second of a day in that day", async () => expect((await get("/sales?from=2026-03-10&to=2026-03-10")).now.gross).toBe(20))
  it("compares with the days before, and never adds dollars to cedis", async () => {
    const d = await get(`/sales?${MARCH}`)
    // 31 days before 1 March begin on 29 January.
    expect(d.before).toMatchObject({ gross: 210, orders: 2 })
    expect(d.changes.gross).toBe(0)
    expect(d.others).toEqual([{ currency: "USD", orders: 1 }])
    expect((await get(`/sales?${MARCH}&currency=USD`)).now.gross).toBe(500)
  })
  it("shows days without a sale, and marks pieces that are not whole", async () => {
    const { points } = await get(`/sales/time?${MARCH}&step=day`)
    expect(points).toHaveLength(31); expect(points[2]).toMatchObject({ net: 0, orders: 0 })
    expect(points.reduce((n: number, p: { net: number }) => n + p.net, 0)).toBe(185)
    const weeks = (await get(`/sales/time?${MARCH}&step=week`)).points
    expect(weeks[0]).toMatchObject({ at: "2026-02-23", part: true }); expect(weeks[1]).toMatchObject({ at: "2026-03-02", part: false })
  })
  it("cuts by category, brand and payment", async () => {
    // Home holds the lamp and the rope: 100 + 20 + 10 sold, both refunds back.
    expect(await get(`/sales?${MARCH}&category=Home`)).toMatchObject({ basis: "lines", now: { gross: 130, refunds: 25, net: 105, units: 5 } })
    expect((await get(`/sales?${MARCH}&brand=Bright`)).now.gross).toBe(180)
    expect((await get(`/sales?${MARCH}&payment=Cash`)).now).toMatchObject({ gross: 120, refunds: 15, orders: 2 })
    expect((await get(`/sales/by?${MARCH}&by=payment`)).rows).toEqual([{ name: "Cash", gross: 120, orders: 2 }, { name: "Card", gross: 90, orders: 2 }])
    expect((await get(`/sales/by?${MARCH}&by=brand`)).rows).toEqual([{ name: "Bright", gross: 180, units: 3, orders: 2 }, { name: "Strong", gross: 30, units: 3, orders: 2 }])
  })
  it("says nothing instead of zero where there is no data", async () => {
    const d = await get("/sales?from=2030-01-01&to=2030-01-31")
    expect(d.now).toMatchObject({ gross: 0, orders: 0, average: null }); expect(d.changes.gross).toBeNull()
  })
  it("puts sizes and colours under their product, with their stock", async () => {
    const { rows, whole } = await get(`/tables/products?${MARCH}`), lamp = rows.find((r: { sku: string }) => r.sku === "LAMP")
    expect(whole).toBe(4)
    expect(lamp).toMatchObject({ units: 2, gross: 100, stock: 4, stock_state: "in", place: 1, cost: 30 })
    expect(rows.find((r: { sku: string }) => r.sku === "GLUE")).toMatchObject({ units: null, stock: null, clicks: null, cost: null })
    expect((await get(`/tables/products?${MARCH}&q=lamp-b`)).rows.map((r: { sku: string }) => r.sku)).toEqual(["LAMP"])
    const one = await get(`/products/${lamp.id}?${MARCH}`)
    expect(one.choices.map((c: { sku: string; units: number }) => [c.sku, c.units])).toEqual([["LAMP-R", 2], ["LAMP-B", null]])
    expect(one.sales).toMatchObject({ units: 2, gross: 100, refunds: { units: 1, amount: 15 } })
  })
  it("reads Google by days, joins addresses, and leaves other days out", async () => {
    const d = await get(`/tables/search-pages?${MARCH}`)
    expect(d.rows[0]).toMatchObject({ path: "/product/rope", clicks: 40, impressions: 400, position: 3.5, product: "Rope", sure: true })
    expect((await get(`/search?${MARCH}`)).now).toMatchObject({ clicks: 60, impressions: 600, position: 3 })
  })
  it("opens one order with its lines", async () => {
    const { rows, whole } = await get(`/tables/orders?${MARCH}&sort=largest`)
    expect(whole).toBe(4)
    expect(await get(`/orders/${rows[0].id}`)).toMatchObject({ number: "100", linesSum: 100, rest: 0, staff: "77", lines: [{ name: "Lamp", quantity: 2 }] })
    expect((await get(`/tables/orders?${MARCH}&all=yes`)).whole).toBe(5)
  })
})

describe("nobody sees more than their role", () => {
  const ADDRESSES = ["/sales", "/sales/time", "/sales/by?by=payment", "/sales/by?by=category", "/sales/by?by=staff", "/orders/1", "/products/1", "/search", "/visits", "/findings", "/filters", "/freshness", "/me", "/views", "/people", "/people/actions", "/sources", "/sources/kinds", "/sources/runs", "/sources/1", "/sources/runs/1/refused", "/uploads/records",
    ...["products", "orders", "search-pages", "search-words", "together", "ranking"].flatMap((t) => [`/tables/${t}`, `/download/${t}?as=csv`, `/download/${t}?as=xlsx`])]
  const all = async (role: Role | null) => Promise.all(ADDRESSES.map(async (a) => ({ a, ...(await s.ask(role, `${a}${a.includes("?") ? "&" : "?"}${a.startsWith("/sources") || a.startsWith("/people") || a === "/views" ? "" : MARCH}`)) })))
  it("answers nobody who is not signed in", async () => { for (const { a, status } of await all(null)) expect([a, status]).toEqual([a, 401]) })
  it.each(["marketing", "viewer", "data-admin"] as const)("%s sees no sales, orders or money anywhere", async (role) => {
    for (const { a, status, text } of await all(role)) {
      expect([200, 400, 403, 404], `${a}: ${status}`).toContain(status)
      if (/^\/(sales|orders)|tables\/orders|download\/orders|together/.test(a)) expect([a, status]).toEqual([a, 403])
      if (status !== 200 || a.startsWith("/sources") || a.startsWith("/uploads") || a.startsWith("/me")) continue
      expect(text, a).not.toMatch(/SECRET/)
      // Every value under a name that speaks of sales must be empty.
      if (text.startsWith("{")) for (const [, name, value] of text.matchAll(/"(gross|net|units|orders|refunds|growth|last_sale|gross_before|units_before|place|part|score|sales_score|cost|sales|shop_action|confidence)":([^,}]+)/g)) if (!(name === "place" && a === "/filters")) expect([a, name, value]).toEqual([a, name, "null"])
      expect(text, a).not.toMatch(/2026-02-2[01]|Accra|"Cash"/)
    }
  })
  it("a stock manager sees units, never money", async () => {
    const d = (await s.ask("stock-manager", `/sales?${MARCH}`)).json.data
    // The rope sold in dollars counts here too: units have no currency.
    expect(d.now).toMatchObject({ units: 56, gross: null, net: null, average: null })
    for (const { a, status, text } of await all("stock-manager")) if (status === 200 && text.startsWith("{") && !a.startsWith("/me")) { expect(text, a).not.toMatch(/SECRET-SALES/); for (const [, name, value] of text.matchAll(/"(gross|net|refunds|gross_before|score|sales_score)":([^,}]+)/g)) expect([a, name, value]).toEqual([a, name, "null"]) }
    expect((await s.ask("stock-manager", `/tables/orders?${MARCH}`)).status).toBe(403)
  })
  it("a store manager sees the till only, an online manager the online store only", async () => {
    expect((await get(`/sales?${MARCH}`, "store-manager")).now.gross).toBe(130)
    expect((await get(`/sales?${MARCH}`, "online-manager")).now.gross).toBe(80)
    expect((await s.ask("store-manager", `/sales?${MARCH}&channel=online`)).status).toBe(403)
    expect((await get(`/tables/orders?${MARCH}`, "online-manager")).rows.map((o: { number: string }) => o.number)).toEqual(["103"])
    const till = (await get(`/tables/orders?${MARCH}`)).rows.find((o: { number: string }) => o.number === "100")
    expect((await s.ask("online-manager", `/orders/${till.id}`)).status).toBe(404)
  })
  it("Postgres itself refuses, even if the code forgot to ask", async () => {
    const reach = { sales: "none", channels: [], costs: false, ranking: false, measures: [] } as const
    await expect(s.db.read(reach, (tx) => tx.query("select total from facts.orders"))).rejects.toThrow(/permission denied/)
    await expect(s.db.read(reach, (tx) => tx.query("select place from facts.ranked"))).rejects.toThrow(/permission denied/)
    await expect(s.db.read(reach, (tx) => tx.query("select * from intake.files"))).rejects.toThrow(/permission denied/)
    expect(await s.db.read(reach, (tx) => tx.query("select * from facts.costs"))).toEqual([])
    expect(await s.db.read({ ...reach, sales: "money", channels: ["online"] }, (tx) => tx.query("select distinct channel from facts.orders"))).toEqual([{ channel: "online" }])
    await expect(s.db.read({ ...reach, sales: "money" }, (tx) => tx.query("delete from facts.orders"))).rejects.toThrow()
  })
  it("every role can use what it is for", async () => { for (const role of Object.keys(ROLES) as Role[]) expect((await s.ask(role, `/tables/products?${MARCH}`)).status, role).toBe(200) })
})

describe("downloads", () => {
  it("hold the rows of the screen with the same filters, and are written down", async () => {
    const { text, headers } = await s.ask("management", `/download/orders?${MARCH}&channel=till&as=csv`)
    expect(headers.get("content-disposition")).toContain("orders-till-2026-03-01-2026-03-31.csv")
    expect(text.trim().split("\r\n")).toHaveLength(4); expect(text).not.toContain("online")
    const book = await s.ask("management", `/download/orders?${MARCH}&as=xlsx`), { default: read } = await import("read-excel-file/node")
    const sheets = await read(book.bytes) as unknown as { sheet: string; data: unknown[][] }[]
    expect(sheets.map((x) => x.sheet)).toEqual(["Table", "About"]); expect(sheets[0]!.data).toHaveLength(5)
    expect((await s.ask("super-admin", "/people/actions")).json[0]).toMatchObject({ action: "downloaded", about: { table: "orders", as: "xlsx", rows: 4 } })
  })
  it("never let text run as a formula", async () => expect((await s.ask("marketing", `/download/search-words?${MARCH}&as=csv`)).text).toContain("'=cmd|rope"))
  it("need their own right", async () => expect((await s.ask("viewer", `/download/products?${MARCH}&as=csv`)).status).toBe(403))
})
describe("the door", () => {
  it("refuses wrong filters without repeating them", async () => { const a = await s.ask("owner", "/sales?from=<script>"); expect(a.status).toBe(400); expect(a.text).not.toContain("script") })
  it("refuses a change that comes from another website", async () => {
    expect((await s.ask("owner", "/views", { method: "POST", headers: { origin: "https://evil.example", "content-type": "application/json" }, body: "{}" })).status).toBe(403)
    expect((await s.ask("owner", "/sales", { headers: { "sec-fetch-site": "same-site", "sec-fetch-mode": "cors" } })).status).toBe(403)
  })
  it("keeps a person's views to that person", async () => {
    expect((await s.send("marketing", "/views", { name: "Mine", address: "/products?channel=till" })).status).toBe(201)
    expect((await s.ask("marketing", "/views")).json).toHaveLength(1); expect((await s.ask("owner", "/views")).json).toEqual([])
    expect((await s.send("marketing", "/views", { name: "Away", address: "//evil.example" })).status).toBe(400)
  })
  it("lets nobody raise their own rights or give more than they hold", async () => {
    const me = (await s.ask("owner", "/me")).json, other = "11111111-1111-4111-8111-111111111111"
    expect((await s.send("owner", `/people/${me.id}`, { name: "x", role: "super-admin" }, "PUT")).status).toBe(400)
    expect((await s.send("owner", `/people/${other}`, { name: "x", role: "super-admin" }, "PUT")).status).toBe(403)
    expect((await s.send("owner", `/people/${other}`, { name: "x", role: "marketing" }, "PUT")).status).toBe(200)
    expect((await s.send("marketing", `/people/${other}`, { name: "x", role: "viewer" }, "PUT")).status).toBe(403)
  })
})
