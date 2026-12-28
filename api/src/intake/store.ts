import type pg from "pg"
import { type Clean, pathOf, type Reading, type RecordKind } from "./records.js"

export type Place = { sourceId: number; runId: number; shop: string | null; reading: Reading }
export type Stored = { fresh: number; changed: number; same: number; refused: { line: number; reason: string; given: unknown }[] }

type Plan = {
  table: string; key: string[]; columns: string[]
  /** Turns the rows into the table's columns. May refuse a row by throwing words. */
  prepare(client: pg.PoolClient, rows: Clean[], at: Place, refuse: (row: Clean, why: string) => void): Promise<Record<string, unknown>[]>
  after?(client: pg.PoolClient, rows: Clean[], at: Place): Promise<void>
}
const shopOf = (at: Place) => { if (!at.shop) throw new Error("This source has no shop"); return at.shop }
const run = (rows: Clean[], at: Place, more: Record<string, unknown> = {}) => rows.map(({ row }) => ({ ...row, ...more, run_id: at.runId }))

async function productsBy(client: pg.PoolClient, shop: string, numbers: unknown[]) {
  const { rows } = await client.query<{ number: string; id: number; parent_id: number | null }>("select number, id, parent_id from facts.products where shop = $1 and number = any($2)", [shop, [...new Set(numbers.filter((n) => n != null).map(String))]])
  return new Map(rows.map((r) => [r.number, r]))
}
/** Which product a page belongs to. Sure only when it is the product's address now. */
async function productsAt(client: pg.PoolClient, paths: string[]) {
  const { rows } = await client.query<{ path: string; id: number }>("select path, min(id) as id from facts.products where path = any($1) and parent_id is null group by path having count(*) = 1", [[...new Set(paths)]])
  return new Map(rows.map((r) => [r.path, r.id]))
}

/** Some exports name pages from the start of the shop, not of the website. Only addresses without a host lack that part. */
const whole = (address: string, below?: string) => (below && !/^[a-z]+:/i.test(address.trim()) ? `${below.replace(/\/+$/, "")}/${address.trim().replace(/^\/+/, "")}` : address)

const search = (table: string, columns: string[], key: string[]): Plan => ({
  table, key: ["property", "span", "first_day", "last_day", ...key], columns: ["property", "span", "first_day", "last_day", ...columns, "run_id"],
  async prepare(client, rows, at) {
    const property = at.reading.property
    if (!property) throw new Error("This source doesn't say which website it speaks of")
    const paths = rows.map(({ row }) => (row.address ? pathOf(whole(String(row.address), at.reading.below)) : "")), at_ = table === "facts.search_pages" ? await productsAt(client, paths) : new Map<string, number>()
    return run(rows, at, { property }).map((r, i) => ({ ...r, path: paths[i], product_id: at_.get(paths[i]!) ?? null, sure: at_.has(paths[i]!) }))
  },
})

const PLANS: Record<RecordKind, Plan> = {
  products: {
    table: "facts.products", key: ["shop", "number"],
    columns: ["shop", "number", "parent_number", "sku", "name", "kind", "state", "brand", "options", "address", "path", "picture", "price", "regular_price", "sale_price", "currency", "listed_at", "run_id"],
    prepare: async (_, rows, at) => run(rows, at, { shop: shopOf(at) }).map((r) => { const x = r as Record<string, unknown>, parent = String(x.parent ?? "").replace(/^id:/i, "")
      return { ...x, parent_number: parent && parent !== "0" ? parent : null, path: x.address ? pathOf(String(x.address)) : null, picture: x.picture ? String(x.picture).split(/,\s*/)[0] : null } }),
    async after(client, rows, at) {
      const shop = shopOf(at)
      await client.query(`update facts.products c set parent_id = p.id from facts.products p
        where c.shop = $1 and p.shop = $1 and p.number = c.parent_number and c.parent_id is distinct from p.id and (c.number = any($2) or p.number = any($2))`, [shop, rows.map((r) => r.row.number)])
      // Lines that came before their product find it now.
      for (const table of ["order_lines", "refund_lines"]) await client.query(`update facts.${table} l set product_id = coalesce(p.parent_id, p.id)${table === "order_lines" ? ", choice_id = coalesce(l.choice_id, case when p.parent_id is not null then p.id end)" : ""} from facts.products p, facts.${table === "order_lines" ? "orders" : "refunds"} o
        where l.product_id is null and p.shop = $1 and p.number = any($2) and p.number = l.product_number and o.id = l.${table === "order_lines" ? "order_id" : "refund_id"} and o.shop = $1`, [shop, rows.map((r) => r.row.number)])
      // Google's pages too. Two products at one address: nobody knows which, so none.
      await client.query(`update facts.search_pages s set product_id = p.id, sure = true from (select path, min(id) as id from facts.products where parent_id is null and path = any(select path from facts.products where shop = $1 and number = any($2)) group by path having count(*) = 1) p
        where s.product_id is null and s.path = p.path`, [shop, rows.map((r) => r.row.number)])
      const named = rows.filter((r) => Array.isArray(r.row.categories)), known = await productsBy(client, shop, named.map((r) => r.row.number)), all = new Map<string, unknown>()
      for (const { row } of named) for (const whole of row.categories as string[]) {
        const steps = whole.split(/\s*>\s*/).filter(Boolean), product_id = known.get(String(row.number))!.id
        steps.forEach((category, i) => { const k = `${product_id} ${category}`, lowest = i === steps.length - 1; const was = all.get(k) as { lowest: boolean } | undefined; if (!was || lowest && !was.lowest) all.set(k, { product_id, category, above: steps[i - 1] ?? null, lowest }) })
      }
      await client.query("delete from facts.product_categories where product_id = any($1)", [named.map((r) => known.get(String(r.row.number))!.id)])
      await client.query(`insert into facts.product_categories (product_id, category, above, lowest) select product_id, category, above, lowest from jsonb_to_recordset($1) as x(product_id bigint, category text, above text, lowest boolean)`, [JSON.stringify([...all.values()])])
    },
  },
  stock: { table: "facts.stock", key: ["product_id", "place"], columns: ["product_id", "place", "quantity", "state", "at", "run_id"],
    // An older count, from a file found later, never replaces a newer one.
    async prepare(client, rows, at, refuse) {
      const ready = await withProduct(client, rows, at, refuse), { rows: there } = await client.query<{ product_id: number; place: string; at: Date }>("select product_id, place, at from facts.stock where product_id = any($1)", [ready.map((r) => r.product_id)])
      const newest = new Map(there.map((t) => [`${t.product_id} ${t.place}`, +t.at]))
      return ready.filter(({ line, ...r }) => { const old = +new Date(String(r.at)) < (newest.get(`${r.product_id} ${r.place}`) ?? -Infinity); if (old) refuse({ line, row: r as Clean["row"] }, "a newer count of this product is already stored"); return !old }).map(({ line: _, ...r }) => r)
    },
    // Counted again with the same result: then only the moment is new.
    async after(client, rows, at) {
      await client.query(`update facts.stock s set at = g.at from jsonb_to_recordset($2) as g(number text, place text, at timestamptz), facts.products p where p.shop = $1 and p.number = g.number and s.product_id = p.id and s.place = g.place and s.at < g.at`, [shopOf(at), JSON.stringify(rows.map(({ row }) => ({ number: String(row.number), place: row.place, at: row.at })))])
    } },
  costs: { table: "facts.costs", key: ["product_id", "since"], columns: ["product_id", "since", "cost", "currency", "supplier", "run_id"], prepare: async (...given) => (await withProduct(...given)).map(({ line: _, ...r }) => r) },
  orders: {
    table: "facts.orders", key: ["shop", "number"],
    columns: ["shop", "number", "channel", "placed_at", "day", "status", "counted", "currency", "total", "discount", "shipping", "tax", "fees", "payment", "place", "buyer", "buyer_known", "staff", "run_id"],
    async prepare(client, rows, at, refuse) {
      const shop = shopOf(at), { rows: were } = await client.query<{ number: string; day: string; channel: string }>("select number, day, channel from facts.orders where shop = $1 and number = any($2)", [shop, rows.map((r) => r.row.number)])
      const was = new Map(were.map((w) => [w.number, w]))
      const good = rows.filter((r) => {
        const old = was.get(String(r.row.number))
        // A shop that was emptied and started again can give an old number to a new order. The old sale stays.
        if (old && old.day !== r.row.day) { refuse(r, `order ${r.row.number} is already known with another date. Give a restarted shop a name of its own`); return false }
        if (old && old.channel !== r.row.channel) { refuse(r, `order ${r.row.number} is already known in the other channel`); return false }
        return true
      })
      return run(good, at, { shop }).map((r) => ({ ...r, buyer_known: (r as Record<string, unknown>).buyer_known ?? false }))
    },
    // The marks on lines and refunds follow the order's.
    async after(client, rows, at) {
      const now = [shopOf(at), rows.map((r) => r.row.number)]
      await client.query(`update facts.order_lines l set counted = o.counted, day = o.day, channel = o.channel, currency = o.currency from facts.orders o where o.shop = $1 and o.number = any($2) and l.order_id = o.id and (l.counted, l.day, l.channel, l.currency) is distinct from (o.counted, o.day, o.channel, o.currency)`, now)
      await client.query(`update facts.refunds r set counted = o.counted from facts.orders o where o.shop = $1 and o.number = any($2) and r.order_id = o.id and r.counted <> o.counted`, now)
      await client.query(`update facts.refund_lines l set counted = r.counted from facts.refunds r join facts.orders o on o.id = r.order_id where o.shop = $1 and o.number = any($2) and l.refund_id = r.id and l.counted <> r.counted`, now)
    },
  },
  order_lines: {
    table: "facts.order_lines", key: ["order_id", "line"],
    columns: ["order_id", "line", "product_id", "choice_id", "product_number", "choice_number", "sku", "name", "options", "quantity", "subtotal", "total", "tax", "channel", "day", "counted", "currency"],
    async prepare(client, rows, at, refuse) {
      const shop = shopOf(at), { rows: orders } = await client.query("select id as order_id, number, channel, day, counted, currency from facts.orders where shop = $1 and number = any($2)", [shop, [...new Set(rows.map((r) => r.row.order))]])
      const by = new Map(orders.map(({ number, ...o }) => [number, o])), known = await productsBy(client, shop, rows.flatMap((r) => [r.row.product, r.row.choice]))
      return rows.flatMap((r) => {
        const o = by.get(r.row.order)
        if (!o) { refuse(r, `order ${r.row.order} is not known: load the orders first`); return [] }
        const p = known.get(String(r.row.product)), c = known.get(String(r.row.choice))
        return [{ ...r.row, ...o, product_number: r.row.product, choice_number: r.row.choice, product_id: p?.parent_id ?? p?.id ?? c?.parent_id ?? null, choice_id: c?.id ?? (p?.parent_id ? p.id : null) }]
      })
    },
  },
  refunds: {
    table: "facts.refunds", key: ["shop", "number"], columns: ["shop", "number", "order_id", "refunded_at", "day", "amount", "currency", "channel", "counted", "run_id"],
    async prepare(client, rows, at, refuse) {
      const shop = shopOf(at), { rows: orders } = await client.query("select id as order_id, number, channel, counted from facts.orders where shop = $1 and number = any($2)", [shop, rows.map((r) => r.row.order)]), by = new Map(orders.map(({ number, ...o }) => [number, o]))
      return rows.flatMap((r) => { const o = by.get(r.row.order); if (!o) { refuse(r, `order ${r.row.order} is not known: load the orders first`); return [] } return [{ ...r.row, ...o, shop, run_id: at.runId }] })
    },
  },
  refund_lines: {
    table: "facts.refund_lines", key: ["refund_id", "line"], columns: ["refund_id", "line", "product_id", "product_number", "name", "quantity", "amount", "channel", "day", "counted"],
    async prepare(client, rows, at, refuse) {
      const shop = shopOf(at), { rows: refunds } = await client.query("select id as refund_id, number, channel, day, counted from facts.refunds where shop = $1 and number = any($2)", [shop, rows.map((r) => r.row.refund)])
      const by = new Map(refunds.map(({ number, ...x }) => [number, x])), known = await productsBy(client, shop, rows.map((r) => r.row.product))
      return rows.flatMap((r) => { const x = by.get(r.row.refund), p = known.get(String(r.row.product)); if (!x) { refuse(r, `refund ${r.row.refund} is not known: load the refunds first`); return [] } return [{ ...r.row, ...x, product_number: r.row.product, product_id: p?.parent_id ?? p?.id ?? null }] })
    },
  },
  search_pages: search("facts.search_pages", ["path", "address", "clicks", "impressions", "position", "product_id", "sure"], ["path"]),
  search_words: search("facts.search_words", ["word", "path", "clicks", "impressions", "position"], ["word", "path"]),
  search_totals: search("facts.search_totals", ["part", "value", "clicks", "impressions", "position"], ["part", "value"]),
  visits: { table: "facts.visits", key: ["site", "day", "country", "device", "came_from"], columns: ["site", "day", "country", "device", "came_from", "visits", "visitors", "views", "run_id"],
    prepare: async (_, rows, at) => { if (!at.reading.property) throw new Error("This source doesn't say which website it speaks of"); return run(rows, at, { site: at.reading.property }) } },
  ads: { table: "facts.ads", key: ["platform", "account", "campaign", "day"], columns: ["platform", "account", "campaign", "day", "name", "clicks", "impressions", "conversions", "currency", "cost", "conversion_value", "run_id"], prepare: async (_, rows, at) => run(rows, at) },
  listings: { table: "facts.listings", key: ["shop", "platform", "number"], columns: ["shop", "platform", "number", "name", "state", "reasons", "at", "run_id"],
    // As with stock: an older list never replaces a newer one, and a list that says the same again is only newer.
    async prepare(client, rows, at, refuse) {
      const shop = shopOf(at), { rows: there } = await client.query<{ platform: string; number: string; at: Date }>("select platform, number, at from facts.listings where shop = $1 and number = any($2)", [shop, rows.map((r) => r.row.number)])
      const newest = new Map(there.map((t) => [`${t.platform}\u0001${t.number}`, +t.at]))
      return run(rows.filter((r) => { const old = +new Date(String(r.row.at)) < (newest.get(`${r.row.platform}\u0001${r.row.number}`) ?? -Infinity); if (old) refuse(r, "a newer state of this product is already stored"); return !old }), at, { shop })
    },
    async after(client, rows, at) {
      await client.query("update facts.listings l set at = g.at from jsonb_to_recordset($2) as g(platform text, number text, at timestamptz) where l.shop = $1 and l.platform = g.platform and l.number = g.number and l.at < g.at", [shopOf(at), JSON.stringify(rows.map(({ row }) => row))])
    } },
  measures: { table: "facts.measures", key: ["source_id", "name", "at", "about"], columns: ["source_id", "name", "at", "about", "value", "unit", "kind", "run_id"], prepare: async (_, rows, at) => run(rows, at, { source_id: at.sourceId }) },
  ranking: {
    table: "facts.ranked", key: ["ranking_id", "product_id"], columns: ["ranking_id", "product_id", "place", "part", "confidence", "score", "sales_score", "commercial_score", "search_score", "growth_score", "search_part", "why_part", "why_sales", "why_search", "action", "shop_action"],
    async prepare(client, rows, at, refuse) {
      const known = await productsBy(client, shopOf(at), rows.map((r) => r.row.product))
      const { rows: [mine] } = await client.query("select id from facts.rankings where run_id = $1", [at.runId])
      let ranking_id = mine?.id
      if (!ranking_id) {
        await client.query("update facts.rankings set current = false where current")
        ranking_id = (await client.query("insert into facts.rankings (name, made_at, current, run_id) values ('Ranking of ' || to_char(now(), 'FMDD Month YYYY'), now(), true, $1) returning id", [at.runId])).rows[0].id
      }
      return rows.flatMap((r) => { const p = known.get(String(r.row.product)); if (!p) { refuse(r, `product ${r.row.product} is not known: load the products first`); return [] } return [{ ...r.row, ranking_id, product_id: p.id }] })
    },
  },
}
async function withProduct(client: pg.PoolClient, rows: Clean[], at: Place, refuse: (row: Clean, why: string) => void): Promise<(Record<string, unknown> & { line: number; product_id: number })[]> {
  const known = await productsBy(client, shopOf(at), rows.map((r) => r.row.number))
  return rows.flatMap((r) => { const p = known.get(String(r.row.number)); if (!p) { refuse(r, `product ${r.row.number} is not known: load the products first`); return [] } return [{ ...r.row, line: r.line, product_id: p.id, run_id: at.runId }] })
}
/** Takes out lines that the source no longer has. How they were is kept. */
export async function dropGone(client: pg.PoolClient, record: "order_lines" | "refund_lines", rows: Clean[], at: Place) {
  const [table, owner, id, of] = record === "order_lines" ? ["facts.order_lines", "facts.orders", "order_id", "order"] : ["facts.refund_lines", "facts.refunds", "refund_id", "refund"]
  await client.query(`with given as (select owner, array_agg(line) as lines from jsonb_to_recordset($1) as x(owner text, line text) group by 1),
      gone as (delete from ${table} l using ${owner} o, given g where o.shop = $2 and o.number = g.owner and l.${id} = o.id and l.line <> all (g.lines) returning l.*)
    insert into intake.before (run_id, record, key, was) select $3, $4, concat_ws(' ', ${id}, line), to_jsonb(gone) from gone`, [JSON.stringify(rows.map(({ row }) => ({ owner: row[of!], line: row.line }))), shopOf(at), at.runId, record])
}
/** Takes out refunds that these orders no longer have. How they were is kept. */
export async function dropRefunds(client: pg.PoolClient, orders: readonly string[], refunds: readonly string[], at: Place) {
  const gone = [shopOf(at), orders, refunds], which = "from facts.refunds r join facts.orders o on o.id = r.order_id where o.shop = $1 and o.number = any($2) and r.number <> all ($3)"
  await client.query(`insert into intake.before (run_id, record, key, was) select $4, 'refund_lines', concat_ws(' ', l.refund_id, l.line), to_jsonb(l) from facts.refund_lines l where l.refund_id in (select r.id ${which})`, [...gone, at.runId])
  await client.query(`with gone as (delete from facts.refunds where id in (select r.id ${which}) returning *) insert into intake.before (run_id, record, key, was) select $4, 'refunds', concat_ws(' ', shop, number), to_jsonb(gone) from gone`, [...gone, at.runId])
}
/** Takes out visits of these days that the source no longer has. How they were is kept. */
export async function dropVisits(client: pg.PoolClient, days: readonly string[], rows: Clean[], at: Place) {
  await client.query(`with given as (select * from jsonb_to_recordset($1) as x(day date, country text, device text, came_from text)),
      gone as (delete from facts.visits v where site = $2 and day = any($3::date[]) and not exists (select from given g where (g.day, g.country, g.device, g.came_from) = (v.day, v.country, v.device, v.came_from)) returning v.*)
    insert into intake.before (run_id, record, key, was) select $4, 'visits', concat_ws(' ', site, day, country, device, came_from), to_jsonb(gone) from gone`, [JSON.stringify(rows.map(({ row }) => row)), at.reading.property, days, at.runId])
}
/** Takes out adverts of these days and accounts that the platform no longer has: a corrected day can lose a campaign. How they were is kept. */
export async function dropAds(client: pg.PoolClient, days: readonly string[], rows: Clean[], at: Place) {
  await client.query(`with given as (select * from jsonb_to_recordset($1) as x(platform text, account text, campaign text, day date)),
      gone as (delete from facts.ads a where day = any($2::date[]) and (platform, account) in (select platform, account from given) and not exists (select from given g where (g.platform, g.account, g.campaign, g.day) = (a.platform, a.account, a.campaign, a.day)) returning a.*)
    insert into intake.before (run_id, record, key, was) select $3, 'ads', concat_ws(' ', platform, account, campaign, day), to_jsonb(gone) from gone`, [JSON.stringify(rows.map(({ row }) => row)), days, at.runId])
}
/** Takes out products that this source no longer lists. What another source brought stays. */
export async function dropListings(client: pg.PoolClient, since: string, at: Place) {
  await client.query(`with gone as (delete from facts.listings l using intake.runs r where r.id = l.run_id and r.source_id = $1 and l.shop = $2 and l.at < $3 returning l.*)
    insert into intake.before (run_id, record, key, was) select $4, 'listings', concat_ws(' ', shop, platform, number), to_jsonb(gone) from gone`, [at.sourceId, shopOf(at), since, at.runId])
}
/** Columns that are made from a field with another name. */
const FROM: Record<string, string> = { path: "address", parent_number: "parent", product_number: "product", choice_number: "choice" }
/** Not worth a "changed": they differ each time without the record being another. */
const QUIET = new Set(["run_id", "at"])

/** Stores a batch. The same row again changes nothing, and a changed one leaves its earlier state in intake.before. */
export async function store(client: pg.PoolClient, record: RecordKind, rows: Clean[], at: Place, absent: ReadonlySet<string> = new Set()): Promise<Stored> {
  const plan = PLANS[record], refused: Stored["refused"] = []
  const ready = await plan.prepare(client, rows, at, (r, reason) => refused.push({ line: r.line, reason, given: r.row }))
  // Twice in one batch: the later one stands, because Postgres can't write a row twice at once.
  const keyOf = (r: Record<string, unknown>) => plan.key.map((k) => String(r[k])).join("\u0001"), only = new Map(ready.map((r) => [keyOf(r), r]))
  const twice = ready.length - only.size, batch = [...only.values()]
  if (!batch.length) return { fresh: 0, changed: 0, same: twice, refused }
  const { columns, key, table } = plan, rest = columns.filter((c) => !key.includes(c) && !absent.has(FROM[c] ?? c)), telling = rest.filter((c) => !QUIET.has(c))
  const { rows: [counts] } = await client.query<{ fresh: number; changed: number }>(`
    with given as materialized (select ${columns.join(", ")} from jsonb_populate_recordset(null::${table}, $1)),
    old as materialized (select t.* from ${table} t join given g on ${key.map((k) => `t.${k} = g.${k}`).join(" and ")} where (${telling.map((c) => `t.${c}`).join(", ")}) is distinct from (${telling.map((c) => `g.${c}`).join(", ")})),
    kept as (insert into intake.before (run_id, record, key, was) select $2, $3, concat_ws(' ', ${key.map((k) => `old.${k}`).join(", ")}), to_jsonb(old) from old),
    written as (insert into ${table} as t (${columns.join(", ")}) select * from given on conflict (${key.join(", ")}) do update set ${rest.map((c) => `${c} = excluded.${c}`).join(", ")}${["facts.products", "facts.orders", "facts.refunds"].includes(table) ? ", updated_at = now()" : ""}
      where (${telling.map((c) => `t.${c}`).join(", ")}) is distinct from (${telling.map((c) => `excluded.${c}`).join(", ")}) returning (xmax = 0) as fresh)
    select count(*) filter (where fresh)::int as fresh, count(*) filter (where not fresh)::int as changed from written`, [JSON.stringify(batch), at.runId, record])
  const stood = rows.filter((r) => !refused.some((x) => x.line === r.line))
  await plan.after?.(client, stood, at)
  return { ...counts!, same: batch.length - counts!.fresh - counts!.changed + twice, refused }
}
