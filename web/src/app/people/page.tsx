"use client"
import { type FormEvent, useState } from "react"
import { send, useGet } from "@/lib/api"
import { ago, time } from "@/lib/words"
import { Card, Empty, Head, Mark, Note, Ready } from "@/parts/basic"
import { useMe } from "@/parts/shell"

type Role = { id: string; name: string; rights: string[] }
type P = { id: string; name: string; email: string | null; role: string; also: string[]; without: string[]; active: boolean; seen_at: string | null }
type All = { people: P[]; roles: Role[]; rights: { id: string; words: string }[] }
const NEW: P = { id: "", name: "", email: null, role: "viewer", also: [], without: [], active: true, seen_at: null }
export default function People() {
  const got = useGet<All>("/people"), log = useGet<{ id: number; at: string; name: string; action: string; about: Record<string, unknown> }[]>("/people/actions"), me = useMe(), [who, set] = useState<P | null>(null)
  return <><Head title="People and rights" about="Somebody new signs in once, gets a number on the screen and sends it to you. Until you give them a role they see nothing." right={<button className="btn btn-main" onClick={() => set(NEW)}>Add a person</button>} />
    <Ready of={got} tall>{(d) => <div className="space-y-4">
      {who && <Edit key={who.id} who={who} all={d} done={(changed) => { set(null); if (changed) { got.again(); log.again() } }} />}
      <Card title="People"><div className="overflow-x-auto"><table className="w-full"><thead><tr className="text-left text-xs text-soft"><th className="py-1 font-medium">Name</th><th className="py-1 font-medium">Role</th><th className="py-1 font-medium">Last here</th><th /></tr></thead><tbody>{d.people.map((p) => <tr key={p.id} className="border-t border-line"><td className="py-2">{p.name}{p.email && <span className="block text-xs text-soft">{p.email}</span>}</td><td className="py-2">{d.roles.find((r) => r.id === p.role)?.name ?? p.role}{p.also.length + p.without.length > 0 && <span className="text-soft"> with changes</span>} {!p.active && <Mark tone="bad">Switched off</Mark>}</td><td className="py-2 text-soft">{ago(p.seen_at)}</td><td className="py-2 text-right">{p.id === me.id ? <span className="text-xs text-soft">You</span> : <button className="link" onClick={() => set(p)}>Change</button>}</td></tr>)}</tbody></table></div></Card>
      <Card title="What each role may see"><div className="overflow-x-auto"><table className="text-xs"><thead><tr><th className="sticky left-0 bg-card" />{d.roles.map((r) => <th key={r.id} className="px-2 py-1 align-bottom font-medium">{r.name}</th>)}</tr></thead><tbody>{d.rights.map((x) => <tr key={x.id} className="border-t border-line"><th className="sticky left-0 min-w-52 bg-card py-1 pr-3 text-left font-normal">{x.words}</th>{d.roles.map((r) => <td key={r.id} className="px-2 py-1 text-center">{r.rights.includes(x.id) ? <span className="text-good">Yes</span> : <span className="text-soft">–</span>}</td>)}</tr>)}</tbody></table></div></Card>
      <Card title="Log" about="Changes of rights and sources, stored files and downloads."><Ready of={log}>{(rows) => rows.length ? <ul className="max-h-96 divide-y divide-line overflow-auto">{rows.map((a) => <li key={a.id} className="py-1.5"><span className="text-soft">{time(a.at)}</span> {a.name}: {a.action} <span className="text-xs break-words text-soft">{Object.entries(a.about).filter(([k, v]) => k !== "was" && v !== null && !(Array.isArray(v) && !v.length)).map(([k, v]) => `${k} ${typeof v === "object" ? JSON.stringify(v) : v}`).join(", ")}</span></li>)}</ul> : <Empty>Nothing yet.</Empty>}</Ready></Card>
    </div>}</Ready></>
}
function Edit({ who, all, done }: { who: P; all: All; done(changed: boolean): void }) {
  const [p, set] = useState(who), [fault, fail] = useState(""), [busy, work] = useState(false), role = all.roles.find((r) => r.id === p.role), has = (r: string) => (role?.rights.includes(r) ? !p.without.includes(r) : p.also.includes(r))
  const flip = (r: string) => { const k = role?.rights.includes(r) ? "without" : "also"; set({ ...p, [k]: p[k].includes(r) ? p[k].filter((x) => x !== r) : [...p[k], r] }) }
  const keep = async (e: FormEvent) => { e.preventDefault(); work(true); try { await send(`/people/${p.id.trim()}`, { name: p.name, role: p.role, also: p.also, without: p.without, active: p.active }, "PUT"); done(true) } catch (x) { fail((x as Error).message); work(false) } }
  return <Card title={who.id ? `Change ${who.name}` : "Add a person"}><form className="space-y-4" onSubmit={keep}>
    <div className="grid gap-3 md:grid-cols-3">{!who.id && <label className="grid gap-1">Their number<input required className="box" placeholder="From their screen after signing in" value={p.id} onChange={(e) => set({ ...p, id: e.target.value })} pattern="\s*[0-9a-fA-F\-]{36}\s*" title="36 characters, as on their screen" /></label>}<label className="grid gap-1">Name<input required className="box" maxLength={200} value={p.name} onChange={(e) => set({ ...p, name: e.target.value })} /></label><label className="grid gap-1">Role<select className="box" value={p.role} onChange={(e) => set({ ...p, role: e.target.value, also: [], without: [] })}>{all.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label></div>
    <fieldset><legend className="mb-1 font-medium">What this person may do</legend><div className="grid gap-x-6 gap-y-1 md:grid-cols-2">{all.rights.map((r) => <label key={r.id} className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={has(r.id)} onChange={() => flip(r.id)} />{r.words}</label>)}</div></fieldset>
    {who.id && <label className="flex items-center gap-2"><input type="checkbox" checked={p.active} onChange={() => set({ ...p, active: !p.active })} />May sign in</label>}
    {fault && <Note tone="bad">{fault}</Note>}<div className="flex gap-2"><button className="btn btn-main" disabled={busy}>Save</button><button type="button" className="btn" onClick={() => done(false)}>Cancel</button></div></form></Card>
}
