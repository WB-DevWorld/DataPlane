import { beforeEach, describe, expect, it } from "vitest"
import { woocommerce as woo } from "../../src/intake/kinds/woocommerce.js"
import { fetchAll, pretend, troubleOf } from "./pretend.js"
import { at, HOME, KEYS, order, PERSONAL, Shop } from "./shop.js"

let shop: Shop
const run = (name: string, cursor?: unknown, settings = {}) => { const p = pretend({ ...HOME, ...settings }, KEYS, (a) => shop.answer(a)); return fetchAll(woo, p.work, name, cursor).then((r) => ({ ...r, asked: p.asked })) }
const numbers = (rows: { [k: string]: unknown }[] | undefined, field = "number") => (rows ?? []).map((r) => r[field])
beforeEach(() => { shop = new Shop() })

describe("orders", () => {
  it("reads all pages, each order once, oldest change first", async () => {
    shop.orders = Array.from({ length: 250 }, (_, i) => order(i + 1, at(i)))
    const { rows, error, asked } = await run("orders")
    expect(error).toBeUndefined()
    expect(numbers(rows.orders)).toEqual(Array.from({ length: 250 }, (_, i) => String(i + 1)))
    expect(rows.order_lines).toHaveLength(250)
    expect(rows.order_lines![0]).toMatchObject({ order: "1", line: "10", product: "5", choice: "51", quantity: 2, subtotal: 115, total: 110, options: "Colour: Red" })
    expect(rows.orders![0]).toMatchObject({ total: 120, discount: 5, shipping: 10, fees: 0, payment: "Cash & carry", placed_at: "2026-12-01T10:00:00.000Z", counted: true })
    expect(asked.length).toBeLessThanOrEqual(4)
  })
  it("comes through many orders with the same moment", async () => {
    shop.orders = Array.from({ length: 250 }, (_, i) => order(i + 1, at(0)))
    expect(new Set(numbers((await run("orders")).rows.orders)).size).toBe(250)
  })
  it("misses nothing when an order changes while it reads", async () => {
    shop.orders = Array.from({ length: 220 }, (_, i) => order(i + 1, at(i)))
    let calls = 0
    const { work } = pretend(HOME, KEYS, (a) => { if (++calls === 2) shop.orders[0]!.date_modified_gmt = at(999); return shop.answer(a) })
    const { rows } = await fetchAll(woo, work, "orders")
    expect(new Set(numbers(rows.orders)).size).toBe(220)
    expect(numbers(rows.orders).filter((n) => n === "1")).toHaveLength(2)
  })
  it("goes on from the cursor after a break", async () => {
    shop.orders = Array.from({ length: 250 }, (_, i) => order(i + 1, at(i)))
    let calls = 0
    const { work } = pretend(HOME, KEYS, (a) => (++calls === 3 ? "broken" : shop.answer(a))), first = await fetchAll(woo, work, "orders")
    expect(first.error).toMatchObject({ again: true })
    const second = await run("orders", first.cursor), all = [...numbers(first.rows.orders), ...numbers(second.rows.orders)]
    expect(new Set(all).size).toBe(250)
    expect(all.length).toBeLessThan(255)
  })
  it("brings a changed order, a refund and an order in the bin again, and little else", async () => {
    shop.orders = Array.from({ length: 50 }, (_, i) => order(i + 1, at(i * 60)))
    const first = await run("orders")
    Object.assign(shop.orders[3]!, { date_modified_gmt: at(9000), status: "cancelled" })
    Object.assign(shop.orders[4]!, { date_modified_gmt: at(9001), refunds: [{ id: 900, reason: PERSONAL[0], total: "-50.00" }] })
    shop.refunds[5] = [{ id: 900, date_created_gmt: "2026-12-08T09:00:00", amount: "50.00", reason: PERSONAL[0], line_items: [{ id: 901, name: "Cable", product_id: 5, variation_id: 51, quantity: -1, total: "-50.00" }] }]
    Object.assign(shop.orders[5]!, { date_modified_gmt: at(9002), status: "trash" })
    const { rows } = await run("orders", first.cursor)
    expect(numbers(rows.orders)).toEqual(["50", "4", "5", "6"])
    expect(rows.orders!.map((o) => o.counted)).toEqual([true, false, true, false])
    expect(rows.refunds).toEqual([expect.objectContaining({ number: "900", order: "5", amount: 50, currency: "GHS", day: "2026-12-08" })])
    expect(rows.refund_lines).toEqual([expect.objectContaining({ refund: "900", line: "901", product: "51", quantity: 1, amount: 50 })])
  })
  it("tells the till from online, and lets the person say how", async () => {
    shop.orders = [order(1, at(1)), order(2, at(2), { created_via: "vitepos" }), order(3, at(3), { created_via: "", meta_data: [{ key: "_vtp_outlet", value: "3" }] }), order(4, at(4), { created_via: "admin" })]
    expect(numbers((await run("orders")).rows.orders, "channel")).toEqual(["online", "till", "till", "online"])
    expect(numbers((await run("orders", null, { till_marks: "Admin" })).rows.orders, "channel")).toEqual(["online", "online", "online", "till"])
  })
  it("never asks for or gives personal data", async () => {
    shop.orders = [order(1, at(1), { customer_id: 7, meta_data: [{ key: "_cashier", value: PERSONAL[0] }] }), order(2, at(2), { customer_id: 9, meta_data: [{ key: "_cashier", value: 12 }] }), order(3, at(3))]
    const { rows, batches, asked } = await run("orders", null, { staff_field: "_cashier", walk_ins: "9" })
    for (const p of PERSONAL) expect(JSON.stringify(batches)).not.toContain(p)
    for (const a of asked) expect(a.url.searchParams.get("_fields")).not.toMatch(/billing|shipping\b(?!_)|note|ip_address|reason/)
    expect(rows.orders!.map((o) => [o.buyer, o.buyer_known, o.staff])).toEqual([["7", true, null], ["9", false, "12"], [null, false, null]])
  })
  it("leaves branch and cashier alone when nobody named their fields", async () => {
    shop.orders = [order(1, at(1))]
    const { batches } = await run("orders")
    expect(Object.keys(batches[0]!.rows[0]!.row)).not.toEqual(expect.arrayContaining(["place"]))
    expect(Object.keys(batches[0]!.rows[0]!.row)).not.toEqual(expect.arrayContaining(["staff"]))
  })
  it("takes an empty shop as an answer", async () => {
    const { rows, error, cursor } = await run("orders")
    expect(error).toBeUndefined(); expect(rows.orders).toEqual([]); expect(cursor).toEqual({ any: { page: 1 }, trash: { page: 1 } })
  })
})

describe("products and stock", () => {
  beforeEach(() => {
    shop.categories = [{ id: 1, name: "Phones &amp; Tablets", parent: 0 }, { id: 2, name: "Cases, covers", parent: 1 }]
    const common = { status: "publish", permalink: "https://shop.example/p", sku: "", regular_price: "", sale_price: "", date_created_gmt: "2026-01-01T00:00:00", images: [], brands: [{ name: "Acme" }] }
    shop.products = [{ ...common, id: 1, name: "Cable", type: "simple", price: "9.50", date_modified_gmt: at(1), categories: [{ id: 1, name: "x" }, { id: 2, name: "x" }], manage_stock: true, stock_quantity: 4, stock_status: "instock" },
      { ...common, id: 2, name: "Case", type: "variable", price: "", date_modified_gmt: at(2), categories: [], manage_stock: false, stock_quantity: null, stock_status: "instock" }]
    shop.variations[2] = [{ id: 21, parent_id: 2, status: "publish", price: "20.00", attributes: [{ name: "Colour", option: "Red" }], image: null, manage_stock: "parent", stock_quantity: 8, stock_status: "outofstock" }]
  })
  it("gives products, their sizes and colours, and categories", async () => {
    const { rows, cursor } = await run("products")
    expect(rows.products).toEqual([expect.objectContaining({ number: "1", parent: null, price: 9.5, sale_price: null, categories: ["Phones & Tablets > Cases covers"], brand: "Acme" }), expect.objectContaining({ number: "2", price: null, categories: null }), expect.objectContaining({ number: "21", parent: "2", kind: "variation", name: "Case – Red", options: "Colour: Red" })])
    shop.products[0]!.date_modified_gmt = at(500); shop.products[0]!.price = "11.00"
    // The other one changed within the few minutes that are always read again.
    expect(numbers((await run("products", cursor)).rows.products)).toEqual(["2", "21", "1"])
    // After a week everything comes once more.
    const late = pretend(HOME, KEYS, (a) => shop.answer(a), "2026-12-28T12:00:00Z")
    expect((await fetchAll(woo, late.work, "products", cursor)).rows.products).toHaveLength(3)
  })
  it("gives stock, and leaves what is not counted empty", async () => {
    for (const old of [false, true]) {
      shop.old = old
      const { rows, cursor } = await run("stock")
      expect(rows.stock!.map((s) => [s.number, s.quantity, s.state])).toEqual([["1", 4, "in"], ["2", null, "in"], ["21", null, "out"]])
      expect(cursor).toEqual({ part: "products", page: 1 })
    }
  })
  it("pages through stock and goes on after a break", async () => {
    shop.products = Array.from({ length: 150 }, (_, i) => ({ id: i + 1, type: "simple", status: "publish", manage_stock: true, stock_quantity: i, stock_status: "instock" })); shop.variations = {}
    let calls = 0
    const { work } = pretend(HOME, KEYS, (a) => (++calls === 2 ? "broken" : shop.answer(a))), first = await fetchAll(woo, work, "stock"), second = await run("stock", first.cursor)
    expect([first.rows.stock!.length, second.rows.stock!.length]).toEqual([100, 50])
  })
})

describe("test", () => {
  it("says how the newest orders are divided", async () => {
    shop.orders = [order(1, at(1)), order(2, at(2), { created_via: "vitepos" })]
    expect(await woo.test(pretend(HOME, KEYS, (a) => shop.answer(a)).work)).toMatch(/2 orders.*1 count as till and 1 as online.*vitepos/)
  })
  it("names a refused key and a web page, without the key", async () => {
    const refused = await troubleOf(woo.test(pretend(HOME, { key: "ck_wrong", secret: "cs_wrong" }, (a) => shop.answer(a)).work))
    expect(refused).toMatch(/refuses our key/); expect(refused).not.toMatch(/wrong/)
    expect(await troubleOf(woo.test(pretend(HOME, KEYS, () => new Response("<html>Checking your browser")).work))).toMatch(/firewall/)
  })
})
