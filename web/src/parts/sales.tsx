"use client"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { type ReactNode, useState } from "react"
import { type Answer, useGet } from "@/lib/api"
import { changed, lookOf, pieceDays, stepFor, unused } from "@/lib/look"
import { type Channel, count, money, percent, piece, WEEKDAYS } from "@/lib/words"
import { Card, Empty, Go, Note, Ready, Tile, Tiles } from "./basic"
import { Columns, Ranked, type Row, type Series } from "./charts"
import { useMe } from "./shell"

type T = { gross: number | null; refunds: number | null; net: number | null; orders: number; units: number; average: number | null; refundCount: number | null }
type Summary = { basis: "orders" | "lines"; now: T; by: Partial<Record<"till" | "online", T>>; before: T | null; changes: Record<keyof T, number | null>; others: { currency: string; orders: number }[] }
type Point = { at: string; part: boolean; net: number | null; orders: number; units: number; till: { net: number | null; orders: number; units: number } | null; online: { net: number | null; orders: number; units: number } | null }
export const SERIES: Record<"till" | "online", Series> = { till: { key: "till", name: "Physical store", color: 1 }, online: { key: "online", name: "Online store", color: 2 } }
export function useAsked(channel?: "till" | "online") { const q = lookOf(useSearchParams(), usePathname()); if (channel) q.set("channel", channel); return q }

/** Opens the orders of some days with the present filters. Who may not see orders gets this screen for those days. */
export function useDays(asked: { toString(): string }, also: Record<string, string | null> = {}) {
  const params = useSearchParams(), router = useRouter(), path = usePathname(), orders = useMe().rights.includes("orders.see")
  return { orders, open: (days: { from: string; to: string }) => (orders ? router.push(`/orders?${changed(asked, { ...days, last: null, ...also })}`) : router.push(`${path}?${changed(params, { ...days, last: null })}`, { scroll: false })) }
}
/** Figures of sales, or the reason why there can be none: with a status that is no sale all of them would be a bare zero. */
export function Counted({ channel, children }: { channel?: "till" | "online"; children: ReactNode }) {
  const asked = useAsked(channel), status = asked.get("status"), got = useGet<Answer<{ statuses: { name: string; counted: boolean }[] }>>(status ? `/filters?${asked}` : null), params = useSearchParams(), router = useRouter(), path = usePathname(), may = useMe().rights.includes("orders.see")
  if (!status) return <>{children}</>
  return <Ready of={got}>{({ data }) => { const it = data.statuses.find((s) => s.name === status)
    return it?.counted ? <>{children}</> : <Note>{it ? <>Orders with the status &quot;{status}&quot; don&apos;t count as sales, so there are no sales to show here.</> : <>There are no orders with the status &quot;{status}&quot; here.</>} {it && may && <Go href={`/orders${channel ? `?channel=${channel}` : ""}`}>See these orders</Go>} <button className="link ml-2" onClick={() => router.replace(`${path}?${changed(params, { status: null })}`, { scroll: false })}>Show all sales</button></Note> }}</Ready>
}
/** The head figures and the line over time, for one channel or both. */
export function Sales({ channel }: { channel?: "till" | "online" }) {
  const asked = useAsked(channel), me = useMe(), withMoney = me.rights.includes("sales.money"), got = useGet<Answer<Summary>>(`/sales?${asked}`)
  return <div className="space-y-4"><Ready of={got} tall>{({ look, data: d }) => { const b = d.before ?? undefined, c = look.currency, m = (n: number | null) => money(n, c)
    return <>
      <Tiles busy={got.busy}>
        {withMoney && <><Tile name="Net sales" value={m(d.now.net)} change={d.changes.net} before={b && m(b.net)} help="Orders that count as sales, minus refunds on the day of the refund." /><Tile name="Gross sales" value={m(d.now.gross)} change={d.changes.gross} before={b && m(b.gross)} help="Orders that count as sales, before refunds." /><Tile name="Refunds" value={m(d.now.refunds)} change={d.changes.refunds} before={b && m(b.refunds)} good={false} /></>}
        <Tile name="Orders" value={count(d.now.orders)} change={d.changes.orders} before={b && count(b.orders)} /><Tile name="Units sold" value={count(d.now.units)} change={d.changes.units} before={b && count(b.units)} />
        {withMoney && <Tile name="Average order" value={m(d.now.average)} change={d.changes.average} before={b && m(b.average)} />}
      </Tiles>
      {withMoney && look.channels.length > 1 && look.channel === "all" && <Split by={d.by} currency={c} />}
      {d.basis === "lines" && <Note>With a category, brand or supplier chosen, sales are the products&apos; own amounts. Fees, delivery and discounts on a whole order are not in them.</Note>}
      {d.others.length > 0 && <Note>{d.others.map((o) => `${count(o.orders)} orders in ${o.currency}`).join(", ")} are not in these figures. Choose the currency under More filters to see them.</Note>}
    </> }}</Ready>
    <Time asked={asked.toString()} withMoney={withMoney} />
  </div>
}
function Split({ by, currency }: { by: Summary["by"]; currency: string }) {
  const net = (c: "till" | "online") => by[c]?.net ?? 0, all = net("till") + net("online")
  return <div className="card flex flex-wrap gap-x-8 gap-y-2 p-4">{(["till", "online"] as const).map((c) => <Go key={c} href={`/${c}`} className="flex items-center gap-2 hover:underline"><span aria-hidden className="size-2.5 rounded-full" style={{ background: `var(--c${SERIES[c].color})` }} /><span className="text-soft">{SERIES[c].name}</span><b className="font-semibold tabular-nums">{money(net(c), currency)}</b><span className="text-soft">{all > 0 ? percent(net(c) / all) : ""} · {count(by[c]?.orders)} orders</span></Go>)}</div>
}
function Time({ asked, withMoney }: { asked: string; withMoney: boolean }) {
  const [step, setStep] = useState<string | null>(null), [what, setWhat] = useState<"net" | "orders" | "units">(withMoney ? "net" : "units"), filters = useGet<Answer<unknown>>(`/filters?${asked}`), days = filters.data?.look.days, used = step ?? (days ? stepFor(days) : null)
  const got = useGet<Answer<{ step: string; points: Point[]; before: Point[] | null }>>(used ? `/sales/time?${asked}&step=${used}` : null), say = (n: number) => (what === "net" ? money(n, got.data?.look.currency) : count(n)), closely = useDays(asked)
  return <Card title="Over time" busy={got.busy} right={<div className="flex gap-2"><select aria-label="Show" className="box" value={what} onChange={(e) => setWhat(e.target.value as typeof what)}>{withMoney && <option value="net">Net sales</option>}<option value="orders">Orders</option><option value="units">Units</option></select><select aria-label="Cut into" className="box" value={used ?? "day"} onChange={(e) => setStep(e.target.value)}><option value="day">Days</option><option value="week">Weeks</option><option value="month">Months</option></select></div>}>
    <Ready of={filters.fault ? { ...got, fault: filters.fault, again: filters.again } : got} tall>{({ look, data: { points, step } }) => { const series = look.channels.map((c) => SERIES[c]), part = points.some((p) => p.part), closer = closely.orders || points.length > 1
      return !points.some((p) => p.orders || p.net) ? <Empty>Nothing was sold in this time with these filters.</Empty> : <><Columns stacked {...(closer ? { onPick: (r: Row) => closely.open(pieceDays(r.at as string, step, look)), hint: `Click a ${step} to see ${closely.orders ? "its orders" : `only that ${step}`}` } : {})} label={step === "day" ? "Day" : step === "week" ? "Week from" : "Month"} say={say} series={series} rows={points.map((p) => ({ at: p.at, name: piece(p.at, step), title: `${step === "week" ? "Week from " : ""}${piece(p.at, step)}`, till: p.till?.[what], online: p.online?.[what], ...(p.part ? { note: "Not a whole " + step } : {}) }))} />{part && <p className="mt-1 text-xs text-soft">The first or last {step} is not whole, so its column can be lower.</p>}</> }}</Ready></Card>
}
type By = { what: string; adds: boolean; rows: { name: string; gross: number | null; units?: number; orders: number }[] }
const LABELS = { category: "By category", brand: "By brand", payment: "By payment", place: "By branch", staff: "By member of staff", hour: "By hour of the day", weekday: "By weekday" }
export function ByList({ what, channel, most = 10 }: { what: keyof typeof LABELS; channel?: "till" | "online"; most?: number }) {
  const asked = useAsked(channel), got = useGet<Answer<By>>(`/sales/by?${asked}&by=${what}`), params = useSearchParams(), router = useRouter(), path = usePathname(), [all, set] = useState(false), color = (channel ?? asked.get("channel")) === "online" ? 2 : 1
  const pick = what === "category" || what === "brand" || what === "payment" || what === "place" ? (name: string) => (/^(No |Not )/.test(name) ? undefined : () => router.replace(`${path}?${changed(params, { [what]: name })}`, { scroll: false })) : undefined
  return <Card title={LABELS[what]} busy={got.busy} about={what === "category" ? "Before refunds. A product in two categories counts in both, so don't add these up." : what === "staff" ? "Before refunds. Staff appear as numbers." : "Before refunds."}>
    <Ready of={got}>{({ look, data }) => { const cash = data.rows.some((r) => r.gross !== null), value = (r: By["rows"][number]) => (cash ? r.gross ?? 0 : r.units ?? 0), say = (n: number) => (cash ? money(n, look.currency) : `${count(n)} units`)
      if (data.rows.length === 1 && data.rows[0]!.name === "Not recorded") return <Empty>The source doesn&apos;t say it for these orders.</Empty>
      if (!data.rows.length) return <Empty>Nothing was sold with these filters.</Empty>
      if (what === "hour" || what === "weekday") { const names = what === "hour" ? Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0")) : WEEKDAYS.map((_, i) => String(i + 1)), by = new Map(data.rows.map((r) => [r.name, r])), first = what === "hour" ? names.findIndex((n) => by.has(n)) : 0, last = what === "hour" ? names.findLastIndex((n) => by.has(n)) : 6
        return <Columns label={what === "hour" ? "Hour" : "Weekday"} height={220} say={say} series={[{ key: "value", name: "Sales", color }]} rows={names.slice(first, last + 1).map((n) => ({ name: what === "hour" ? n : WEEKDAYS[Number(n) - 1]!.slice(0, 3), title: what === "hour" ? `${n}:00 to ${n}:59` : WEEKDAYS[Number(n) - 1]!, value: value(by.get(n) ?? { name: n, gross: 0, units: 0, orders: 0 }), note: `${count(by.get(n)?.orders ?? 0)} orders` }))} /> }
      const rows = data.rows.slice(0, all ? 200 : most)
      return <><Ranked color={color} say={say} {...(pick ? { href: pick } : {})} rows={rows.map((r) => ({ name: r.name, value: value(r), more: `${count(r.orders)} orders` }))} />{data.rows.length > most && <button className="link mt-3 text-xs" onClick={() => set(!all)}>{all ? "Show fewer" : `Show all ${data.rows.length}`}</button>}</> }}</Ready></Card>
}
export function TopProducts({ channel, sort, title, about }: { channel?: "till" | "online"; sort: string; title: string; about?: string }) {
  const asked = useAsked(channel), got = useGet<Answer<{ rows: Record<string, any>[] }>>(`/tables/products?${asked}&sort=${sort}&size=10`), clicks = sort === "clicks"
  // The list of products can't be cut by status, payment, branch or data source, so it would show other figures than these.
  const same = clicks || !unused(asked, "/products").length
  return <Card title={title} busy={got.busy} {...(about ? { about } : {})} right={same && <Go href={`/products?sort=${sort}${channel ? `&channel=${channel}` : ""}`} className="link text-xs">See all</Go>}><Ready of={got}>{({ look, data }) => { const rows = data.rows.filter((r) => (clicks ? r.clicks : r.units)); return rows.length ? <ol className="divide-y divide-line">{rows.map((r) => <li key={r.id} className="flex items-baseline justify-between gap-3 py-1.5"><Go href={`/products/${r.id}`} className="link min-w-0 truncate">{r.name}</Go><span className="shrink-0 tabular-nums">{clicks ? `${count(r.clicks)} clicks` : r.gross === null ? `${count(r.units)} units` : <>{money(r.gross, look.currency)}<span className="ml-2 text-xs text-soft">{count(r.units)} units</span></>}</span></li>)}</ol> : <Empty>Nothing fits these filters.</Empty> }}</Ready></Card>
}
export type { Channel }
