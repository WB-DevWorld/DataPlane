"use client"
import { type ColumnDef, columnVisibilityFeature, tableFeatures, useTable } from "@tanstack/react-table"
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Columns3, Download, Search, TableProperties } from "lucide-react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { type ReactNode, useEffect, useMemo, useState } from "react"
import { type Answer, useGet } from "@/lib/api"
import { changed, lookOf } from "@/lib/look"
import { count } from "@/lib/words"
import { cx, Empty, Ready } from "./basic"
import { useMe } from "./shell"

export type Row = Record<string, any>
/** `sort`: the server's word for sorting by it, highest first; `up`: the word for lowest first. `needs`: the person needs it, or all of them, else the column isn't there. */
export type Column = { id: string; name: string; cell(row: Row, currency: string): ReactNode; sort?: string; up?: string; number?: boolean; needs?: string | readonly string[]; hidden?: boolean }
type Listed = { whole: number; rows: Row[] } & Record<string, any>
const features = tableFeatures({ columnVisibilityFeature }), NOTHING: Row[] = [], SIZE = 50

/** A table whose rows the server searches, sorts and cuts into pages. What stands in the address: q, sort, page. */
export function Table({ name, columns, sorted, find = "Search", extra = {}, above, keep = name, empty = "Nothing fits these filters." }: { name: string; columns: Column[]; /** The order when the person chose none. */ sorted?: string; find?: string | null; extra?: Record<string, string | undefined>; above?: (data: Listed, currency: string) => ReactNode; /** Under which name this browser remembers the chosen columns. */ keep?: string; empty?: string }) {
  const params = useSearchParams(), router = useRouter(), path = usePathname(), me = useMe(), page = Math.max(1, Number(params.get("page")) || 1), sort = params.get("sort") ?? sorted
  const asked = lookOf(params, path); for (const [k, v] of Object.entries({ q: params.get("q"), sort: params.get("sort"), ...extra })) if (v) asked.set(k, v)
  const got = useGet<Answer<Listed>>(`/tables/${name}?${changed(asked, { page, size: SIZE })}`), go = (change: Record<string, string | number | null>) => router.replace(`${path}?${changed(params, change)}`, { scroll: false })
  const shown = useMemo(() => columns.filter((c) => [c.needs ?? []].flat().every((r) => me.rights.includes(r))), [columns, me])
  const defs = useMemo(() => shown.map((c): ColumnDef<typeof features, Row> => ({ id: c.id, header: c.name })), [shown]), currency = got.data?.look.currency ?? "GHS"
  const [columnVisibility, setVisible] = useState<Record<string, boolean>>(() => Object.fromEntries(shown.map((c) => [c.id, !c.hidden]))), [choosing, choose] = useState(false)
  useEffect(() => { try { const kept = localStorage.getItem(`columns.${keep}`); if (kept) setVisible((v) => ({ ...v, ...JSON.parse(kept) })) } catch { /* a full or closed store changes nothing */ } }, [keep])
  const table = useTable({ features, columns: defs, data: got.data?.data.rows ?? NOTHING, state: { columnVisibility }, getRowId: (r, i) => String(r.id ?? i) })
  const toggle = (id: string) => setVisible((v) => { const next = { ...v, [id]: !v[id] }; try { localStorage.setItem(`columns.${keep}`, JSON.stringify(next)) } catch { /* as above */ } return next })
  const by = new Map(shown.map((c) => [c.id, c])), whole = got.data?.data.whole ?? 0, pages = Math.ceil(whole / SIZE)
  return <div className="card min-w-0" aria-busy={got.busy}>
    <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
      {find && <Find words={find} value={params.get("q") ?? ""} go={(q) => go({ q })} />}
      <p className="mr-auto text-soft" role="status">{got.data ? `${count(whole)} ${whole === 1 ? "row" : "rows"}` : ""}</p>
      <div className="relative"><button className="btn" aria-expanded={choosing} onClick={() => choose(!choosing)}><Columns3 aria-hidden className="size-4" /><span className="max-sm:sr-only">Columns</span></button>
        {choosing && <div className="absolute right-0 z-20 mt-1 max-h-80 w-56 overflow-auto rounded-md border border-line bg-card p-2 shadow-lg" onKeyDown={(e) => e.key === "Escape" && choose(false)}>{shown.map((c) => <label key={c.id} className="flex items-center gap-2 rounded px-2 py-1 hover:bg-quiet"><input type="checkbox" checked={columnVisibility[c.id] !== false} onChange={() => toggle(c.id)} />{c.name}</label>)}</div>}</div>
      {me.rights.includes("workbench.use") && <Link className="btn" title="Copy these rows into the Data Workbench, to clean, sort and change them there" href={`/workbench?bring=${name}&${changed(asked, {})}`}><TableProperties aria-hidden className="size-4" /><span className="max-sm:sr-only">To the Workbench</span></Link>}
      {me.rights.includes("download") && (["csv", "xlsx"] as const).map((as) => <a key={as} className="btn" href={`/api/download/${name}?${changed(asked, { as })}`} download><Download aria-hidden className="size-4" />{as === "csv" ? "CSV" : "Excel"}</a>)}
    </div>
    {got.data && above?.(got.data.data, currency)}
    <div className={cx("overflow-x-auto transition-opacity", got.busy && got.data && "opacity-60")}><div className={got.data ? "" : "p-4"}><Ready of={got} tall>{() => !whole ? <Empty>{empty}</Empty> : <table className="w-full border-collapse">
      <thead><tr className="border-b border-line text-left text-xs text-soft">{table.getHeaderGroups()[0]!.headers.map((h, i) => { const c = by.get(h.column.id)!, down = sort === c.sort, up = Boolean(c.up) && sort === c.up, on = Boolean(c.sort) && down || up, Sign = up ? ArrowUp : ArrowDown
        return <th key={h.id} aria-sort={on ? (up ? "ascending" : "descending") : undefined} className={cx("px-3 py-2 font-medium whitespace-nowrap", c.number && "text-right", !i && "sticky left-0 z-10 bg-card")}>{c.sort ? <button className={cx("inline-flex items-center gap-1 hover:text-ink", on && "text-ink")} onClick={() => go({ sort: down && c.up ? c.up : c.sort! })}>{c.name}{on && <Sign aria-hidden className="size-3" />}</button> : c.name}</th> })}</tr></thead>
      <tbody>{table.getRowModel().rows.map((r) => <tr key={r.id} className="group border-b border-line last:border-0 hover:bg-quiet">{r.getVisibleCells().map((cell, i) => { const c = by.get(cell.column.id)!; return <td key={cell.id} className={cx("px-3 py-2 align-top", c.number && "text-right whitespace-nowrap tabular-nums", !i && "sticky left-0 max-w-80 min-w-44 bg-card group-hover:bg-quiet")}>{c.cell(r.original, currency)}</td> })}</tr>)}</tbody></table>}</Ready></div></div>
    {pages > 1 && <nav aria-label="Pages" className="flex items-center justify-end gap-2 border-t border-line p-3"><span className="mr-2 text-soft">Page {page} of {count(pages)}</span><button className="btn" disabled={page <= 1} aria-label="Page before" onClick={() => go({ page: page - 1 })}><ChevronLeft className="size-4" /></button><button className="btn" disabled={page >= pages} aria-label="Next page" onClick={() => go({ page: page + 1 })}><ChevronRight className="size-4" /></button></nav>}
  </div>
}
function Find({ words, value, go }: { words: string; value: string; go(q: string): void }) {
  const [text, set] = useState(value)
  useEffect(() => set(value), [value])
  // Waits until the person stops typing.
  useEffect(() => { if (text === value) return; const t = setTimeout(() => go(text.trim()), 400); return () => clearTimeout(t) }, [text]) // eslint-disable-line
  return <label className="relative w-full sm:w-72"><span className="sr-only">{words}</span><Search aria-hidden className="absolute top-2.5 left-2.5 size-4 text-soft" /><input type="search" className="box w-full pl-8" placeholder={words} value={text} onChange={(e) => set(e.target.value)} /></label>
}
/** Ready-made choices above a table, kept in the address. */
export function Choices({ name, options, usual = "" }: { name: string; options: readonly (readonly [string, string])[]; usual?: string }) {
  const params = useSearchParams(), router = useRouter(), path = usePathname(), now = params.get(name) ?? usual
  return <div role="group" aria-label="Show" className="mb-3 flex flex-wrap gap-1.5">{options.map(([id, words]) => <button key={id} aria-pressed={now === id} onClick={() => router.replace(`${path}?${changed(params, { [name]: id === usual ? null : id, sort: null })}`, { scroll: false })} className={cx("rounded-full border px-3 py-1", now === id ? "border-accent bg-accent text-on-accent" : "border-line bg-card hover:bg-quiet")}>{words}</button>)}</div>
}
