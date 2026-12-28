import type { Router } from "express"
import { readFileSync } from "node:fs"
import type { Right, Role } from "../../src/access/rights.js"
import { Sessions } from "../../src/access/session.js"
import { ORIGIN, start } from "../start.js"

/** Values that stand nowhere else, so that one look for them in a whole answer is enough. All made up. */
export const TILL = ["71311.17", "TILL-PLACE", "TILL-PAY", "TILL-LINE", "STAFF-770077", "TILL-NR"], ONLINE = ["82422.29", "ONLINE-PAY", "ONLINE-LINE", "ONLINE-NR"]
export const COSTS = ["6313.37", "SENTINEL-SUPPLIER"], RANKED = ["SENTINEL-RANK-SALES", "SENTINEL-RANK-PART", "SENTINEL-RANK-SHOP"], MONEY_FIGURE = ["5544332"]

/** The server on a database of its own. A person is chosen with the cookie `person=<id>` and then read the usual way from app.people, so that single rights and switched-off people can be tried too. */
export async function world() {
  const s = await start(), sessions = s.app.get(Sessions), usual = sessions.visitor.bind(sessions)
  sessions.visitor = async (cookie) => { const id = /person=([\w-]+)/.exec(cookie ?? "")?.[1]; return id ? sessions.known({ id, name: null, email: null }) : usual(cookie) }
  let n = 0
  const person = async (role: Role, o: { also?: Right[]; without?: Right[]; active?: boolean } = {}) => {
    const id = `99999999-9999-4999-8999-${String(++n).padStart(12, "0")}`
    await s.db.query("insert into app.people (id, name, role, also, without, active) values ($1, $2, $3, $4, $5, $6)", [id, `Person ${n}`, role, o.also ?? [], o.without ?? [], o.active ?? true])
    return id
  }
  const as = (id: string | null, path: string, init: RequestInit = {}) => s.ask(null, path, { ...init, headers: { ...(id ? { cookie: `person=${id}` } : {}), ...init.headers } })
  const sendAs = (id: string | null, path: string, body: unknown, method = "POST") => as(id, path, { method, headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify(body) })
  return { ...s, person, as, sendAs }
}
export type World = Awaited<ReturnType<typeof world>>

/** Every address of the running server, as "GET /sales". */
export function addresses(w: World): string[] {
  const router = (w.app.getHttpAdapter().getInstance() as { router: Router }).router
  return (router.stack as unknown as { route?: { path: string; methods: Record<string, boolean> } }[]).flatMap(({ route }) => (route ? Object.keys(route.methods).filter((m) => route.methods[m]).map((m) => `${m.toUpperCase()} ${route.path}`) : [])).sort()
}
/** The names behind /tables/:table and /download/:table. */
export const tableNames = () => [...readFileSync(new URL("../../src/insight/insight.controller.ts", import.meta.url), "utf8").matchAll(/^ {2}"?([\w-]+)"?: \{ needs:/gm)].map((m) => m[1]!)

/** Enough of everything that every screen, choice and finding has something to say. */
export async function stock(w: World) {
  const { json: { id } } = await w.send("super-admin", "/sources", { kind: "files", name: "Safety shop", shop: "safe" })
  await w.db.query(`insert into facts.shops values ('safe', 'safe') on conflict do nothing`)
  await w.db.query(`insert into facts.products (shop, number, name, sku, state, brand, price, currency, path, address, run_id) select 'safe', i::text, 'Product ' || i, 'SKU' || i, 'publish', 'Brand' || i % 3, 10 + i, 'GHS', '/p/' || i, 'https://shop.example/p/' || i, 1 from generate_series(1, 12) i`)
  await w.db.query(`insert into facts.product_categories (product_id, category) select id, 'Category' || id % 4 from facts.products`)
  await w.db.query(`insert into facts.stock (product_id, quantity, state, at, run_id) select id, case when id % 5 = 0 then 0 else id * 3 end, case when id % 4 = 0 then 'out' else 'in' end, '2026-03-31', 1 from facts.products`)
  await w.db.query(`insert into facts.costs (product_id, since, cost, currency, supplier, run_id) select id, '2026-01-01', case when id % 3 = 0 then 6313.37 else 4 + id end, 'GHS', 'SENTINEL-SUPPLIER-' || id % 2, 1 from facts.products where id % 6 <> 1`)
  // Till and online by turns, from January to the end of March.
  await w.db.query(`insert into facts.orders (shop, number, channel, placed_at, day, status, counted, currency, total, discount, payment, place, staff, run_id)
    select 'safe', case when i % 2 = 0 then 'TILL-NR-' else 'ONLINE-NR-' end || i, case when i % 2 = 0 then 'till' else 'online' end, d + interval '10 hours', d::date, case when i % 9 = 0 then 'cancelled' else 'completed' end, i % 9 <> 0, case when i % 13 = 0 then 'USD' else 'GHS' end,
      case when i % 2 = 0 then 71311.17 else 82422.29 end + i % 3, 1, case when i % 2 = 0 then 'TILL-PAY' else 'ONLINE-PAY' end, case when i % 2 = 0 then 'TILL-PLACE' end, case when i % 2 = 0 then 'STAFF-770077' end, 1
    from generate_series(1, 180) i cross join lateral (select timestamptz '2026-03-31 00:00+00' - make_interval(days => i / 2) as d) x`)
  await w.db.query(`insert into facts.order_lines (order_id, line, product_id, product_number, name, quantity, total, channel, day, counted, currency)
    select o.id, k::text, p.id, p.number, upper(o.channel) || '-LINE', 1 + (o.id * k) % 7, o.total / 3, o.channel, o.day, o.counted, o.currency from facts.orders o cross join generate_series(1, 3) k
    join facts.products p on p.number = ((case k when 3 then 1 + (o.id / 5) % 10 else (o.id % 4) * 2 + k end))::text`)
  await w.db.query(`insert into facts.refunds (shop, number, order_id, refunded_at, day, amount, currency, channel, counted, run_id) select 'safe', 'R' || id, id, placed_at, day, total / 2, currency, channel, counted, 1 from facts.orders where id % 8 in (0, 3)`)
  await w.db.query(`insert into facts.refund_lines (refund_id, line, product_id, name, quantity, amount, channel, day, counted) select r.id, '1', l.product_id, l.name, 1, r.amount, r.channel, r.day, r.counted from facts.refunds r join facts.order_lines l on l.order_id = r.order_id and l.line = '1'`)
  await w.db.query(`insert into facts.search_pages (property, span, first_day, last_day, path, address, clicks, impressions, position, product_id, sure, run_id) select 'shop.example', 'day', d, d, p.path, p.address, p.id * 2 % 9, 40 + p.id, 1 + p.id, p.id, true, 1 from facts.products p, generate_series(date '2026-01-01', '2026-03-30', '1 day') d`)
  await w.db.query(`insert into facts.search_words (property, span, first_day, last_day, word, clicks, impressions, position, run_id) select 'shop.example', 'day', d, d, x, 2, 50, 7, 1 from unnest(array['buy brand1 lamp', 'lamp price', 'how to lamp', '=cmd|lamp']) x, generate_series(date '2026-01-01', '2026-03-30', '1 day') d`)
  await w.db.query(`insert into facts.search_totals (property, span, first_day, last_day, clicks, impressions, position, run_id) select 'shop.example', 'day', d, d, 20, 900, 5, 1 from generate_series(date '2026-01-01', '2026-03-30', '1 day') d`)
  await w.db.query(`insert into facts.visits (site, day, visits, run_id) select 'shop.example', d, 77, 1 from generate_series(date '2026-01-01', '2026-03-30', '1 day') d`)
  await w.db.query(`insert into facts.measures (source_id, name, at, value, kind, run_id) values ($1, 'Total', '2026-03-05', 5544332, 'money', 1), ($1, 'Load', '2026-03-05', 11, 'system', 1), ($1, 'Threats', '2026-03-05', 12, 'security', 1), ($1, 'Open days', '2026-03-05', 13, 'business', 1)`, [id])
  await w.db.query(`with k as (insert into facts.rankings (name, made_at, current, run_id) values ('Ranking', '2026-03-31', true, 1) returning id)
    insert into facts.ranked (ranking_id, product_id, search_score, growth_score, search_part, why_search, action, place, part, confidence, shop_action, score, sales_score, commercial_score, why_sales, why_part)
    select k.id, p.id, 90 - p.id, p.id, 'Seen', 'Shown often', 'Write', 13 - p.id, 'SENTINEL-RANK-PART', 'high', 'SENTINEL-RANK-SHOP', 50, 51, 52, 'SENTINEL-RANK-SALES', 'SENTINEL-RANK-SALES' from k, facts.products p`)
  await w.db.query("analyze")
  return id as number
}
