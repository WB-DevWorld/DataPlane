"use client"
import { count, day, few, money, moved, percent } from "@/lib/words"
import { cx, Go, Mark } from "./basic"
import { useMe } from "./shell"
import type { Column, Row } from "./table"

/** Figures of both channels side by side, and the place in the ranking, are only for people who see both. */
export const BOTH = ["sales.units", "channel.till", "channel.online"] as const, EARNED = ["costs.see", "sales.money"] as const
export const useAll = (rights: readonly string[]) => { const { rights: mine } = useMe(); return rights.every((r) => mine.includes(r)) }

const STOCK: Record<string, ["good" | "bad", string]> = { in: ["good", "In stock"], out: ["bad", "Out of stock"] }
export const StockMark = ({ state }: { state: string | null }) => { const s = state ? STOCK[state] : undefined; return s ? <Mark tone={s[0]}>{s[1]}</Mark> : <Mark>Not known</Mark> }
export const ProductName = ({ r }: { r: Row }) => <><Go href={`/products/${r.id}`} className="link font-medium">{r.name}</Go><span className="block text-xs text-soft">{[r.sku ?? `No. ${r.number}`, r.state && r.state !== "publish" ? r.state : null].filter(Boolean).join(" · ")}</span></>
export const Growth = ({ of }: { of: number | null }) => { const words = moved(of); return words ? <span className={cx(of! > 0 ? "text-good" : of! < 0 ? "text-bad" : "")}>{words}</span> : <>–</> }
const COLUMNS: Column[] = [
  { id: "name", name: "Product", sort: "name", cell: (r) => <ProductName r={r} /> },
  { id: "categories", name: "Category", cell: (r) => <span className="line-clamp-2 min-w-36" title={r.categories ?? undefined}>{r.categories ?? "–"}</span> },
  { id: "brand", name: "Brand", hidden: true, cell: (r) => r.brand ?? "–" },
  { id: "gross", name: "Sales", sort: "gross", number: true, needs: "sales.money", cell: (r, c) => money(r.gross, c) },
  { id: "units", name: "Units", sort: "units", number: true, needs: "sales.units", cell: (r) => count(r.units) },
  { id: "growth", name: "Change", sort: "growth", up: "decline", number: true, needs: "sales.units", cell: (r) => <Growth of={r.growth} /> },
  { id: "last", name: "Last sold", sort: "last", up: "oldest", needs: "sales.units", cell: (r) => day(r.last_sale) },
  { id: "clicks", name: "Google clicks", sort: "clicks", number: true, needs: "search.see", cell: (r) => count(r.clicks) },
  { id: "impressions", name: "Shown", sort: "impressions", number: true, hidden: true, needs: "search.see", cell: (r) => count(r.impressions) },
  { id: "position", name: "Google place", number: true, hidden: true, needs: "search.see", cell: (r) => few(r.position) },
  { id: "state", name: "In the shop", cell: (r) => <StockMark state={r.stock_state} /> },
  { id: "stock", name: "Stock", sort: "stock", number: true, needs: "stock.see", cell: (r) => count(r.stock) },
  { id: "left", name: "Days left", up: "left", sort: "left", number: true, hidden: true, needs: "stock.see", cell: (r) => count(r.days_left) },
  { id: "price", name: "Price", sort: "price", number: true, cell: (r) => money(r.price, r.currency ?? "", true) },
  { id: "cost", name: "Cost", number: true, hidden: true, needs: "costs.see", cell: (r, c) => money(r.cost, c, true) },
  { id: "profit", name: "Profit, estimated", sort: "profit", number: true, needs: EARNED, cell: (r, c) => money(r.profit, c) },
  { id: "margin", name: "Margin, estimated", sort: "margin", up: "thin", number: true, needs: EARNED, cell: (r) => percent(r.margin) },
  { id: "worth", name: "Money in stock", sort: "worth", number: true, needs: ["costs.see", "stock.see"], cell: (r, c) => money(r.worth, c) },
  { id: "turns", name: "Sells out a year", sort: "turns", number: true, needs: ["sales.units", "stock.see"], cell: (r) => (r.turns === null ? "–" : `${few(r.turns)} times`) },
  { id: "units_till", name: "Units, shop", sort: "till", number: true, needs: BOTH, cell: (r) => count(r.units_till) },
  { id: "units_online", name: "Units, online", sort: "online", number: true, needs: BOTH, cell: (r) => count(r.units_online) },
  { id: "gross_till", name: "Sales, shop", number: true, needs: [...BOTH, "sales.money"], cell: (r, c) => money(r.gross_till, c) },
  { id: "gross_online", name: "Sales, online", number: true, needs: [...BOTH, "sales.money"], cell: (r, c) => money(r.gross_online, c) },
  { id: "rule_cost", name: "Cost by our rule (guess)", number: true, hidden: true, needs: "costs.see", cell: (r, c) => money(r.rule_cost, c, true) },
  { id: "place", name: "Rank", sort: "place", number: true, needs: BOTH, cell: (r) => count(r.place) },
]
/** The columns of a screen, in its order. */
export const columns = (ids: string, hidden = ""): Column[] => ids.split(" ").map((id) => ({ ...COLUMNS.find((c) => c.id === id)!, hidden: hidden.split(" ").includes(id) }))

type Sums = { worth?: number | null; unpriced?: number; profit?: number | null; pricedGross?: number | null; gross?: number | null; rule?: { percent: number; worth?: number | null; profit?: number | null } } | null
/** Over all rows of the table and not only this page. Without the right to see them the server leaves them out, and then nothing stands here. */
export function StockSum({ sums, currency }: { sums: Sums; currency: string }) {
  if (!sums || sums.worth === undefined) return null
  return <p className="border-b border-line p-3">Money tied up in these products: <b className="font-semibold tabular-nums">{sums.worth === null ? "not known" : money(sums.worth, currency)}</b>. <span className="text-soft">{sums.unpriced ? `${count(sums.unpriced)} of them ${sums.unpriced === 1 ? "is in stock but has" : "are in stock but have"} no full cost price in ${currency}, so what they are worth is missing here.` : "At the newest cost price."}</span>{sums.rule?.worth ? <span className="mt-1 block text-soft">By our pricing rule ({few(sums.rule.percent)}% on top of the cost), those would hold about <b className="font-medium">{money(sums.rule.worth, currency)}</b> more. That is a guess from their prices, not a recorded cost.</span> : null}</p>
}
const ByRule = ({ sums, currency }: { sums: NonNullable<Sums>; currency: string }) => (sums.rule?.profit ? <span className="mt-1 block text-soft">By our pricing rule ({few(sums.rule.percent)}% on top of the cost), the products without a cost price would bring about <b className="font-medium">{money(sums.rule.profit, currency)}</b>. That is a guess and not a proven profit.</span> : null)
export function ProfitSum({ sums, currency }: { sums: Sums; currency: string }) {
  if (!sums || sums.profit === undefined) return null
  if (sums.profit === null) return <p className="border-b border-line p-3 text-soft">{sums.gross ? "No profit can be estimated: none of the products that sold here has a cost price." : "Nothing here was sold in this time, so there is no profit to estimate."}<ByRule sums={sums} currency={currency} /></p>
  return <p className="border-b border-line p-3">Estimated profit: <b className="font-semibold tabular-nums">{money(sums.profit, currency)}</b>. <span className="text-soft">An estimate: sales before refunds, minus the units at their newest cost price. {sums.gross ? `It rests on ${percent((sums.pricedGross ?? 0) / sums.gross)} of these sales. ${(sums.pricedGross ?? 0) < sums.gross ? "The other products have no cost price." : ""}` : ""}</span><ByRule sums={sums} currency={currency} /></p>
}
