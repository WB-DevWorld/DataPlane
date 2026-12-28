import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { Person, Right, Role } from "../src/access/rights.js"
import { type Check, quality } from "../src/insight/quality.js"
import { fill, start, type Started } from "./start.js"

let s: Started, files = 0
type Quality = Awaited<ReturnType<typeof quality>>
const by = (q: Quality) => Object.fromEntries(q.checks.map((c) => [c.id, c])) as Record<string, Check>, page = async (role: Role): Promise<Quality> => { const a = await s.ask(role, "/quality"); expect(a.status, a.text.slice(0, 300)).toBe(200); return a.json }
const MORE = "number,sku,name,state,categories,brand,price\n5,,Nail,publish,,,\n6,rope,Screw,publish,Tools,Strong,3\n"
beforeAll(async () => {
  s = await start(); files = await fill(s)
  const put = async (name: string, content: string, record: string, reading: object = {}) => { const { run, look } = await s.upload(files, name, content, record, reading); if (run?.state !== "done") throw new Error(`${name}: ${JSON.stringify(run ?? look?.json)}`) }
  await put("more.csv", MORE, "products"); await put("more.csv", MORE, "products")
  await put("more-stock.csv", "number,quantity,state\n1,0,outofstock\n5,0,instock\n6,8,outofstock\n", "stock", { first_day: "2026-03-31" })
  // 200 lacks everything and 10 of its total. 201 has delivery and tax beside the line, 202 a discount. 203 has no lines at all.
  await put("more-orders.csv", `number,placed_at,status,channel,total,payment,place,staff,shipping,tax,discount
200,2026-03-12,completed,pos,50,,,,,,
201,2026-03-13,completed,pos,115,Cash,Accra,77,5,10,
202,2026-03-14,completed,online,90,Card,,,,,10
203,2026-03-12,completed,pos,60,Cash,Accra,77,,,
`, "orders")
  await put("more-lines.csv", "order,line,product,name,quantity,total\n200,1,999,Ghost,1,40\n201,1,2,Rope,10,100\n202,1,2,Rope,10,100\n", "order_lines")
  await s.upload(files, "bad-orders.csv", "number,placed_at,status,channel,total\n901,no day,completed,pos,777\n", "orders")
  await s.upload(files, "bad-stock.csv", "number,quantity,state\n12345,1,instock\n", "stock", { first_day: "2026-03-31" })
}, 60_000)
afterAll(() => s?.stop())

describe("checks counted by hand", () => {
  it.each([
    // On sale: lamp, rope, pan, nail, screw. The glue is a draft. The lamp is sold as red or blue.
    ["category", 1, 5], ["brand", 1, 5], ["cost", 4, 5], ["price", 1, 6], ["sku", 1, 6], ["same-sku", 2, 5],
    ["in-zero", 1, 4], ["out-some", 1, 2], ["parent-out", 1, 1],
    // The cancelled order counts nowhere.
    ["unknown-product", 1, 10], ["payment", 1, 11], ["place", 1, 8], ["staff", 1, 8], ["sum", 2, 11], ["twice", 0, 11],
    // 20 February to 31 March, with sales on ten days.
    ["no-sale", 30, 40], ["pages", 1, 2], ["refused", 2, null],
  ])("%s: %d of %s", async (id, affected, of) => { const c = by(await page("management"))[id]!; expect(c).toMatchObject({ affected, ...(of === null ? {} : { of }) }); expect(c.why && c.action && c.about).toBeTruthy() })
  it("leads to the products and orders", async () => {
    const c = by(await page("management")), nail = (await s.db.query<{ id: number }>("select id from facts.products where number = '5'"))[0]!.id
    expect(c.category!.examples).toEqual([{ name: "Nail", address: `/products/${nail}` }])
    expect(c["parent-out"]!.examples).toMatchObject([{ name: "Lamp", detail: "1 in stock" }]); expect(c["same-sku"]!.examples.map((e) => e.name).sort()).toEqual(["Rope", "Screw"])
    expect(c["unknown-product"]!.examples).toMatchObject([{ name: "Order 200", detail: "Ghost", address: expect.stringMatching(/^\/orders\/\d+$/) }])
    expect(c.sum!.examples.map((e) => [e.name, e.detail])).toEqual([["Order 203", "no products"], ["Order 200", "GHS 10.00 not explained by products, delivery and fees"]])
    for (const x of Object.values(c)) expect(x.examples.length, x.id).toBeLessThanOrEqual(20)
  })
  it("tells the newest day of each kind of data, and what came again", async () => {
    const q = await page("management"), day = (record: string) => q.newest.find((x) => x.record === record)?.day
    expect([day("Orders"), day("Products in orders"), day("Stock"), day("Cost prices"), day("Google: pages"), day("Products")]).toEqual(["2026-03-31", "2026-03-31", "2026-03-31", "2026-01-01", "2026-03-04", null])
    expect(by(q).again).toMatchObject({ affected: 2, note: expect.stringContaining("1 of") })
  })
  it("finds a shop that came under two names", async () => {
    const { json: { id } } = await s.send("super-admin", "/sources", { kind: "files", name: "Same shop", shop: "again" })
    await s.upload(id, "o.csv", "number,placed_at,status,channel,total\n100,2026-03-02 09:15:00,completed,pos,100\n", "orders")
    expect(by(await page("management")).twice).toMatchObject({ affected: 2, of: 12 })
    await s.db.query("delete from facts.orders where shop = 'again'")
  })
})

describe("who sees which check", () => {
  const ORDERS = ["unknown-product", "payment", "place", "staff", "sum", "twice", "no-sale"], OPEN = ["category", "brand", "price", "sku", "same-sku", "in-zero", "out-some", "parent-out", "pages", "old", "refused", "again"]
  it.each<[Role | null, number]>([[null, 401], ["marketing", 403], ["viewer", 403], ["online-manager", 403], ["store-manager", 403], ["sales-analyst", 403], ["stock-manager", 403], ["super-admin", 200], ["owner", 200], ["management", 200], ["data-admin", 200]])("%s: %d", async (role, status) => expect((await s.ask(role, "/quality")).status).toBe(status))
  it.each(["super-admin", "owner", "management"] as const)("%s sees all", async (role) => { const q = await page(role); expect(q.checks.map((c) => c.id).sort()).toEqual([...OPEN, ...ORDERS, "cost"].sort()); expect(q.hidden).toEqual([]) })
  it("a data administrator sees nothing of orders, money and costs, and is told so", async () => {
    const q = await page("data-admin"), text = JSON.stringify(q)
    expect(q.checks.map((c) => c.id).sort()).toEqual([...OPEN].sort()); expect(q.hidden).toEqual(["cost prices", "single orders and money", "sales"])
    expect(text).not.toMatch(/Order \d|GHS|Accra|Ghost|2026-03-31 |"record":"(Orders|Products in orders|Refunds|Products in refunds|Cost prices)"/)
    // Only the refused row of stock, not the one of orders.
    expect(by(q).refused!.affected).toBe(1)
  })
  const person = (...rights: Right[]): Person => ({ id: "00000000-0000-4000-8000-000000000000", name: "x", email: null, role: "viewer", rights: new Set(rights) })
  it("somebody with one channel gets counts of that channel only", async () => {
    const c = by(await quality(s.db, person("sources.see", "products.see", "sales.units", "sales.money", "orders.see", "channel.online")))
    // Online: 103, 106 and 202.
    expect(c.payment).toMatchObject({ affected: 0, of: 3 }); expect(c.sum).toMatchObject({ affected: 0, of: 3 }); expect(c["unknown-product"]).toMatchObject({ affected: 0, of: 3 })
    expect(c).not.toHaveProperty("place"); expect(c).not.toHaveProperty("staff"); expect(c).not.toHaveProperty("in-zero"); expect(c).not.toHaveProperty("pages")
    // How many rows came can't be told apart by channel.
    expect(c.refused!.affected).toBe(0); expect(c.refused!.examples).toEqual([])
  })
  it("units bring days without a sale and no money, and without the right to orders there are no examples", async () => {
    const units = by(await quality(s.db, person("sources.see", "sales.units", "channel.till", "channel.online")))
    expect(Object.keys(units).sort()).toEqual(["again", "no-sale", "old", "refused"])
    const money = by(await quality(s.db, person("sources.see", "sales.units", "sales.money", "channel.till", "channel.online")))
    expect(money.sum).toMatchObject({ affected: 2, examples: [] }); expect(money).not.toHaveProperty("staff")
  })
})
