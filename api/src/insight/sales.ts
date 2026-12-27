import type { Channel, Tx } from "../base/database.js"
import { refuse } from "../base/refuse.js"
import { addDays, change, type Look, productsWhere, type Range, values } from "./look.js"

/**
 * What the figures mean. One place for all screens and downloads.
 * - Counted: orders whose status is a sale, decided when they arrived.
 * - gross: totals of counted orders. net: gross minus refunds, each on the day of the refund.
 * - With a category or brand chosen, money comes from the order lines. Those leave out fees, order discounts and refunds that name no product.
 */
export type Totals = { gross: number | null; refunds: number | null; net: number | null; discount: number | null; refundCount: number | null; orders: number; units: number; average: number | null }
export const basisOf = (l: Look) => (l.category || l.brand ? "lines" : "orders")
const none = (): Totals => ({ gross: 0, refunds: 0, net: 0, discount: 0, refundCount: 0, orders: 0, units: 0, average: null })

/** For orders o: payment and branch. For anything else: the orders it belongs to. */
const ofOrders = (l: Look, $: (v: unknown) => string, id?: string) => {
  const own = [...(l.payment ? [`payment = ${$(l.payment)}`] : []), ...(l.place ? [`place = ${$(l.place)}`] : [])]
  return id && own.length ? [`${id} in (select id from facts.orders where ${own.join(" and ")})`] : own
}

/** Sums per channel and, if asked, per piece of time. */
async function sums(tx: Tx, l: Look, r: Range, bucket: string) {
  const out = new Map<string, Totals & { at: string; channel: Channel }>(), at = (x: { at: string; channel: Channel }) => { const k = `${x.at} ${x.channel}`; let t = out.get(k); if (!t) out.set(k, t = { ...none(), at: x.at, channel: x.channel }); return t }
  const when = ($: (v: unknown) => string) => `day between ${$(r.from)} and ${$(r.to)}`
  if (l.reach.sales === "units") {
    if (l.payment || l.place) refuse("Your role doesn't include payments and branches.", 403)
    const v = values()
    for (const x of await tx.query<{ at: string; channel: Channel; units: number; orders: number }>(`select ${bucket} as at, channel, sum(quantity) as units, count(distinct order_id)::int as orders from facts.units where ${[when(v.$), ...productsWhere(l, v.$)].join(" and ")} group by 1, 2`, v.all))
      Object.assign(at(x), { units: x.units, orders: x.orders, gross: null, refunds: null, net: null, discount: null, refundCount: null })
    return [...out.values()]
  }
  const lines = basisOf(l) === "lines", v = values(), w = values(), u = values()
  type Sold = { at: string; channel: Channel; gross: number; orders: number; discount: number; units: number }
  const sold = lines
    ? tx.query<Sold>(`select ${bucket} as at, channel, sum(total) as gross, count(distinct order_id)::int as orders, 0 as discount, sum(quantity) as units from facts.order_lines where ${["counted", when(v.$), `currency = ${v.$(l.currency)}`, ...productsWhere(l, v.$), ...ofOrders(l, v.$, "order_id")].join(" and ")} group by 1, 2`, v.all)
    : tx.query<Sold>(`select ${bucket} as at, channel, sum(total) as gross, count(*)::int as orders, coalesce(sum(discount), 0) as discount, 0 as units from facts.orders where ${["counted", when(v.$), `currency = ${v.$(l.currency)}`, ...ofOrders(l, v.$)].join(" and ")} group by 1, 2`, v.all)
  for (const x of await sold) Object.assign(at(x), { gross: x.gross, net: x.gross, orders: x.orders, discount: lines ? null : x.discount, units: x.units })
  if (!lines) for (const x of await tx.query<{ at: string; channel: Channel; units: number }>(`select ${bucket} as at, channel, sum(quantity) as units from facts.order_lines where ${["counted", when(u.$), `currency = ${u.$(l.currency)}`, ...ofOrders(l, u.$, "order_id")].join(" and ")} group by 1, 2`, u.all)) at(x).units = x.units
  const back = lines
    ? tx.query<{ at: string; channel: Channel; amount: number; n: number }>(`select ${bucket.replace(/\bday\b/g, "rl.day")} as at, rl.channel, coalesce(sum(rl.amount), 0) as amount, count(distinct rl.refund_id)::int as n from facts.refund_lines rl join facts.refunds f on f.id = rl.refund_id where ${["rl.counted", when(w.$).replace("day", "rl.day"), `f.currency = ${w.$(l.currency)}`, ...productsWhere(l, w.$, "rl.product_id"), ...ofOrders(l, w.$, "f.order_id")].join(" and ")} group by 1, 2`, w.all)
    : tx.query<{ at: string; channel: Channel; amount: number; n: number }>(`select ${bucket} as at, channel, sum(amount) as amount, count(*)::int as n from facts.refunds where ${["counted", when(w.$), `currency = ${w.$(l.currency)}`, ...ofOrders(l, w.$, "order_id")].join(" and ")} group by 1, 2`, w.all)
  for (const x of await back) { const t = at(x); t.refunds = x.amount; t.refundCount = x.n; t.net = round((t.gross ?? 0) - x.amount) }
  return [...out.values()]
}
const round = (n: number) => Math.round(n * 100) / 100
function add(all: Totals[]): Totals {
  const sum = (k: keyof Totals) => all.reduce<number | null>((s, t) => (s === null || t[k] === null ? null : round(s + (t[k] as number))), 0)
  const t = { gross: sum("gross"), refunds: sum("refunds"), net: sum("net"), discount: sum("discount"), refundCount: sum("refundCount"), orders: sum("orders")!, units: sum("units")! }
  return { ...t, average: t.gross === null || !t.orders ? null : round(t.gross / t.orders) }
}
export async function totals(tx: Tx, l: Look, r: Range = l) {
  const all = await sums(tx, l, r, "''::text")
  // A person whose role holds units only gets no money, also when nothing was sold.
  const empty = l.reach.sales === "units" ? { ...none(), gross: null, refunds: null, net: null, discount: null, refundCount: null } : none()
  return { all: add(all.length ? all : [empty]), by: Object.fromEntries(l.channels.map((c) => [c, add(all.some((t) => t.channel === c) ? all.filter((t) => t.channel === c) : [empty])])) as Partial<Record<Channel, Totals>> }
}
export async function summary(tx: Tx, l: Look) {
  const now = await totals(tx, l), was = l.before && await totals(tx, l, l.before)
  const keys = ["gross", "refunds", "net", "orders", "units", "average"] as const
  const others = l.reach.sales === "money" ? await tx.query<{ currency: string; orders: number }>("select currency, count(*)::int as orders from facts.orders where counted and day between $1 and $2 and currency <> $3 group by 1 order by 2 desc", [l.from, l.to, l.currency]) : []
  return { basis: basisOf(l), now: now.all, by: now.by, before: was?.all ?? null, changes: Object.fromEntries(keys.map((k) => [k, change(now.all[k], was?.all[k])])), /** Sales in other currencies are never added in, only mentioned. */ others }
}

export type Step = "day" | "week" | "month"
const BUCKET: Record<Step, string> = { day: "to_char(day, 'YYYY-MM-DD')", week: "to_char(date_trunc('week', day), 'YYYY-MM-DD')", month: "to_char(day, 'YYYY-MM-01')" }
/** Every piece of time is there, also those without a sale. `part`: the period begins or ends inside it, so it can't be compared with whole ones. */
export async function overTime(tx: Tx, l: Look, step: Step) {
  const line = async (r: Range) => {
    const all = await sums(tx, l, r, BUCKET[step]), pieces = piecesOf(r, step)
    return pieces.map(({ at, part }) => { const here = all.filter((t) => t.at === at), t = add(here.length ? here : [{ ...none(), ...(l.reach.sales === "units" ? { gross: null, refunds: null, net: null } : {}) }]); return { at, part, net: t.net, gross: t.gross, refunds: t.refunds, orders: t.orders, units: t.units, till: pick(here, "till"), online: pick(here, "online") } })
  }
  const pick = (here: (Totals & { channel: Channel })[], c: Channel) => { if (!l.channels.includes(c)) return null; const t = here.find((x) => x.channel === c); return { net: l.reach.sales === "units" ? null : t?.net ?? 0, orders: t?.orders ?? 0, units: t?.units ?? 0 } }
  return { step, basis: basisOf(l), points: await line(l), before: l.before && await line(l.before) }
}
export function piecesOf(r: Range, step: Step) {
  const out: { at: string; part: boolean }[] = [], first = step === "day" ? r.from : step === "month" ? `${r.from.slice(0, 7)}-01` : addDays(r.from, -((new Date(r.from).getUTCDay() + 6) % 7))
  for (let at = first; at <= r.to;) {
    const next = step === "day" ? addDays(at, 1) : step === "week" ? addDays(at, 7) : new Date(Date.UTC(Number(at.slice(0, 4)), Number(at.slice(5, 7)), 1)).toISOString().slice(0, 10)
    out.push({ at, part: at < r.from || addDays(next, -1) > r.to }); at = next
  }
  return out
}

export const BY = ["category", "brand", "payment", "hour", "weekday", "place", "staff"] as const
export async function by(tx: Tx, l: Look, what: (typeof BY)[number]) {
  const v = values(), money = l.reach.sales === "money"
  if (what === "category" || what === "brand") {
    const from = money ? "facts.order_lines" : "facts.units", where = [money ? "x.counted" : "true", `x.day between ${v.$(l.from)} and ${v.$(l.to)}`, ...(money ? [`x.currency = ${v.$(l.currency)}`] : []), ...productsWhere(l, v.$, "x.product_id"), ...(money ? ofOrders(l, v.$, "x.order_id") : [])]
    const name = what === "category" ? "coalesce(c.category, 'No category')" : "coalesce(p.brand, 'No brand')", join = what === "category" ? "left join facts.product_categories c on c.product_id = x.product_id and c.lowest" : "left join facts.products p on p.id = x.product_id"
    // A product can be in several categories, so these must not be added up. The answer says so.
    return { what, adds: what === "brand", rows: await tx.query(`select ${name} as name, ${money ? "sum(x.total)" : "null::numeric"} as gross, sum(x.quantity) as units, count(distinct x.order_id)::int as orders from ${from} x ${join} where ${where.join(" and ")} group by 1 order by 2 desc nulls last, 3 desc limit 200`, v.all) }
  }
  if (!money) refuse("Your role doesn't include this.", 403)
  if (l.category || l.brand) refuse("Take away the category or brand to see this: an order belongs to no single category.")
  const name = { payment: "coalesce(payment, 'Not recorded')", hour: "to_char(placed_at at time zone 'UTC', 'HH24')", weekday: "to_char(day, 'ID')", place: "coalesce(place, 'Not recorded')", staff: "coalesce(staff, 'Not recorded')" }[what]
  const rows = await tx.query(`select ${name} as name, sum(total) as gross, count(*)::int as orders from facts.orders where ${["counted", `day between ${v.$(l.from)} and ${v.$(l.to)}`, `currency = ${v.$(l.currency)}`, ...ofOrders(l, v.$)].join(" and ")} group by 1 order by ${what === "hour" || what === "weekday" ? "1" : "2 desc"} limit 200`, v.all)
  return { what, adds: true, rows }
}

const ORDER_SORTS = { newest: "placed_at desc", oldest: "placed_at", largest: "total desc", smallest: "total" } as const
export type OrdersAsked = { q?: string | undefined; sort?: keyof typeof ORDER_SORTS | undefined; page: number; size: number; product?: number | undefined; all?: boolean | undefined }
export async function orders(tx: Tx, l: Look, a: OrdersAsked, staff: boolean) {
  const v = values(), where = [`o.day between ${v.$(l.from)} and ${v.$(l.to)}`, `o.currency = ${v.$(l.currency)}`, ...(a.all ? [] : ["o.counted"]), ...ofOrders(l, v.$).map((w) => `o.${w}`), ...(a.q ? [`o.number like ${v.$(`${a.q.replace(/[%_\\]/g, "\\$&")}%`)}`] : [])]
  const lines = [...productsWhere(l, v.$, "l.product_id"), ...(a.product ? [`l.product_id = ${v.$(a.product)}`] : [])]
  if (lines.length) where.push(`exists (select from facts.order_lines l where l.order_id = o.id and ${lines.join(" and ")})`)
  const rows = await tx.query<Record<string, unknown> & { whole: number }>(`select o.id, o.number, o.shop, o.channel, o.placed_at, o.status, o.counted, o.total, o.currency, o.payment, o.place, ${staff ? "o.staff" : "null as staff"},
      (select coalesce(sum(amount), 0) from facts.refunds r where r.order_id = o.id) as refunded, (select coalesce(sum(quantity), 0) from facts.order_lines l where l.order_id = o.id) as units, count(*) over ()::int as whole
    from facts.orders o where ${where.join(" and ")} order by ${ORDER_SORTS[a.sort ?? "newest"]}, o.id desc limit ${v.$(a.size)} offset ${v.$((a.page - 1) * a.size)}`, v.all)
  return { whole: rows[0]?.whole ?? 0, rows: rows.map(({ whole: _, ...r }) => r) }
}
export async function order(tx: Tx, id: number, staff: boolean) {
  const [o] = await tx.query(`select id, shop, number, channel, placed_at, status, counted, currency, total, discount, shipping, tax, fees, payment, place, ${staff ? "staff" : "null as staff"}, run_id from facts.orders where id = $1`, [id])
  if (!o) refuse("There is no such order, or your role doesn't include its channel.", 404)
  const lines = await tx.query("select line, product_id, choice_id, name, options, sku, quantity, subtotal, total from facts.order_lines where order_id = $1 order by length(line), line", [id]), refunds = await tx.query("select number, refunded_at, amount from facts.refunds where order_id = $1 order by refunded_at", [id])
  const sum = round(lines.reduce((s, x) => s + (x.total as number), 0))
  return { ...o, lines, refunds, /** The rest are fees, discounts, delivery or a fault in the source. */ linesSum: sum, rest: round((o.total as number) - sum) }
}
