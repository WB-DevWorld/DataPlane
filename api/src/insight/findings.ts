import type { Person } from "../access/rights.js"
import type { Tx } from "../base/database.js"
import type { Look } from "./look.js"
import { products } from "./products.js"
import { summary } from "./sales.js"
import { pages, words } from "./search.js"

/** Something worth doing, with its evidence. Never a cause that the figures don't prove. */
export type Finding = { kind: string; urgency: 1 | 2 | 3; what: string; evidence: string; why: string; action: string; sure: "high" | "medium" | "low"; limits: string; about: { id?: number; name: string; address: string }[] }
const n = (x: unknown) => Math.round(x as number).toLocaleString("en-GB")

export async function findings(tx: Tx, asked_: Look, me: Person): Promise<Finding[]> {
  // The lists behind a finding know products, not payments or branches. Without these filters both show the same number.
  const l: Look = { ...asked_, payment: undefined, place: undefined, status: undefined, shop: undefined }
  const out: Finding[] = [], units = l.reach.sales !== "none", money = l.reach.sales === "money", stock = me.rights.has("stock.see"), size = { page: 1, size: 5 }
  const about = (rows: Record<string, unknown>[]) => rows.map((r) => ({ id: r.id as number, name: r.name as string, address: `/products/${r.id}` })), first = (rows: Record<string, unknown>[], say: (r: Record<string, unknown>) => string) => rows.slice(0, 3).map((r) => `${r.name}: ${say(r)}`).join(". ")
  // One question for all, sorted here: asking anew for each finding would read all sales seven times.
  const asked = units ? await products(tx, l, { sort: money ? "gross" : "units", page: 1, size: 1_000_000, fits: true }, me) : null, all = (asked?.rows ?? []) as Record<string, unknown>[]
  const fit = (show: string) => all.filter((r) => (r.fits as string[]).includes(show)), num = (x: unknown) => (x as number | null) ?? 0, costs = l.reach.costs, sum = (rows: Record<string, unknown>[], k: string) => rows.reduce((s, r) => s + num(r[k]), 0)
  const those = (show: string, by: string, up = false) => { const rows = all.filter((r) => (r.fits as string[]).includes(show)).sort((a, b) => ((a[by] as number ?? -1) - (b[by] as number ?? -1)) * (up ? 1 : -1)); return { whole: rows.length, rows: rows.slice(0, 5) } }
  if (units && l.before) {
    // A few sales more or less are chance. So only products with enough units in one of the two periods.
    const enough = (r: Record<string, unknown>) => Math.max(r.units as number ?? 0, r.units_before as number ?? 0) >= 20
    const moved = all.filter((r) => r.growth !== null && enough(r)), size_ = (r: Record<string, unknown>) => Math.abs(((money ? r.gross : r.units) as number ?? 0) - ((money ? r.gross_before : r.units_before) as number ?? 0))
    const moved_ = (r: Record<string, unknown>) => (money ? `${l.currency} ${n(r.gross ?? 0)} after ${n(r.gross_before)}` : `${n(r.units ?? 0)} units after ${n(r.units_before)}`)
    const falling = moved.filter((r) => (r.growth as number) <= -0.4).sort((a, b) => size_(b) - size_(a)), rising = moved.filter((r) => (r.growth as number) >= 0.5).sort((a, b) => size_(b) - size_(a))
    if (falling.length) out.push({ kind: "falling", urgency: 2, what: `${n(falling.length)} products sell at least 40% less than in the period before`, evidence: first(falling, moved_), why: "These used to bring regular sales.", action: "Check first whether they were out of stock, then the price and the place in the shop.", sure: "medium", limits: "Season, a missing delivery or a closed shop look the same in these figures.", about: about(falling.slice(0, 5)) })
    // A chosen category would show only its own part of every other one. Products are asked once above, so this adds up those same rows.
    if (!l.category) {
      const of = new Map<number, string[]>(), sums = new Map<string, { units: number; units_before: number; gross: number; gross_before: number }>()
      for (const { product_id, category } of await tx.query<{ product_id: number; category: string }>("select product_id, category from facts.product_categories where lowest")) of.set(product_id, [...(of.get(product_id) ?? []), category])
      for (const r of all) for (const c of of.get(r.id as number) ?? []) { const t = sums.get(c) ?? { units: 0, units_before: 0, gross: 0, gross_before: 0 }; for (const k of ["units", "units_before", "gross", "gross_before"] as const) t[k] += num(r[k]); sums.set(c, t) }
      const by = money ? "gross" : "units", less = (t: { [k: string]: number }, k: string) => (t[`${k}_before`]! > 0 ? 1 - t[k]! / t[`${k}_before`]! : 0)
      const down = [...sums].filter(([, t]) => t.units_before >= 50 && (less(t, "units") >= 0.25 || money && less(t, "gross") >= 0.25)).sort(([, a], [, b]) => b[`${by}_before`] - b[by] - (a[`${by}_before`] - a[by]))
      if (down.length) out.push({ kind: "category", urgency: 2, what: `${n(down.length)} categories sell at least a quarter less than in the period before`, evidence: down.slice(0, 3).map(([name, t]) => `${name}: ${money ? `${l.currency} ${n(t.gross)} after ${n(t.gross_before)}, ` : ""}${n(t.units)} units after ${n(t.units_before)}`).join(". "), why: "When a whole category falls, one product alone is seldom the reason.", action: "Open the category and see whether a few products fell or all of them. Check their stock first.", sure: "medium", limits: "Only categories with 50 units or more in the period before. Season, or days whose sales haven't arrived yet, look the same. A product can be in several categories, so these can't be added up.", about: down.slice(0, 5).map(([name]) => ({ name, address: `/products?category=${encodeURIComponent(name)}` })) })
    }
    if (rising.length) out.push({ kind: "rising", urgency: 2, what: `${n(rising.length)} products sell at least 50% more than in the period before`, evidence: first(rising, moved_), why: "Demand is growing now.", action: "Make sure they don't run out, and show them online.", sure: "medium", limits: "One large order can cause this. Open the product to see its orders.", about: about(rising.slice(0, 5)) })
  }
  if (units && stock) {
    const wanted = those("wanted", money ? "gross" : "units"), reorder = those("reorder", "days_left", true), resting = those("resting", "stock")
    const old = "Stock is as last counted, which can be older than today."
    if (wanted.whole) out.push({ kind: "wanted", urgency: 1, what: `${n(wanted.whole)} products are out of stock, though they sold in this period`, evidence: first(wanted.rows, (r) => `${n(r.units)} units sold`), why: "Customers want them, and we can't sell them.", action: "Check the shelf, then reorder or correct the stock.", sure: "medium", limits: old, about: about(wanted.rows) })
    if (reorder.whole) out.push({ kind: "reorder", urgency: 1, what: `${n(reorder.whole)} products last less than three weeks at the present pace`, evidence: first(reorder.rows, (r) => `${n(r.days_left)} ${n(r.days_left) === "1" ? "day" : "days"} left`), why: "They sell regularly and will run out.", action: "Reorder those with a long delivery time first.", sure: "medium", limits: `${old} Delivery times are not known here.`, about: about(reorder.rows) })
    const zero = those("zero", "units")
    if (zero.whole) out.push({ kind: "zero", urgency: 2, what: `${n(zero.whole)} products show as in stock, but none are counted`, evidence: first(zero.rows, (r) => `${n(r.units ?? 0)} units sold in this period`), why: "Customers can order what isn't there, or the count is wrong.", action: "Count those that sell first, and correct the stock.", sure: "high", limits: old, about: about(zero.rows) })
    if (resting.whole) out.push({ kind: "resting", urgency: 3, what: `${n(resting.whole)} products are in stock, but nobody bought them in this period`, evidence: first(resting.rows, (r) => `${n(r.stock)} in stock`), why: "They take up space and money.", action: "Look at price and place. Sell the oldest off before buying more.", sure: l.days >= 180 ? "medium" : "low", limits: "A longer period says more. New products need time.", about: about(resting.rows) })
  }
  // Only with both channels in view: with one hidden or not chosen, its sales would look like none.
  if (units && l.reach.ranking && l.channels.length === 2) {
    const top = money ? "gross" : "units", online = all.some((r) => num(r.units_online) > 0)
    // Without any page of Google joined to a product, every product would look as if nobody finds it.
    if (me.rights.has("search.see") && asked!.search && all.some((r) => num(r.clicks) > 0)) {
      const offline = fit("offline").sort((a, b) => num(b[top]) - num(a[top]))
      if (offline.length) out.push({ kind: "offline", urgency: 2, what: `${n(offline.length)} products sell well in the shop, but hardly anybody finds or buys them online`, evidence: first(offline, (r) => `${n(r.units_till)} units in the shop, none online, ${n(r.clicks ?? 0)} clicks from Google`), why: "People want them. Online they may be hidden, or hard to find.", action: "Check that each one is on the website, with a clear name, a picture, the price and the right stock.", sure: online ? "medium" : "low", limits: `Google's figures may cover other dates than the sales: ${asked!.search.words} Some things are bought only on the spot.${online ? "" : " No online sale at all is known for these dates, so the online store's orders may be missing here."}`, about: about(offline.slice(0, 5)) })
    }
    // Sorted by the weaker channel: many sales in one and a single one in the other is no demand in both.
    const weaker = (r: Record<string, unknown>) => Math.min(num(r.units_till), num(r.units_online)), wanted = fit("both").filter((r) => weaker(r) >= 3 && r.stock_state !== "out").sort((a, b) => weaker(b) - weaker(a) || num(b[top]) - num(a[top]))
    if (wanted.length) out.push({ kind: "both", urgency: 3, what: `${n(wanted.length)} products are wanted in the shop and online`, evidence: first(wanted, (r) => `${n(r.units_till)} units in the shop, ${n(r.units_online)} online`), why: "Two kinds of customers buy them, so showing them more is a small risk.", action: "Try them in the shop window and in online adverts, and compare the sales before and after.", sure: "low", limits: "They are candidates only: the figures don't say that an advert will sell more. At least 3 units in each channel, and none that are marked as out of stock.", about: about(wanted.slice(0, 5)) })
  }
  if (money && costs) {
    const sold = fit("sold").filter((r) => num(r.gross) > 0).sort((a, b) => num(b.gross) - num(a.gross)), best = new Set(sold.slice(0, Math.ceil(sold.length / 4))), thin = sold.filter((r) => (r.fits as string[]).includes("thin")), high = thin.filter((r) => best.has(r)), unknown = sold.filter((r) => r.margin === null).length, worked = sold.filter((r) => r.cost_from === "calculated" || r.cost_from === "both").length
    if (high.length) out.push({ kind: "thin", urgency: 2, what: `${n(high.length)} of the best-selling products earn less than a tenth of their price`, evidence: first(high, (r) => `${l.currency} ${n(r.gross)} sold, ${num(r.margin) < 0 ? `${l.currency} ${n(-num(r.profit))} below cost` : `${(num(r.margin) * 100).toFixed(1)}% left after the cost price`}`), why: "They bring much work and money in, but little stays.", action: "Check the cost price first, then the selling price and the discounts.", sure: unknown + worked > sold.length / 2 ? "low" : "medium", limits: `Best-selling means the quarter of sold products with the highest sales. ${n(unknown)} of ${n(sold.length)} sold products have no known cost price, so they can't be judged.${worked ? ` For ${n(worked)}, the cost is calculated from the price by our rule, so there a thin margin means a discount.` : ""} The newest cost price is used, also for older sales, and refunds are not taken off.`, about: about(high.slice(0, 5)) })
  }
  if (units && costs && stock) {
    const resting = fit("resting"), tied = resting.filter((r) => num(r.worth) > 0).sort((a, b) => num(b.worth) - num(a.worth)), where = l.channels.length === 2 ? "" : l.channels[0] === "till" ? " in the physical store" : " in the online store"
    if (tied.length) out.push({ kind: "tied", urgency: 3, what: `${l.currency} ${n(sum(tied, "worth"))} lie in stock that did not sell${where} in this period`, evidence: first(tied, (r) => `${n(r.stock)} in stock, worth ${l.currency} ${n(r.worth)}`), why: "This money can't buy what customers ask for.", action: "Begin with the first ones: a better place, a lower price, or back to the supplier.", sure: l.days >= 180 && !where ? "medium" : "low", limits: `Worth is the counted stock at the recorded cost price, or else at the cost by our pricing rule.${resting.length > tied.length ? ` ${n(resting.length - tied.length)} more products did not sell, but their cost price is unknown.` : ""} A wrong count makes a wrong worth. New and seasonal products need time.${where ? " They may have sold in the other channel." : ""}`, about: about(tied.slice(0, 5)) })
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
  // A search belongs to no category, brand or supplier, so with one chosen it would answer another question.
  if (me.rights.has("search.see") && !l.category && !l.brand && !l.supplier) {
    const buying = await words(tx, l, { intent: "buy", chance: "climb", sort: "impressions", ...size })
    if (buying.whole) out.push({ kind: "buying", urgency: 2, what: `${n(buying.whole)} searches of people who seem ready to buy show us only at places 5 to 20`, evidence: buying.rows.slice(0, 3).map((r) => `"${r.word}": place ${(r.position as number).toFixed(1)}, shown ${n(r.impressions)} times`).join(". "), why: "Whoever types a price or \"buy\" is closer to buying than others, and most people click the first results.", action: "Make sure one page answers each of these searches, with price and stock at the top.", sure: "medium", limits: `Told by words such as "price" or "buy". That is a rule, not a measurement. ${buying.set!.words}`, about: buying.rows.map((r) => ({ name: r.word as string, address: `/search?tab=words&q=${encodeURIComponent(r.word as string)}` })) })
  }
  if (money && !l.category && !l.brand) {
    const s = await summary(tx, l), rate = s.now.gross ? s.now.refunds! / s.now.gross : 0, was = s.before?.gross ? s.before.refunds! / s.before.gross : 0
    if (rate > 0.02 && s.now.refundCount! >= 5 && rate > was * 1.5) out.push({ kind: "refunds", urgency: 1, what: `Refunds rose to ${(rate * 100).toFixed(1)}% of sales`, evidence: `${n(s.now.refundCount)} refunds. In the period before: ${(was * 100).toFixed(1)}%.`, why: "Refunds take away sales that were already made.", action: "Open the orders with refunds and look for one product or one reason.", sure: "medium", limits: "Most refunds don't say which product came back.", about: [{ name: "Orders", address: "/orders" }] })
  }
  return out.sort((a, b) => a.urgency - b.urgency)
}
