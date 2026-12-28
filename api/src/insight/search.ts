import type { Tx } from "../base/database.js"
import { type Intent, kindsOf, RULE } from "./intent.js"
import { change, type Look, productsWhere, type Range, share, values } from "./look.js"

/**
 * Google figures come in rows of different lengths: single days, months, or one export over many months. They are never
 * mixed. `chosen` picks one set and says which, because the lists Google exports are cut short.
 */
export type Set = { property: string; span: "day" | "month" | "period"; first: string; last: string; words: string }
export async function chosen(tx: Tx, l: Range, table: "search_pages" | "search_words", property?: string): Promise<Set | null> {
  const sets = await tx.query<{ property: string; span: Set["span"]; first: string; last: string; clicks: number }>(`select property, span, min(first_day) as first, max(last_day) as last, sum(clicks) as clicks from facts.${table}
    where ($1::text is null or property = $1) group by property, span, case when span = 'period' then first_day end, case when span = 'period' then last_day end`, [property ?? null])
  const inside = (s: (typeof sets)[number]) => (s.span === "period" ? true : s.first <= l.to && s.last >= l.from)
  // Days that lie in the chosen time, from the fullest source; if there are none, the newest export.
  const fullest = Math.max(0, ...sets.map((s) => s.clicks)), order = { day: 0, month: 1, period: 2 }
  const best = sets.filter(inside).filter((s) => s.span === "period" || s.clicks >= fullest / 2).sort((a, b) => order[a.span] - order[b.span] || b.last.localeCompare(a.last))[0] ?? sets.filter(inside).sort((a, b) => b.clicks - a.clicks)[0]
  if (!best) return null
  const { first, last, span } = best
  return { property: best.property, span, first: span === "period" ? first : first > l.from ? first : l.from, last: span === "period" ? last : last < l.to ? last : l.to,
    words: span === "period" ? `Google's export from ${first} to ${last}. It can't be cut to other dates.` : span === "month" ? "Whole months that touch the chosen dates." : "Single days within the chosen dates." }
}
export const within = (s: Set, $: (v: unknown) => string) => `property = ${$(s.property)} and span = '${s.span}' and ${s.span === "period" ? `first_day = ${$(s.first)} and last_day = ${$(s.last)}` : `first_day <= ${$(s.last)} and last_day >= ${$(s.first)}`}`
const SUMS = "sum(clicks)::int as clicks, sum(impressions)::int as impressions, sum(position * impressions) / nullif(sum(impressions) filter (where position is not null), 0) as position"

export async function summary(tx: Tx, l: Look) {
  const [main] = await tx.query<{ property: string }>("select property from facts.search_totals where part = 'all' and span = 'day' group by 1 order by sum(clicks) desc, 1 limit 1")
  if (!main) return null
  const one = async (r: Range) => { const [t] = await tx.query<{ clicks: number | null; impressions: number | null; position: number | null; first: string | null; last: string | null }>(`select ${SUMS}, min(first_day) as first, max(last_day) as last from facts.search_totals where part = 'all' and span = 'day' and property = $1 and first_day between $2 and $3`, [main.property, r.from, r.to]); return t!.clicks === null ? null : { ...t!, rate: share(t!.clicks, t!.impressions!) } }
  const now = await one(l), was = l.before && await one(l.before)
  // Single days if we have them, else the newest export over many months. Never both, and never two exports.
  const daily = "span = 'day' and first_day between $2 and $3", parts = await tx.query(`select part, value, ${SUMS} from facts.search_totals s where part <> 'all' and property = $1 and (${daily} or not exists (select from facts.search_totals t where t.part <> 'all' and t.property = $1 and t.span = 'day' and t.first_day between $2 and $3) and span = 'period' and (first_day, last_day) = (select t.first_day, t.last_day from facts.search_totals t where t.property = $1 and t.span = 'period' and t.part = s.part order by t.last_day desc, t.first_day limit 1)) group by 1, 2 order by 3 desc, 1, 2 limit 60`, [main.property, l.from, l.to])
  // Not whole: Google doesn't have every day of the time before, so a percentage would mislead.
  const whole = Boolean(was && l.before && was.first === l.before.from && was.last === l.before.to)
  return { property: main.property, now, before: was, comparable: whole, changes: whole ? { clicks: change(now?.clicks ?? null, was!.clicks), impressions: change(now?.impressions ?? null, was!.impressions) } : {},
    points: await tx.query("select first_day as at, clicks, impressions, position from facts.search_totals where part = 'all' and span = 'day' and property = $1 and first_day between $2 and $3 order by 1", [main.property, l.from, l.to]), parts }
}

const SORTS = { clicks: "clicks desc nulls last", impressions: "impressions desc nulls last", position: "position asc nulls last", rate: "rate desc nulls last", extra: "extra desc nulls last" } as const
export const SEARCH_SORTS = Object.keys(SORTS) as (keyof typeof SORTS)[]
/** unclicked: shown often, but clicked less than usual for that place. near: just off the first page, or low on it. seen: good place, few people. climb: from the middle of the first page to the end of the second. */
export const CHANCES = { unclicked: "impressions >= 200 and position <= 15 and clicks < usual * 0.5", near: "position > 7.5 and position <= 20 and impressions >= 100", seen: "position <= 5 and impressions < 100 and clicks > 0", climb: "position >= 5 and position <= 20 and impressions >= 100" } as const
export type SearchAsked = { q?: string | undefined; sort?: keyof typeof SORTS | undefined; chance?: keyof typeof CHANCES | undefined; page: number; size: number; product?: number | undefined; property?: string | undefined; /** These two are for words only. */ intent?: Intent | undefined; branded?: "yes" | "no" | undefined }

async function list(tx: Tx, l: Look, a: SearchAsked, table: "search_pages" | "search_words") {
  const set = await chosen(tx, l, table, a.property)
  if (!set) return { set: null, whole: 0, rows: [] }
  const v = values(), pages = table === "search_pages", name = pages ? "path" : "word", where = [within(set, v.$), ...(a.q ? [`${name} ilike ${v.$(`%${a.q.replace(/[%_\\]/g, "\\$&")}%`)}`] : []), ...(pages ? productsWhere(l, v.$) : []), ...(pages && a.product ? [`product_id = ${v.$(a.product)}`] : [])]
  const only = [...(a.chance ? [CHANCES[a.chance]] : []), ...(!pages && a.intent ? [`intent = ${v.$(a.intent)}`] : []), ...(!pages && a.branded ? [`brand is ${a.branded === "yes" ? "not null" : "null"}`] : [])]
  // What a result usually gets at its place, from this shop's own figures, not from a study of other sites.
  const rows = await tx.query<Record<string, unknown> & { whole: number }>(`with x as (select ${name}${pages ? ", min(address) as address, min(product_id) as product_id, bool_or(sure) as sure" : ""}, ${SUMS} from facts.${table} where ${where.join(" and ")} group by ${name}),
      place as (select least(greatest(round(position), 1), 30) as at, sum(clicks)::numeric / nullif(sum(impressions), 0) as rate from facts.${table} where ${within(set, v.$)} and position is not null group by 1),${pages ? "" : `
      ${kindsOf("x", v.$)},`}
      y as (select x.*, clicks::numeric / nullif(impressions, 0) as rate, impressions * place.rate as usual, greatest(0, round(impressions * place.rate - clicks)) as extra from ${pages ? "x" : "kinds x"} left join place on place.at = least(greatest(round(x.position), 1), 30))
    select y.*, ${pages ? "p.name as product" : "null as product"}, count(*) over ()::int as whole from y ${pages ? "left join facts.products p on p.id = y.product_id" : ""} ${only.length ? `where ${only.join(" and ")}` : ""} order by ${SORTS[a.sort ?? (a.chance ? "extra" : "clicks")]}, impressions desc, y.${name} limit ${v.$(a.size)} offset ${v.$((a.page - 1) * a.size)}`, v.all)
  return { set, whole: rows[0]?.whole ?? 0, rows: rows.map(({ whole: _, usual: __, bare, said, parts, ...r }) => r) }
}
export const pages = (tx: Tx, l: Look, a: SearchAsked) => list(tx, l, a, "search_pages")
export const words = (tx: Tx, l: Look, a: SearchAsked) => list(tx, l, a, "search_words")
/** Clicks and impressions by what people want, and by whether they name a brand we sell. Over all words of the set, not only those on the screen. */
export async function wordKinds(tx: Tx, l: Look) {
  const set = await chosen(tx, l, "search_words"), v = values()
  if (!set) return null
  const rows = await tx.query<{ intent: Intent | null; branded: boolean | null; words: number; clicks: number; impressions: number }>(`with x as (select word, sum(clicks) as clicks, sum(impressions) as impressions from facts.search_words where ${within(set, v.$)} group by 1), ${kindsOf("x", v.$)}
    select intent, brand is not null as branded, count(*)::int as words, coalesce(sum(clicks), 0)::int as clicks, coalesce(sum(impressions), 0)::int as impressions from kinds group by 1, 2 order by 1, 2`, v.all)
  const sum = <K extends "intent" | "branded">(key: K) => { const by = new Map<unknown, { words: number; clicks: number; impressions: number }>(); for (const r of rows) { const t = by.get(r[key]) ?? { words: 0, clicks: 0, impressions: 0 }; by.set(r[key], { words: t.words + r.words, clicks: t.clicks + r.clicks, impressions: t.impressions + r.impressions }) } return [...by].map(([name, t]) => ({ [key]: name, ...t })).sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions) }
  return { set, rule: RULE, intents: sum("intent"), brands: sum("branded") }
}
export const NO_CLICKS = "select null::bigint as product_id, null::int as clicks, null::int as impressions, null::numeric as position where false"
/** For joining clicks to products: a statement giving product_id, clicks, impressions, position. */
export async function perProduct(tx: Tx, l: Range, $: (v: unknown) => string) {
  const set = await chosen(tx, l, "search_pages")
  return { set, sql: set ? `select product_id, ${SUMS} from facts.search_pages where ${within(set, $)} and product_id is not null group by 1` : NO_CLICKS }
}
/**
 * One website only, the one with the most visits. A source may give a day's total, or the day split by country, device
 * and origin, or both; the row that names none of these is then the total of the others and is never added to them.
 */
export async function visits(tx: Tx, l: Look) {
  const [main] = await tx.query<{ site: string; first: string; last: string }>("select site, min(day) as first, max(day) as last from facts.visits group by 1 order by sum(visits) desc, 1 limit 1")
  if (!main) return { site: null, points: [], from: [], countries: [], covers: { first: null, last: null } }
  const v = [main.site, l.from, l.to], whole = "(country = '' and device = '' and came_from = '')"
  const split = (name: string) => tx.query(`select ${name} as name, sum(visits)::int as visits from facts.visits v where site = $1 and day between $2 and $3
    and (not ${whole} or not exists (select from facts.visits o where o.site = v.site and o.day = v.day and not (o.country = '' and o.device = '' and o.came_from = ''))) group by 1 order by 2 desc, 1 limit 20`, v)
  return { site: main.site,
    points: await tx.query(`select day as at, greatest(sum(visits) filter (where ${whole}), sum(visits) filter (where not ${whole}))::int as visits, greatest(sum(views) filter (where ${whole}), sum(views) filter (where not ${whole}))::int as views from facts.visits where site = $1 and day between $2 and $3 group by 1 order by 1`, v),
    from: await split("came_from"), countries: await split("country"), covers: { first: main.first, last: main.last } }
}
