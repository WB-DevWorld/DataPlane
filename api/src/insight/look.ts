import { z } from "zod"
import { channelsOf, type Person, reachOf } from "../access/rights.js"
import type { Channel, Database, Reach, Tx } from "../base/database.js"
import { refuse } from "../base/refuse.js"

/** The one bar of filters above every screen. Every question of the insight area starts from it. */
const day = z.iso.date()
export const LookShape = z.object({
  channel: z.enum(["all", "till", "online"]).default("all"), from: day.optional(), to: day.optional(), /** Instead of dates: so many days, or the month or year, up to the newest data. A saved view with it moves along. */ last: z.union([z.enum(["month", "year", "all"]), z.coerce.number().int().min(1).max(3650)]).optional(), compare: z.enum(["before", "year", "none"]).default("before"),
  category: z.string().max(200).optional(), brand: z.string().max(200).optional(), payment: z.string().max(200).optional(), place: z.string().max(200).optional(), status: z.string().max(60).optional(), shop: z.string().max(60).optional(), supplier: z.string().max(200).optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).default("GHS"),
})
export type Asked = z.output<typeof LookShape>
export type Range = { from: string; to: string }
export type Look = Asked & Range & { reach: Reach; channels: Channel[]; days: number; before: Range | null; /** The person chose no dates, so they are the newest 90 days we have. */ usual: boolean; /** Newest day with data. */ newest: string | null }

const DAY = 86_400_000
export const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10)
export const daysIn = ({ from, to }: Range) => Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1
const yearBack = (d: string) => { const [y, m, dd] = d.split("-").map(Number) as [number, number, number]; return new Date(Date.UTC(y - 1, m - 1, m === 2 && dd === 29 ? 28 : dd)).toISOString().slice(0, 10) }

/** Makes the look and answers `work` within the person's reach. A channel they may not see is refused, not silently left out. */
export async function look<T>(db: Database, person: Person, asked: Asked, work: (tx: Tx, look: Look) => Promise<T>): Promise<T> {
  const may = channelsOf(person)
  if (asked.channel !== "all" && may.length && !may.includes(asked.channel)) refuse(`Your role doesn't include the ${asked.channel === "till" ? "physical store" : "online store"}.`, 403)
  // Refused in words, so that nobody takes an unfiltered figure for a filtered one.
  if ((asked.payment || asked.place || asked.status || asked.shop) && !person.rights.has("sales.money")) refuse("Your role doesn't include these filters on orders.", 403)
  if (asked.supplier && !person.rights.has("costs.see")) refuse("Your role doesn't include suppliers.", 403)
  const channels = asked.channel === "all" ? may : may.filter((c) => c === asked.channel), reach = reachOf(person, channels)
  return db.read(reach, async (tx) => {
    // Somebody without sales rights must not learn from the dates when the last sale was.
    const [{ newest, oldest } = { newest: null, oldest: null }] = await tx.query<{ newest: string | null; oldest: string | null }>(reach.sales === "none" ? "select max(last_day) as newest, min(first_day) as oldest from facts.search_totals" : `select max(day) as newest, min(day) as oldest from ${reach.sales === "money" ? "facts.orders where counted" : "facts.units"}`)
    // Orders of a chosen status that is no sale can be newer than the newest sale: those of today that wait for payment.
    const [late] = asked.status && reach.sales === "money" ? await tx.query<{ day: string | null }>("select max(day) as day from facts.orders where status = $1", [asked.status]) : [], end = late?.day && (!newest || late.day > newest) ? late.day : newest
    const to = asked.to ?? (asked.from && (!end || asked.from > end) ? asked.from : end ?? new Date().toISOString().slice(0, 10)), from = asked.from ?? (asked.last === "all" ? oldest ?? to : asked.last === "month" ? `${to.slice(0, 7)}-01` : asked.last === "year" ? `${to.slice(0, 4)}-01-01` : addDays(to, 1 - (asked.last ?? 90)))
    if (from > to) refuse("The first day must come before the last day.")
    const days = daysIn({ from, to })
    if (days > 366 * 10) refuse("Choose at most ten years.")
    const before = asked.compare === "none" ? null : asked.compare === "year" ? { from: yearBack(from), to: yearBack(to) } : { from: addDays(from, -days), to: addDays(from, -1) }
    return work(tx, { ...asked, from, to, days, before, reach, channels, usual: !asked.from && !asked.to && !asked.last, newest })
  })
}
/** What every answer says about itself, so that a figure never stands without its filters. */
export const told = (l: Look) => ({ channel: l.channel, channels: l.channels, from: l.from, to: l.to, days: l.days, before: l.before, compare: l.compare, currency: l.currency, usual: l.usual, newest: l.newest,
  last: l.last ?? null, category: l.category ?? null, brand: l.brand ?? null, payment: l.payment ?? null, place: l.place ?? null, status: l.status ?? null, shop: l.shop ?? null, supplier: l.supplier ?? null })

/** Collects values for a statement: `$${n(value)}`. */
export function values() { const all: unknown[] = []; return { all, $: (v: unknown) => `$${all.push(v)}` } }
/** Products of the chosen category, brand or supplier. Empty when none is chosen. */
export function productsWhere(l: Look, $: (v: unknown) => string, id = "product_id") {
  return [...(l.category ? [`${id} in (select product_id from facts.product_categories where category = ${$(l.category)})`] : []), ...(l.brand ? [`${id} in (select id from facts.products where brand = ${$(l.brand)})`] : []),
    // A cost price can belong to a size or colour; the supplier is then the whole product's.
    ...(l.supplier ? [`${id} in (select coalesce(p.parent_id, p.id) from facts.costs k join facts.products p on p.id = k.product_id where k.supplier = ${$(l.supplier)})`] : [])]
}
/** What was chosen about whole orders. For the table of orders itself, or, with `id`, for lines and refunds that belong to one. */
export function ordersWhere(l: Look, $: (v: unknown) => string, id?: string) {
  const own = (["payment", "place", "status", "shop"] as const).flatMap((k) => (l[k] ? [`${k} = ${$(l[k])}`] : []))
  return id && own.length ? [`${id} in (select id from facts.orders where ${own.join(" and ")})`] : own
}
export const share = (part: number, whole: number) => (whole ? part / whole : null)
/** Null when there is nothing to compare with: from nothing to something is no percentage. */
export const change = (now: number | null, was: number | null | undefined) => (now === null || !was ? null : (now - was) / was)
