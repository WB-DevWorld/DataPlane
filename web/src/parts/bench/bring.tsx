"use client"
import { Database, FileUp, Layers, Upload as Up } from "lucide-react"
import { type ReactNode, useEffect, useMemo, useState } from "react"
import { call, send, useGet } from "@/lib/api"
import type { Cell } from "@/lib/sheet"
import { ago, count, day } from "@/lib/words"
import { cx, Empty, Mark, Note, Ready } from "../basic"
import { Dialog, Foot, useWork } from "./dialog"

export type Listed = { id: number; name: string; rows: number; columns: number; sources: { name: string }[]; created_at: string; changed_at: string; deleted_at: string | null }
export type Lists = { lists: Listed[]; closed: number }
type Offer = { id: string; section: string; name: string; about: string | null; dated: boolean; products: boolean; columns: { id: string; name: string }[] }
type Looked = { whole: number; columns: { id: string; name: string }[]; rows: { key: string; cells: Cell[] }[]; dates: { from: string; to: string } | null; most: number }
export type Into = { list: number } | { name: string }
type Brought = { id: number; name: string; added: number; lists?: number }

/** `here`: the open list, which can take the rows too. `before`: what must happen first, such as saving. */
export type Start = { offer: string; query: Record<string, string> }
export function Bring({ here, start, close, before, done }: { here?: { id: number; name: string } | undefined; /** What a screen of the platform showed: its data and its filters. */ start?: Start | undefined; close(): void; before?(): Promise<void>; done(b: Brought): void }) {
  const [way, go] = useState<"platform" | "file" | "list">("platform"), ways = [["platform", "From the platform", Database], ["file", "From a file", FileUp], ["list", "From another list", Layers]] as const
  const props = { here, close, done, before: before ?? (async () => {}) }
  return <Dialog wide title="Bring data in" about="This makes a copy. The original stays as it is, whatever you do with the copy." close={close}>
    <div role="tablist" className="flex flex-wrap gap-1.5">{ways.map(([id, name, Icon]) => <button key={id} role="tab" aria-selected={way === id} onClick={() => go(id)} className={cx("btn", way === id && "border-accent text-accent")}><Icon aria-hidden className="size-4" />{name}</button>)}</div>
    {way === "platform" ? <Platform {...props} start={start} /> : way === "file" ? <File {...props} /> : <Other {...props} />}
  </Dialog>
}
type Way = { here?: { id: number; name: string } | undefined; close(): void; before(): Promise<void>; done(b: Brought): void }
/** Into the open list, or a new one. */
export function Where({ here, into, set, usual }: { here?: { id: number; name: string } | undefined; into: Into; set(i: Into): void; usual: string }) {
  const fresh = "name" in into
  return <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2"><legend className="mb-1 font-medium">Put it where?</legend>
    {here && <label className="flex items-center gap-2"><input type="radio" name="into" checked={!fresh} onChange={() => set({ list: here.id })} />At the end of “{here.name}”</label>}
    <span className="flex items-center gap-2"><label className="flex items-center gap-2">{here && <input type="radio" name="into" checked={fresh} onChange={() => set({ name: usual })} />}New list</label><input className="box w-64" aria-label="Name of the new list" maxLength={120} disabled={!fresh} value={fresh ? into.name : ""} placeholder="Name of the new list" onChange={(e) => set({ name: e.target.value })} /></span></fieldset>
}
const ready = (i: Into) => ("list" in i ? i : { name: i.name.trim() || "New list" })
const text = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "boolean" ? (v ? "Yes" : "No") : String(v))
const chosenOf = (all: string[], off: ReadonlySet<string>) => all.filter((c) => !off.has(c))
function Ticks({ all, off, set }: { all: { id: string; name: string }[]; off: ReadonlySet<string>; set(off: ReadonlySet<string>): void }) {
  return <fieldset><legend className="mb-1 font-medium">Which columns? <span className="font-normal text-soft">{all.length - [...off].filter((x) => all.some((c) => c.id === x)).length} of {all.length}</span> <button type="button" className="link ml-2 text-xs font-normal" onClick={() => set(new Set())}>All</button> <button type="button" className="link ml-1 text-xs font-normal" onClick={() => set(new Set(all.map((c) => c.id)))}>None</button></legend>
    <div className="flex flex-wrap gap-1.5">{all.map((c) => <label key={c.id} className={cx("flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs", off.has(c.id) ? "border-line text-soft" : "border-accent")}><input type="checkbox" checked={!off.has(c.id)} onChange={() => { const n = new Set(off); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); set(n) }} />{c.name}</label>)}</div></fieldset>
}
const Small = ({ children }: { children: ReactNode }) => <div className="max-h-72 overflow-auto rounded-md border border-line"><table className="w-full border-collapse text-xs">{children}</table></div>

const OWN = ["q", "category", "brand", "last", "from", "to", "page", "size", "compare"]
function Platform({ here, before, done, start }: Way & { start?: Start | undefined }) {
  const [carried, carry] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(start?.query ?? {}).filter(([k]) => !OWN.includes(k)))), was = start?.query ?? {}
  const offers = useGet<Offer[]>("/workbench/offers"), names = useGet<{ data: { categories: { name: string }[]; brands: { name: string }[] } }>("/filters?last=all"), [id, choose] = useState(start?.offer ?? "products"), [off, setOff] = useState<ReadonlySet<string>>(new Set()), [q, setQ] = useState(was.q ?? ""), [category, setCategory] = useState(was.category ?? ""), [brand, setBrand] = useState(was.brand ?? ""), [last, setLast] = useState(was.last ?? (was.from || was.to ? "own" : "90")), [from, setFrom] = useState(was.from ?? ""), [to, setTo] = useState(was.to ?? ""), [page, turn] = useState(1)
  const offer = offers.data?.find((o) => o.id === id) ?? offers.data?.[0], [into, setInto] = useState<Into>(here ? { list: here.id } : { name: "Products" }), [only, tick] = useState<ReadonlySet<string>>(new Set()), [got, set] = useState<Looked | null>(null), look = useWork(), work = useWork()
  const columns = useMemo(() => (offer ? chosenOf(offer.columns.map((c) => c.id), off) : []), [offer, off])
  const query = useMemo(() => Object.fromEntries(Object.entries({ ...carried, q: q.trim(), ...(offer?.products ? { category, brand } : {}), ...(offer?.dated ? (last === "own" ? { from, to } : { last }) : {}) }).filter(([, v]) => v)), [q, category, brand, last, from, to, offer, carried])
  const pick = (o: Offer) => { choose(o.id); carry({}); setOff(new Set()); setQ(""); tick(new Set()); turn(1); set(null); if ("name" in into) setInto({ name: o.name }) }
  useEffect(() => { tick(new Set()); turn(1) }, [query])
  useEffect(() => { if (!offer || !columns.length) return set(null); let on = true; const t = setTimeout(() => void look.go(async () => { const x = await send<Looked>(`/workbench/offers/${offer.id}/look`, { columns, query: { ...query, page: String(page) } }); if (on) set(x) }), 300); return () => { on = false; clearTimeout(t) } }, [offer, columns, query, page]) // eslint-disable-line
  const rows = only.size || (got?.whole ?? 0), pages = Math.ceil((got?.whole ?? 0) / 50)
  return <Ready of={offers}>{(all) => !offer ? <Empty>Your role sees no data that could be copied.</Empty> : <div className="grid gap-4 md:grid-cols-[13rem_1fr]">
    <nav aria-label="Kinds of data" className="max-h-[60dvh] space-y-3 overflow-auto md:border-r md:border-line md:pr-3">{[...new Set(all.map((o) => o.section))].map((s) => <div key={s}><p className="pb-1 text-xs text-soft">{s}</p>{all.filter((o) => o.section === s).map((o) => <button key={o.id} aria-current={o.id === offer.id} onClick={() => pick(o)} className={cx("block w-full rounded-md px-2 py-1.5 text-left hover:bg-quiet", o.id === offer.id && "bg-quiet font-medium")}>{o.name}</button>)}</div>)}</nav>
    <div className="min-w-0 space-y-4">
      {offer.about && <p className="text-soft">{offer.about}.</p>}
      <div className="flex flex-wrap gap-2"><input type="search" className="box w-56" placeholder="Search" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        {offer.products && names.data && <><select className="box max-w-48" aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All categories</option>{names.data.data.categories.map((c) => <option key={c.name}>{c.name}</option>)}</select><select className="box max-w-40" aria-label="Brand" value={brand} onChange={(e) => setBrand(e.target.value)}><option value="">All brands</option>{names.data.data.brands.map((c) => <option key={c.name}>{c.name}</option>)}</select></>}
        {offer.dated && <select className="box" aria-label="Dates" value={last} onChange={(e) => setLast(e.target.value)}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last 12 months</option><option value="month">This month</option><option value="year">This year</option><option value="all">All dates</option>{!["7", "30", "90", "365", "month", "year", "all", "own"].includes(last) && <option value={last}>Last {last} days</option>}<option value="own">Own dates</option></select>}
        {offer.dated && last === "own" && <><input type="date" className="box" aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)} /><input type="date" className="box" aria-label="To" value={to} onChange={(e) => setTo(e.target.value)} /></>}</div>
      {Object.keys(carried).length > 0 && <p className="text-soft">With the choices of the screen you came from: {Object.entries(carried).map(([k, v]) => `${k} ${v}`).join(", ")}. <button className="link" onClick={() => carry({})}>Without them</button></p>}
      <Ticks all={offer.columns} off={off} set={setOff} />
      {look.words}
      {!columns.length ? <Note>Choose at least one column.</Note> : got && !look.words && <div className={cx("space-y-2", look.busy && "opacity-60")}>
        <p className="flex flex-wrap items-center gap-2"><b className="font-medium">{count(got.whole)} rows</b>{got.dates && <span className="text-soft">figures of {day(got.dates.from)} to {day(got.dates.to)}</span>}<span className="ml-auto text-soft">{only.size ? <>{count(only.size)} ticked <button className="link" onClick={() => tick(new Set())}>Take all instead</button></> : "Tick rows to take only those"}</span></p>
        <Small><thead className="sticky top-0 bg-quiet"><tr><th className="w-8" />{got.columns.map((c) => <th key={c.id} className="px-2 py-1.5 text-left font-medium whitespace-nowrap">{c.name}</th>)}</tr></thead><tbody>{got.rows.map((r) => <tr key={r.key} className="border-t border-line"><td className="px-2"><input type="checkbox" aria-label={`Take ${text(r.cells[0])}`} checked={only.has(r.key)} onChange={() => { const n = new Set(only); if (n.has(r.key)) n.delete(r.key); else n.add(r.key); tick(n) }} /></td>{r.cells.map((v, i) => <td key={i} className="max-w-60 truncate px-2 py-1">{text(v)}</td>)}</tr>)}</tbody></Small>
        {pages > 1 && <p className="flex items-center justify-end gap-2 text-xs text-soft">Page {page} of {count(pages)} <button className="link" disabled={page <= 1} onClick={() => turn(page - 1)}>Before</button><button className="link" disabled={page >= pages} onClick={() => turn(page + 1)}>Next</button></p>}
        {got.whole > got.most && !only.size && <Note tone="warn">At most {count(got.most)} rows can come at a time. Choose fewer with the search, the category or the dates.</Note>}</div>}
      <Where here={here} into={into} set={setInto} usual={offer.name} />
      {work.words}<Foot><button className="btn btn-main" disabled={!got || !rows || work.busy || look.busy || !columns.length} onClick={() => work.go(async () => { await before(); done(await send<Brought>("/workbench/bring", { offer: offer.id, columns, query, into: ready(into), ...(only.size ? { only: [...only] } : {}) })) })}>{work.busy ? "Copying" : `Copy ${count(rows)} ${rows === 1 ? "row" : "rows"}`}</button></Foot>
    </div></div>}</Ready>
}

type Sheets = { id: number; name: string; sheets: { sheet: number; name: string; rows: number; heading: number; columns: number; first: Cell[][] }[] }
const letter = (i: number): string => (i < 26 ? "" : letter(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26))
function File({ here, before, done }: Way) {
  const [file, set] = useState<Sheets | null>(null), [off, leave] = useState<ReadonlySet<number>>(new Set()), [open, see] = useState(0), [heading, setHeading] = useState<Record<number, number | null>>({}), [skip, setSkip] = useState<Record<number, ReadonlySet<string>>>({}), [apart, setApart] = useState(false), [mark, setMark] = useState(false), [into, setInto] = useState<Into>(here ? { list: here.id } : { name: "" }), work = useWork()
  const take = (f: globalThis.File | undefined) => f && work.go(async () => { const s = await call<Sheets>(`/workbench/files?name=${encodeURIComponent(f.name)}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: f }); set(s); leave(new Set()); see(s.sheets[0]!.sheet); setHeading({}); setSkip({}); setMark(s.sheets.length > 1); if ("name" in into) setInto({ name: s.name.replace(/\.\w+$/, "") }) })
  if (!file) return <div className="space-y-3"><label className={cx("flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed border-line p-10 text-center focus-within:border-accent hover:bg-quiet", work.busy && "opacity-60")} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void take(e.dataTransfer.files[0]) }}><Up aria-hidden className="size-6 text-soft" /><span>{work.busy ? "Reading the file" : <><b className="font-medium text-accent">Choose a file</b> or drop it here</>}</span><span className="text-xs text-soft">Excel (.xlsx), CSV or JSON, up to 50 MB. All worksheets of an Excel file can come in at once. Pictures and colours don&apos;t come along.</span><input type="file" className="sr-only" disabled={work.busy} accept=".csv,.tsv,.txt,.xlsx,.json" onChange={(e) => { void take(e.target.files?.[0]); e.target.value = "" }} /></label>{work.words}</div>
  const many = file.sheets.length > 1, s = file.sheets.find((x) => x.sheet === open) ?? file.sheets[0]!, head = (x: typeof s) => (heading[x.sheet] === undefined ? x.heading : heading[x.sheet]!), at = head(s), columns = Array.from({ length: Math.min(200, s.columns) }, (_, i) => ({ id: String(i), name: (at === null ? "" : text(s.first[at]?.[i]).replace(/\s+/g, " ").trim().slice(0, 60)) || `Column ${letter(i)}` })), wanted = file.sheets.filter((x) => !off.has(x.sheet)), rows = wanted.reduce((n, x) => n + x.rows - (head(x) === null ? 0 : head(x)! + 1), 0)
  return <div className="space-y-4">
    <p className="flex flex-wrap items-center gap-2"><b className="font-medium">{file.name}</b> <button className="link text-xs" onClick={() => set(null)}>Take another file</button></p>
    {many && <fieldset><legend className="mb-1 font-medium">Which worksheets?</legend><div className="max-h-48 divide-y divide-line overflow-auto rounded-md border border-line">{file.sheets.map((x) => <div key={x.sheet} className={cx("flex items-center gap-2 px-3 py-1.5", x.sheet === s.sheet && "bg-quiet")}><input type="checkbox" aria-label={`Take the worksheet ${x.name}`} checked={!off.has(x.sheet)} onChange={() => { const n = new Set(off); if (n.has(x.sheet)) n.delete(x.sheet); else n.add(x.sheet); leave(n) }} /><button className="min-w-0 flex-1 truncate text-left hover:text-accent" onClick={() => see(x.sheet)}>{x.name}</button><span className="text-xs text-soft">{count(x.rows)} rows, {x.columns} columns</span></div>)}</div></fieldset>}
    <div><p className="mb-1 font-medium">{many ? `“${s.name}”: which` : "Which"} row holds the names of the columns?</p>
      <Small><tbody>{s.first.map((r, i) => <tr key={i} className={cx("border-t border-line first:border-0", at === i && "bg-accent/12 font-medium", at !== null && i < at && "opacity-40")}><td className="w-8 px-2"><input type="radio" name="heading" aria-label={`Row ${i + 1} holds the names`} checked={at === i} onChange={() => setHeading({ ...heading, [s.sheet]: i })} /></td>{r.slice(0, 40).map((v, j) => <td key={j} className="max-w-52 truncate px-2 py-1">{text(v)}</td>)}</tr>)}</tbody></Small>
      <label className="mt-2 flex items-center gap-2"><input type="radio" name="heading" checked={at === null} onChange={() => setHeading({ ...heading, [s.sheet]: null })} />None of them: call the columns A, B, C</label></div>
    <Ticks all={columns} off={skip[s.sheet] ?? new Set()} set={(o) => setSkip({ ...skip, [s.sheet]: o })} />
    {many && <div className="space-y-1.5"><label className="flex items-center gap-2"><input type="checkbox" checked={!apart} onChange={() => setApart(!apart)} disabled={"list" in into} />Put all worksheets into one list. Columns of the same name fall together.</label>{(!apart || "list" in into) && <label className="flex items-center gap-2"><input type="checkbox" checked={mark} onChange={() => setMark(!mark)} />Add a column that says which worksheet each row came from</label>}</div>}
    <Where here={here} into={into} set={setInto} usual={file.name.replace(/\.\w+$/, "")} />
    {work.words}<Foot><button className="btn btn-main" disabled={work.busy || !wanted.length || rows < 1 || wanted.some((x) => (skip[x.sheet]?.size ?? 0) >= Math.min(200, x.columns))} onClick={() => work.go(async () => { await before(); const one = !apart || "list" in into; done(await send<Brought>(`/workbench/files/${file.id}/bring`, { into: ready(into), apart: !one, mark: many && one && mark, sheets: wanted.map((x) => { const leftOut = skip[x.sheet]; return { sheet: x.sheet, heading: head(x), ...(leftOut?.size ? { columns: Array.from({ length: Math.min(200, x.columns) }, (_, i) => i).filter((i) => !leftOut.has(String(i))) } : {}) } }) })) })}>{work.busy ? "Bringing in" : `Bring in ${count(rows)} rows`}</button></Foot>
  </div>
}

function Other({ here, before, done }: Way) {
  const lists = useGet<Lists>("/workbench/lists"), [id, choose] = useState<number | null>(null), [into, setInto] = useState<Into>(here ? { list: here.id } : { name: "" }), work = useWork()
  return <Ready of={lists}>{({ lists: all }) => { const mine = all.filter((l) => !l.deleted_at && l.id !== here?.id && l.rows); return !mine.length ? <Empty>There is no other list with rows yet.</Empty> : <div className="space-y-4">
    <div className="max-h-72 divide-y divide-line overflow-auto rounded-md border border-line">{mine.map((l) => <label key={l.id} className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-quiet"><input type="radio" name="list" checked={id === l.id} onChange={() => { choose(l.id); if ("name" in into) setInto({ name: `${l.name}, copy` }) }} /><span className="min-w-0 flex-1 truncate">{l.name}</span><span className="text-xs text-soft">{count(l.rows)} rows, {ago(l.changed_at)}</span></label>)}</div>
    <Where here={here} into={into} set={setInto} usual="Copy" />{work.words}
    <Foot><button className="btn btn-main" disabled={id === null || work.busy} onClick={() => work.go(async () => { await before(); const l = await call<{ ids: number[] }>(`/workbench/lists/${id}`); done(await send<Brought>(`/workbench/lists/${id}/send`, { rows: l.ids, into: ready(into) })) })}>Copy the rows</button></Foot></div> }}</Ready>
}
export const From = ({ kind }: { kind: "platform" | "file" }) => <Mark>{kind === "file" ? "File" : "Platform"}</Mark>
