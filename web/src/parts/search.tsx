"use client"
import { type Answer, useGet } from "@/lib/api"
import { count, day, few, percent, piece } from "@/lib/words"
import { Card, Empty, Note, Ready, Tile, Tiles } from "./basic"
import { Lines, Ranked } from "./charts"
import { useAsked } from "./sales"

type G = { clicks: number; impressions: number; position: number | null; rate: number | null; first: string; last: string }
type Summary = { property: string; now: G | null; before: G | null; comparable: boolean; changes: { clicks?: number; impressions?: number }; points: { at: string; clicks: number; impressions: number; position: number }[]; parts: { part: string; value: string; clicks: number }[] } | null
export function Google({ brief }: { brief?: boolean }) {
  const asked = useAsked(), got = useGet<Answer<Summary>>(`/search?${asked}`)
  return <Ready of={got} tall>{({ look, data }) => { if (!data?.now) return <Note>There are no Google figures for these dates.</Note>
    const { now, before: b, changes } = data, rows = data.points.map((p) => ({ ...p, name: piece(p.at, "day"), title: day(p.at) }))
    return <div className="space-y-4"><Tiles busy={got.busy}><Tile name="Clicks from Google" value={count(now.clicks)} change={changes.clicks ?? null} {...(b && data.comparable ? { before: count(b.clicks) } : {})} /><Tile name="Times shown" value={count(now.impressions)} change={changes.impressions ?? null} {...(b && data.comparable ? { before: count(b.impressions) } : {})} /><Tile name="Clicked when shown" value={percent(now.rate)} {...(b && data.comparable ? { before: percent(b.rate) } : {})} /><Tile name="Average place" value={few(now.position)} {...(b && data.comparable ? { before: few(b.position) } : {})} help="1 is the top of Google. Lower is better." /></Tiles>
      {b && !data.comparable && <Note>We don&apos;t have Google&apos;s figures for the whole time before, so there is no comparison.</Note>}
      {(now.first > look.from || now.last < look.to) && <Note tone="warn">Google&apos;s figures cover {day(now.first)} to {day(now.last)} only.</Note>}
      <div className={brief ? "" : "grid gap-4 xl:grid-cols-2"}><Card title="Clicks from Google a day" busy={got.busy}><Lines label="Day" say={count} rows={rows} series={[{ key: "clicks", name: "Clicks", color: 3 }]} /></Card>
        {!brief && <Card title="Times shown on Google a day" busy={got.busy}><Lines label="Day" say={count} rows={rows} series={[{ key: "impressions", name: "Times shown", color: 3 }]} /></Card>}
        {!brief && (["device", "country"] as const).map((k) => { const parts = data.parts.filter((p) => p.part === k).slice(0, 8); return parts.length ? <Card key={k} title={k === "device" ? "By device" : "By country"} about="Clicks. If we have no daily figures, these cover Google's whole export."><Ranked color={3} say={count} rows={parts.map((p) => ({ name: p.value, value: p.clicks }))} /></Card> : null })}</div></div> }}</Ready>
}
/** The server's words for what a search is after. */
export const INTENT: Record<string, string> = { buy: "Buying", find: "Finding a shop", learn: "Learning", name: "Our own name", other: "Can't tell" }
type Kinds = { set: { words: string } | null; rule: string; intents: Kind[]; brands: Kind[] }
type Kind = { intent?: string; branded?: boolean; words: number; clicks: number; impressions: number }
export function WordKinds() {
  const got = useGet<Answer<Kinds>>(`/search/words?${useAsked()}`), table = (title: string, rows: Kind[], name: (r: Kind) => string) => <table className="w-full"><thead><tr className="text-left text-xs text-soft"><th className="py-1 pr-3 font-medium">{title}</th>{["Searches", "Clicks", "Times shown"].map((h) => <th key={h} className="py-1 pl-3 text-right font-medium">{h}</th>)}</tr></thead>
    <tbody>{rows.map((r) => <tr key={name(r)} className="border-t border-line"><td className="py-1.5 pr-3">{name(r)}</td>{[r.words, r.clicks, r.impressions].map((x, i) => <td key={i} className="py-1.5 pl-3 text-right tabular-nums">{count(x)}</td>)}</tr>)}</tbody></table>
  if (got.data && !got.data.data.set) return null
  return <Card title="What people want" className="mb-4" busy={got.busy}><Ready of={got}>{({ data }) => <><div className="grid gap-x-8 gap-y-4 md:grid-cols-2">{table("They want", data.intents, (r) => INTENT[r.intent!] ?? r.intent!)}{table("Brand", data.brands, (r) => (r.branded ? "Names a brand we sell" : "Names none"))}</div><p className="mt-3 text-xs text-soft">{data.rule} {data.set!.words}</p></>}</Ready></Card>
}
type V = { points: { at: string; visits: number; views: number | null }[]; from: { name: string; visits: number }[]; countries: { name: string; visits: number }[]; covers: { first: string | null; last: string | null } }
export function Visits() {
  const asked = useAsked(), got = useGet<Answer<V>>(`/visits?${asked}`), named = (rows: V["from"]) => rows.filter((r) => r.name).slice(0, 8).map((r) => ({ name: r.name, value: r.visits }))
  return <Ready of={got} tall>{({ look, data }) => !data.points.length ? <Empty>{data.covers.first ? `We have visits from ${day(data.covers.first)} to ${day(data.covers.last)} only.` : "No website visits are loaded yet."}</Empty> : <div className="grid gap-4 xl:grid-cols-2">
    <Card title="Website visits a day" className="xl:col-span-2" busy={got.busy}>{(data.covers.first! > look.from || data.covers.last! < look.to) && <p className="mb-2 text-xs text-warn">We have visits from {day(data.covers.first)} to {day(data.covers.last)} only.</p>}<Lines label="Day" say={count} rows={data.points.map((p) => ({ ...p, name: piece(p.at, "day"), title: day(p.at) }))} series={[{ key: "visits", name: "Visits", color: 4 }]} /></Card>
    {named(data.from).length > 0 && <Card title="Where visitors came from"><Ranked color={4} say={count} rows={named(data.from)} /></Card>}{named(data.countries).length > 0 && <Card title="Visitors' countries"><Ranked color={4} say={count} rows={named(data.countries)} /></Card>}</div>}</Ready>
}
