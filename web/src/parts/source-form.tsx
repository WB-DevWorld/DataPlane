"use client"
import { type FormEvent, useState } from "react"
import { send } from "@/lib/api"
import type { Kind } from "@/lib/sources"
import { Note } from "./basic"

type Given = { name: string; shop: string; settings: Record<string, string>; secrets: Record<string, string> }
/** The boxes come from the kind of source, so a new kind needs no new screen. A key is written here and never shown again. */
export function SourceForm({ kind, old, done, cancel }: { kind: Kind; old?: { id: number; name: string; shop: string | null; settings: Record<string, string>; secretsSet: string[]; reading: Record<string, unknown> }; done(id: number): void; cancel(): void }) {
  const [v, set] = useState<Given>(() => ({ name: old?.name ?? "", shop: old?.shop ?? "", settings: { ...Object.fromEntries(kind.settings.filter((s) => s.type !== "secret" && s.usual).map((s) => [s.name, s.usual!])), ...Object.fromEntries(Object.entries(old?.settings ?? {}).map(([k, x]) => [k, String(x)])) }, secrets: {} })), [fault, fail] = useState(""), [busy, work] = useState(false)
  const keep = async (e: FormEvent) => { e.preventDefault(); work(true)
    const filled = (x: Record<string, string>) => Object.fromEntries(Object.entries(x).filter(([, y]) => y.trim())), secrets = filled(v.secrets), settings = filled(v.settings)
    try { if (old) { await send(`/sources/${old.id}`, { name: v.name, settings, ...(Object.keys(secrets).length ? { secrets } : {}) }, "PATCH"); done(old.id) } else done((await send<{ id: number }>("/sources", { kind: kind.kind, name: v.name, ...(kind.shop ? { shop: v.shop } : {}), settings, secrets })).id) }
    catch (x) { fail((x as Error).message); work(false) } }
  return <form className="space-y-4" onSubmit={keep} autoComplete="off">
    <div className="grid gap-4 md:grid-cols-2">
      <label className="grid content-start gap-1">Name for this source<input required maxLength={100} className="box" value={v.name} onChange={(e) => set({ ...v, name: e.target.value })} /></label>
      {kind.shop && !old && <label className="grid content-start gap-1">Short name of the shop<input required className="box" pattern="[a-z0-9][a-z0-9\-]{1,40}" title="Small letters, digits and -" placeholder="main-shop" value={v.shop} onChange={(e) => set({ ...v, shop: e.target.value })} /><span className="text-xs text-soft">Order and product numbers belong to this name. Use the same name for two sources of the same shop. It can&apos;t be changed later.</span></label>}
      {kind.settings.map((s) => { const secret = s.type === "secret", group = secret ? "secrets" : "settings", value = v[group][s.name] ?? "", put = (x: string) => set({ ...v, [group]: { ...v[group], [s.name]: x } }), kept = secret && old?.secretsSet.includes(s.name), props = { className: "box", value, required: Boolean(s.needed && !kept), onChange: (e: { target: { value: string } }) => put(e.target.value) }
        return <label key={s.name} className="grid content-start gap-1">{s.label}{!s.needed && <span className="sr-only">, may stay empty</span>}{s.type === "choice" ? <select {...props}>{!s.needed && <option value="">–</option>}{s.choices?.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select> : s.type === "long text" || secret && /json|file/i.test(s.label) ? <textarea {...props} rows={4} className="box h-auto py-2 font-mono text-xs" spellCheck={false} placeholder={kept ? "Kept. Fill in only to replace it." : ""} /> : <input {...props} type={secret ? "password" : s.type === "number" ? "number" : s.type === "address" ? "url" : "text"} autoComplete={secret ? "new-password" : "off"} placeholder={kept ? "Kept. Fill in only to replace it." : ""} />}{s.help && <span className="text-xs text-soft">{s.help}</span>}</label> })}
    </div>
    {fault && <Note tone="bad">{fault}</Note>}<div className="flex gap-2"><button className="btn btn-main" disabled={busy}>Save</button><button type="button" className="btn" onClick={cancel}>Cancel</button></div>
  </form>
}
