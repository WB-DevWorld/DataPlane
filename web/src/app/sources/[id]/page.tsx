"use client"
import Link from "next/link"
import { useParams } from "next/navigation"
import { useState } from "react"
import { send, useGet } from "@/lib/api"
import { EVERY, FRESH, type Kind, type Source } from "@/lib/sources"
import { ago, day } from "@/lib/words"
import { Card, Head, Mark, Note, Ready } from "@/parts/basic"
import { Runs } from "@/parts/runs"
import { SourceForm } from "@/parts/source-form"
import { Upload } from "@/parts/upload"
import { Webhook } from "@/parts/webhook"

type One = { id: number; kind: string; name: string; shop: string | null; active: boolean; settings: Record<string, string>; reading: Record<string, unknown>; secretsSet: string[]; webhook: boolean; webhookAt: string | null }
export default function OneSource() {
  const id = Number(useParams<{ id: string }>().id), one = useGet<One>(`/sources/${id}`), kinds = useGet<Kind[]>("/sources/kinds"), all = useGet<Source[]>("/sources"), [turn, next] = useState(0), [edit, setEdit] = useState(false), [said, say] = useState<{ ok: boolean; words: string } | null>(null), [busy, work] = useState("")
  const go = async (name: string, what: () => Promise<{ ok: boolean; words: string } | void>) => { work(name); say(null); try { const r = await what(); if (r) say(r); one.again(); all.again(); next((n) => n + 1) } catch (e) { say({ ok: false, words: (e as Error).message }) } work("") }
  const kind = kinds.data?.find((k) => k.kind === one.data?.kind), sets = all.data?.find((s) => s.id === id)?.datasets ?? []
  return <><p className="mb-2"><Link className="link" href="/sources">Data sources</Link></p><Ready of={one} tall>{(s) => <><Head title={s.name} about={<>{kind?.name}{s.shop && ` · shop ${s.shop}`} {!s.active && <Mark tone="bad">Switched off</Mark>}</>} right={kind && kind.kind !== "files" && <>
      <button className="btn" disabled={Boolean(busy)} onClick={() => go("test", () => send<{ ok: boolean; words: string }>(`/sources/${id}/test`))}>{busy === "test" ? "Testing" : "Test the connection"}</button><button className="btn" onClick={() => setEdit(!edit)}>Settings</button>
      <button className="btn" disabled={Boolean(busy)} onClick={() => go("active", async () => { await send(`/sources/${id}`, { active: !s.active }, "PATCH") })}>{s.active ? "Switch off" : "Switch on"}</button></>} />
    <div className="space-y-4">{said && <Note tone={said.ok ? "good" : "bad"}>{said.words}</Note>}
      {edit && kind && <Card title="Settings"><SourceForm kind={kind} old={s} done={() => { setEdit(false); one.again(); say({ ok: true, words: "Saved. Test the connection now." }) }} cancel={() => setEdit(false)} />{s.secretsSet.length > 0 && <div className="mt-4 border-t border-line pt-4"><button className="btn text-bad" onClick={() => { if (confirm("Forget the key and stop fetching? What was brought stays.")) void go("off", async () => { await send(`/sources/${id}/disconnect`); setEdit(false) }) }}>Disconnect and forget the key</button></div>}</Card>}
      {s.kind === "files" ? <Upload source={id} done={() => next((n) => n + 1)} /> : kind && <Card title="What to fetch" about="Test the connection first. Then switch on what you want; products before orders."><ul className="divide-y divide-line">{kind.offers.map((o) => { const d = sets.find((x) => x.name === o.name); return <li key={o.name} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3"><label className="flex min-w-52 flex-1 items-start gap-2"><input type="checkbox" className="mt-0.5" checked={d?.active ?? false} disabled={!d || Boolean(busy)} onChange={() => go(o.name, async () => { await send(`/sources/${id}/${o.name}`, { active: !d!.active }, "PATCH") })} /><span>{o.label}{o.delay && <span className="block text-xs text-soft">{o.delay}</span>}</span></label>
          <span className="flex items-center gap-2 text-xs text-soft">{d?.last_good_at && `Fetched ${ago(d.last_good_at)}`}{d?.data_until && `, up to ${day(d.data_until)}`}{d && <Mark tone={FRESH[d.freshness][0]}>{FRESH[d.freshness][1]}</Mark>}</span>
          <select aria-label={`How often: ${o.label}`} className="box" disabled={!d || Boolean(busy)} value={d?.every_minutes ?? ""} onChange={(e) => go(o.name, async () => { await send(`/sources/${id}/${o.name}`, { everyMinutes: e.target.value ? Number(e.target.value) : null }, "PATCH") })}>{!EVERY.some(([m]) => m === String(d?.every_minutes ?? "")) && <option value={d!.every_minutes!}>Every {d!.every_minutes} minutes</option>}{EVERY.map(([m, w]) => <option key={m} value={m}>{w}</option>)}</select>
          <button className="btn" disabled={!s.active || Boolean(busy)} onClick={() => go(o.name, async () => { await send(`/sources/${id}/${o.name}/fetch`) })}>Fetch now</button></li> })}</ul></Card>}
      {s.kind !== "files" && <Webhook source={id} on={s.webhook} at={s.webhookAt} again={one.again} />}
      <Runs source={id} turn={turn} /></div></>}</Ready></>
}
