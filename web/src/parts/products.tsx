"use client"
import { count, day, few, money, moved, percent } from "@/lib/words"
import { cx, Go, Mark } from "./basic"
import { useMe } from "./shell"
import type { Column, Row } from "./table"

/** Figures of both channels side by side, and the place in the ranking, are only for people who see both. */
/** Where a cost price comes from. Recorded ones and those from our pricing rule are never shown as the same. */
export const COST_FROM: Record<string, string> = { recorded: "recorded", calculated: "calculated", both: "partly recorded" }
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
  { id: "cost", name: "Cost", number: true, needs: "costs.see", cell: (r, c) => <>{money(r.cost, c, true)}{r.cost_from && <span className="block text-xs text-soft">{COST_FROM[r.cost_from]}</span>}</> },
  { id: "profit", name: "Gross profit", sort: "profit", number: true, needs: EARNED, cell: (r, c) => money(r.profit, c) },
  { id: "margin", name: "Margin", sort: "margin", up: "thin", number: true, needs: EARNED, cell: (r) => percent(r.margin) },
  { id: "worth", name: "Money in stock", sort: "worth", number: true, needs: ["costs.see", "stock.see"], cell: (r, c) => money(r.worth, c) },
  { id: "turns", name: "Sells out a year", sort: "turns", number: true, needs: ["sales.units", "stock.see"], cell: (r) => (r.turns === null ? "–" : `${few(r.turns)} times`) },
  { id: "units_till", name: "Units, shop", sort: "till", number: true, needs: BOTH, cell: (r) => count(r.units_till) },
  { id: "units_online", name: "Units, online", sort: "online", number: true, needs: BOTH, cell: (r) => count(r.units_online) },
  { id: "gross_till", name: "Sales, shop", number: true, needs: [...BOTH, "sales.money"], cell: (r, c) => money(r.gross_till, c) },
  { id: "gross_online", name: "Sales, online", number: true, needs: [...BOTH, "sales.money"], cell: (r, c) => money(r.gross_online, c) },
  { id: "place", name: "Rank", sort: "place", number: true, needs: BOTH, cell: (r) => count(r.place) },
]
/** The columns of a screen, in its order. */
export const columns = (ids: string, hidden = ""): Column[] => ids.split(" ").map((id) => ({ ...COLUMNS.find((c) => c.id === id)!, hidden: hidden.split(" ").includes(id) }))

type Sums = { worth?: number | null; unpriced?: number; profit?: number | null; pricedGross?: number | null; gross?: number | null; /** What rests on recorded cost prices, if the rest is calculated. */ rule?: { percent: number; worth?: number | null; profit?: number | null; gross?: number | null } } | null
const Rule = ({ percent: p }: { percent: number }) => <>calculated by our pricing rule: the price is the cost plus {count(p)}%</>
/** Over all rows of the table and not only this page. Without the right to see them the server leaves them out, and then nothing stands here. */
export function StockSum({ sums, currency }: { sums: Sums; currency: string }) {
  if (!sums || sums.worth === undefined) return null
  return <p className="border-b border-line p-3">Money tied up in these products, at cost: <b className="font-semibold tabular-nums">{sums.worth === null ? "not known" : money(sums.worth, currency)}</b>. <span className="text-soft">{sums.rule ? <>{money(sums.rule.worth ?? 0, currency)} of it rests on recorded cost prices, the rest is <Rule percent={sums.rule.percent} />.</> : "At the newest cost price."}{sums.unpriced ? ` ${count(sums.unpriced)} ${sums.unpriced === 1 ? "product has" : "products have"} no cost in ${currency} and ${sums.unpriced === 1 ? "is" : "are"} left out.` : ""}</span></p>
}
export function ProfitSum({ sums, currency }: { sums: Sums; currency: string }) {
  if (!sums || sums.profit === undefined) return null
  if (sums.profit === null) return <p className="border-b border-line p-3 text-soft">{sums.gross ? "No profit is known: none of the products that sold here has a cost price." : "Nothing here was sold in this time, so there is no profit."}</p>
  const share = sums.gross ? (sums.pricedGross ?? 0) / sums.gross : 1
  return <p className="border-b border-line p-3">Gross profit: <b className="font-semibold tabular-nums">{money(sums.profit, currency)}</b>{sums.pricedGross ? `, ${percent(sums.profit / sums.pricedGross)} of sales` : ""}. <span className="text-soft">Sales before refunds minus the cost of the goods, before other expenses.{sums.rule ? <> {money(sums.rule.profit ?? 0, currency)} of it rests on recorded cost prices, for {percent(sums.gross ? (sums.rule.gross ?? 0) / sums.gross : 0)} of these sales. The rest is <Rule percent={sums.rule.percent} />.</> : ""}{share < 0.9995 ? ` ${percent(1 - share)} of these sales have no cost and are left out.` : ""}</span></p>
}
