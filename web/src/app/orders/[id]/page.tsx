"use client"
import { useParams } from "next/navigation"
import { type Answer, useGet } from "@/lib/api"
import { CHANNEL, count, money, time } from "@/lib/words"
import { Card, Go, Head, Mark, Note, Ready } from "@/parts/basic"

export default function Order() {
  const { id } = useParams<{ id: string }>(), got = useGet<Answer<Record<string, any>>>(`/orders/${encodeURIComponent(id)}`)
  return <><p className="mb-2"><Go href="/orders">Orders</Go></p><Ready of={got} tall>{({ data: o }) => { const m = (n: number | null) => money(n, o.currency, true), facts = [["Channel", CHANNEL[o.channel as "till"]], ["Payment", o.payment], ["Branch", o.place], ["Staff", o.staff], ["Shop", o.shop]].filter(([, v]) => v)
    return <><Head title={`Order ${o.number}`} about={<>{time(o.placed_at)} <Mark tone={o.counted ? "good" : "plain"}>{o.status}{o.counted ? "" : ", not counted as a sale"}</Mark></>} />
      <div className="grid gap-4 xl:grid-cols-[2fr_1fr]"><Card title="Products"><div className="overflow-x-auto"><table className="w-full"><thead><tr className="text-left text-xs text-soft"><th className="py-1 font-medium">Product</th><th className="py-1 text-right font-medium">Units</th><th className="py-1 text-right font-medium">Amount</th></tr></thead><tbody>{o.lines.map((l: Record<string, any>) => <tr key={l.line} className="border-t border-line"><td className="py-1.5">{l.product_id ? <Go href={`/products/${l.product_id}`}>{l.name}</Go> : l.name}{l.options && <span className="block text-xs text-soft">{l.options}</span>}</td><td className="py-1.5 text-right tabular-nums">{count(l.quantity)}</td><td className="py-1.5 text-right whitespace-nowrap tabular-nums">{m(l.total)}</td></tr>)}</tbody></table></div></Card>
        <div className="space-y-4"><Card title="Amounts"><dl className="space-y-1">{([["Products", o.linesSum], ["Delivery", o.shipping], ["Fees", o.fees], ["Tax", o.tax], ["Total", o.total]] as const).filter(([k, v]) => v || k === "Products" || k === "Total").map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className={k === "Total" ? "font-semibold" : "text-soft"}>{k}</dt><dd className={`tabular-nums ${k === "Total" ? "font-semibold" : ""}`}>{m(v)}</dd></div>)}{o.refunds.map((r: Record<string, any>) => <div key={r.number} className="flex justify-between gap-3 text-bad"><dt>Refund, {time(r.refunded_at)}</dt><dd className="tabular-nums">{m(-r.amount)}</dd></div>)}</dl></Card>
          <Card title="Details"><dl className="space-y-1">{facts.map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-soft">{k}</dt><dd>{v}</dd></div>)}</dl></Card>
          {Math.abs(o.rest - (o.shipping ?? 0) - (o.fees ?? 0) - (o.tax ?? 0)) >= 0.01 && <Note>The total differs from the products by {m(o.rest)}. Discounts on the whole order or fees can cause this.</Note>}</div></div></> }}</Ready></>
}
