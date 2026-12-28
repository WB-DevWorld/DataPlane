import type { Tx } from "../base/database.js"
import { refuse } from "../base/refuse.js"
import { change, type Look, type Range, share, values } from "./look.js"
import { BUCKET, piecesOf, type Step } from "./sales.js"

/**
 * Each platform counts by itself and claims every customer it touched. So nothing is added up over platforms, nothing
 * over currencies, and what a platform calls the value of purchases never goes into sales.
 */
type Counted = { platform: string; clicks: number | null; impressions: number | null; conversions: number | null }
type Paid = { platform: string; currency: string; cost: number | null; claimed: number | null }
const COUNTS = "sum(clicks)::int as clicks, sum(impressions)::bigint as impressions, sum(conversions) as conversions", PAID = "sum(cost) as cost, sum(conversion_value) as claimed", IN = "day between $1 and $2"

async function totals(tx: Tx, l: Look, r: Range) {
  const counted = await tx.query<Counted>(`select platform, ${COUNTS} from facts.ads where ${IN} group by 1 order by 1`, [r.from, r.to])
  const paid = l.reach.ads ? await tx.query<Paid>(`select platform, currency, ${PAID} from facts.ads_money where ${IN} and currency is not null group by 1, 2 order by 1, 2`, [r.from, r.to]) : []
  return counted.map((c) => ({ ...c, rate: c.clicks === null ? null : share(c.clicks, c.impressions ?? 0), ...(l.reach.ads ? { money: paid.filter((p) => p.platform === c.platform).map(({ platform: _, ...p }) => p) } : {}) }))
}
export async function summary(tx: Tx, l: Look, step: Step) {
  const covers = await tx.query<{ platform: string; first: string; last: string }>("select platform, min(day) as first, max(day) as last from facts.ads group by 1 order by 1")
  const now = await totals(tx, l, l), was = l.before ? await totals(tx, l, l.before) : []
  const platforms = now.map((n) => {
    // Without the whole time before, a percentage would mislead.
    const c = covers.find((x) => x.platform === n.platform)!, b = l.before && c.first <= l.before.from ? was.find((x) => x.platform === n.platform) ?? null : null
    return { ...n, before: b, changes: { clicks: change(n.clicks, b?.clicks), impressions: change(n.impressions, b?.impressions), conversions: change(n.conversions, b?.conversions) } }
  })
  const found = await tx.query<Counted & { at: string }>(`select ${BUCKET[step]} as at, platform, ${COUNTS} from facts.ads where ${IN} group by 1, 2`, [l.from, l.to])
  const paid = l.reach.ads ? await tx.query<Paid & { at: string }>(`select ${BUCKET[step]} as at, platform, currency, ${PAID} from facts.ads_money where ${IN} and currency is not null group by 1, 2, 3`, [l.from, l.to]) : []
  const listings = await tx.query<{ platform: string; at: Date }>(`select platform, max(at) as at, count(*)::int as whole, ${["approved", "limited", "refused", "pending"].map((s) => `count(*) filter (where state = '${s}')::int as ${s}`).join(", ")} from facts.listings group by 1 order by 1`)
  return { covers, platforms, step, listings, points: piecesOf(l, step).map(({ at, part }) => ({ at, part, by: found.filter((f) => f.at === at).map(({ at: _, ...f }) => f), ...(l.reach.ads ? { money: paid.filter((p) => p.at === at).map(({ at: _, ...p }) => p) } : {}) })) }
}

const SORTS = { clicks: "clicks", impressions: "impressions", rate: "rate", conversions: "conversions", cost: "cost", claimed: "conversion_value_claimed" } as const
export const AD_SORTS = Object.keys(SORTS) as (keyof typeof SORTS)[]
const like = (q: string) => `%${q.replace(/[%_\\]/g, "\\$&")}%`
export async function campaigns(tx: Tx, l: Look, a: { q?: string | undefined; sort?: keyof typeof SORTS | undefined; platform?: string | undefined; page: number; size: number }) {
  const money = Boolean(l.reach.ads), sort = a.sort ?? "clicks", paid = sort === "cost" || sort === "claimed"
  if (paid && !money) refuse("Your role doesn't include this.", 403)
  const v = values(), where = [`a.day between ${v.$(l.from)} and ${v.$(l.to)}`, ...(a.platform ? [`a.platform = ${v.$(a.platform)}`] : [])], found = a.q ? `where name ilike ${v.$(like(a.q))} or campaign = ${v.$(a.q)}` : ""
  // Joined day by day, so that a campaign whose currency changed has a row for each and its clicks count once.
  const rows = await tx.query<Record<string, unknown> & { whole: number }>(`with x as (select a.platform, a.account, a.campaign, coalesce((array_agg(a.name order by a.day desc) filter (where a.name is not null))[1], a.campaign) as name, sum(a.clicks)::int as clicks, sum(a.impressions)::bigint as impressions, sum(a.clicks)::numeric / nullif(sum(a.impressions), 0) as rate, sum(a.conversions) as conversions
        ${money ? ", m.currency, sum(m.cost) as cost, sum(m.cost) / nullif(sum(a.clicks), 0) as cost_per_click, sum(m.conversion_value) as conversion_value_claimed" : ""}
      from facts.ads a ${money ? "left join facts.ads_money m on (m.platform, m.account, m.campaign, m.day) = (a.platform, a.account, a.campaign, a.day)" : ""} where ${where.join(" and ")} group by a.platform, a.account, a.campaign${money ? ", m.currency" : ""})
    select *, count(*) over ()::int as whole from x ${found} order by ${paid ? "currency nulls last, " : ""}${SORTS[sort]} desc nulls last, platform, account, campaign${money ? ", currency" : ""} limit ${v.$(a.size)} offset ${v.$((a.page - 1) * a.size)}`, v.all)
  return { whole: rows[0]?.whole ?? 0, rows: rows.map(({ whole: _, ...r }) => r) }
}

export const LISTING_SHOW = ["wrong", "refused", "limited", "pending", "approved", "all"] as const
/** Products as a platform sees them now, whatever dates are chosen. Without a choice: those that are refused or limited. */
export async function listings(tx: Tx, a: { q?: string | undefined; show?: (typeof LISTING_SHOW)[number] | undefined; page: number; size: number }) {
  const v = values(), show = a.show ?? "wrong", where = [...(show === "all" ? [] : [`l.state = any(${v.$(show === "wrong" ? ["refused", "limited"] : [show])})`]), ...(a.q ? [`(l.name ilike ${v.$(like(a.q))} or p.name ilike ${v.$(like(a.q))} or lower(l.number) = lower(${v.$(a.q)}))`] : [])]
  // Two products that fit one number: nobody knows which, so none. Sizes and colours lead to their product.
  const rows = await tx.query<Record<string, unknown> & { whole: number }>(`select l.platform, l.shop, l.number, coalesce(p.name, l.name) as name, l.state, array_to_string(l.reasons, '; ') as reasons, l.at, p.id as product_id, p.address, count(*) over ()::int as whole
    from facts.listings l left join lateral (select min(coalesce(c.parent_id, c.id)) as id from facts.products c where c.shop = l.shop and (c.number = l.number or lower(c.sku) = lower(l.number)) having count(distinct coalesce(c.parent_id, c.id)) = 1) one on true left join facts.products p on p.id = one.id
    ${where.length ? `where ${where.join(" and ")}` : ""} order by array_position(array['refused', 'limited', 'pending', 'approved'], l.state), coalesce(p.name, l.name), l.shop, l.platform, l.number limit ${v.$(a.size)} offset ${v.$((a.page - 1) * a.size)}`, v.all)
  return { whole: rows[0]?.whole ?? 0, rows: rows.map(({ whole: _, ...r }) => r) }
}
