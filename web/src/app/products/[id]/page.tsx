"use client"
import { useParams } from "next/navigation"
import { type Answer, useGet } from "@/lib/api"
import { pieceDays } from "@/lib/look"
import { count, day, few, money, percent, piece } from "@/lib/words"
import { Card, Empty, Go, Head, Mark, Ready, Tile, Tiles } from "@/parts/basic"
import { Columns } from "@/parts/charts"
import { COST_FROM, StockMark } from "@/parts/products"
import { SERIES, useAsked, useDays } from "@/parts/sales"
import { useMay } from "@/parts/shell"

type P = Record<string, any>
export default function Product() {
  const { id } = useParams<{ id: string }>(), asked = useAsked(), got = useGet<Answer<P>>(`/products/${encodeURIComponent(id)}?${asked}`), closely = useDays(asked, { product: id, category: null, brand: null, supplier: null }), may = { stock: useMay("stock.see"), money: useMay("sales.money"), orders: useMay("orders.see") }
  return <><p className="mb-2"><Go href="/products">Products</Go></p><Ready of={got} tall>{({ look, data: p }) => { const c = look.currency, s = p.sales, m = (n: number | null) => money(n, c), g = p.pages?.rows?.[0]
    const months: string[] = s ? monthsOf(s.months.map((x: P) => x.at)) : [], what = may.money ? "gross" : "units", at = (month: string, channel: string) => s.months.find((x: P) => x.at === month && x.channel === channel)?.[what] ?? 0
    return <><Head title={p.name} about={<>{[p.sku && `SKU ${p.sku}`, `No. ${p.number}`, p.brand, p.categories.filter((x: P) => x.lowest).map((x: P) => x.category).join(", ")].filter(Boolean).join(" · ")} <Mark tone={p.state === "publish" ? "good" : "warn"}>{p.state === "publish" ? "Published" : p.state ?? "State not known"}</Mark> {p.stock && <StockMark state={p.stock.state} />}</>} />
      <div className="space-y-4" aria-busy={got.busy}>
        <Tiles busy={got.busy}>
          <Tile name="Price" value={money(p.price, p.currency ?? "", true)} />
          {s && <>{may.money && <Tile name="Sales in this time" value={m(s.gross)} change={s.growth} before={m(s.before.gross)} help="Before refunds." />}<Tile name="Units in this time" value={count(s.units)} {...(may.money ? {} : { change: s.growth })} before={count(s.before.units)} /><Tile name="Last sold" value={day(s.ever?.last)} help={s.ever?.first ? `First sold ${day(s.ever.first)}. ${count(s.ever.units)} units in all.` : "Never sold in the data we have."} /></>}
          {may.stock && p.stock && <Tile name="Stock" value={count(p.choices.length ? p.choices.reduce((n: number | null, x: P) => (x.stock === null ? n : (n ?? 0) + x.stock), null) ?? p.stock.quantity : p.stock.quantity)} help={`Counted ${day(p.stock.at)}`} />}
          {p.pages && <Tile name="Google clicks" value={count(g ? p.pages.rows.reduce((n: number, x: P) => n + x.clicks, 0) : null)} help={p.pages.set?.words ?? "No Google figures for these dates."} />}
        </Tiles>
        {s && <Card title="Sales by month" about={`All months we have, ${may.money ? "before refunds" : "in units"}. The dates above don't cut this chart.`}>{months.length ? <Columns stacked onPick={(r) => closely.open(pieceDays(r.at as string, "month", { from: r.at as string, to: "9999-12-31" }))} hint={`Click a month to see ${closely.orders ? "its orders with this product" : "the figures above for it"}`} label="Month" say={(n) => (may.money ? m(n) : count(n))} series={look.channels.map((x) => SERIES[x])} rows={months.map((x) => ({ at: x, name: piece(x, "month"), till: at(x, "till"), online: at(x, "online") }))} /> : <Empty>It never sold in the data we have.</Empty>}</Card>}
        <div className="grid gap-4 xl:grid-cols-2">
          {p.ranked && <Card title={p.ranked.place ? `Rank ${count(p.ranked.place)} of ${count(p.ranked.whole)}` : "Search ranking"} about={p.ranked.ranking} right={<Mark>{p.ranked.part ?? p.ranked.search_part}</Mark>}><dl className="space-y-2">{([["What to do", p.ranked.action], ["In the shop", p.ranked.shop_action], ["Sales", p.ranked.why_sales], ["Search", p.ranked.why_search], ["How sure", p.ranked.confidence]] as const).filter(([, v]) => v).map(([k, v]) => <div key={k}><dt className="text-xs text-soft">{k}</dt><dd>{v}</dd></div>)}</dl></Card>}
          {p.pages && <Card title="On Google" about={p.pages.set?.words}>{p.pages.rows.length ? <Small head={["Page", "Clicks", "Shown", "Clicked", "Place"]} rows={p.pages.rows.map((x: P) => [<span key="a" className="break-all">{x.path}{!x.sure && <span className="block text-xs text-soft">An earlier address, matched by us</span>}</span>, count(x.clicks), count(x.impressions), percent(x.rate), few(x.position)])} /> : <Empty>Google doesn&apos;t list this page for these dates. Google leaves out pages with few clicks.</Empty>}</Card>}
          {p.choices.length > 0 && <Card title="Sizes and colours" className="xl:col-span-2"><div className="max-h-96 overflow-auto"><Small head={["Choice", "SKU", "In the shop", ...(may.stock ? ["Stock"] : []), ...(s ? ["Units"] : []), ...(may.money && s ? ["Sales"] : []), "Price"]} left={3} rows={p.choices.map((x: P) => [x.name, x.sku ?? "–", <StockMark key="s" state={x.stock_state} />, ...(may.stock ? [count(x.stock)] : []), ...(s ? [count(x.units)] : []), ...(may.money && s ? [m(x.gross)] : []), money(x.price, p.currency ?? "", true)])} /></div></Card>}
          {p.together.length > 0 && <Card title="Often in the same basket" about="In this time, at least 5 orders together. It doesn't prove that one sells the other."><Small head={["With", "Orders together", "Of this product's orders"]} rows={p.together.map((x: P) => [<Go key="n" href={`/products/${x.b}`}>{x.b_name}</Go>, count(x.orders), percent(x.share_of_a, 0)])} /></Card>}
          {p.earned?.cost != null && <Card title="Cost and profit"><Small head={["What", "Amount"]} rows={[[`Cost, ${COST_FROM[p.earned.from]}${p.choices.length ? ", average of its choices" : ""}`, money(p.earned.cost, c, true)], ...(p.earned.profit === null ? [] : [["Gross profit in this time", money(p.earned.profit, c)], ["Margin", percent(p.earned.margin)]])]} />{p.earned.from !== "recorded" && <p className="mt-2 text-xs text-soft">Calculated by our pricing rule: the price is the cost plus {count(p.earned.percent)}%.</p>}</Card>}
          {p.costs?.length > 0 && <Card title="Cost prices"><Small head={["Since", "Supplier", "Cost"]} left={2} rows={p.costs.map((x: P) => [day(x.since), x.supplier ?? "–", money(x.cost, x.currency, true)])} /></Card>}
        </div>
        {may.orders && s && <p><Go href={`/orders?product=${p.id}&category=&brand=&supplier=`}>Orders with this product</Go></p>}
      </div></> }}</Ready></>
}
/** Months without a sale are shown too. */
function monthsOf(at: string[]) { const out: string[] = [], all = [...at].sort(), last = all.at(-1); for (let m = all[0]; m && last && m <= last;) { out.push(m); m = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 1)).toISOString().slice(0, 10) } return out }
function Small({ head, rows, left = 1 }: { head: string[]; rows: React.ReactNode[][]; left?: number }) {
  return <div className="overflow-x-auto"><table className="w-full"><thead><tr className="text-left text-xs text-soft">{head.map((h, i) => <th key={h} className={`py-1 pr-3 font-medium ${i >= left ? "text-right" : ""}`}>{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i} className="border-t border-line">{r.map((x, j) => <td key={j} className={`py-1.5 pr-3 align-top ${j >= left ? "text-right tabular-nums whitespace-nowrap" : ""}`}>{x}</td>)}</tr>)}</tbody></table></div>
}
