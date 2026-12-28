"use client"
import { type Answer, useGet } from "@/lib/api"
import { Card, Empty, Go, Mark, Ready } from "./basic"
import { useAsked } from "./sales"

type Finding = { kind: string; urgency: 1 | 2 | 3; what: string; evidence: string; why: string; action: string; sure: "high" | "medium" | "low"; limits: string; about: { name: string; address: string }[] }
/** Where the whole list behind a finding stands. */
const ALL: Record<string, string> = { falling: "/products?sort=decline", rising: "/products?sort=growth", wanted: "/stock?show=wanted", reorder: "/stock", resting: "/stock?show=resting", zero: "/stock?show=zero", sought: "/products?show=sought&sort=clicks", unclicked: "/search?tab=pages&chance=unclicked", near: "/search?tab=pages&chance=near", refunds: "/orders", offline: "/products?show=offline", both: "/products?show=both", thin: "/products?show=thin&sort=gross", tied: "/stock?show=resting&sort=worth", buying: "/search?tab=words&intent=buy&chance=climb&sort=impressions" }
const URGENCY = { 1: ["Soon", "bad"], 2: ["This month", "warn"], 3: ["When there is time", "plain"] } as const
export function Findings({ most }: { most?: number }) {
  const got = useGet<Answer<Finding[]>>(`/findings?${useAsked()}`)
  if (most) return <Card title="What to do first" busy={got.busy} right={<Go href="/todo" className="link text-xs">See all</Go>}><Ready of={got}>{({ data }) => data.length ? <ul className="divide-y divide-line">{data.slice(0, most).map((f) => <li key={f.kind} className="py-2"><Go href={ALL[f.kind] ?? "/todo"} className="font-medium hover:underline">{f.what}</Go><p className="text-soft">{f.action}</p></li>)}</ul> : <Empty>Nothing stands out in this time.</Empty>}</Ready></Card>
  return <Ready of={got} tall>{({ data }) => data.length ? <ol className="space-y-3">{data.map((f) => <li key={f.kind} className="card p-4"><div className="flex flex-wrap items-start justify-between gap-2"><h2 className="text-base font-semibold">{f.what}</h2><Mark tone={URGENCY[f.urgency][1]}>{URGENCY[f.urgency][0]}</Mark></div>
    <dl className="mt-3 grid gap-x-6 gap-y-2 md:grid-cols-[7rem_1fr]">{([["To do", <b key="a" className="font-medium">{f.action}</b>], ["Why", f.why], ["We see", f.evidence], ["How sure", `${f.sure[0]!.toUpperCase()}${f.sure.slice(1)}. ${f.limits}`]] as const).map(([k, v]) => <div key={k} className="contents"><dt className="text-soft">{k}</dt><dd>{v}</dd></div>)}<dt className="text-soft">Open</dt><dd className="flex flex-wrap gap-x-4 gap-y-1">{f.about.map((a) => <Go key={a.address + a.name} href={a.address}>{a.name}</Go>)}{ALL[f.kind] && <Go href={ALL[f.kind]!}>See all</Go>}</dd></dl></li>)}</ol> : <Empty>Nothing stands out in this time.</Empty>}</Ready>
}
