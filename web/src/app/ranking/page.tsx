"use client"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { changed } from "@/lib/look"
import { count, day, few } from "@/lib/words"
import { Head, Mark, Note } from "@/parts/basic"
import { BOTH, ProductName, useAll } from "@/parts/products"
import { Choices, type Column, Table } from "@/parts/table"

const COLUMNS: Column[] = [
  { id: "place", name: "Rank", needs: "sales.units", cell: (r) => <b className="font-semibold tabular-nums">{count(r.place)}</b> },
  { id: "name", name: "Product", cell: (r) => <ProductName r={r} /> },
  { id: "part", name: "Group", cell: (r) => <Mark>{r.part ?? r.search_part ?? "–"}</Mark> },
  { id: "score", name: "Score", number: true, needs: "sales.money", cell: (r) => few(r.score) },
  { id: "sales", name: "Sales score", number: true, hidden: true, needs: "sales.money", cell: (r) => few(r.sales_score) },
  { id: "commercial", name: "Business score", number: true, hidden: true, needs: "sales.money", cell: (r) => few(r.commercial_score) },
  { id: "search", name: "Search score", number: true, cell: (r) => few(r.search_score) },
  { id: "growth", name: "Growth score", number: true, cell: (r) => few(r.growth_score) },
  { id: "sure", name: "How sure", needs: "sales.units", cell: (r) => r.confidence ?? "–" },
  { id: "action", name: "What to do", cell: (r) => <div className="min-w-64 space-y-1"><p>{r.action ?? "–"}</p>{r.shop_action && <p className="text-soft">In the shop: {r.shop_action}</p>}</div> },
  { id: "why_sales", name: "Why: sales", needs: "sales.money", cell: (r) => <p className="min-w-64 text-soft">{r.why_sales ?? "–"}</p> },
  { id: "why_search", name: "Why: search", cell: (r) => <p className="min-w-64 text-soft">{r.why_search ?? "–"}</p> },
]
// The sales side counts both channels together, so the server gives it only to people who see both.
const SEARCH_ONLY = COLUMNS.filter((c) => !c.needs)
export default function Ranking() {
  const units = useAll(BOTH), params = useSearchParams(), router = useRouter(), path = usePathname(), part = params.get("part") ?? "", all = params.get("top") === "all"
  return <><Head title="Product ranking" about={units ? "Which products matter most, from sales, business value and Google searches together. The dates above don't change it: it is made anew from time to time." : "Which products matter most for search, from Google figures only. The best chances in search come first."} />
    <Choices name="top" options={[["100", "Top 100"], ["all", "All"]]} usual="100" />
    <Table name="ranking" columns={units ? COLUMNS : SEARCH_ONLY} find="Name, SKU or number" extra={{ part, top: all ? undefined : "100" }} empty={all ? "Nothing fits these filters." : "Nothing in the top 100 fits. Choose All to look through the whole ranking."} above={(d) => d.ranking ? <div className="flex flex-wrap items-center gap-3 border-b border-line p-3"><label className="flex items-center gap-2">Group <select className="box" value={part} onChange={(e) => router.replace(`${path}?${changed(params, { part: e.target.value })}`, { scroll: false })}><option value="">All groups</option>{d.parts.map((p: { name: string; products: number }) => <option key={p.name} value={p.name}>{p.name} ({count(p.products)})</option>)}</select></label><span className="text-soft">Made {day(d.ranking.made_at)}</span></div> : <div className="p-3"><Note>No ranking is loaded yet.</Note></div>} /></>
}
