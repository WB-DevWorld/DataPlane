import { channelsOf, type Person, type Right, reachOf } from "../access/rights.js"
import type { Database, Tx } from "../base/database.js"
import { isRecord, RECORDS } from "../intake/records.js"
import { addDays, values } from "./look.js"
import { chosen, within } from "./search.js"

/** Something that can be wrong in the data: how often it is, why that matters, and where to begin. */
export type Check = { id: string; group: "Products" | "Stock" | "Orders" | "Google" | "Imports"; name: string; /** What exactly was counted. */ about: string; affected: number; of: number; unit: string; why: string; action: string; note?: string; examples: Example[] }
export type Example = { name: string; detail?: string | null; address?: string }
type Words = Omit<Check, "affected" | "of" | "examples">
type Found = { affected: number; of: number; examples: { id: number | null; name: string; detail: string | null }[] }

const MOST = 20, DAYS = 90, OLD = 14
const n = (x: number) => x.toLocaleString("en-GB")
/** `from` gives a row for everything looked at: bad, id, name, detail, and `first`, the smallest of which stands at the top of the examples. */
async function count(tx: Tx, from: string, v: unknown[] = []): Promise<Found> {
  const [r] = await tx.query<Found>(`with x as materialized (${from}) select count(*) filter (where bad)::int as affected, count(*)::int as of,
    (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'detail', detail)), '[]') from (select id, name, detail from x where bad order by first nulls last, id limit ${MOST}) e) as examples from x`, v)
  return r!
}
const CLOSED = "('draft', 'pending', 'private', 'trash', 'disabled')", open = (p: string) => `coalesce(${p}.state, '') not in ${CLOSED}`
/** Whole products that are on sale. */
const WHOLE = `facts.products p where p.parent_id is null and ${open("p")}`
/** What can be put into a basket: a product without choices, or one size or colour. Its page is the whole product's. */
const SOLD = `(select c.id, coalesce(m.id, c.id) as page, c.shop, c.sku, c.price, case when m.id is null then c.name else concat_ws(', ', m.name, coalesce(c.options, nullif(c.name, m.name), c.number)) end as name
  from facts.products c left join facts.products m on m.id = c.parent_id where ${open("c")} and (m.id is null or ${open("m")}) and not exists (select from facts.products d where d.parent_id = c.id)) a`
const ON_SALE = "Drafts and hidden products are left out."

/**
 * The person's own reach decides: rows of sales and costs are asked through `Database.read`, so Postgres holds back what
 * they may not see. A check they may not see is left out and named, never shown as zero.
 */
export async function quality(db: Database, me: Person) {
  const reach = reachOf(me), channels = channelsOf(me), has = (r: Right) => me.rights.has(r), money = reach.sales === "money", both = channels.length === 2
  const only = both ? "" : channels[0] === "till" ? " Physical store only." : " Online store only."
  // Counts of rows on the way in can't be told apart by channel, so those of sales need both.
  const may = (record: string) => (["orders", "order_lines", "refunds", "refund_lines"].includes(record) ? money && both : record === "costs" ? has("costs.see") : record === "stock" ? has("stock.see") : record === "measures" ? money : /^(search|visits|ads|listings)/.test(record) ? has("search.see") : has("products.see"))
  const records = Object.keys(RECORDS).filter(may)
  const runs = await db.query<{ id: number; source: string; record: string; shop: string | null }>("select r.id, s.name as source, r.record, s.shop from intake.runs r join intake.sources s on s.id = r.source_id")
  const sets = await db.query<{ source: string; shop: string | null; record: string; fetched: string | null }>("select s.name as source, s.shop, d.record, max(d.last_good_at) as fetched from intake.datasets d join intake.sources s on s.id = d.source_id where d.record = any($1) group by 1, 2, 3 having max(d.last_good_at) is not null order by 1, 3",
    [Object.keys(RECORDS).filter((r) => may(r) || money && ["orders", "order_lines", "refunds", "refund_lines"].includes(r))])
  const checks: Check[] = [], hidden: string[] = []
  const add = (words: Words, f: Found, page?: "products" | "orders") => checks.push({ ...words, affected: f.affected, of: f.of, examples: page === "orders" && !has("orders.see") ? [] : f.examples.map(({ id, name, detail }) => ({ name, ...(detail ? { detail } : {}), ...(page && id ? { address: `/${page}/${id}` } : {}) })) })

  const newest = await db.read(reach, async (tx) => {
    if (has("products.see")) {
      const missing = async (id: string, name: string, bad: string, why: string, action: string) => add({ id, group: "Products", name, about: `Whole products that are on sale. ${ON_SALE}`, unit: "products", why, action }, await count(tx, `select ${bad} as bad, p.id, p.name, null as detail, -extract(epoch from p.listed_at) as first from ${WHOLE}`), "products")
      await missing("category", "Products without a category", "not exists (select from facts.product_categories c where c.product_id = p.id and lower(c.category) not in ('uncategorized', 'uncategorised'))", "They are missing from every figure by category, and visitors can't find them by browsing.", "Give each product a category in the shop.")
      await missing("brand", "Products without a brand", "nullif(trim(p.brand), '') is null", "They are missing from every figure by brand, and searches for the brand can't be told apart.", "Fill in the brand in the shop. If a product has none, leave it.")
      await add({ id: "price", group: "Products", name: "Products without a price", about: `Products, and each size or colour by itself. A price of zero counts as none. ${ON_SALE}`, unit: "products and choices", why: "Most web shops don't sell a thing without a price of its own.", action: "Set the price, or take the product off sale." }, await count(tx, `select coalesce(price, 0) <= 0 as bad, page as id, name, null as detail, page as first from ${SOLD}`), "products")
      await add({ id: "sku", group: "Products", name: "Products without a SKU", about: `Products, and each size or colour by itself. ${ON_SALE}`, unit: "products and choices", why: "Without a SKU a product can't be matched safely between till, web shop and other systems.", action: "Give each one a SKU of its own." }, await count(tx, `select nullif(trim(sku), '') is null as bad, page as id, name, null as detail, page as first from ${SOLD}`), "products")
      await add({ id: "same-sku", group: "Products", name: "SKUs used more than once", about: `Products, sizes and colours of one shop with the same SKU. Large and small letters count as the same. ${ON_SALE}`, unit: "products and choices with a SKU", why: "Stock, cost prices and sales can land on the wrong product.", action: "Find out which one is right, and give the others a new SKU." }, await count(tx, `select count(*) over (partition by shop, lower(trim(sku))) > 1 as bad, page as id, name, sku as detail, dense_rank() over (order by shop, lower(trim(sku))) as first from ${SOLD} where nullif(trim(sku), '') is not null`), "products")
      if (reach.costs) await missing("cost", "Products without a recorded cost price", "not exists (select from facts.costs k join facts.products c on c.id = k.product_id where coalesce(c.parent_id, c.id) = p.id)", "Their cost is only calculated from the price by our pricing rule, if one is set. Otherwise their profit is unknown.", "Bring the cost price from the buying system or a file.")
      else hidden.push("cost prices")
    } else hidden.push("products")

    if (has("stock.see")) {
      const held = `(select s.product_id, sum(s.quantity) as quantity, bool_or(s.state = 'in') as is_in, bool_or(s.state = 'out') as is_out, max(s.at) as at from facts.stock s group by 1) s join ${SOLD} on a.id = s.product_id`, about = `Products, and each size or colour by itself, all places together, as last counted. ${ON_SALE}`
      const detail = "trim_scale(quantity) || ' counted on ' || to_char(at, 'FMDD Mon YYYY') as detail"
      add({ id: "in-zero", group: "Stock", name: "In stock, but none are counted", about, unit: "marked as in stock and counted", why: "Customers can order what isn't there, or the count is wrong.", action: "Count them and correct the stock." }, await count(tx, `select quantity <= 0 as bad, page as id, name, ${detail}, quantity as first from ${held} where is_in and quantity is not null`), "products")
      add({ id: "out-some", group: "Stock", name: "Out of stock, but some are counted", about, unit: "marked as out of stock and counted", why: "They could be sold, but the shop doesn't offer them.", action: "Check the shelf, then put them back on sale." }, await count(tx, `select quantity > 0 as bad, page as id, name, ${detail}, -quantity as first from ${held} where is_out and is_in is not true and quantity is not null`), "products")
      add({ id: "parent-out", group: "Stock", name: "Marked as out of stock, though a size or colour is in stock", about: `Whole products with choices. ${ON_SALE}`, unit: "products with choices", why: "The shop can hide the whole product, although a part of it can be sold.", action: "Save the product again in the shop, so that it takes over the stock of its choices." },
        await count(tx, `select coalesce(own.is_out and own.is_in is not true and c.choices > 0, false) as bad, p.id, p.name, c.choices || ' in stock' as detail, -c.choices as first from facts.products p join (select c.parent_id, count(distinct c.id) filter (where s.state = 'in') as choices from facts.products c join facts.stock s on s.product_id = c.id where ${open("c")} group by 1) c on c.parent_id = p.id
          join (select product_id, bool_or(state = 'in') as is_in, bool_or(state = 'out') as is_out from facts.stock group by 1) own on own.product_id = p.id where ${open("p")}`), "products")
    } else hidden.push("stock")

    if (money) {
      const order = "o.id, 'Order ' || o.number as name", late = "-extract(epoch from o.placed_at) as first"
      add({ id: "unknown-product", group: "Orders", name: "Products sold that we don't know", about: `Lines of counted orders that lead to no product.${only}`, unit: "order lines", why: "These sales are in the totals, but in no figure by product, category or brand.", action: "Load the missing products, also deleted ones. The lines then find them by themselves. Fees written as a line can stay." }, await count(tx, `select l.product_id is null as bad, ${order}, l.name as detail, ${late} from facts.order_lines l join facts.orders o on o.id = l.order_id where l.counted`), "orders")
      const without = async (id: string, name: string, bad: string, where: string, about: string, why: string, action: string) => add({ id, group: "Orders", name, about, unit: "orders", why, action }, await count(tx, `select nullif(trim(${bad}), '') is null as bad, ${order}, o.day::text as detail, ${late} from facts.orders o where o.counted ${where}`), "orders")
      await without("payment", "Orders without a way of payment", "o.payment", "", `Counted orders.${only}`, "Figures by payment are too low, and the till can't be checked against the bank.", "See whether the source has this. If it does, choose the column when loading.")
      if (channels.includes("till")) {
        await without("place", "Orders without a place", "o.place", "and o.channel = 'till'", "Counted orders of the physical store. An online order has no place.", "Branches can't be compared.", "See whether the till writes down the branch. If only one shop exists, this can stay.")
        if (has("staff.see")) await without("staff", "Orders without a member of staff", "o.staff", "and o.channel = 'till'", "Counted orders of the physical store. An online order has no member of staff.", "Sales by staff are incomplete.", "Let everybody sign in at the till with their own number.")
        else hidden.push("staff")
      }
      // Shops write tax and discounts either into the lines or beside them, so either way of adding up is right.
      add({ id: "sum", group: "Orders", name: "Orders whose products don't add up to the total", about: `Counted orders. Delivery and fees are added to the lines. Tax and discount may stand in the lines or beside them, so both are accepted, and up to 0.05 for rounding.${only}`, unit: "orders", why: "A line or a fee is missing, so figures by product and by order differ.", action: "Open the order and compare it with the shop. Load its lines again if one is missing.", note: "This can't see an order that a till rounds or that is paid partly with a voucher. It is then listed without being wrong." },
        await count(tx, `select not exists (select from unnest(array[0, coalesce(o.tax, 0)]) t, unnest(array[0, coalesce(o.discount, 0)]) d where abs(rest - t + d) <= 0.05) as bad, ${order}, case when o.lines is null then 'no products' else o.currency || ' ' || to_char(rest, 'FM999,999,990.00') || ' not explained by products, delivery and fees' end as detail, -abs(rest) as first
          from (select o.*, l.lines, o.total - coalesce(l.lines, 0) - coalesce(o.shipping, 0) - coalesce(o.fees, 0) as rest from facts.orders o left join (select order_id, sum(total) as lines from facts.order_lines group by 1) l on l.order_id = o.id where o.counted) o`), "orders")
      add({ id: "twice", group: "Orders", name: "Orders that may be here twice", about: `Counted orders with the same number, moment, channel and total under another shop name.${only}`, unit: "orders", why: "Every total counts them twice.", action: "Two sources probably bring the same shop under two names. Give them one name, and take one out." }, await count(tx, `select count(*) over (partition by number, placed_at, channel, currency, total) > 1 as bad, ${order}, o.shop as detail, ${late} from facts.orders o where o.counted`), "orders")
    } else hidden.push("single orders and money")

    if (reach.sales !== "none") {
      const days = await tx.query<{ day: string; weekday: string; bad: boolean; usual: number }>(`with d as (select distinct day from ${money ? "facts.orders where counted" : "facts.units"}), x as (select g::date as day, d.day is null as bad from generate_series((select min(day) from d), (select max(day) from d), interval '1 day') g left join d on d.day = g::date)
        select day, to_char(day, 'FMDay') as weekday, bad, avg((not bad)::int) over (partition by extract(isodow from day))::float as usual from x`)
      // A gap on a weekday that usually sells says more than one more closed Sunday.
      const bad = days.filter((d) => d.bad).sort((a, b) => b.usual - a.usual || b.day.localeCompare(a.day)), rest = [...new Set(bad.filter((d) => d.usual < 0.2).map((d) => d.weekday))], resting = bad.filter((d) => rest.includes(d.weekday)).length
      checks.push({ id: "no-sale", group: "Orders", name: "Days without any sale", about: `Every day from the first to the last counted sale.${only}`, affected: bad.length, of: days.length, unit: "days", why: "The shop was closed, or that day's sales never arrived.", action: "Compare the listed days with the opening days. Load what is missing.", ...(resting ? { note: `${n(resting)} of them are on weekdays that hardly ever have a sale (${rest.join(", ")}), so the shop is probably closed then.` } : {}), examples: bad.slice(0, MOST).map((d) => ({ name: d.day, detail: d.weekday })) })
    } else hidden.push("sales")

    if (has("search.see")) {
      const [last] = await tx.query<{ day: string | null }>("select max(least(last_day, current_date)) as day from facts.search_pages"), set = last?.day ? await chosen(tx, { from: addDays(last.day, 1 - DAYS), to: last.day }, "search_pages") : null
      if (set) {
        const v = values(), f = await count(tx, `select max(product_id) is null as bad, null::bigint as id, path as name, sum(clicks) || ' clicks' as detail, -sum(clicks) as first from facts.search_pages where ${within(set, v.$)} group by path`, v.all), w = values()
        const [alike] = await tx.query<{ n: number }>(`with ends as (select distinct substring(path from '[^/]+$') as tail from facts.products where path is not null and parent_id is null) select count(*)::int as n from (select path from facts.search_pages where ${within(set, w.$)} group by path having max(product_id) is null) x join ends on ends.tail = substring(x.path from '[^/]+$')`, w.all)
        add({ id: "pages", group: "Google", name: "Google pages that lead to no product", about: `${set.words} The start page, categories and articles belong here and are no fault.`, unit: "pages", why: "Clicks on these pages are missing from the figures of the products.", action: "Look at pages with many clicks that should be products. Load the products again if their address changed.", ...(alike?.n ? { note: `${n(alike.n)} of them end like the address of a product we know. The shop's addresses have probably changed.` } : {}) }, f)
      }
    } else hidden.push("Google searches")
    return days(tx)
  })

  /** Newest day of each run's rows. Asked within the person's reach, so another channel's or kind's day never shows. */
  async function days(tx: Tx) {
    const by = new Map(runs.map((r) => [r.id, r])), out = new Map<string, string>(), keep = (key: string, day: string) => { if ((out.get(key) ?? "") < day) out.set(key, day) }
    const of: [string, string, boolean][] = [["stock", "max(at)::date", has("stock.see")], ["costs", "max(since)", reach.costs], ["orders", "max(day)", money], ["refunds", "max(day)", money], ...["search_pages", "search_words", "search_totals"].map((t): [string, string, boolean] => [t, "max(least(last_day, current_date))", has("search.see")]), ["visits", "max(day)", has("search.see")], ["ads", "max(day)", has("search.see")], ["listings", "max(at)::date", has("search.see")], ["measures", "max(at)::date", money]]
    for (const [record, day] of of.filter((x) => x[2])) for (const r of await tx.query<{ run_id: number; day: string }>(`select run_id, ${day} as day from facts.${record} group by 1`)) { const run = by.get(r.run_id); if (run) keep(`${run.source}\n${record}`, r.day) }
    // Lines don't say which run brought them, only which shop they belong to.
    if (money) for (const [record, owner, id] of [["order_lines", "orders", "order_id"], ["refund_lines", "refunds", "refund_id"]] as const) for (const r of await tx.query<{ shop: string; day: string }>(`select o.shop, max(l.day) as day from facts.${record} l join facts.${owner} o on o.id = l.${id} group by 1`)) keep(`shop ${r.shop}\n${record}`, r.day)
    return sets.map((s) => ({ source: s.source, record: named(s.record), day: out.get(`${s.source}\n${s.record}`) ?? (s.shop ? out.get(`shop ${s.shop}\n${s.record}`) : null) ?? null, fetched: s.fetched }))
  }

  const limit = addDays(new Date().toISOString().slice(0, 10), -OLD), dated = newest.filter((x) => x.day), old = dated.filter((x) => x.day! < limit).sort((a, b) => a.day!.localeCompare(b.day!))
  checks.push({ id: "old", group: "Imports", name: "Figures that stop more than two weeks ago", about: "The newest day in each kind of data, for each source. The whole list is below.", affected: old.length, of: dated.length, unit: "kinds of data", why: "Newer days look empty, although something happened.", action: "Fetch or load the newest data. A long export that is only for looking back can stay.", examples: old.slice(0, MOST).map((x) => ({ name: `${x.source}: ${x.record}`, detail: `up to ${x.day}`, address: "/sources" })) })
  const recent = await db.query<{ source: string; record: string; at: string; received: number; refused: number; same: number }>(`select s.name as source, r.record, to_char(r.created_at, 'YYYY-MM-DD') as at, r.received, r.refused, r.same from intake.runs r join intake.sources s on s.id = r.source_id where r.record = any($1) and r.state in ('done', 'partly', 'failed') and r.created_at > now() - interval '${DAYS} days' order by r.id desc`, [records])
  const some = both && money && reach.costs ? "" : " Only kinds of data that your role shows.", sum = (k: "received" | "refused" | "same") => recent.reduce((s, r) => s + r[k], 0), listed = (k: "refused" | "same") => recent.filter((r) => r[k]).slice(0, MOST).map((r) => ({ name: `${r.source}: ${named(r.record)}`, detail: `${n(r[k])} of ${n(r.received)} on ${r.at}`, address: "/sources" }))
  checks.push({ id: "refused", group: "Imports", name: "Rows that were refused", about: `Fetches and files of the last ${DAYS} days.${some}`, affected: sum("refused"), of: sum("received"), unit: "rows received", why: "These rows are not in any figure.", action: "Open the history under Data sources. Each refused row has its reason.", examples: listed("refused") })
  const [files] = await db.query<{ again: number; n: number }>(`select count(*)::int as n, (count(*) - count(distinct (f.source_id, r.record, f.print)))::int as again from intake.files f join intake.runs r on r.id = f.run_id where r.record = any($1) and r.created_at > now() - interval '${DAYS} days'`, [records])
  checks.push({ id: "again", group: "Imports", name: "Rows that came again unchanged", about: `Fetches and files of the last ${DAYS} days.${some}`, affected: sum("same"), of: sum("received"), unit: "rows received", why: "This does no harm: the same row is never stored twice. A large share only costs time.", action: "Nothing, unless somebody loads the same files by mistake.", ...(files?.again ? { note: `${n(files.again)} of ${n(files.n)} files were the same as one before.` } : {}), examples: listed("same") })
  return { checks, newest, hidden }
}
const named = (record: string) => (isRecord(record) ? RECORDS[record].name : record)
