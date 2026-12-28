"use client"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { type Answer, useGet } from "@/lib/api"
import { stepFor } from "@/lib/look"
import { ago, count, day, few, money, percent, piece } from "@/lib/words"
import { Card, Go, Head, Mark, Note, Ready, Tile, Tiles } from "@/parts/basic"
import { Columns, type Series } from "@/parts/charts"
import { useAsked } from "@/parts/sales"
import { useMay } from "@/parts/shell"
import { Choices, type Column, Table } from "@/parts/table"

type Counted = { platform: string; clicks: number | null; impressions: number | null; conversions: number | null }
type Paid = { platform: string; currency: string; cost: number | null; claimed: number | null }
type Total = Counted & { rate: number | null; money?: Omit<Paid, "platform">[] }
type Listed = { platform: string; at: string; whole: number; approved: number; limited: number; refused: number; pending: number }
type Summary = { covers: { platform: string; first: string; last: string }[]; platforms: (Total & { before: Total | null; changes: { clicks: number | null; impressions: number | null; conversions: number | null } })[]; step: string; listings: Listed[]; points: { at: string; by: Counted[]; money?: Paid[] }[] }

const CLAIM = "What the platform says these purchases were worth. It is not part of our sales."
const COLORS: Record<string, Series["color"]> = { "Google Ads": 3, "Google free listings": 4, "Meta Ads": 5 }
/** The color follows the platform, also when another one is missing. */
const series = (names: string[]): Series[] => names.map((name, i) => ({ key: name, name, color: COLORS[name] ?? (i % 2 ? 2 : 1) }))
const purchases = (n: number | null) => (n === null || Number.isInteger(n) ? count(n) : few(n))

function Overview() {
  const asked = useAsked(), first = useGet<Answer<unknown>>(`/filters?${asked}`), days = first.data?.look.days, got = useGet<Answer<Summary>>(days ? `/ads?${asked}&step=${stepFor(days)}` : null), paid = useMay("ads.money")
  if (first.fault) return <Ready of={first}>{() => null}</Ready>
  return <Ready of={got} tall>{({ look, data: d }) => !d.covers.length ? <Nothing listed={d.listings.length > 0} /> : !d.platforms.length ? <Note>There are no adverts in these dates. We have {d.covers.map((c) => `${c.platform} from ${day(c.first)} to ${day(c.last)}`).join(", ")}.</Note> : <div className="space-y-4">
    <Note>Each platform counts by itself and claims every customer it touched. The same purchase can stand under two of them, so they are not added up here.{paid && " The value they claim is theirs too, and no part of our sales."}</Note>
    {d.platforms.map((p) => { const c = d.covers.find((x) => x.platform === p.platform)!, b = p.before, before = (words: (t: Total) => string) => (b ? { before: words(b) } : {}); return <section key={p.platform}><h2 className="mb-2 text-base font-semibold">{p.platform}</h2>
      {(c.first > look.from || c.last < look.to) && <p className="mb-2 text-xs text-warn">We have figures from {day(c.first)} to {day(c.last)} only.</p>}
      <Tiles busy={got.busy}>{p.money?.map((m) => { const was = b?.money?.find((x) => x.currency === m.currency); return [<Tile key={`cost ${m.currency}`} name="Cost" value={money(m.cost, m.currency)} good={null} {...(was ? { before: money(was.cost, m.currency) } : {})} />, <Tile key={`claimed ${m.currency}`} name="Value the platform claims" value={money(m.claimed, m.currency)} help={CLAIM} {...(was ? { before: money(was.claimed, m.currency) } : {})} />] })}
        <Tile name="Clicks" value={count(p.clicks)} change={p.changes.clicks} {...before((t) => count(t.clicks))} /><Tile name="Times shown" value={count(p.impressions)} change={p.changes.impressions} {...before((t) => count(t.impressions))} /><Tile name="Clicked when shown" value={percent(p.rate)} {...before((t) => percent(t.rate))} /><Tile name="Purchases the platform claims" value={purchases(p.conversions)} change={p.changes.conversions} help="Or other goals, if the account counts them. Can hold parts of one, when several clicks share it." {...before((t) => purchases(t.conversions))} /></Tiles></section> })}
    <div className="grid gap-4 xl:grid-cols-2">
      <Card title={`Clicks a ${d.step}`} about="Each platform by itself." busy={got.busy}><Columns label={d.step === "day" ? "Day" : d.step === "week" ? "Week" : "Month"} say={count} rows={d.points.map((p) => ({ name: piece(p.at, d.step), title: d.step === "week" ? `Week from ${day(p.at)}` : piece(p.at, d.step), ...Object.fromEntries(p.by.map((x) => [x.platform, x.clicks])) }))} series={series(d.platforms.map((p) => p.platform))} /></Card>
      {[...new Set(d.platforms.flatMap((p) => p.money?.filter((m) => m.cost !== null).map((m) => m.currency) ?? []))].map((currency) => <Card key={currency} title={`Cost a ${d.step}, ${currency}`} about="Currencies are never added up." busy={got.busy}><Columns label={d.step === "day" ? "Day" : d.step === "week" ? "Week" : "Month"} say={(n) => money(n, currency)} rows={d.points.map((p) => ({ name: piece(p.at, d.step), title: d.step === "week" ? `Week from ${day(p.at)}` : piece(p.at, d.step), ...Object.fromEntries((p.money ?? []).filter((x) => x.currency === currency).map((x) => [x.platform, x.cost])) }))} series={series(d.platforms.filter((p) => p.money?.some((m) => m.currency === currency && m.cost !== null)).map((p) => p.platform))} /></Card>)}</div>
    {!paid && <p className="text-xs text-soft">Your role doesn&apos;t show what adverts cost.</p>}
  </div>}</Ready>
}
function Nothing({ listed }: { listed?: boolean }) {
  const sources = useMay("sources.manage")
  return <Note>No adverts are connected yet, so there is nothing to show.{listed && " Merchant Center is connected: see Products on Google."} {sources ? <>Add Google Ads, Google Merchant Center or Meta Ads under <Link className="link" href="/sources">Data sources</Link>.</> : "Ask whoever looks after the data sources to connect Google Ads, Google Merchant Center or Meta Ads."}</Note>
}

const CAMPAIGNS: Column[] = [
  { id: "name", name: "Campaign", cell: (r) => <><span className="font-medium">{r.name}</span><span className="block text-xs text-soft">{r.platform}, account {r.account}</span></> },
  { id: "cost", name: "Cost", sort: "cost", number: true, needs: "ads.money", cell: (r) => money(r.cost, r.currency, true) },
  { id: "clicks", name: "Clicks", sort: "clicks", number: true, cell: (r) => count(r.clicks) }, { id: "impressions", name: "Times shown", sort: "impressions", number: true, cell: (r) => count(r.impressions) }, { id: "rate", name: "Clicked when shown", sort: "rate", number: true, cell: (r) => percent(r.rate) },
  { id: "click", name: "Cost of a click", number: true, needs: "ads.money", cell: (r) => money(r.cost_per_click, r.currency, true) },
  { id: "conversions", name: "Purchases it claims", sort: "conversions", number: true, cell: (r) => purchases(r.conversions) }, { id: "claimed", name: "Value it claims", sort: "claimed", number: true, needs: "ads.money", cell: (r) => money(r.conversion_value_claimed, r.currency, true) },
]
const STATE: Record<string, readonly ["good" | "warn" | "bad" | "plain", string]> = { approved: ["good", "Shown"], limited: ["warn", "Limited"], refused: ["bad", "Refused"], pending: ["plain", "Being checked"] }
const LISTINGS: Column[] = [
  { id: "name", name: "Product", cell: (r) => <>{r.product_id ? <Go href={`/products/${r.product_id}`} className="link font-medium">{r.name}</Go> : <span className="font-medium">{r.name ?? r.number}</span>}<span className="block text-xs text-soft">{r.number}{!r.product_id && ", no product of ours has this number or SKU"}</span></> },
  { id: "state", name: "State", cell: (r) => <Mark tone={STATE[r.state]?.[0] ?? "plain"}>{STATE[r.state]?.[1] ?? r.state}</Mark> },
  { id: "reasons", name: "Why", cell: (r) => <p className="min-w-64">{r.reasons || "No reason was given"}</p> },
  { id: "page", name: "Page", cell: (r) => (/^https?:\/\//.test(r.address ?? "") ? <a className="link" href={r.address} target="_blank" rel="noreferrer">Open in the shop</a> : "–") },
  { id: "platform", name: "Where", cell: (r) => r.platform }, { id: "at", name: "Checked", cell: (r) => ago(r.at) },
]
const SHOW = [["", "Refused or limited"], ["refused", "Refused"], ["limited", "Limited"], ["pending", "Being checked"], ["approved", "Shown"], ["all", "All"]] as const
function Listings() {
  const show = useSearchParams().get("show") ?? undefined, got = useGet<Answer<Summary>>(`/ads?${useAsked()}&step=month`)
  return <Ready of={got}>{({ data }) => !data.listings.length ? <Note>No Merchant Center is connected yet, so we don&apos;t know which products Google refuses.</Note> : <><div className="mb-3 space-y-2">{data.listings.map((l) => <Note key={l.platform} tone={l.refused ? "warn" : "plain"}>{l.platform}: of {count(l.whole)} products {count(l.approved)} are shown, {count(l.limited)} limited, {count(l.refused)} refused and {count(l.pending)} being checked. Last checked {ago(l.at)}. The chosen dates don&apos;t matter here.</Note>)}</div>
    <Choices name="show" options={SHOW} /><Table key={show ?? ""} name="listings" columns={LISTINGS} find="Name or number" extra={{ show }} empty="No product is in this state." /></>}</Ready>
}
export default function Ads() {
  const tab = useSearchParams().get("tab") ?? "", paid = useMay("ads.money")
  return <><Head title="Adverts" about="What adverts brought, as each platform counts it, and which products Google refuses to show." />
    <Choices name="tab" options={[["", "Overview"], ["campaigns", "Campaigns"], ["products", "Products on Google"]]} />
    {tab === "products" ? <Listings /> : tab === "campaigns" ? <Table name="ads" columns={CAMPAIGNS} find="Name of the campaign" sorted="clicks" empty="No campaign fits, or no adverts are connected yet."
      above={() => <div className="border-b border-line p-3"><Note>Purchases{paid && " and their value"} are what each platform claims, and no sales of ours. Don&apos;t add them up over platforms: two can claim the same customer.</Note></div>} /> : <Overview />}</>
}
