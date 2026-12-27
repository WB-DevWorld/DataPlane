import type { Person } from "../access/rights.js"
import type { Tx } from "../base/database.js"
import type { Look } from "./look.js"
import { products } from "./products.js"
import { summary } from "./sales.js"
import { pages } from "./search.js"

/** Something worth doing, with its evidence. Never a cause that the figures don't prove. */
export type Finding = { kind: string; urgency: 1 | 2 | 3; what: string; evidence: string; why: string; action: string; sure: "high" | "medium" | "low"; limits: string; about: { id?: number; name: string; address: string }[] }
const n = (x: unknown) => Math.round(x as number).toLocaleString("en-GB")

export async function findings(tx: Tx, l: Look, me: Person): Promise<Finding[]> {
  const out: Finding[] = [], units = l.reach.sales !== "none", money = l.reach.sales === "money", stock = me.rights.has("stock.see"), size = { page: 1, size: 5 }
  const about = (rows: Record<string, unknown>[]) => rows.map((r) => ({ id: r.id as number, name: r.name as string, address: `/products/${r.id}` })), first = (rows: Record<string, unknown>[], say: (r: Record<string, unknown>) => string) => rows.slice(0, 3).map((r) => `${r.name}: ${say(r)}`).join(". ")
  // One question for all, sorted here: asking anew for each finding would read all sales seven times.
  const all = units ? (await products(tx, l, { sort: money ? "gross" : "units", page: 1, size: 1_000_000, fits: true }, me)).rows as Record<string, unknown>[] : []
  const those = (show: string, by: string, up = false) => { const rows = all.filter((r) => (r.fits as string[]).includes(show)).sort((a, b) => ((a[by] as number ?? -1) - (b[by] as number ?? -1)) * (up ? 1 : -1)); return { whole: rows.length, rows: rows.slice(0, 5) } }
  if (units && l.before) {
    // A few sales more or less are chance. So only products with enough units in one of the two periods.
    const enough = (r: Record<string, unknown>) => Math.max(r.units as number ?? 0, r.units_before as number ?? 0) >= 20
    const moved = all.filter((r) => r.growth !== null && enough(r)), size_ = (r: Record<string, unknown>) => Math.abs(((money ? r.gross : r.units) as number ?? 0) - ((money ? r.gross_before : r.units_before) as number ?? 0))
    const moved_ = (r: Record<string, unknown>) => (money ? `${l.currency} ${n(r.gross ?? 0)} after ${n(r.gross_before)}` : `${n(r.units ?? 0)} units after ${n(r.units_before)}`)
    const falling = moved.filter((r) => (r.growth as number) <= -0.4).sort((a, b) => size_(b) - size_(a)), rising = moved.filter((r) => (r.growth as number) >= 0.5).sort((a, b) => size_(b) - size_(a))
    if (falling.length) out.push({ kind: "falling", urgency: 2, what: `${n(falling.length)} products sell at least 40% less than in the period before`, evidence: first(falling, moved_), why: "These used to bring regular sales.", action: "Check first whether they were out of stock, then the price and the place in the shop.", sure: "medium", limits: "Season, a missing delivery or a closed shop look the same in these figures.", about: about(falling.slice(0, 5)) })
    if (rising.length) out.push({ kind: "rising", urgency: 2, what: `${n(rising.length)} products sell at least 50% more than in the period before`, evidence: first(rising, moved_), why: "Demand is growing now.", action: "Make sure they don't run out, and show them online.", sure: "medium", limits: "One large order can cause this. Open the product to see its orders.", about: about(rising.slice(0, 5)) })
  }
  if (units && stock) {
    const wanted = those("wanted", money ? "gross" : "units"), reorder = those("reorder", "days_left", true), resting = those("resting", "stock")
    const old = "Stock is as last counted, which can be older than today."
    if (wanted.whole) out.push({ kind: "wanted", urgency: 1, what: `${n(wanted.whole)} products are out of stock, though they sold in this period`, evidence: first(wanted.rows, (r) => `${n(r.units)} units sold`), why: "Customers want them, and we can't sell them.", action: "Check the shelf, then reorder or correct the stock.", sure: "medium", limits: old, about: about(wanted.rows) })
    if (reorder.whole) out.push({ kind: "reorder", urgency: 1, what: `${n(reorder.whole)} products last less than three weeks at the present pace`, evidence: first(reorder.rows, (r) => `${n(r.days_left)} days left`), why: "They sell regularly and will run out.", action: "Reorder those with a long delivery time first.", sure: "medium", limits: `${old} Delivery times are not known here.`, about: about(reorder.rows) })
    const zero = those("zero", "units")
    if (zero.whole) out.push({ kind: "zero", urgency: 2, what: `${n(zero.whole)} products show as in stock, but none are counted`, evidence: first(zero.rows, (r) => `${n(r.units ?? 0)} units sold in this period`), why: "Customers can order what isn't there, or the count is wrong.", action: "Count those that sell first, and correct the stock.", sure: "high", limits: old, about: about(zero.rows) })
    if (resting.whole) out.push({ kind: "resting", urgency: 3, what: `${n(resting.whole)} products are in stock, but nobody bought them in this period`, evidence: first(resting.rows, (r) => `${n(r.stock)} in stock`), why: "They take up space and money.", action: "Look at price and place. Sell the oldest off before buying more.", sure: l.days >= 180 ? "medium" : "low", limits: "A longer period says more. New products need time.", about: about(resting.rows) })
  }
  if (units && me.rights.has("search.see")) {
    const sought = those("sought", "clicks")
    if (sought.whole) out.push({ kind: "sought", urgency: 2, what: `${n(sought.whole)} products are looked for on Google, but were not sold in this period`, evidence: first(sought.rows, (r) => `${n(r.clicks)} clicks`), why: "People arrive and leave without buying.", action: "Check stock, price and pictures of these pages.", sure: "low", limits: "Most sales are made in the shop, so an online visitor may have bought there under another name of the product. The clicks can cover other dates than the sales.", about: about(sought.rows) })
  }
  if (me.rights.has("search.see")) {
    const few = await pages(tx, l, { chance: "unclicked", ...size }), near = await pages(tx, l, { chance: "near", ...size })
    const to = (rows: Record<string, unknown>[]) => rows.map((r) => ({ ...(r.product_id ? { id: r.product_id as number } : {}), name: (r.product ?? r.path) as string, address: r.product_id ? `/products/${r.product_id}` : "/search" })), named = (rows: Record<string, unknown>[]) => rows.map((r) => ({ ...r, name: r.product ?? r.path }))
    if (few.whole) out.push({ kind: "unclicked", urgency: 2, what: `${n(few.whole)} pages are shown often on Google, but clicked less than half as much as usual for their place`, evidence: first(named(few.rows), (r) => `shown ${n(r.impressions)} times, ${n(r.clicks)} clicks`), why: "Google already shows them. A better title costs nothing.", action: "Rewrite title and description, and show price and stock in the result.", sure: "medium", limits: few.set!.words, about: to(few.rows) })
    if (near.whole) out.push({ kind: "near", urgency: 3, what: `${n(near.whole)} pages stand at the end of Google's first page or on the second`, evidence: first(named(near.rows), (r) => `place ${(r.position as number).toFixed(1)}, shown ${n(r.impressions)} times`), why: "A small step up brings many more visitors.", action: "Add links from strong pages, and answer more of what people ask on the page.", sure: "medium", limits: near.set!.words, about: to(near.rows) })
  }
  if (money && !l.category && !l.brand) {
    const s = await summary(tx, l), rate = s.now.gross ? s.now.refunds! / s.now.gross : 0, was = s.before?.gross ? s.before.refunds! / s.before.gross : 0
    if (rate > 0.02 && s.now.refundCount! >= 5 && rate > was * 1.5) out.push({ kind: "refunds", urgency: 1, what: `Refunds rose to ${(rate * 100).toFixed(1)}% of sales`, evidence: `${n(s.now.refundCount)} refunds. In the period before: ${(was * 100).toFixed(1)}%.`, why: "Refunds take away sales that were already made.", action: "Open the orders with refunds and look for one product or one reason.", sure: "medium", limits: "Most refunds don't say which product came back.", about: [{ name: "Orders", address: "/orders" }] })
  }
  return out.sort((a, b) => a.urgency - b.urgency)
}
