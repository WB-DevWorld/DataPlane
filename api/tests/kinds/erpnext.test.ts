import { beforeEach, describe, expect, it } from "vitest"
import { erpnext as erp } from "../../src/intake/kinds/erpnext.js"
import { type Asked, fetchAll, pretend, troubleOf } from "./pretend.js"

type Json = Record<string, any>
let lists: Record<string, Json[]>, refused: string[]
const HOME = { address: "https://erp.example", others: "online" }, KEYS = { key: "k1", secret: "s1" }, CUSTOMER = "Kofi Boateng"
const test: Record<string, (a: any, b: any) => boolean> = { "=": (a, b) => (a ?? 0) === b, ">": (a, b) => a > b, in: (a, b) => b.includes(a), "!=": (a, b) => a !== b }
const answer = ({ url, headers }: Asked): unknown => {
  const what = decodeURIComponent(url.pathname.split("/api/resource/")[1]!), q = url.searchParams
  if (headers.authorization !== "token k1:s1") return 401
  if (refused.includes(what) || / Item$/.test(what) && !q.get("parent") && what !== "Item") return 403
  if (!lists[what]) return 404
  const order = q.get("order_by")!.split(",").map((o) => o.trim().split(" ")[0]!), start = Number(q.get("limit_start")), fields = JSON.parse(q.get("fields")!) as string[]
  const rows = lists[what]!.filter((r) => (JSON.parse(q.get("filters")!) as [string, string, unknown][]).every(([f, how, v]) => test[how]!(r[f], v))).sort((a, b) => { for (const o of order) { if (a[o] < b[o]) return -1; if (a[o] > b[o]) return 1 } return 0 })
  return { data: rows.slice(start, start + Number(q.get("limit_page_length"))).map((r) => Object.fromEntries(fields.map((f) => [f, r[f] ?? null]))) }
}
const at = (n: number) => new Date(Date.UTC(2026, 11, 2) + n * 60_000).toISOString().slice(0, 19).replace("T", " ") + ".123456"
const invoice = (name: string, modified: string, more: Json = {}): Json => ({ name, modified, docstatus: 1, status: "Paid", posting_date: "2026-12-01", posting_time: "9:05:07.123456", currency: "GHS", grand_total: 100, discount_amount: 0, total_taxes_and_charges: 0, customer: CUSTOMER, customer_name: CUSTOMER, is_pos: 0, is_return: 0, is_consolidated: 0, set_warehouse: "Main - C", ...more })
const line = (parent: string, more: Json = {}): Json => ({ parent, idx: 1, item_code: "CB-1", item_name: "Cable", qty: 2, amount: 100, net_amount: 95, ...more })
const run = (name: string, cursor?: unknown, settings = {}, secrets = {}, server = answer) => { const p = pretend({ ...HOME, ...settings }, { ...KEYS, ...secrets }, server); return fetchAll(erp, p.work, name, cursor).then((r) => ({ ...r, asked: p.asked })) }
beforeEach(() => { refused = []; lists = { Item: [], "Item Group": [], Bin: [], "Item Price": [], "Sales Invoice": [], "Sales Invoice Item": [], "POS Invoice": [], "POS Invoice Item": [] } })

describe("invoices", () => {
  it("gives sales with their products, till and online, and leaves out drafts and sums of receipts", async () => {
    lists["Sales Invoice"] = [invoice("SI-1", at(1)), invoice("SI-2", at(2), { is_pos: 1, pos_profile: "Osu" }), invoice("SI-3", at(3), { docstatus: 0, status: "Draft" }), invoice("SI-4", at(4), { is_consolidated: 1 }), invoice("SI-5", at(5), { docstatus: 2, status: "Cancelled" })]
    lists["POS Invoice"] = [invoice("PI-1", at(1), { status: "Consolidated" })]
    lists["Sales Invoice Item"] = [line("SI-1"), line("SI-1", { idx: 2 }), line("SI-3")]; lists["POS Invoice Item"] = [line("PI-1")]
    const { rows, error, batches, asked } = await run("invoices")
    expect(error).toBeUndefined()
    expect(rows.orders!.map((o) => [o.number, o.channel, o.counted, o.place])).toEqual([["SI-1", "online", true, "Main - C"], ["SI-2", "till", true, "Osu"], ["SI-5", "online", false, "Main - C"], ["PI-1", "till", true, "Main - C"]])
    expect(rows.orders![0]!.placed_at).toBe("2026-12-01T09:05:07.000Z")
    expect(rows.order_lines!.map((l) => [l.order, l.line, l.subtotal, l.total])).toEqual([["SI-1", "1", 100, 95], ["SI-1", "2", 100, 95], ["PI-1", "1", 100, 95]])
    expect(JSON.stringify(batches)).not.toContain("Kofi"); expect(asked.map((a) => a.url.search).join()).not.toMatch(/customer|contact|owner/)
    expect((await run("invoices", null, { pos_invoices: "no" })).rows.orders!.map((o) => o.number)).toEqual(["SI-1", "SI-2", "SI-4", "SI-5"])
  })
  it("knows a returning customer only by a print", async () => {
    lists["Sales Invoice"] = [invoice("SI-1", at(1)), invoice("SI-2", at(2)), invoice("SI-3", at(3), { customer: "Walk-in" })]
    const { rows, batches } = await run("invoices", null, { walk_ins: "walk-in" }, { buyer_word: "long random" }), [a, b, c] = rows.orders!
    expect(a!.buyer).toMatch(/^c[0-9a-f]{24}$/); expect(a!.buyer).toBe(b!.buyer); expect(c!.buyer).not.toBe(a!.buyer); expect([a!.buyer_known, c!.buyer_known]).toEqual([true, false])
    expect(JSON.stringify(batches)).not.toMatch(/Kofi|Walk-in/)
  })
  it("gives returns after all sales, and takes a cancelled return back", async () => {
    lists["Sales Invoice"] = [invoice("R-1", at(1), { is_return: 1, status: "Return", return_against: "SI-1", grand_total: -50 }), invoice("SI-1", at(2), { status: "Credit Note Issued" })]
    lists["Sales Invoice Item"] = [line("R-1", { qty: -1, amount: -50, net_amount: -50 })]
    const first = await run("invoices"), kinds = first.batches.filter((b) => b.rows.length).map((b) => b.record)
    expect(kinds).toEqual(["orders", "refunds", "refund_lines"])
    expect(first.rows.refunds).toEqual([expect.objectContaining({ number: "R-1", order: "SI-1", amount: 50 })]); expect(first.rows.refund_lines![0]).toMatchObject({ quantity: 1, amount: 50 })
    Object.assign(lists["Sales Invoice"]![0]!, { docstatus: 2, status: "Cancelled", modified: at(900) })
    expect((await run("invoices", first.cursor)).rows.refunds![0]).toMatchObject({ number: "R-1", amount: 0 })
  })
  it("pages, goes on after a break, and brings a change again", async () => {
    lists["Sales Invoice"] = Array.from({ length: 230 }, (_, i) => invoice(`SI-${1000 + i}`, at(i)))
    let calls = 0
    const first = await run("invoices", null, {}, {}, (a) => (++calls === 5 ? "broken" : answer(a)) as never), second = await run("invoices", first.cursor)
    expect(first.error).toMatchObject({ again: true }); expect(first.rows.orders!.length).toBeGreaterThan(90)
    expect(new Set([...first.rows.orders!, ...second.rows.orders!].map((o) => o.number)).size).toBe(230)
    Object.assign(lists["Sales Invoice"]![7]!, { docstatus: 2, status: "Cancelled", modified: at(5000) })
    expect((await run("invoices", second.cursor)).rows.orders!.at(-1)).toMatchObject({ number: "SI-1007", status: "cancelled", counted: false })
  })
  it("reckons with ERPNext's own clock", async () => {
    lists["Sales Invoice"] = [invoice("SI-1", at(1), { posting_time: "0:30:00" })]
    expect((await run("invoices", null, { hours: "1" })).rows.orders![0]).toMatchObject({ placed_at: "2026-11-30T23:30:00.000Z", day: "2026-11-30" })
  })
})

describe("items, stock and costs", () => {
  beforeEach(() => {
    lists["Item Group"] = [{ name: "All Item Groups" }, { name: "Phones", parent_item_group: "All Item Groups" }, { name: "Cases, covers", parent_item_group: "Phones" }]
    lists.Item = [{ name: "CB-1", item_name: "Cable", item_group: "Cases, covers", modified: at(1), creation: at(0), stock_uom: "Nos", image: "/files/a.png" }, { name: "TS-R", item_name: "Case red", variant_of: "TS", item_group: "All Item Groups", modified: at(2), creation: at(0), disabled: 1, stock_uom: "Nos" }]
    lists.Bin = [{ name: "b1", item_code: "CB-1", warehouse: "Main - C", actual_qty: 3, stock_value: 30 }, { name: "b2", item_code: "CB-1", warehouse: "Osu - C", actual_qty: 1, stock_value: 14 }, { name: "b3", item_code: "TS-R", warehouse: "Main - C", actual_qty: 0, stock_value: 0 }]
  })
  it("gives items and stock for each warehouse", async () => {
    expect((await run("items")).rows.products).toEqual([expect.objectContaining({ number: "CB-1", categories: ["Phones > Cases covers"], picture: "https://erp.example/files/a.png", kind: "simple" }), expect.objectContaining({ number: "TS-R", parent: "TS", kind: "variation", state: "disabled" })])
    expect((await run("stock")).rows.stock!.map((s) => [s.number, s.place, s.quantity, s.state])).toEqual([["CB-1", "Main - C", 3, "in"], ["CB-1", "Osu - C", 1, "in"], ["TS-R", "Main - C", 0, "out"]])
  })
  it("reckons cost from the stock's value, with a new date only when it changes", async () => {
    const first = await run("costs")
    expect(first.rows.costs).toEqual([expect.objectContaining({ number: "CB-1", cost: 11, since: "2026-12-20" })])
    const later = pretend(HOME, KEYS, answer, "2026-12-21T12:00:00Z"); expect((await fetchAll(erp, later.work, "costs", first.cursor)).rows.costs![0]).toMatchObject({ since: "2026-12-20" })
    const much = pretend(HOME, KEYS, answer, "2027-01-21T12:00:00Z"); expect((await fetchAll(erp, much.work, "costs", first.cursor)).rows.costs).toEqual([])
    lists.Bin![0]!.stock_value = 46; expect((await fetchAll(erp, much.work, "costs", first.cursor)).rows.costs![0]).toMatchObject({ cost: 15, since: "2027-01-21" })
  })
  it("reads a buying price list, for single pieces only", async () => {
    const price = { buying: 1, price_list: "Buying", currency: "USD", creation: at(0), modified: at(1), uom: "Nos" }
    lists["Item Price"] = [{ ...price, name: "p1", item_code: "CB-1", price_list_rate: 7, valid_from: "2026-11-01" }, { ...price, name: "p2", item_code: "CB-1", price_list_rate: 70, uom: "Box" }, { ...price, name: "p3", item_code: "TS-R", price_list_rate: 9, price_list: "Selling" }]
    expect((await run("costs", null, { price_list: "Buying" })).rows.costs).toEqual([expect.objectContaining({ number: "CB-1", cost: 7, currency: "USD", since: "2026-11-01" })])
  })
})

it("takes empty lists, and says which right is missing", async () => {
  for (const name of ["items", "stock", "costs", "invoices"]) expect((await run(name)).error).toBeUndefined()
  lists.Item = [{ name: "CB-1", item_name: "Cable" }]; refused = ["POS Invoice"]
  expect(await erp.test(pretend(HOME, KEYS, answer).work)).toMatch(/We may not read: POS Invoice/)
  const words = await troubleOf(erp.test(pretend(HOME, { key: "k", secret: "wrong" }, answer).work)); expect(words).toMatch(/refuses our key/); expect(words).not.toMatch(/wrong/)
})
