"use client"
import { CalendarDays, RotateCcw, SlidersHorizontal, X } from "lucide-react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useState } from "react"
import { type Answer, useGet } from "@/lib/api"
import { changed, lookOf, type LookKey, PRESETS, takes, unused } from "@/lib/look"
import { CHANNEL, type Channel, day } from "@/lib/words"
import { cx } from "./basic"
import { type Screen, useMe } from "./shell"

type Offered = { categories: { name: string; products: number }[]; brands: { name: string; products: number }[]; payments: string[]; places: string[]; currencies: string[]; statuses: { name: string; counted: boolean }[]; shops: string[]; suppliers: string[]; covers: { channel: Channel; first: string; last: string; orders: number }[] }
const NAMES = { category: "Category", brand: "Brand", supplier: "Supplier", payment: "Payment", place: "Branch", status: "Status", shop: "Data source", currency: "Currency" } as const, WORDS: Partial<Record<LookKey, string>> = { ...NAMES, channel: "Channel" }
type Listed = keyof typeof NAMES
/** The one bar of filters. What is chosen stands in words below it, so nobody reads a figure without knowing what it covers. */
export function Filters({ screen }: { screen: Screen }) {
  const params = useSearchParams(), router = useRouter(), path = usePathname(), me = useMe(), asked = lookOf(params, path), has = takes(path)
  if (screen.channel) asked.set("channel", screen.channel)
  const got = useGet<Answer<Offered>>(`/filters?${asked}`), [more, show] = useState(false), [asking, ownDates] = useState(false), own = asking || Boolean(params.get("from") ?? params.get("to"))
  const go = (change: Record<string, string | null>) => router.replace(`${path}?${changed(params, change)}`, { scroll: false }), look = got.data?.look, data = got.data?.data, sales = me.channels.length > 0 && me.rights.includes("sales.units"), money = me.rights.includes("sales.money")
  const channel = (screen.channel ?? params.get("channel") ?? "all") as Channel, wide = screen.filters !== "dates", idle = unused(params, path).filter((k) => !(k === "channel" && screen.channel === params.get(k)))
  // Whatever is sent to the server stands here, also when it came with a link and the person can't choose it.
  const chosen = (Object.keys(NAMES) as Listed[]).filter((k) => asked.get(k)), uncounted = (status: string) => data?.statuses.some((s) => s.name === status && !s.counted), said = (k: Listed, name: string) => (k === "status" && uncounted(name) ? `${name} (not counted in sales)` : name)
  const list = (k: Listed, options: { name: string; products?: number }[]) => has.includes(k) && <label className="grid gap-1 text-xs text-soft">{NAMES[k]}<select className="box w-full" value={params.get(k) ?? ""} onChange={(e) => go({ [k]: e.target.value })}><option value="">{k === "currency" ? options[0]?.name ?? "GHS" : "All"}</option>{options.slice(k === "currency" ? 1 : 0).map((o) => <option key={o.name} value={o.name}>{said(k, o.name)}{o.products ? ` (${o.products})` : ""}</option>)}</select></label>
  return <div className="mb-5">
    <div className="flex flex-wrap items-center gap-2">
      {sales && wide && has.includes("channel") && <div role="group" aria-label="Channel" className="inline-flex rounded-md border border-line bg-card p-0.5 max-sm:w-full">{(["all", "till", "online"] as const).filter((c) => (c === "all" ? me.channels.length > 1 : me.channels.includes(c))).map((c) => { const on = channel === c || me.channels.length === 1; return <button key={c} aria-pressed={on} onClick={() => go({ channel: c === "all" ? null : c })} className={cx("rounded px-3 py-1.5 max-sm:flex-1", on ? "bg-accent font-medium text-on-accent" : "hover:bg-quiet")}>{CHANNEL[c]}</button> })}</div>}
      <label className="relative"><span className="sr-only">Dates</span><CalendarDays aria-hidden className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-soft" /><select className="box pl-8" value={own ? "own" : params.get("last") ?? "90"} onChange={(e) => { if (e.target.value === "own") return ownDates(true); ownDates(false); go({ last: e.target.value === "90" ? null : e.target.value, from: null, to: null }) }}>{PRESETS.map(([id, words]) => <option key={id} value={id}>{words}</option>)}<option value="own">Own dates</option></select></label>
      {own && look && <><input type="date" aria-label="First day" className="box" value={params.get("from") ?? look.from} max={params.get("to") ?? undefined} onChange={(e) => e.target.value && go({ from: e.target.value, to: params.get("to") ?? look.to, last: null })} /><input type="date" aria-label="Last day" className="box" value={params.get("to") ?? look.to} min={params.get("from") ?? undefined} onChange={(e) => e.target.value && go({ to: e.target.value, from: params.get("from") ?? look.from, last: null })} /></>}
      <label><span className="sr-only">Compare with</span><select className="box" value={params.get("compare") ?? "before"} onChange={(e) => go({ compare: e.target.value === "before" ? null : e.target.value })}><option value="before">Compare: days before</option><option value="year">Compare: a year earlier</option><option value="none">Don&apos;t compare</option></select></label>
      {wide && <button className="btn" aria-expanded={more} onClick={() => show(!more)}><SlidersHorizontal aria-hidden className="size-4" /> More filters</button>}
      {params.size > 0 && <button className="btn" onClick={() => { ownDates(false); router.replace(path, { scroll: false }) }}><RotateCcw aria-hidden className="size-4" /> Reset</button>}
    </div>
    {more && wide && data && <div className="card mt-2 grid gap-3 p-3 sm:grid-cols-2 lg:grid-cols-4">{list("category", data.categories)}{list("brand", data.brands)}{data.suppliers.length > 0 && list("supplier", data.suppliers.map((name) => ({ name })))}
      {money && <>{list("status", data.statuses)}{data.shops.length > 0 && list("shop", data.shops.map((name) => ({ name })))}{list("payment", data.payments.map((name) => ({ name })))}{data.places.length > 0 && list("place", data.places.map((name) => ({ name })))}{data.currencies.length > 1 && list("currency", data.currencies.map((name) => ({ name })))}</>}</div>}
    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-soft" role="status">
      {look && <><span>{sales && wide ? `${CHANNEL[look.channels.length === 1 ? look.channels[0]! : channel]}, ` : ""}{day(look.from)} to {day(look.to)}</span>{look.before && <span>compared with {day(look.before.from)} to {day(look.before.to)}</span>}</>}
      {chosen.map((k) => <button key={k} className="inline-flex items-center gap-1 rounded-full bg-quiet px-2 py-0.5 text-ink" onClick={() => go({ [k]: null })} aria-label={`Take away the filter ${NAMES[k]}: ${said(k, asked.get(k)!)}`}>{NAMES[k]}: {said(k, asked.get(k)!)}<X aria-hidden className="size-3" /></button>)}
      {idle.length > 0 && <span className="text-warn">Not used on this screen: {idle.map((k) => WORDS[k] ?? k).join(", ")}.</span>}
      {got.fault && <span className="text-bad">{got.fault.message}</span>}
      {look?.newest && sales && wide && Date.now() - Date.parse(look.newest) > 3 * 86_400_000 && <span className="text-warn">The newest sale we have is of {day(look.newest)}. Later sales are not loaded yet.</span>}
    </div>
  </div>
}
