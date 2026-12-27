"use client"
import { count, day, few, money, moved } from "@/lib/words"
import { cx, Go, Mark } from "./basic"
import type { Column, Row } from "./table"

const STOCK: Record<string, ["good" | "bad", string]> = { in: ["good", "In stock"], out: ["bad", "Out of stock"] }
export const StockMark = ({ state }: { state: string | null }) => { const s = state ? STOCK[state] : undefined; return s ? <Mark tone={s[0]}>{s[1]}</Mark> : <Mark>Not known</Mark> }
export const ProductName = ({ r }: { r: Row }) => <><Go href={`/products/${r.id}`} className="link font-medium">{r.name}</Go><span className="block text-xs text-soft">{[r.sku ?? `No. ${r.number}`, r.state && r.state !== "publish" ? r.state : null].filter(Boolean).join(" · ")}</span></>
export const Growth = ({ of }: { of: number | null }) => { const words = moved(of); return words ? <span className={cx(of! > 0 ? "text-good" : of! < 0 ? "text-bad" : "")}>{words}</span> : <>–</> }
export const PRODUCT_COLUMNS: Column[] = [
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
  { id: "cost", name: "Cost", number: true, hidden: true, needs: "costs.see", cell: (r) => money(r.cost, r.currency ?? "", true) },
  { id: "place", name: "Rank", sort: "place", number: true, needs: "sales.units", cell: (r) => count(r.place) },
]
