import type { z } from "zod"
import { type Person, type Right, reachOf } from "../access/rights.js"
import type { Tx } from "../base/database.js"
import { refuse, Shape } from "../base/refuse.js"
import { TABLES } from "../insight/insight.controller.js"
import { type Asked, type Look, LookShape, productsWhere, values } from "../insight/look.js"

/**
 * What can be copied into the Data Workbench: every table of the screens, and below them the records themselves.
 * All of it is read within the person's own reach, by the same functions as the screens and downloads.
 */
type Head = { id: string; name: string; needs?: Right[] }
type Offer = { section: string; name: string; about?: string; needs: Right[]; columns: Head[]; /** The dates of the filter mean something here. */ dated: boolean; /** Category and brand do too. */ products?: boolean; key(row: Row): string
  rows(tx: Tx, l: Look, a: Wanted, me: Person, columns: string[]): Promise<{ whole: number; rows: Row[] }> }
type Row = Record<string, unknown>
type Wanted = Asked & { q?: string | undefined; page: number; size: number } & Record<string, unknown>

const U: Right[] = ["sales.units"], M: Right[] = ["sales.money"], C: Right[] = ["costs.see"], S: Right[] = ["stock.see"], G: Right[] = ["search.see"], BOTH: Right[] = ["sales.units", "channel.till", "channel.online"], ADS: Right[] = ["ads.money"]
/** "number: Number, sku: SKU" as columns. */
const heads = (text: string, needs?: Right[]): Head[] => text.split(", ").map((x) => { const [id, name] = x.split(": ") as [string, string]; return needs ? { id, name, needs } : { id, name } })

// The tables of the screens ----------------------------------------------------------------------------------------
const screen = (table: string, o: Omit<Offer, "rows" | "needs">): Offer => ({ ...o, needs: TABLES[table]!.needs, rows: (tx, l, a, me) => TABLES[table]!.rows(tx, l, a as never, me) })
const byId = (r: Row) => String(r.id)
export const OFFERS: Record<string, Offer> = {
  products: screen("products", { section: "Products", name: "Products", about: "One row for each product, with its figures for the chosen dates", dated: true, products: true, key: byId, columns: [
    ...heads("number: Number, sku: SKU, name: Product, categories: Category, brand: Brand, state: Page, price: Price, currency: Currency, stock_state: In the shop, picture: Picture"),
    ...heads("stock: Stock", S), ...heads("days_left: Days left, turns: Sells out a year", [...S, ...U]), ...heads("cost: Cost, cost_from: Cost comes from", C), ...heads("worth: Money in stock", [...C, ...S]),
    ...heads("units: Units sold, orders: Orders, last_sale: Last sold, units_before: Units before", U), ...heads("gross: Sales, gross_before: Sales before", M), { id: "growth", name: "Change", needs: U }, ...heads("profit: Gross profit, margin: Margin", [...C, ...M]),
    ...heads("units_till: Units in the shop, units_online: Units online", BOTH), ...heads("gross_till: Sales in the shop, gross_online: Sales online", [...BOTH, ...M]), ...heads("place: Rank, part: Ranking group", BOTH), ...heads("clicks: Google clicks, impressions: Shown on Google, position: Google place", G)] }),
  ranking: screen("ranking", { section: "Products", name: "Ranking", dated: false, products: true, key: byId, columns: [
    ...heads("place: Rank", BOTH), ...heads("number: Number, sku: SKU, name: Product, brand: Brand"), ...heads("part: Group, confidence: How sure, shop_action: In the shop", BOTH), ...heads("score: Score, sales_score: Sales score, commercial_score: Business score, why_sales: Why by sales, why_part: Why this group", [...BOTH, ...M]),
    ...heads("search_score: Search score, growth_score: Growth score, search_part: Search group, why_search: Why by search, action: What to do")] }),
  together: screen("together", { section: "Products", name: "Bought together", dated: true, products: true, key: (r) => `${r.a} ${r.b}`, columns: heads("a_name: Product, b_name: Bought with, orders: Orders together, share_of_a: Of the first one's orders, share_of_b: Of the second one's orders, more: Times more often than chance") }),
  orders: screen("orders", { section: "Sales", name: "Orders", dated: true, products: true, key: byId, columns: [
    ...heads("number: Order, placed_at: When, channel: Channel, status: Status, counted: Counts as a sale, units: Units, total: Total, refunded: Refunded, currency: Currency, payment: Payment, place: Branch, shop: Shop"), ...heads("staff: Staff", ["staff.see"])] }),
  "search-pages": screen("search-pages", { section: "Marketing", name: "Google: our pages", dated: true, key: (r) => String(r.path), columns: heads("path: Page, address: Address, product: Product, clicks: Clicks, impressions: Times shown, rate: Clicked when shown, position: Place, extra: Clicks to win") }),
  "search-words": screen("search-words", { section: "Marketing", name: "Google: what people search", dated: true, key: (r) => String(r.word), columns: heads("word: Search, intent: What for, brand: Brand, product: Product, clicks: Clicks, impressions: Times shown, rate: Clicked when shown, position: Place, extra: Clicks to win") }),
  ads: screen("ads", { section: "Marketing", name: "Adverts by campaign", dated: true, key: (r) => [r.platform, r.account, r.campaign, r.currency].join(" "), columns: [
    ...heads("name: Campaign, platform: Where, account: Account, clicks: Clicks, impressions: Times shown, rate: Clicked when shown, conversions: Purchases it claims"), ...heads("cost: Cost, cost_per_click: Cost of a click, conversion_value_claimed: Value it claims, currency: Currency", ADS)] }),
  listings: screen("listings", { section: "Marketing", name: "Products at Google Merchant Center", dated: false, key: (r) => [r.platform, r.shop, r.number].join(" "), columns: heads("number: Number, name: Product, state: State, reasons: Why, address: Address, platform: Where, at: Checked") }),
}

// The records themselves --------------------------------------------------------------------------------------------
type Field = Head & { sql: string }
const fields = (all: Record<string, [name: string, sql: string]>, needs?: Right[]): Field[] => Object.entries(all).map(([id, [name, sql]]) => (needs ? { id, name, sql, needs } : { id, name, sql }))
/** Only the chosen columns are asked for, so what a person leaves out or may not see is never read. The names and the SQL stand here; only values come from outside. */
function records(o: { section?: string; name: string; about?: string; needs: Right[]; from: string; keyed: string; fields: Field[]; find: string[]; order: string; day?: string; product?: string; where?: string }): Offer {
  const { needs, about, product } = o
  return { section: o.section ?? "All records", name: o.name, ...(about ? { about } : {}), needs, columns: o.fields.map(({ sql: _, ...h }) => h), dated: Boolean(o.day), products: Boolean(product), key: (r) => String(r.key_of_row),
    async rows(tx, l, a, _me, chosen) {
      const v = values(), where = [...(o.where ? [o.where] : []), ...(o.day ? [`${o.day} between ${v.$(l.from)} and ${v.$(l.to)}`] : []), ...(product ? productsWhere(l, v.$, product) : [])], q = a.q?.trim()
      if (q && o.find.length) { const like = v.$(`%${q.replace(/[%_\\]/g, "\\$&")}%`); where.push(`(${o.find.map((f) => `${f} ilike ${like}`).join(" or ")})`) }
      const rows = await tx.query<Row & { whole_count: number }>(`select ${o.fields.filter((f) => chosen.includes(f.id)).map((f) => `${f.sql} as "${f.id}"`).concat(`(${o.keyed})::text as key_of_row`, "count(*) over ()::int as whole_count").join(", ")} from ${o.from} ${where.length ? `where ${where.join(" and ")}` : ""} order by ${o.order} limit ${v.$(a.size)} offset ${v.$((a.page - 1) * a.size)}`, v.all)
      return { whole: rows[0]?.whole_count ?? 0, rows }
    } }
}
const SALE = "facts.orders o join facts.order_lines x on x.order_id = o.id"
Object.assign(OFFERS, {
  "all-products": records({ name: "Products with every size and colour", about: "As they came from the shop: one row for each product and one for each of its choices", needs: ["products.see"], from: "facts.products p left join facts.products u on u.id = p.parent_id", keyed: "p.id", order: "coalesce(u.name, p.name), coalesce(p.parent_id, p.id), p.parent_id nulls first, p.id", find: ["p.name", "p.sku", "p.number", "u.name"], product: "coalesce(p.parent_id, p.id)", fields: [
    ...fields({ number: ["Number", "p.number"], sku: ["SKU", "p.sku"], name: ["Product", "p.name"], options: ["Size or colour", "p.options"], parent: ["Belongs to", "u.name"], parent_number: ["Belongs to number", "p.parent_number"], categories: ["Category", "(select string_agg(c.category, ', ' order by c.category) from facts.product_categories c where c.product_id = coalesce(p.parent_id, p.id) and c.lowest)"], brand: ["Brand", "coalesce(p.brand, u.brand)"], kind: ["Kind", "p.kind"], state: ["Page", "p.state"], price: ["Price", "p.price"], regular_price: ["Usual price", "p.regular_price"], sale_price: ["Sale price", "p.sale_price"], currency: ["Currency", "p.currency"], address: ["Address", "p.address"], picture: ["Picture", "p.picture"], listed: ["Listed", "p.listed_at::date"], shop: ["Shop", "p.shop"] }),
    ...fields({ stock: ["Stock", "(select sum(s.quantity) from facts.stock s where s.product_id = p.id)"] }, S),
    ...fields({ cost: ["Recorded cost", "(select k.cost from facts.costs k where k.product_id = p.id order by k.since desc limit 1)"], supplier: ["Supplier", "(select k.supplier from facts.costs k where k.product_id = p.id order by k.since desc limit 1)"] }, C)] }),
  "order-lines": records({ name: "Order lines", about: "One row for each product in each order", needs: ["orders.see"], from: SALE, keyed: "o.id || ' ' || x.line", order: "o.placed_at desc, o.id desc, length(x.line), x.line", find: ["x.name", "x.sku", "o.number"], day: "o.day", product: "x.product_id", fields: fields({ number: ["Order", "o.number"], placed: ["When", "o.placed_at"], channel: ["Channel", "o.channel"], status: ["Status", "o.status"], counted: ["Counts as a sale", "o.counted"], product: ["Product number", "coalesce(x.choice_number, x.product_number)"], sku: ["SKU", "x.sku"], name: ["Product", "x.name"], options: ["Size or colour", "x.options"], quantity: ["Units", "x.quantity"], total: ["Total", "x.total"], currency: ["Currency", "o.currency"], payment: ["Payment", "o.payment"], place: ["Branch", "o.place"] }) }),
  "sales-days": records({ name: "Sales by day", needs: ["sales.money"], section: "Sales", from: "(select day, channel, currency, count(*)::int as orders, sum(total) as total from facts.orders where counted group by 1, 2, 3) d", keyed: "d.day || d.channel || d.currency", order: "d.day desc, d.channel, d.currency", find: [], day: "d.day", fields: fields({ day: ["Day", "d.day"], channel: ["Channel", "d.channel"], orders: ["Orders", "d.orders"], total: ["Sales", "d.total"], currency: ["Currency", "d.currency"] }) }),
  refunds: records({ name: "Refunds", needs: ["orders.see"], from: "facts.refunds r join facts.orders o on o.id = r.order_id", keyed: "r.id", order: "r.refunded_at desc, r.id desc", find: ["r.number", "o.number"], day: "r.day", fields: fields({ number: ["Refund", "r.number"], order: ["Order", "o.number"], refunded: ["When", "r.refunded_at"], channel: ["Channel", "r.channel"], amount: ["Amount", "r.amount"], currency: ["Currency", "r.currency"] }) }),
  costs: records({ name: "Cost prices and suppliers", needs: ["costs.see"], from: "facts.costs k join facts.products p on p.id = k.product_id", keyed: "k.product_id || ' ' || k.since", order: "p.name, p.id, k.since desc", find: ["p.name", "p.sku", "p.number", "k.supplier"], product: "coalesce(p.parent_id, p.id)", fields: fields({ number: ["Number", "p.number"], sku: ["SKU", "p.sku"], name: ["Product", "p.name"], options: ["Size or colour", "p.options"], cost: ["Cost", "k.cost"], currency: ["Currency", "k.currency"], supplier: ["Supplier", "k.supplier"], since: ["Since", "k.since"] }) }),
  categories: records({ name: "Categories", needs: ["products.see"], from: "(select category, max(above) as above, count(*)::int as products from facts.product_categories group by 1) c", keyed: "c.category", order: "c.category", find: ["c.category"], fields: fields({ category: ["Category", "c.category"], above: ["Under", "c.above"], products: ["Products", "c.products"] }) }),
  "search-totals": records({ name: "Google totals", needs: ["search.see"], from: "facts.search_totals t", keyed: "concat_ws(' ', t.property, t.span, t.first_day, t.last_day, t.part, t.value)", order: "t.last_day desc, t.first_day, t.property, t.part, t.value", find: ["t.property", "t.value"], day: "t.last_day", fields: fields({ first: ["From", "t.first_day"], last: ["To", "t.last_day"], property: ["Website", "t.property"], part: ["Of", "t.part"], value: ["Which", "t.value"], clicks: ["Clicks", "t.clicks"], impressions: ["Times shown", "t.impressions"], position: ["Place", "t.position"] }) }),
  visits: records({ name: "Website visits", needs: ["search.see"], from: "facts.visits t", keyed: "concat_ws(' ', t.site, t.day, t.country, t.device, t.came_from)", order: "t.day desc, t.site, t.country, t.device, t.came_from", find: ["t.site", "t.country", "t.came_from"], day: "t.day", fields: fields({ day: ["Day", "t.day"], site: ["Website", "t.site"], country: ["Country", "t.country"], device: ["Device", "t.device"], came_from: ["Came from", "t.came_from"], visits: ["Visits", "t.visits"], visitors: ["Visitors", "t.visitors"], views: ["Pages seen", "t.views"] }) }),
  measures: records({ name: "Other figures over time", about: "Uptime, load, totals of other systems", needs: ["systems.see"], from: "facts.measures m", keyed: "concat_ws(' ', m.source_id, m.name, m.at, m.about)", order: "m.at desc, m.name, m.about, m.source_id", find: ["m.name", "m.about"], day: "m.at::date", fields: fields({ at: ["When", "m.at"], name: ["Figure", "m.name"], about: ["Of", "m.about"], value: ["Value", "m.value"], unit: ["Unit", "m.unit"], kind: ["Kind", "m.kind"] }) }),
} satisfies Record<string, Offer>)

const may = (me: Person, needs: readonly Right[] = []) => needs.every((r) => me.rights.has(r))
export const offersFor = (me: Person) => Object.entries(OFFERS).filter(([, o]) => may(me, o.needs)).map(([id, o]) => ({ id, section: o.section, name: o.name, about: o.about ?? null, dated: o.dated, products: Boolean(o.products), columns: o.columns.filter((c) => may(me, c.needs)).map(({ id, name }) => ({ id, name })) }))

/** Checks the question and the columns for this person. */
export function wanted(me: Person, id: string, query: Record<string, unknown>, columns: string[] | undefined) {
  const offer = Object.hasOwn(OFFERS, id) ? OFFERS[id]! : refuse("There is no such data.", 404)
  if (!may(me, offer.needs)) refuse("Your role doesn't include this.", 403)
  const mine = offer.columns.filter((c) => may(me, c.needs)), heads = columns ? columns.map((c) => mine.find((x) => x.id === c) ?? refuse("Your role doesn't include one of these columns, or it is gone.", 403)) : mine
  if (!heads.length || new Set(heads).size !== heads.length) refuse("Choose at least one column, and each only once.")
  const shape = (Object.hasOwn(TABLES, id) ? TABLES[id]!.shape : LookShape.extend(paged())) as z.ZodType<Wanted>
  // The usual order of products goes by sales. A copy must not carry that along where nobody asked for it.
  return { offer, heads, asked: new Shape(shape).transform(id === "products" ? { sort: "name", ...query } : query) }
}
const paged = () => { const { q, page, size } = (TABLES.products!.shape as unknown as z.ZodObject<{ q: z.ZodType; page: z.ZodType; size: z.ZodType }>).shape; return { q, page, size } }

const SHOWN: Record<string, Right[]> = { sold: U, unsold: U, sought: [...U, ...G], reorder: [...U, ...S], wanted: [...U, ...S], resting: [...U, ...S], zero: S, nocost: C, offline: [...BOTH, ...G], both: BOTH, thin: [...C, ...M] }
const SORTED: Record<string, Right[]> = { name: [], price: [], clicks: G, impressions: G, stock: S, worth: [...C, ...S], profit: [...C, ...M], margin: [...C, ...M], thin: [...C, ...M], till: BOTH, online: BOTH, place: BOTH, gross: M, turns: [...U, ...S], left: [...U, ...S], units: U, growth: U, decline: U, last: U, oldest: U }
/** Every right that this copy rests on: of the table, its columns, the filters and the order. Without one of them later, the list closes. */
export function needsOf(me: Person, { offer, heads, asked }: ReturnType<typeof wanted>, l: Look): Right[] {
  const all = new Set<Right>([...offer.needs, ...heads.flatMap((h) => h.needs ?? [])]), a = asked as Record<string, unknown>
  if (offer === OFFERS.products) for (const r of [...SHOWN[String(a.show)] ?? [], ...SORTED[String(a.sort)] ?? []]) all.add(r)
  // The change is that of the money, for whoever may see money.
  if (offer === OFFERS.products && me.rights.has("sales.money") && heads.some((h) => h.id === "growth")) all.add("sales.money")
  if (offer === OFFERS.ranking && l.reach.ranking) for (const r of BOTH) all.add(r)
  if (asked.supplier) all.add("costs.see")
  if (asked.payment || asked.place || asked.status || asked.shop) all.add("sales.money")
  if (offer === OFFERS.measures) for (const r of ["sales.money", "security.see"] as const) if (me.rights.has(r)) all.add(r)
  if (["sales.units", "sales.money", "orders.see"].some((r) => all.has(r as Right))) for (const c of reachOf(me, l.channels).channels) all.add(`channel.${c}`)
  return [...all]
}
