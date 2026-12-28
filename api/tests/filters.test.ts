import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { ROLES, type Role } from "../src/access/rights.js"
import { fill, start, type Started } from "./start.js"

/**
 * A second made-up shop beside the one of `fill`. Counted by hand, March in cedis:
 *   shop "test":   100 lamp 2 = 100, 101 rope 2 = 20, 102 rope 1 = 10 (status refunded), all till; 103 pan 1 = 80 online (status processing). Given back: 10 of 102, 15 of 105 from February.
 *   shop "second": 200 cable 24 = 240 till, 201 socket 10 = 100 till (10 given back), 202 socket 2 = 20 online. 203 (70) and 204 (30, in April) are pending and count nowhere.
 */
let s: Started
beforeAll(async () => {
  s = await start(); await fill(s)
  const { json: { id } } = await s.send("super-admin", "/sources", { kind: "files", name: "Second shop", shop: "second" }), put = async (name: string, content: string, record: string) => { const { run, look } = await s.upload(id, name, content, record); if (run?.state !== "done") throw new Error(`${name}: ${JSON.stringify(run ?? look?.json)}`) }
  await put("products.csv", "number,parent,sku,name,kind,state,categories,price\n1,,CABLE,Cable,variable,publish,Electric,10\n2,1,CABLE-L,Cable long,variation,publish,,10\n3,1,CABLE-S,Cable short,variation,publish,,8\n5,,SOCKET,Socket,simple,publish,Electric,10\n6,,FUSE,Fuse,simple,publish,Safety,10\n", "products")
  await put("stock.csv", "number,quantity,state,at\n2,10,instock,2026-03-31\n3,5,instock,2026-03-31\n5,8,instock,2026-03-31\n6,3,instock,2026-03-31\n", "stock")
  // The cable's supplier stands with one of its lengths only, and the other length has no cost price. The socket's cost went up.
  await put("costs.csv", "number,cost,supplier,since\n2,7,Wire Works,2026-01-01\n5,2,Wire Works,2025-01-01\n5,9.5,Wire Works,2026-01-01\n", "costs")
  await put("orders.csv", `number,placed_at,status,channel,total,payment
200,2026-03-12 12:00:00,completed,pos,240,Cash
201,2026-03-18 12:00:00,completed,pos,100,Card
202,2026-03-19 12:00:00,completed,online,20,Card
203,2026-03-21 12:00:00,pending,online,70,Card
204,2026-04-02 12:00:00,pending,online,30,Card
${[300, 301, 302, 303, 304, 305, 306, 307].map((n) => `${n},2026-01-10 12:00:00,completed,pos,2,Cash`).join("\n")}
`, "orders")
  await put("lines.csv", `order,line,product,choice,name,quantity,total
200,1,1,2,Cable,24,240
201,1,5,,Socket,10,100
202,1,5,,Socket,2,20
203,1,5,,Socket,7,70
204,1,6,,Fuse,3,30
${[300, 301, 302, 303, 304].map((n) => `${n},1,5,,Socket,1,1\n${n},2,6,,Fuse,1,1`).join("\n")}
${[305, 306, 307].map((n) => `${n},1,1,2,Cable,1,2`).join("\n")}
`, "order_lines")
  await put("refunds.csv", "number,order,refunded_at,amount\n950,201,2026-03-25 13:00:00,10\n", "refunds")
  await put("refund-lines.csv", "refund,line,product,quantity,amount\n950,1,5,1,10\n", "refund_lines")
}, 60_000)
afterAll(() => s?.stop())

type R = Record<string, any>
const MARCH = "from=2026-03-01&to=2026-03-31&compare=before", WIRES = "supplier=Wire%20Works"
const get = async (path: string, role: Role = "management") => { const a = await s.ask(role, path); expect(a.status, `${path} ${a.text.slice(0, 300)}`).toBe(200); return a.json.data }
const list = async (query: string, role?: Role) => (await get(`/tables/products?${MARCH}&${query}`, role)).rows as R[], skus = (rows: R[]) => rows.map((r) => r.sku), of = (rows: R[], sku: string) => rows.find((r) => r.sku === sku)!
const numbers = async (query: string) => (await get(`/tables/orders?${query}&sort=oldest`)).rows.map((r: R) => r.number)

describe("status, data source and supplier, counted by hand", () => {
  it.each([
    // gross, refunds, net, orders, units
    ["", "all", 570, 35, 535, 7, 42],
    ["status=completed", "all", 480, 25, 455, 5, 40], ["status=completed", "till", 460, 25, 435, 4, 38], ["status=completed", "online", 20, 0, 20, 1, 2],
    ["status=refunded", "all", 10, 10, 0, 1, 1], ["status=processing", "till", 0, 0, 0, 0, 0], ["status=processing", "online", 80, 0, 80, 1, 1],
    ["shop=second", "all", 360, 10, 350, 3, 36], ["shop=second", "till", 340, 10, 330, 2, 34], ["shop=second", "online", 20, 0, 20, 1, 2], ["shop=test", "all", 210, 25, 185, 4, 6],
    // The supplier of one length is the whole cable's.
    [WIRES, "all", 360, 10, 350, 3, 36], [WIRES, "till", 340, 10, 330, 2, 34], [WIRES, "online", 20, 0, 20, 1, 2], ["supplier=SECRET-SUPPLIER", "all", 100, 15, 85, 1, 2],
    [`${WIRES}&shop=test`, "all", 0, 0, 0, 0, 0], [`${WIRES}&status=completed&payment=Card`, "all", 120, 10, 110, 2, 12], ["shop=test&status=completed", "all", 120, 15, 105, 2, 4],
  ])("%s, %s", async (filter, channel, gross, refunds, net, orders, units) => {
    const d = await get(`/sales?${MARCH}&channel=${channel}&${filter}`)
    expect(d.now).toMatchObject({ gross, refunds, net, orders, units, average: orders ? Math.round(gross / orders * 100) / 100 : null })
    if (channel === "all") expect(d.by.till.net + d.by.online.net).toBe(net); else expect(Object.keys(d.by)).toEqual([channel])
    const { points } = await get(`/sales/time?${MARCH}&channel=${channel}&${filter}&step=day`), sum = (k: string) => points.reduce((n: number, p: R) => n + p[k], 0)
    expect(points).toHaveLength(31); expect([sum("gross"), sum("refunds"), sum("net"), sum("orders"), sum("units")]).toEqual([gross, refunds, net, orders, units])
  })
  it("a status that is no sale gives no sales, and the filters say that it isn't counted", async () => {
    expect((await get(`/sales?${MARCH}&status=pending`)).now).toMatchObject({ gross: 0, orders: 0, average: null })
    const { statuses, shops, suppliers } = await get("/filters"), counted = Object.fromEntries(statuses.map((x: R) => [x.name, x.counted]))
    expect(counted).toEqual({ completed: true, processing: true, refunded: true, cancelled: false, pending: false })
    expect(shops).toEqual(["second", "test"]); expect(suppliers).toEqual(["SECRET-SUPPLIER", "Wire Works"])
  })
  it("the time before is cut by the same filters", async () => {
    // 29 January to 28 February: 105 and 106 of the first shop, nothing of the second.
    expect((await get(`/sales?${MARCH}&shop=test`)).before).toMatchObject({ gross: 210, orders: 2 })
    const d = await get(`/sales?${MARCH}&shop=second`); expect(d.before).toMatchObject({ gross: 0, orders: 0 }); expect(d.changes.gross).toBeNull()
    expect((await get(`/sales?${MARCH}&supplier=SECRET-SUPPLIER`)).before.gross).toBe(50)
  })
  it("sales in other currencies are mentioned only when the filters fit them", async () => {
    const others = async (f: string) => (await get(`/sales?${MARCH}&${f}`)).others
    expect(await others("shop=test")).toEqual([{ currency: "USD", orders: 1 }])
    for (const f of ["shop=second", "status=refunded", WIRES, "category=Kitchen"]) expect([f, await others(f)]).toEqual([f, []])
  })
  it("over time, on the right day and in the right channel", async () => {
    const { points } = await get(`/sales/time?${MARCH}&${WIRES}&step=day`), at = (d: string) => points.find((p: R) => p.at === d)
    expect(at("2026-03-12")).toMatchObject({ net: 240, till: { net: 240, units: 24 }, online: { net: 0 } }); expect(at("2026-03-19")).toMatchObject({ net: 20, till: { net: 0 }, online: { net: 20 } }); expect(at("2026-03-25").net).toBe(-10); expect(at("2026-03-21")).toMatchObject({ net: 0, orders: 0 })
  })
  it("by payment, category and brand", async () => {
    const by = async (what: string, f: string) => (await get(`/sales/by?${MARCH}&by=${what}&${f}`)).rows
    expect(await by("payment", "shop=second")).toEqual([{ name: "Cash", gross: 240, orders: 1 }, { name: "Card", gross: 120, orders: 2 }])
    expect(await by("payment", "status=refunded")).toEqual([{ name: "Card", gross: 10, orders: 1 }])
    expect(await by("category", WIRES)).toEqual([{ name: "Electric", gross: 360, units: 36, orders: 3 }])
    expect(await by("brand", "status=processing")).toEqual([{ name: "Bright", gross: 80, units: 1, orders: 1 }])
    const no = await s.ask("management", `/sales/by?${MARCH}&by=payment&${WIRES}`); expect(no.status).toBe(400); expect(no.json.error).toContain("supplier")
  })
  it("products, and the page of one product", async () => {
    expect(await list("status=refunded&show=sold")).toMatchObject([{ sku: "ROPE", gross: 10, units: 1, units_till: 1, units_online: null }])
    expect(skus(await list(WIRES))).toEqual(["CABLE", "SOCKET"]); expect(skus(await list("shop=second&show=sold"))).toEqual(["CABLE", "SOCKET"])
    const rows = await list(""), cable = of(rows, "CABLE").id, socket = of(rows, "SOCKET").id, one = async (id: number, f: string) => get(`/products/${id}?${MARCH}&${f}`)
    expect((await one(socket, "")).sales).toMatchObject({ units: 12, gross: 120, refunds: { units: 1, amount: 10 } })
    expect((await one(socket, "status=completed&shop=second&channel=online")).sales).toMatchObject({ units: 2, gross: 20, refunds: { units: 0, amount: 0 } })
    expect((await one(socket, "status=pending")).sales).toMatchObject({ units: 0, gross: 0, months: [] })
    expect((await one(cable, "shop=second")).choices.map((c: R) => [c.sku, c.units, c.gross])).toEqual([["CABLE-L", 24, 240], ["CABLE-S", null, null]])
    expect((await one(cable, "shop=test")).choices.map((c: R) => c.units)).toEqual([null, null])
  })
  it("orders: a chosen status shows its orders, counted or not", async () => {
    expect(await numbers(`${MARCH}&status=cancelled`)).toEqual(["104"]); expect(await numbers(`${MARCH}&status=pending`)).toEqual(["203"]); expect(await numbers(`${MARCH}&status=pending&channel=till`)).toEqual([])
    expect(await numbers(`${MARCH}&shop=second`)).toEqual(["200", "201", "202"]); expect(await numbers(`${MARCH}&${WIRES}&all=yes`)).toEqual(["200", "201", "202", "203"]); expect(await numbers(`${MARCH}&supplier=SECRET-SUPPLIER`)).toEqual(["100"])
  })
  it("without dates the time reaches to the newest order of the chosen status", async () => {
    // Order 204 waits since April, after the newest sale.
    expect(await numbers("status=pending")).toEqual(["203", "204"])
    expect((await s.ask("management", "/filters?status=pending")).json.look).toMatchObject({ to: "2026-04-02", newest: "2026-03-31" })
    expect((await s.ask("management", "/sales")).json.look.to).toBe("2026-03-31")
  })
  it("pairs in the same basket", async () => {
    const JAN = "from=2026-01-01&to=2026-01-20", pairs = async (f: string) => (await get(`/tables/together?${JAN}&${f}`)).rows.map((r: R) => [r.a_name, r.b_name, r.orders]), pair = [["Socket", "Fuse", 5]]
    for (const f of ["", WIRES, "category=Electric", "category=Safety", "shop=second"]) expect([f, await pairs(f)]).toEqual([f, pair])
    for (const f of ["supplier=SECRET-SUPPLIER", "category=Kitchen", "shop=test"]) expect([f, await pairs(f)]).toEqual([f, []])
  })
  it("downloads hold the same rows, and a sheet that names the filters", async () => {
    const plain = (await s.ask("management", `/download/orders?${MARCH}&status=cancelled&as=csv`)).text.trim().split("\r\n"); expect(plain).toHaveLength(2); expect(plain[1]).toContain("cancelled")
    const { default: read } = await import("read-excel-file/node"), sheets = await read((await s.ask("management", `/download/orders?${MARCH}&status=completed&shop=second&${WIRES}&as=xlsx`)).bytes) as unknown as { sheet: string; data: unknown[][] }[]
    expect(sheets[0]!.data).toHaveLength(4)
    const about = Object.fromEntries(sheets.find((x) => x.sheet === "About")!.data as [string, unknown][]); expect(about).toMatchObject({ status: "completed", shop: "second", supplier: "Wire Works", Rows: "3 of 3" })
  })
})

describe("cost, stock and both channels", () => {
  it("estimates profit from the newest cost price, and never takes a missing one for zero", async () => {
    const rows = await list("")
    expect(of(rows, "LAMP")).toMatchObject({ profit: 40, margin: 0.4, worth: 120 }); expect(of(rows, "SOCKET")).toMatchObject({ cost: 9.5, profit: 6, margin: 0.05, worth: 76, units_till: 10, units_online: 2, gross_till: 100, gross_online: 20 })
    // The long cable has a cost price and the short one has none: what the stock is worth is not known.
    expect(of(rows, "CABLE")).toMatchObject({ cost: 7, profit: 72, stock: 15, worth: null, units_till: 24, units_online: null })
    for (const sku of ["ROPE", "PAN", "FUSE", "GLUE"]) expect(of(rows, sku)).toMatchObject({ cost: null, profit: null, margin: null, worth: null })
    expect(of(rows, "LAMP").turns).toBeCloseTo(2 * 365 / 31 / 4); expect(of(rows, "FUSE").turns).toBeNull(); expect(of(rows, "GLUE").turns).toBeNull()
  })
  it("sums over all rows, not only the page", async () => {
    const all = { worth: 196, unpriced: 4, profit: 118, pricedGross: 460, gross: 570 }   // unpriced: rope, pan, cable, fuse
    for (const page of ["", "size=1", "size=1&page=3", "size=1&sort=worth"]) expect([page, (await get(`/tables/products?${MARCH}&${page}`)).sums]).toEqual([page, all])
    expect((await get(`/tables/products?${MARCH}&category=Kitchen`)).sums).toEqual({ worth: null, unpriced: 1, profit: null, pricedGross: null, gross: 80 })
    expect((await get(`/tables/products?${MARCH}&channel=online`)).sums).toMatchObject({ profit: 1, pricedGross: 20, gross: 100 })
  })
  it("calculates a cost from the price where none is recorded, and tells both apart", async () => {
    process.env.USUAL_MARKUP = "25"; process.env.NOT_GOODS = "4,6"
    try {
      const { sums, rows } = await get(`/tables/products?${MARCH}`)
      // Pan: price 80, so cost 64; 7 in stock, one sold for 80.
      expect(of(rows, "PAN")).toMatchObject({ cost: 64, cost_from: "calculated", worth: 448, profit: 16, margin: 0.2 })
      expect(of(rows, "SOCKET")).toMatchObject({ cost: 9.5, cost_from: "recorded", profit: 6, worth: 76 })
      // The cable's lengths cost 7 (recorded) and 8 / 1.25 = 6.4. In stock: 10 and 5. All 24 sold were of the first.
      expect(of(rows, "CABLE")).toMatchObject({ cost: 6.7, cost_from: "both", worth: 102, profit: 72 })
      // The lamp's 30 can't be the cost of both sizes, 50 and 55. Red: 4 in stock at 40, two sold for 100.
      expect(of(rows, "LAMP")).toMatchObject({ cost: 42, cost_from: "calculated", worth: 160, profit: 20 })
      // Rope: 100 in stock at 8, 3 sold for 30. The fuse is named as no goods.
      expect(of(rows, "ROPE")).toMatchObject({ cost: 8, worth: 800, profit: 6 }); expect(of(rows, "FUSE")).toMatchObject({ cost: null, cost_from: null, worth: null, profit: null })
      expect(sums).toEqual({ worth: 1586, unpriced: 1, profit: 120, pricedGross: 570, gross: 570, rule: { percent: 25, worth: 146, profit: 78, gross: 360 } })
      expect((await get(`/tables/products?${MARCH}&show=nocost`)).rows.map((r: { sku: string }) => r.sku)).not.toContain("SOCKET")
      expect((await get(`/products/${of(rows, "PAN").id}?${MARCH}`)).earned).toEqual({ cost: 64, from: "calculated", percent: 25, profit: 16, margin: 0.2 })
      for (const role of ["marketing", "sales-analyst"] as const) { const { text } = await s.ask(role, `/tables/products?${MARCH}`); expect(text).not.toMatch(/"(cost|cost_from|rule|worth|profit)":[^n]/); expect((await s.ask(role, `/products/${of(rows, "PAN").id}?${MARCH}`)).json.data.earned).toBeNull() }
    } finally { delete process.env.USUAL_MARKUP; delete process.env.NOT_GOODS }
  })
  it("sorts and selects", async () => {
    expect(skus(await list("sort=worth")).slice(0, 2)).toEqual(["LAMP", "SOCKET"]); expect(skus(await list("sort=profit")).slice(0, 3)).toEqual(["CABLE", "LAMP", "SOCKET"]); expect(skus(await list("sort=margin")).slice(0, 3)).toEqual(["LAMP", "CABLE", "SOCKET"]); expect(skus(await list("sort=thin")).slice(0, 3)).toEqual(["SOCKET", "CABLE", "LAMP"])
    expect(skus(await list("sort=till")).slice(0, 2)).toEqual(["CABLE", "SOCKET"]); expect(skus(await list("sort=online")).slice(0, 2)).toEqual(["SOCKET", "PAN"]); expect(skus(await list("sort=turns"))[0]).toBe("CABLE")
    expect(skus(await list("show=thin"))).toEqual(["SOCKET"]); expect(skus(await list("show=both"))).toEqual(["SOCKET"]); expect(skus(await list("show=offline"))).toEqual(["CABLE"])
  })
  it("compares the channels only when both are chosen", async () => {
    for (const show of ["offline", "both"]) for (const channel of ["till", "online"]) { const a = await s.ask("management", `/tables/products?${MARCH}&show=${show}&channel=${channel}`); expect(a.status).toBe(400); expect(a.json.error).toContain("all channels") }
  })
  it("cuts the ranking to its first places, for others to the best in search", async () => {
    const top = async (n: string, role?: Role) => { const d = await get(`/tables/ranking?${n}`, role); return [d.whole, ...skus(d.rows)] }
    expect(await top("")).toEqual([3, "LAMP", "ROPE", "PAN"]); expect(await top("top=2")).toEqual([2, "LAMP", "ROPE"]); expect(await top("top=2&category=Kitchen")).toEqual([0])
    expect(await top("top=1", "marketing")).toEqual([1, "PAN"]); expect(await top("top=1", "store-manager")).toEqual([1, "PAN"])
  })
})

describe("without the right: refused, never unfiltered", () => {
  const ROLE = Object.keys(ROLES) as Role[], has = (role: Role, ...rights: string[]) => rights.every((r) => (ROLES[role].rights as readonly string[]).includes(r))
  const ADDRESSES = ["/filters", "/sales", "/sales/time", "/sales/by?by=category", "/products/1", "/findings", "/search", "/visits", "/measures", ...["products", "orders", "ranking", "together", "search-pages", "search-words"].flatMap((t) => [`/tables/${t}`, `/download/${t}?as=csv`])]
  const refused = async (role: Role, filter: string) => { for (const a of ADDRESSES) { const { status, json } = await s.ask(role, `${a}${a.includes("?") ? "&" : "?"}${MARCH}&${filter}`); expect([role, a, filter, status]).toEqual([role, a, filter, 403]); expect(json.error).toMatch(/Your role doesn't include/) } }
  it("status and data source need money, the supplier needs cost prices", async () => {
    for (const role of ROLE) { if (!has(role, "sales.money")) for (const f of ["status=completed", "shop=second"]) await refused(role, f); if (!has(role, "costs.see")) await refused(role, WIRES) }
  }, 30_000)
  it("the filters offer nothing that would be refused", async () => {
    for (const role of ROLE) { const d = await get("/filters", role); expect([role, d.statuses.length > 0, d.shops.length > 0, d.suppliers.length > 0]).toEqual([role, has(role, "sales.money"), has(role, "sales.money"), has(role, "costs.see")]) }
  })
  it("a stock manager may choose a supplier, in units", async () => { expect((await get(`/sales?${MARCH}&${WIRES}`, "stock-manager")).now).toMatchObject({ units: 36, orders: 3, gross: null }) })
  it("orders and selections are refused, and their fields are not there", async () => {
    const both = ["channel.till", "channel.online", "sales.units"], RULES: [string[], string[], string[]][] = [
      [["costs.see", "stock.see"], ["sort=worth"], ["worth"]], [["costs.see", "sales.money", "sales.units"], ["sort=profit", "sort=margin", "sort=thin", "show=thin"], ["profit", "margin"]],
      [["sales.units", "stock.see"], ["sort=turns"], []], [["stock.see"], [], ["turns", "stock", "days_left"]], [["costs.see"], ["show=nocost"], ["cost"]], [both, ["sort=till", "sort=online", "show=offline", "show=both"], ["units_till", "units_online", "gross_till", "gross_online"]]]
    for (const role of ROLE) {
      const { rows, sums } = await get(`/tables/products?${MARCH}`, role)
      for (const [rights, asks, fields] of RULES) {
        const may = has(role, ...rights)
        for (const q of asks) for (const a of [`/tables/products?${q}`, ...(has(role, "download") ? [`/download/products?as=csv&${q}`] : [])]) expect([role, a, (await s.ask(role, `${a}&${MARCH}`)).status]).toEqual([role, a, may ? 200 : 403])
        for (const f of fields) expect([role, f, Object.hasOwn(rows[0], f)]).toEqual([role, f, may])
      }
      if (!has(role, "costs.see")) expect([role, sums]).toEqual([role, null]); else expect([role, "worth" in sums, "profit" in sums]).toEqual([role, has(role, "stock.see"), has(role, "sales.money")])
    }
    // Units without money: which channel sold them, but not for how much.
    expect(of(await list("", "stock-manager"), "SOCKET")).toMatchObject({ units_till: 10, units_online: 2, gross_till: null, gross_online: null })
  }, 30_000)
})
