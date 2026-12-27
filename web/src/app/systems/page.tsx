"use client"
import { type Answer, useGet } from "@/lib/api"
import { count, few, time } from "@/lib/words"
import { Card, Empty, Head, Ready } from "@/parts/basic"
import { Lines } from "@/parts/charts"
import { useAsked } from "@/parts/sales"

type Line = { name: string; about: string; kind: string; unit: string | null; newest: number; at: string; least: number; most: number; points: { at: string; value: number }[] }
export default function Systems() {
  const got = useGet<Answer<{ lines: Line[] }>>(`/measures?${useAsked()}`)
  return <><Head title="Systems" about="Requests, threats, uptime and other figures from connected systems, up to today." /><Ready of={got} tall>{({ data }) => data.lines.length ? <div className="grid gap-4 xl:grid-cols-2">{data.lines.map((l) => { const say = (n: number) => `${Number.isInteger(n) ? count(n) : few(n, 2)}${l.unit ? ` ${l.unit}` : ""}`
    return <Card key={l.name + l.about} title={l.name} about={`${l.about ? `${l.about}. ` : ""}Now ${say(l.newest)} (${time(l.at)}). Between ${say(l.least)} and ${say(l.most)}.`}><Lines height={180} label="When" say={say} rows={l.points.map((p) => ({ value: p.value, name: time(p.at).replace(/ \d{4}.*/, ""), title: time(p.at) }))} series={[{ key: "value", name: l.name, color: l.kind === "security" ? 5 : 3 }]} /></Card> })}</div> : <Empty>No system sends its figures yet. Add Cloudflare or another source under Data sources.</Empty>}</Ready></>
}
