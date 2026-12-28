"use client"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { call, useGet } from "@/lib/api"
import { FRESH, type Kind, type Source } from "@/lib/sources"
import { ago, day } from "@/lib/words"
import { Card, Empty, Head, Mark, Note, Ready } from "@/parts/basic"
import { Runs } from "@/parts/runs"
import { useMay } from "@/parts/shell"
import { SourceForm } from "@/parts/source-form"

export default function Sources() {
  const got = useGet<Source[]>("/sources"), manage = useMay("sources.manage"), [adding, add] = useState(false)
  return <><Head title="Data sources" about="Where the figures come from, how old they are, and what was refused." right={manage && !adding && <button className="btn btn-main" onClick={() => add(true)}>Add a source</button>} />
    <div className="space-y-4">{adding && <Add close={() => add(false)} />}
      <Ready of={got}>{(sources) => sources.length ? <div className="grid gap-4 xl:grid-cols-2">{sources.map((s) => <Card key={s.id} title={s.name} about={s.kindName} right={manage ? <Link className="btn" href={`/sources/${s.id}`}>{s.kind === "files" ? "Add a file" : "Open"}</Link> : undefined}>
        {!s.active && <p className="mb-2"><Mark tone="bad">Switched off</Mark></p>}
        {s.datasets.length ? <ul className="divide-y divide-line">{s.datasets.filter((d) => d.active || d.last_good_at || d.run).map((d) => <li key={d.name} className="flex flex-wrap items-center justify-between gap-2 py-1.5"><span>{d.name.replaceAll("_", " ")}</span><span className="flex items-center gap-2 text-xs text-soft">{d.state === "failed" && <Mark tone="bad">Last try failed</Mark>}{d.state === "partly" && <Mark tone="warn">{d.refused} refused</Mark>}{d.data_until && `up to ${day(d.data_until)}, `}{d.last_good_at ? ago(d.last_good_at) : ""}<Mark tone={FRESH[d.freshness][0]}>{FRESH[d.freshness][1]}</Mark></span></li>)}{!s.datasets.some((d) => d.active || d.last_good_at || d.run) && <li className="py-1.5 text-soft">Nothing is switched on yet.</li>}</ul> : <p className="text-soft">Nothing yet.</p>}</Card>)}</div> : <Empty>No source yet. Add your shop, a file or a business system.</Empty>}</Ready>
      <Runs /></div></>
}
/** One package with many files and a plan, for the first filling. */
function Package({ done }: { done(): void }) {
  const [busy, work] = useState(false), [fault, fail] = useState("")
  const take = async (f: File | undefined) => { if (!f) return; work(true); fail(""); try { await call("/uploads/package", { method: "POST", headers: { "content-type": "application/octet-stream" }, body: f }); done() } catch (e) { fail((e as Error).message) } work(false) }
  return <div className="border-t border-line pt-4"><h3 className="mb-2 text-xs text-soft">Many files at once</h3><label className={`btn cursor-pointer ${busy ? "opacity-60" : ""}`}>{busy ? "Sending the package" : "Choose a package (.tgz)"}<input type="file" className="sr-only" accept=".tgz,.gz" disabled={busy} onChange={(e) => { void take(e.target.files?.[0]); e.target.value = "" }} /></label><p className="mt-2 text-xs text-soft">Files with a plan that says what they hold, up to 50 MB. They are stored one after the other; the history below shows how far it is.</p>{fault && <div className="mt-3"><Note tone="bad">{fault}</Note></div>}</div>
}
function Add({ close }: { close(): void }) {
  const kinds = useGet<Kind[]>("/sources/kinds"), [kind, set] = useState<Kind | null>(null), router = useRouter()
  return <Card title={kind ? kind.name : "What do you want to connect?"} {...(kind ? { about: kind.about } : {})} right={!kind && <button className="btn" onClick={close}>Cancel</button>}>{kind ? <SourceForm kind={kind} done={(id) => router.push(`/sources/${id}`)} cancel={() => set(null)} />
    : <Ready of={kinds}>{(all) => <div className="space-y-4">{[...new Set(all.map((k) => k.group))].map((g) => <div key={g}><h3 className="mb-2 text-xs text-soft">{g}</h3><div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">{all.filter((k) => k.group === g).map((k) => <button key={k.kind} className="rounded-md border border-line p-3 text-left hover:bg-quiet" onClick={() => set(k)}><span className="block font-medium">{k.name}</span><span className="text-xs text-soft">{k.about}</span></button>)}</div></div>)}<Package done={close} /></div>}</Ready>}</Card>
}
