import { readSheet } from "read-excel-file/node"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { Right, Role } from "../../src/access/rights.js"
import { PRODUCT_SHOW, PRODUCT_SORTS } from "../../src/insight/products.js"
import { BY } from "../../src/insight/sales.js"
import { CHANCES, SEARCH_SORTS } from "../../src/insight/search.js"
import { stock, type World, world } from "./world.js"

/**
 * What a person may not see must not change a single letter of what they do see: not the order of rows, not a count, a
 * date, a growth or a finding. So everything is asked, the hidden records are changed, and everything is asked again.
 */
let w: World
beforeAll(async () => { w = await world(); await stock(w) }, 60_000)
afterAll(() => w?.stop())

const MARCH = "from=2026-03-01&to=2026-03-31"
function everything(): string[] {
  const looks = ["", MARCH, `${MARCH}&compare=year`, `${MARCH}&compare=none`, "last=all", "last=month", "last=7", `${MARCH}&channel=till`, `${MARCH}&channel=online`, `${MARCH}&category=Category1`, `${MARCH}&brand=Brand1`, `${MARCH}&supplier=SENTINEL-SUPPLIER-1`, `${MARCH}&currency=USD`,
    `${MARCH}&payment=TILL-PAY`, `${MARCH}&payment=ONLINE-PAY`, `${MARCH}&place=TILL-PLACE`, `${MARCH}&status=cancelled`, `${MARCH}&shop=safe`]
  const single = ["/filters", "/sales", "/sales/time?step=day", "/sales/time?step=week", ...BY.map((b) => `/sales/by?by=${b}`), "/orders/1", "/orders/2", "/orders/999", ...Array.from({ length: 12 }, (_, i) => `/products/${i + 1}`), "/search", "/search/words", "/visits", "/findings", "/measures", "/tables/products", "/tables/orders", "/tables/orders?all=yes", "/tables/search-pages", "/tables/search-words", "/tables/together", "/tables/ranking"]
  const more = [...PRODUCT_SORTS.map((x) => `/tables/products?sort=${x}`), ...PRODUCT_SHOW.flatMap((x) => [`/tables/products?show=${x}`, `/tables/products?show=${x}&size=2&page=2`]), "/tables/products?q=product%201", ...["newest", "oldest", "largest", "smallest"].map((x) => `/tables/orders?sort=${x}`), "/tables/orders?q=TILL", "/tables/orders?q=ONLINE", "/tables/orders?product=2", "/tables/together?product=2",
    ...SEARCH_SORTS.flatMap((x) => [`/tables/search-pages?sort=${x}`, `/tables/search-words?sort=${x}`]), ...Object.keys(CHANCES).map((x) => `/tables/search-pages?chance=${x}`), "/tables/ranking?top=3", "/tables/ranking?part=SENTINEL-RANK-PART", "/tables/ranking?part=Seen", "/tables/ranking?q=product",
    ...["products", "orders", "search-pages", "search-words", "together", "ranking"].flatMap((t) => [`/download/${t}?as=csv`, `/download/${t}?as=xlsx`])]
  const join = (a: string, b: string) => (b ? `${a}${a.includes("?") ? "&" : "?"}${b}` : a)
  return [...single.flatMap((a) => looks.map((l) => join(a, l))), ...more.map((a) => join(a, MARCH)), "/me", "/freshness", "/quality", "/sources", "/sources/runs", "/views"]
}
async function answers(id: string) {
  const out: Record<string, string> = {}, paths = everything()
  for (let i = 0; i < paths.length; i += 8) await Promise.all(paths.slice(i, i + 8).map(async (p) => {
    const a = await w.as(id, p), whole = p.includes("as=xlsx") && a.status === 200 ? JSON.stringify(await readSheet(a.bytes)) : a.text
    out[p] = `${a.status} ${whole}`
  }))
  return out
}
/** Changes the records in a transaction-like way: a copy is kept beside them and put back. */
const SALES = ["orders", "order_lines", "refunds", "refund_lines"]
const CHANGE: Record<string, string[]> = {
  sales: ["delete from facts.refund_lines", "delete from facts.refunds where id % 2 = 0", "update facts.refunds set amount = amount * 9", "delete from facts.order_lines where order_id % 5 = 1", "update facts.order_lines set total = total * 7 + product_id, quantity = quantity * 40, day = day - 20", "update facts.orders set total = total * 7, day = day - 20, status = 'other', payment = 'x', place = 'y', staff = 'z'"],
  money: ["update facts.orders set total = total * 7, discount = 9, payment = 'x', place = 'y', staff = 'z', number = 'n' || id, status = 'other'", "update facts.order_lines set total = total * 7 + product_id, name = 'other'", "delete from facts.refund_lines", "delete from facts.refunds"],
  staff: ["update facts.orders set staff = 'z' || id"],
  costs: ["delete from facts.costs where product_id % 2 = 0", "update facts.costs set cost = cost * 5, supplier = 'other'"],
  ranking: ["update facts.ranked set place = 20 - place, part = 'other', confidence = 'low', shop_action = 'other', score = 1, sales_score = 2, commercial_score = 3, why_sales = 'other', why_part = 'other'"],
  "ranking's money": ["update facts.ranked set score = 1, sales_score = 2, commercial_score = 3, why_sales = 'other', why_part = 'other'"],
  "money figures": ["update facts.measures set value = 1 where kind = 'money'"], "system figures": ["update facts.measures set value = 1 where kind in ('system', 'security')"],
  ...Object.fromEntries(["till", "online"].map((c) => [c, [`delete from facts.refund_lines where channel = '${c}'`, `delete from facts.refunds where channel = '${c}'`, `delete from facts.order_lines where channel = '${c}' and order_id % 5 < 2`, `update facts.order_lines set total = total * 7 + product_id, quantity = quantity * 40, day = day + 30 where channel = '${c}'`, `update facts.orders set total = total * 7, day = day + 30, status = 'other', payment = 'x', place = 'y', staff = 'z', currency = 'EUR' where channel = '${c}'`]])),
  "stock counts": ["update facts.stock set quantity = quantity * 3 + 1"],
}
async function silent(id: string, hidden: string[]) {
  const tables = [...SALES, "costs", "ranked", "measures", "stock"], before = await answers(id)
  for (const t of tables) await w.db.query(`create table public.kept_${t} as select * from facts.${t}`)
  try {
    for (const h of hidden) for (const sql of CHANGE[h]!) await w.db.query(sql)
    const after = await answers(id), other = Object.keys(before).filter((p) => before[p] !== after[p])
    return { other, before, after }
  } finally {
    await w.db.query(`truncate ${tables.map((t) => `facts.${t}`).join(", ")}`)
    for (const t of tables) { await w.db.query(`insert into facts.${t} overriding system value select * from public.kept_${t}`); await w.db.query(`drop table public.kept_${t}`) }
  }
}
const CASES: [string, Role, { also?: Right[]; without?: Right[] }, string[]][] = [
  ...(["viewer", "marketing", "data-admin"] as const).map((r): [string, Role, object, string[]] => [r, r, {}, ["sales", "costs", "ranking", "money figures"]]),
  ["stock manager", "stock-manager", {}, ["money", "ranking's money", "money figures"]],
  ["store manager", "store-manager", {}, ["online", "costs", "ranking", "system figures"]],
  ["online shop manager", "online-manager", {}, ["till", "costs", "ranking", "system figures"]],
  ["sales analyst", "sales-analyst", {}, ["staff", "costs", "system figures"]],
  ["management", "management", {}, ["system figures"]],
  ["viewer, stock", "viewer", {}, ["stock counts"]],
  // Single rights taken away or added.
  ["management without costs", "management", { without: ["costs.see"] }, ["costs"]],
  ["management without staff", "management", { without: ["staff.see"] }, ["staff"]],
  ["management without money", "management", { without: ["sales.money"] }, ["money", "ranking's money", "money figures"]],
  ["management without units", "management", { without: ["sales.units"] }, ["sales", "ranking", "money figures"]],
  ["management without the till", "management", { without: ["channel.till"] }, ["till", "ranking"]],
  ["management without online", "management", { without: ["channel.online"] }, ["online", "ranking"]],
  ["management without channels", "management", { without: ["channel.online", "channel.till"] }, ["sales", "ranking"]],
  ["management without stock", "management", { without: ["stock.see"] }, ["stock counts"]],
  ["stock manager of the till", "stock-manager", { without: ["channel.online"] }, ["online", "money", "ranking"]],
  ["viewer with orders alone", "viewer", { also: ["orders.see", "staff.see", "sales.money", "channel.till", "channel.online"] }, ["sales", "ranking", "money figures"]],
  ["viewer with the source pages", "viewer", { also: ["sources.see", "sources.manage", "download"] }, ["sales", "costs", "ranking", "money figures"]],
  ["viewer with costs", "viewer", { also: ["costs.see", "stock.see", "sources.see"] }, ["sales", "ranking", "money figures"]],
]
describe("what is hidden changes nothing in what is shown", () => {
  it.each(CASES)("%s", async (_, role, more, hidden) => {
    const { other, before, after } = await silent(await w.person(role, more), hidden)
    // Without any channel some of these fail instead of refusing, which has a test of its own below.
    if (!["channel.till", "channel.online"].every((c) => more.without?.includes(c as Right))) expect(Object.entries(before).filter(([, a]) => a.startsWith("5")).map(([p]) => p), "faults").toEqual([])
    expect(other.map((p) => { const at = Math.max(0, [...before[p]!].findIndex((c, i) => c !== after[p]![i]) - 120); return `${p}\n  ${before[p]!.slice(at, at + 300)}\n  ${after[p]!.slice(at, at + 300)}` })).toEqual([])
  }, 120_000)
  it("refuses sales to somebody without a channel", async () => { expect((await w.as(await w.person("management", { without: ["channel.till", "channel.online"] }), "/sales")).status).toBe(403) })
  it("would notice a change that may be seen", async () => { expect((await silent(await w.person("management"), ["sales"])).other.length).toBeGreaterThan(100) }, 120_000)
})
