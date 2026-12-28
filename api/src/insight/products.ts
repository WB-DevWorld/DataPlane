import type { Person } from "../access/rights.js"
import type { Tx } from "../base/database.js"
import { refuse } from "../base/refuse.js"
import { change, type Look, ordersWhere, productsWhere, values } from "./look.js"
import { overTime } from "./sales.js"
import { NO_CLICKS, pages as searchPages, perProduct } from "./search.js"

const SORTS = {
  name: "name", gross: "gross desc nulls last", units: "units desc nulls last", growth: "growth desc nulls last", decline: "growth asc nulls last", last: "last_sale desc nulls last", oldest: "last_sale asc nulls last",
  clicks: "clicks desc nulls last", impressions: "impressions desc nulls last", stock: "stock desc nulls last", left: "days_left asc nulls last", place: "place asc nulls last", price: "price desc nulls last",
  worth: "worth desc nulls last", profit: "profit desc nulls last", margin: "margin desc nulls last", thin: "margin asc nulls last", turns: "turns desc nulls last", till: "units_till desc nulls last", online: "units_online desc nulls last",
} as const
export type ProductSort = keyof typeof SORTS
export const PRODUCT_SORTS = Object.keys(SORTS) as ProductSort[]
/** reorder: sells, and lasts less than three weeks. wanted: out, but sold in this time. resting: in stock, nothing sold in this time. zero: shown as in stock, none counted. sought: 100 clicks or more, nothing sold in this time. offline: sells in the shop, hardly found online. both: sold in both channels. thin: earns less than a tenth of its price. */
export const PRODUCT_SHOW = ["all", "sold", "unsold", "reorder", "wanted", "resting", "sought", "nocost", "zero", "offline", "both", "thin"] as const
export type ProductsAsked = { q?: string | undefined; sort?: ProductSort | undefined; show?: (typeof PRODUCT_SHOW)[number] | undefined; page: number; size: number; /** Adds `fits`: every selection of PRODUCT_SHOW that the product is in. For findings, which need them all at once. */ fits?: boolean }

/** Our rule for prices, in percent on top of the cost. Where no cost price is recorded, the cost is calculated back from the price. Both are told apart. */
const markup = () => { const n = Number(process.env.USUAL_MARKUP); return n > 0 ? n / 100 : null }

/** Fees and book-keeping entries among the products, by number: they have no cost and no profit. */
const notGoods = () => (process.env.NOT_GOODS ?? "").split(",").map((x) => x.trim()).filter(Boolean)

export async function products(tx: Tx, l: Look, a: ProductsAsked, me: Person) {
  const v = values(), has = me.rights, units = l.reach.sales !== "none", money = l.reach.sales === "money", stock = has.has("stock.see"), costs = has.has("costs.see"), google = has.has("search.see"), rule = costs ? markup() : null
  const sort = a.sort ?? (money ? "gross" : units ? "units" : google ? "clicks" : "name"), show = a.show ?? "all"
  if (!units && (["gross", "units", "growth", "decline", "last", "oldest", "left"].includes(sort) || ["sold", "unsold", "reorder", "wanted", "resting", "sought"].includes(show)) || !money && sort === "gross" || !l.reach.ranking && sort === "place" || !stock && (["stock", "left"].includes(sort) || ["reorder", "wanted", "resting", "zero"].includes(show)) || !costs && show === "nocost"
    || !(costs && stock) && sort === "worth" || !(costs && money) && (["profit", "margin", "thin"].includes(sort) || show === "thin") || !(units && stock) && sort === "turns" || !l.reach.ranking && (["till", "online"].includes(sort) || ["offline", "both"].includes(show))
    || !google && (["clicks", "impressions"].includes(sort) || ["sought", "offline"].includes(show))) refuse("Your role doesn't include this order or selection.", 403)
  // With one channel chosen, the other one is not empty but unknown, and every product would look weak there.
  const pair = l.channels.length === 2
  if (!pair && ["offline", "both"].includes(show)) refuse("Choose all channels to compare the shop with the website.")
  const from = money ? "facts.order_lines" : "facts.units", counted = money ? `counted and currency = ${v.$(l.currency)} and ${ordersWhere(l, v.$, "order_id").map((w) => `${w} and`).join("")}` : "", by = rule ? `${v.$(1 + rule)}::numeric` : "null::numeric", clicks = google ? await perProduct(tx, l, v.$) : { set: null, sql: NO_CLICKS }
  // Before a discount the price followed the rule; the discount comes out of the profit.
  const LINE_COST = `case when recorded is not null then quantity * recorded when goods then coalesce(nullif(subtotal, 0), total) / ${by} end`, NO_COST = "null::numeric as spent, null::numeric as recorded_gross, null::numeric as recorded_profit"
  const sold = (r: { from: string; to: string }) => `select product_id, sum(quantity) as units, ${money ? "sum(total)" : "null::numeric"} as gross, count(distinct order_id)::int as orders,
      sum(quantity) filter (where channel = 'till') as units_till, sum(quantity) filter (where channel = 'online') as units_online, ${money ? "sum(total) filter (where channel = 'till')" : "null::numeric"} as gross_till, ${money ? "sum(total) filter (where channel = 'online')" : "null::numeric"} as gross_online, ${money && costs ? `case when bool_and(${LINE_COST} is not null) then sum(${LINE_COST}) end as spent, sum(total) filter (where recorded is not null) as recorded_gross, sum(total - quantity * recorded) as recorded_profit` : NO_COST} from ${from} ${money && costs ? "left join item on item.id = coalesce(choice_id, product_id)" : ""} where ${counted} day between ${v.$(r.from)} and ${v.$(r.to)} group by 1`
  const nothing = `select null::bigint as product_id, null::numeric as units, null::numeric as gross, null::int as orders, null::numeric as units_till, null::numeric as units_online, null::numeric as gross_till, null::numeric as gross_online, ${NO_COST} where false`
  const where = ["p.parent_id is null"], q = a.q?.trim()
  if (q) { const like = v.$(`%${q.replace(/[%_\\]/g, "\\$&")}%`), same = v.$(q.toLowerCase()); where.push(`(p.name ilike ${like} or lower(p.sku) = ${same} or p.number = ${same} or exists (select from facts.products c where c.parent_id = p.id and (lower(c.sku) = ${same} or c.number = ${same})))`) }
  where.push(...productsWhere(l, v.$, "p.id"))
  const picks = { all: "true", sold: "units > 0", unsold: "coalesce(units, 0) = 0", reorder: "units > 0 and stock > 0 and days_left < 21", wanted: "units > 0 and stock_state = 'out'", resting: "coalesce(units, 0) = 0 and stock > 0", sought: "coalesce(units, 0) = 0 and clicks >= 100", nocost: "cost_from is distinct from 'recorded'", zero: "stock_state = 'in' and stock <= 0",
    offline: pair ? "units_till >= 20 and coalesce(clicks, 0) < 10 and coalesce(units_online, 0) = 0" : "false", both: pair ? "units_till > 0 and units_online > 0" : "false", thin: "gross > 0 and margin < 0.1" }
  const rows = await tx.query<Record<string, unknown> & { whole: number }>(`with priced as (select distinct on (product_id) product_id, cost from facts.costs where currency = ${v.$(l.currency)} order by product_id, since desc),
      -- A cost written on a product whose sizes differ in price can't be that of each size, so then the rule is better.
      item as materialized (select i.id, coalesce(i.parent_id, i.id) as of_product, i.parent_id is not null as is_choice, g.goods, case when g.goods then case when ${rule ? "o.differ" : "false"} then case when i.parent_id is not null then k.cost end else coalesce(k.cost, kp.cost) end end as recorded,
          case when g.goods and coalesce(i.currency, u.currency) = ${v.$(l.currency)} then coalesce(nullif(i.price, 0), nullif(u.price, 0)) / ${by} end as calculated
        from facts.products i left join facts.products u on u.id = i.parent_id cross join lateral (select coalesce(u.number, i.number) <> all (${v.$(notGoods())}::text[]) as goods) g
        left join (select parent_id, count(distinct price) > 1 as differ from facts.products where parent_id is not null group by 1) o on o.parent_id = coalesce(i.parent_id, i.id)
        left join priced k on k.product_id = i.id left join priced kp on kp.product_id = i.parent_id),
      sold as (${units ? sold(l) : nothing}), was as (${units && l.before ? sold(l.before) : nothing}), clicked as (${clicks.sql}),
      last as (${units ? `select product_id, max(day) as last_sale from ${from} ${money ? "where counted" : ""} group by 1` : "select null::bigint as product_id, null::date as last_sale where false"}),
      -- A product with choices has what its choices have.
      kept as (select coalesce(c.parent_id, c.id) as product_id, sum(s.quantity) filter (where c.parent_id is not null) as choices, sum(s.quantity) filter (where c.parent_id is null) as own, bool_or(s.state = 'in') filter (where c.parent_id is not null) as choice_in, bool_or(s.state = 'in') filter (where c.parent_id is null) as own_in, bool_or(c.parent_id is not null) as has_choices,
        -- One size without a cost price makes the worth unknown: a part of it would look like the whole.
        case when count(*) filter (where s.quantity > 0 and is_choice and coalesce(recorded, calculated) is null) = 0 then sum(s.quantity * coalesce(recorded, calculated)) filter (where s.quantity > 0 and is_choice) end as choices_worth, sum(s.quantity * coalesce(recorded, calculated)) filter (where s.quantity > 0 and not is_choice) as own_worth,
        sum(s.quantity * recorded) filter (where s.quantity > 0 and is_choice) as choices_recorded, sum(s.quantity * recorded) filter (where s.quantity > 0 and not is_choice) as own_recorded
        from facts.stock s join facts.products c on c.id = s.product_id join item on item.id = c.id group by 1),
      paid as (select of_product as product_id, ${rule ? "coalesce(avg(coalesce(recorded, calculated)) filter (where is_choice), max(coalesce(recorded, calculated)) filter (where not is_choice))" : "coalesce(max(recorded) filter (where not is_choice), avg(recorded))"} as cost, count(recorded) as known, count(*) filter (where recorded is null and calculated is not null and (is_choice or not has_choices)) as worked_out
        from (select *, bool_or(is_choice) over (partition by of_product) as has_choices from item) i group by 1),
      x as (select p.id, p.number, p.sku, p.name, p.state, p.brand, p.price, p.currency, p.picture, (select string_agg(category, ', ' order by category) from facts.product_categories c where c.product_id = p.id and c.lowest) as categories,
          sold.units, sold.gross, sold.orders, sold.units_till, sold.units_online, sold.gross_till, sold.gross_online, was.units as units_before, was.gross as gross_before, ${money ? "case when was.gross > 0 then (coalesce(sold.gross, 0) - was.gross) / was.gross end" : "case when was.units > 0 then (coalesce(sold.units, 0) - was.units) / was.units end"} as growth, last.last_sale,
          clicked.clicks, clicked.impressions, clicked.position, ${l.reach.ranking ? "r.place, r.part" : "null::int as place, null::text as part"},
          case when kept.has_choices then coalesce(choices, own) else own end as stock, case when kept.has_choices then case when choice_in then 'in' else 'out' end when own_in then 'in' when own_in is false then 'out' end as stock_state,
          case when kept.has_choices and choices is not null then choices_worth else own_worth end as worth, case when kept.has_choices and choices is not null then choices_recorded else own_recorded end as worth_recorded, round(paid.cost, 2) as cost, case when paid.cost is null then null when worked_out = 0 then 'recorded' when known = 0 then 'calculated' else 'both' end as cost_from, sold.spent, sold.recorded_gross, sold.recorded_profit
        from facts.products p left join sold on sold.product_id = p.id left join was on was.product_id = p.id left join last on last.product_id = p.id left join clicked on clicked.product_id = p.id left join kept on kept.product_id = p.id left join paid on paid.product_id = p.id
          ${l.reach.ranking ? "left join facts.rankings k on k.current left join facts.ranked_place r on r.ranking_id = k.id and r.product_id = p.id" : ""} where ${where.join(" and ")}),
      y as (select x.*, case when units > 0 and stock >= 0 then round(stock / (units / ${v.$(l.days)}::numeric)) end as days_left,
        case when units > 0 and stock > 0 then units * 365 / ${v.$(l.days)}::numeric / stock end as turns, gross - spent as profit, case when gross > 0 then (gross - spent) / gross end as margin from x)
    select *, ${a.fits ? `array_remove(array[${Object.entries(picks).map(([k, is]) => `case when ${is} then '${k}' end`).join(", ")}], null) as fits,` : ""} count(*) over ()::int as whole, sum(worth) over () as all_worth, (count(*) filter (where stock > 0 and worth is null) over ())::int as unpriced, sum(profit) over () as all_profit, sum(gross) over () as all_gross, sum(gross) filter (where profit is not null) over () as priced_gross, sum(worth_recorded) over () as all_worth_recorded, sum(recorded_gross) over () as all_recorded_gross, sum(recorded_profit) over () as all_recorded_profit from y where ${picks[show]} order by ${SORTS[sort]}, id limit ${v.$(a.size)} offset ${v.$((a.page - 1) * a.size)}`, v.all)
  const first = rows[0] as Record<string, number | null> | undefined
  return { search: clicks.set, whole: rows[0]?.whole ?? 0, sort, show,
    /** Over all rows, not only this page. Profit is before refunds and other expenses. `rule` says how much of it rests on recorded cost prices. */
    sums: costs && first ? { ...(stock ? { worth: first.all_worth, unpriced: first.unpriced } : {}), ...(money ? { profit: first.all_profit, pricedGross: first.priced_gross, gross: first.all_gross } : {}),
      ...(rule ? { rule: { percent: rule * 100, ...(stock ? { worth: first.all_worth_recorded } : {}), ...(money ? { profit: first.all_recorded_profit, gross: first.all_recorded_gross } : {}) } } : {}) } : null,
    rows: rows.map(({ whole: _, all_worth, unpriced, all_profit, all_gross, priced_gross, all_worth_recorded, all_recorded_gross, all_recorded_profit, worth_recorded, recorded_gross, recorded_profit, spent, cost_from, stock: s, days_left, turns, cost, worth, profit, margin, units_till, units_online, gross_till, gross_online, ...r }) => ({ ...r,
      ...(l.reach.ranking ? { units_till, units_online, gross_till, gross_online } : {}), ...(stock ? { stock: s, days_left, turns } : {}), ...(costs ? { cost, cost_from, ...(stock ? { worth } : {}), ...(money ? { profit, margin } : {}) } : {}) })) }
}

/** All places together: a warehouse is a row of its own. */
const STOCK = "select sum(quantity) as quantity, case when bool_or(state = 'in') then 'in' else min(state) end as state, max(at) as at from facts.stock"
export async function product(tx: Tx, l: Look, id: number, me: Person) {
  const [p] = await tx.query("select id, shop, number, sku, name, kind, state, brand, address, picture, price, regular_price, sale_price, currency, listed_at, updated_at from facts.products where id = $1 and parent_id is null", [id])
  if (!p) refuse("There is no such product.", 404)
  const has = me.rights, units = l.reach.sales !== "none", money = l.reach.sales === "money", from = money ? "facts.order_lines" : "facts.units", counted = money ? `counted and currency = '${l.currency}' and` : "", v = values(), chosen = (n: number) => { const w = money ? ordersWhere(l, (x) => { v.all.push(x); return `$${n + v.all.length}` }, "order_id") : []; const more = v.all.splice(0); return { sql: w.map((x) => ` and ${x}`).join(""), more } }, about3 = chosen(3), about1 = chosen(1), about4 = chosen(4)   // the shape of `currency` is checked: three capitals
  const mine: Look = { ...l, category: undefined, brand: undefined, supplier: undefined }
  const categories = await tx.query("select category, above, lowest from facts.product_categories where product_id = $1 order by lowest desc, category", [id])
  const choices = await tx.query(`select c.id, c.number, c.sku, coalesce(c.options, c.name) as name, c.price, s.state as stock_state, ${has.has("stock.see") ? "s.quantity" : "null::numeric"} as stock, ${units ? "x.units" : "null::numeric"} as units, ${money ? "x.gross" : "null::numeric"} as gross
    from facts.products c left join lateral (${STOCK} where product_id = c.id) s on true ${units ? `left join (select choice_id, sum(quantity) as units, ${money ? "sum(total)" : "null::numeric"} as gross from ${from} where ${counted} product_id = $1 and day between $2 and $3${about3.sql} group by 1) x on x.choice_id = c.id` : ""} where c.parent_id = $1 order by ${units ? "x.units desc nulls last," : ""} c.id limit 300`, units ? [id, l.from, l.to, ...about3.more] : [id])
  const sales = units ? await (async () => {
    const one = async (r: { from: string; to: string }) => (await tx.query<{ channel: string; units: number; gross: number | null; orders: number }>(`select channel, sum(quantity) as units, ${money ? "sum(total)" : "null::numeric"} as gross, count(distinct order_id)::int as orders from ${from} where ${counted} product_id = $1 and day between $2 and $3${about3.sql} group by 1 order by 1`, [id, r.from, r.to, ...about3.more]))
    const now = await one(l), was = l.before ? await one(l.before) : [], sum = (x: typeof now, k: "units" | "gross") => (k === "gross" && !money ? null : x.reduce((s, r) => s + (r[k] ?? 0), 0))
    const [ever] = await tx.query(`select min(day) as first, max(day) as last, sum(quantity) as units, ${money ? "sum(total)" : "null::numeric"} as gross from ${from} where ${counted} product_id = $1${about1.sql}`, [id, ...about1.more])
    const months = await tx.query(`select to_char(day, 'YYYY-MM-01') as at, channel, sum(quantity) as units, ${money ? "sum(total)" : "null::numeric"} as gross from ${from} where ${counted} product_id = $1${about1.sql} group by 1, 2 order by 1, 2`, [id, ...about1.more])
    const [back] = money ? await tx.query(`select coalesce(sum(b.quantity), 0) as units, coalesce(sum(b.amount), 0) as amount from facts.refund_lines b join facts.refunds r on r.id = b.refund_id where b.counted and b.product_id = $1 and b.day between $2 and $3 and r.currency = $4${about4.sql}`, [id, l.from, l.to, l.currency, ...about4.more]) : []
    return { units: sum(now, "units"), gross: sum(now, "gross"), by: now, before: { units: sum(was, "units"), gross: sum(was, "gross") }, growth: change(sum(now, money ? "gross" : "units"), sum(was, money ? "gross" : "units")), ever, months, refunds: back ?? null }
  })() : null
  const pages = has.has("search.see") ? await searchPages(tx, mine, { page: 1, size: 5, product: id }) : null
  const [ranked] = await tx.query(`select ${rankedColumns(l)}, k.name as ranking, (select count(*)::int from facts.ranked x where x.ranking_id = k.id) as whole from ${rankedFrom(l)} join facts.rankings k on k.id = ranking_id where k.current and product_id = $1`, [id])
  const [stock] = await tx.query(`${STOCK} where product_id = $1`, [id]), costs = has.has("costs.see") ? await tx.query("select since, cost, currency, supplier from facts.costs where product_id = $1 or product_id in (select id from facts.products where parent_id = $1) order by since desc, product_id limit 20", [id]) : null
  const cost = has.has("costs.see") ? (await products(tx, mine, { q: p!.number as string, page: 1, size: 200 }, me)).rows.find((r) => (r as { id?: unknown }).id === p!.id) as Record<string, unknown> | undefined : undefined
  return { ...p, categories, choices, sales, pages, earned: cost ? { cost: cost.cost, from: cost.cost_from, percent: (markup() ?? 0) * 100, profit: cost.profit ?? null, margin: cost.margin ?? null } : null, ranked: ranked ?? null, together: units ? (await together(tx, mine, { product: id, page: 1, size: 8 })).rows : [], costs, stock: stock?.at ? { state: stock.state, at: stock.at, ...(has.has("stock.see") ? { quantity: stock.quantity } : {}) } : null }
}

/**
 * Products in the same basket. `more`: how many times more often than chance. Pairs seen fewer than five times are left
 * out: they say nothing. Being bought together is no proof that one sells the other.
 */
export async function together(tx: Tx, l: Look, a: { product?: number | undefined; page: number; size: number }) {
  const v = values(), money = l.reach.sales === "money", from = money ? "facts.order_lines" : "facts.units"
  // Of a chosen category, brand or supplier is a pair in which at least one of the two is.
  const either = ["pair.a", "pair.b"].map((id) => productsWhere(l, v.$, id).join(" and ")).filter(Boolean)
  const rows = await tx.query<Record<string, unknown> & { whole: number }>(`with b as materialized (select distinct order_id, product_id from ${from} where ${money ? ["counted", ...ordersWhere(l, v.$, "order_id")].join(" and ") + " and" : ""} product_id is not null and day between ${v.$(l.from)} and ${v.$(l.to)}),
      n as (select count(distinct order_id)::numeric as orders from b), one as (select product_id, count(*)::int as orders from b group by 1),
      pair as (select x.product_id as a, y.product_id as b, count(*)::int as orders from b x join b y on y.order_id = x.order_id and y.product_id ${a.product ? "<>" : ">"} x.product_id ${a.product ? `where x.product_id = ${v.$(a.product)}` : ""} group by 1, 2 having count(*) >= 5)
    select pair.a, pa.name as a_name, pair.b, pb.name as b_name, pair.orders, pair.orders::numeric / oa.orders as share_of_a, pair.orders::numeric / ob.orders as share_of_b, pair.orders * n.orders / (oa.orders::numeric * ob.orders) as more, count(*) over ()::int as whole
    from pair cross join n join one oa on oa.product_id = pair.a join one ob on ob.product_id = pair.b join facts.products pa on pa.id = pair.a join facts.products pb on pb.id = pair.b
    where pair.orders * n.orders > 1.2 * oa.orders * ob.orders ${either.length ? `and (${either.join(" or ")})` : ""} order by pair.orders desc, more desc, pair.a, pair.b limit ${v.$(a.size)} offset ${v.$((a.page - 1) * a.size)}`, v.all)
  return { whole: rows[0]?.whole ?? 0, rows: rows.map(({ whole: _, ...r }) => r) }
}

/** The place and the group are made with sales, so they are left out for people who may not see any, or only one channel's: the ranking counts both together. */
const rankedFrom = (l: Look) => `facts.ranked r${l.reach.ranking ? " join facts.ranked_place rp using (ranking_id, product_id)" : ""}${l.reach.ranking && l.reach.sales === "money" ? " join facts.ranked_money rm using (ranking_id, product_id)" : ""}`
const rankedColumns = (l: Look) => ["r.search_score, r.growth_score, r.search_part, r.why_search, r.action", ...(l.reach.ranking ? ["rp.place, rp.part, rp.confidence, rp.shop_action"] : []), ...(l.reach.ranking && l.reach.sales === "money" ? ["rm.score, rm.sales_score, rm.commercial_score, rm.why_sales, rm.why_part"] : [])].join(", ")
export async function ranking(tx: Tx, l: Look, a: { q?: string | undefined; part?: string | undefined; /** Only the first so many places. */ top?: number | undefined; page: number; size: number }) {
  const [k] = await tx.query("select id, name, made_at, method from facts.rankings where current")
  if (!k) return { ranking: null, parts: [], whole: 0, rows: [] }
  const v = values(), units = l.reach.ranking, part = units ? "rp.part" : "r.search_part", where = [`ranking_id = ${v.$(k.id)}`, ...(a.q ? [`(p.name ilike ${v.$(`%${a.q.replace(/[%_\\]/g, "\\$&")}%`)} or p.number = ${v.$(a.q)} or lower(p.sku) = lower(${v.$(a.q)}))`] : []), ...(a.part ? [`${part} = ${v.$(a.part)}`] : []), ...productsWhere(l, v.$, "p.id"), ...(a.top ? [units ? `rp.place <= ${v.$(a.top)}` : `p.id in (select product_id from facts.ranked where ranking_id = ${v.$(k.id)} order by search_score desc nulls last, product_id limit ${v.$(a.top)})`] : [])]
  const rows = await tx.query<Record<string, unknown> & { whole: number }>(`select p.id, p.number, p.sku, p.name, p.brand, ${rankedColumns(l)}, count(*) over ()::int as whole from ${rankedFrom(l)} join facts.products p on p.id = product_id where ${where.join(" and ")} order by ${units ? "rp.place" : "r.search_score desc nulls last"}, p.id limit ${v.$(a.size)} offset ${v.$((a.page - 1) * a.size)}`, v.all)
  return { ranking: k, /** Without the sales of both channels the order is by search alone. */ by: units ? "all" : "search", parts: await tx.query(`select ${part} as name, count(*)::int as products from ${rankedFrom(l)} where ranking_id = $1 group by 1 order by 2 desc, 1`, [k.id]), whole: rows[0]?.whole ?? 0, rows: rows.map(({ whole: _, ...r }) => r) }
}
