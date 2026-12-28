"use client"
import { useEffect, useState } from "react"
import { useGet } from "@/lib/api"
import { type Run, STATE, WHY } from "@/lib/sources"
import { count, time } from "@/lib/words"
import { Card, Empty, Mark, Ready } from "./basic"
import { useMay } from "./shell"

/** What came when, with what was refused and why. Looks again by itself while something is on its way. */
export function Runs({ source, turn }: { source?: number; turn?: number }) {
  const got = useGet<Run[]>(`/sources/runs${source ? `?source=${source}` : ""}`), manage = useMay("sources.manage"), [open, set] = useState<number | null>(null), busy = got.data?.some((r) => r.state === "waiting" || r.state === "running"), { again } = got
  useEffect(() => { if (turn) again() }, [turn, again])
  useEffect(() => { if (!busy) return; const t = setTimeout(again, 3000); return () => clearTimeout(t) }, [busy, got.data, again])
  return <Card title="History" about="The last 50 fetches and files. The same data coming twice changes nothing."><Ready of={got}>{(runs) => runs.length ? <div className="overflow-x-auto"><table className="w-full"><thead><tr className="text-left text-xs text-soft">{["When", ...(source ? [] : ["Source"]), "What", "How", "State"].map((h) => <th key={h} className="py-1 pr-3 font-medium">{h}</th>)}{["Received", "New", "Changed", "Same", "Refused"].map((h) => <th key={h} className="py-1 pl-3 text-right font-medium">{h}</th>)}</tr></thead>
    <tbody>{runs.map((r) => <Line key={r.id} r={r} named={!source} open={open === r.id} flip={manage && r.refused ? () => set(open === r.id ? null : r.id) : undefined} />)}</tbody></table></div> : <Empty>Nothing was fetched yet.</Empty>}</Ready></Card>
}
function Line({ r, named, open, flip }: { r: Run; named: boolean; open: boolean; flip?: (() => void) | undefined }) {
  const [tone, words] = STATE[r.state] ?? ["plain", r.state]
  return <><tr className="border-t border-line align-top"><td className="py-1.5 pr-3 whitespace-nowrap">{time(r.created_at)}</td>{named && <td className="py-1.5 pr-3">{r.source}</td>}<td className="py-1.5 pr-3">{r.dataset.replaceAll("_", " ")}{r.file && <span className="block text-xs break-all text-soft">{r.file}</span>}</td><td className="py-1.5 pr-3 text-soft">{WHY[r.why] ?? r.why}{r.person && <span className="block text-xs">{r.person}</span>}</td><td className="py-1.5 pr-3"><Mark tone={tone}>{words}</Mark>{r.words && <span className="mt-1 block max-w-80 text-xs text-soft">{r.words}{r.state === "waiting" && r.attempt > 0 ? " It is tried again by itself." : ""}</span>}</td>
    {[r.received, r.fresh, r.changed, r.same].map((n, i) => <td key={i} className="py-1.5 pl-3 text-right tabular-nums">{count(n)}</td>)}<td className="py-1.5 pl-3 text-right tabular-nums">{flip ? <button className="link" aria-expanded={open} onClick={flip}>{count(r.refused)}</button> : count(r.refused)}</td></tr>{open && <tr><td colSpan={named ? 10 : 9} className="pb-3"><Refused run={r.id} /></td></tr>}</>
}
function Refused({ run }: { run: number }) {
  const got = useGet<{ line: number; reason: string; given: Record<string, unknown> }[]>(`/sources/runs/${run}/refused`)
  return <div className="rounded-md bg-quiet p-3"><Ready of={got}>{(rows) => <ul className="max-h-72 space-y-1.5 overflow-auto text-xs">{rows.map((r) => <li key={r.line}><b className="font-medium">Line {r.line}: {r.reason}.</b> <span className="break-words text-soft">{Object.entries(r.given ?? { "The row itself": "your role doesn't show it" }).filter(([, v]) => v !== null && v !== "").map(([k, v]) => `${k}: ${v}`).join(", ")}</span></li>)}</ul>}</Ready></div>
}
