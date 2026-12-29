"use client"
import { ArrowDown, ArrowDownToLine, ArrowLeft, ArrowUp, ArrowUpToLine, Columns3, Copy, CopyPlus, Download, Eraser, FileInput, Filter as FilterIcon, FolderInput, Group, History, ListOrdered, LockKeyhole, Merge, MoveVertical, Pencil, Plus, Redo2, Rows3, Search, SortAsc, Trash2, Undo2, X } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { type ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { send, useGet } from "@/lib/api"
import { type Filter, items, joined, needsValue, nudge, shown, sortRows, toPlace } from "@/lib/arrange"
import { type Saving, useList } from "@/lib/keep"
import type { Cell, Sheet } from "@/lib/sheet"
import { count, time } from "@/lib/words"
import { cx, Mark, Note } from "../basic"
import { useMay, useMe } from "../shell"
import { Bring, From, type Lists } from "./bring"
import { Ask, AskName, Dialog } from "./dialog"
import { Grid } from "./grid"
import { ExportBox, FilterBar, GroupBox, nameColumn, PlaceBox, ReplaceBox, RowBox, SendBox, SetBox, SortBox, TwiceBox, VersionsBox } from "./tools"

/** From how many rows on a deletion is asked about first. */
const LARGE = 50
export function Editor({ id }: { id: number }) {
  const me = useMe(), list = useList(id, me.id)
  if (list.fault) return <div className="space-y-3"><Back /><Note tone="bad">{list.fault.message} {list.fault.status !== 404 && <button className="link" onClick={() => void list.load()}>Try again</button>}</Note></div>
  if (!list.sheet) return <p role="status" className="py-20 text-center text-soft">Opening the list</p>
  return <Desk key={id} id={id} list={list} sheet={list.sheet} />
}
const Back = () => <Link href="/workbench" className="inline-flex items-center gap-1 text-soft hover:text-ink"><ArrowLeft aria-hidden className="size-4" />All lists</Link>
const Tool = ({ name, icon: Icon, onClick, disabled, on, short }: { name: string; icon: typeof Plus; onClick(): void; disabled?: boolean; on?: boolean; short?: boolean }) => <button className={cx("inline-flex h-8 items-center gap-1.5 rounded-md px-1.5 text-sm whitespace-nowrap hover:bg-quiet", on && "bg-quiet font-medium text-accent")} title={name} aria-label={name} aria-pressed={on} disabled={disabled} onClick={onClick}><Icon aria-hidden className="size-4" />{!short && <span className="max-sm:sr-only">{name}</span>}</button>
const Line = () => <span aria-hidden className="mx-0.5 h-5 w-px bg-line" />

type Box = "bring" | "sort" | "group" | "twice" | "replace" | "export" | "versions" | "set" | "place" | "copy" | "move" | "name" | "sources" | "delete" | "column"
function Desk({ id, list, sheet }: { id: number; list: ReturnType<typeof useList>; sheet: Sheet }) {
  useSyncExternalStore(sheet.hear, sheet.now, sheet.now)
  const router = useRouter(), may = useMay("download"), lists = useGet<Lists>("/workbench/lists"), [box, open] = useState<Box | null>(null), [about, setAbout] = useState<string | undefined>(), [row, openRow] = useState<number | null>(null), [find, setFind] = useState(""), [filters, setFilters] = useState<Filter[]>([]), [filtering, setFiltering] = useState(false), [chosenRaw, choose] = useState<ReadonlySet<number>>(new Set()), [closed, setClosed] = useState<ReadonlySet<string>>(new Set()), [tall, setTall] = useState(false), [said, setSaid] = useState<ReactNode>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const say = (words: ReactNode) => { clearTimeout(timer.current); setSaid(words); timer.current = setTimeout(() => setSaid(null), 8000) }
  const rows = useMemo(() => shown(sheet, find, filters), [sheet, sheet.turn, find, filters]), all = useMemo(() => items(sheet, rows, closed), [sheet, sheet.turn, rows, closed]) // eslint-disable-line
  // A tick on a row that was deleted, or that a filter hides, would be a trap.
  const chosen = useMemo(() => { const there = new Set(rows); return chosenRaw.size && [...chosenRaw].some((r) => !there.has(r)) ? new Set([...chosenRaw].filter((r) => there.has(r))) : chosenRaw }, [chosenRaw, rows])
  const show = (b: Box, a?: string) => { setAbout(a); open(b) }, close = () => { open(null); setAbout(undefined) }, tool = { sheet, rows, chosen, close, say }, picked = () => sheet.order.filter((r) => chosen.has(r))
  const away = () => { const n = chosen.size; sheet.remove(chosen, n === 1 ? "Delete a row" : `Delete ${count(n)} rows`); choose(new Set()); say(<>{n === 1 ? "Row" : `${count(n)} rows`} deleted from this list only. <button className="link" onClick={() => { sheet.undo(); setSaid(null) }}>Undo</button></>) }, bin = () => (chosen.size >= LARGE || chosen.size === sheet.order.length ? show("delete") : away())
  /** One place up or down among the rows that are shown. */
  const step = (by: -1 | 1) => nudge(sheet, rows, chosen, by)
  const addRow = (at: number) => { const near = sheet.order[Math.min(at, sheet.order.length - 1)]; const [n] = sheet.insert(at, [{ source: null, cells: near === undefined ? {} : Object.fromEntries(sheet.groups.map((g) => [g, sheet.value(near, g)]).filter(([, v]) => v !== null)) as Record<string, Cell> }], "Add a row"); if (find || filters.length) { setFind(""); setFilters([]) } openRow(n!) }
  const addColumn = (at: number, name = "New column") => { const c = sheet.newColumn(name), next = [...sheet.columns]; next.splice(at, 0, c); sheet.shape(next, "Add a column"); show("column", c.id) }
  useEffect(() => { document.title = `${list.name} · Data Workbench` }, [list.name])

  const menu = (cid: string, shut: () => void) => {
    const i = sheet.columns.findIndex((c) => c.id === cid), c = sheet.columns[i]!, Do = ({ children, go, off }: { children: ReactNode; go(): void; off?: boolean }) => <button role="menuitem" disabled={off} className="block w-full rounded px-2 py-1.5 text-left hover:bg-quiet" onClick={() => { shut(); go() }}>{children}</button>
    const shift = (by: number) => { const n = [...sheet.columns]; n.splice(i, 1); n.splice(i + by, 0, c); sheet.shape(n, "Move a column") }
    return <><Do go={() => show("column", cid)}>Rename</Do><Do go={() => { sheet.rearrange(sortRows(sheet, rows, [{ column: cid, down: false }]), "Sort"); say(`Sorted by ${c.name}`) }}>Sort A to Z, smallest first</Do><Do go={() => { sheet.rearrange(sortRows(sheet, rows, [{ column: cid, down: true }]), "Sort"); say(`Sorted by ${c.name}`) }}>Sort Z to A, largest first</Do><Do go={() => { setFiltering(true); setFilters([...filters, { column: cid, how: "has", value: "" }]) }}>Filter</Do><Do go={() => show("group", cid)}>Group by this</Do><Do go={() => show("replace", cid)}>Replace and clean up</Do><hr className="my-1 border-line" /><Do off={!i} go={() => shift(-1)}>Move left</Do><Do off={i === sheet.columns.length - 1} go={() => shift(1)}>Move right</Do><Do go={() => addColumn(i)}>Add a column before</Do><Do go={() => addColumn(i + 1)}>Add a column after</Do><Do go={() => { const n = sheet.newColumn(`${c.name}, copy`, c.number); sheet.shape([...sheet.columns.slice(0, i + 1), n, ...sheet.columns.slice(i + 1)], "Copy a column", { edits: sheet.order.map((r): [number, string, Cell] => [r, n.id, sheet.value(r, cid)]) }) }}>Copy this column</Do><hr className="my-1 border-line" /><Do go={() => { sheet.shape(sheet.columns.filter((x) => x.id !== cid), "Delete a column"); say(<>Column {c.name} deleted from this list only. <button className="link" onClick={() => { sheet.undo(); setSaid(null) }}>Undo</button></>) }}><span className="text-bad">Delete the column</span></Do></>
  }
  const done = (b: { id: number; name: string; added: number; lists?: number }) => { close(); if (b.id === id) { choose(new Set()); void list.load().then(() => say(`${count(b.added)} rows added at the end`)) } else if ((b.lists ?? 1) > 1) router.push("/workbench"); else router.push(`/workbench/${b.id}`) }
  const tabs = lists.data?.lists.filter((l) => !l.deleted_at) ?? [], near = [...tabs.filter((l) => l.id === id), ...tabs.filter((l) => l.id !== id)].slice(0, 6), column = about ? sheet.column(about) : undefined, n = chosen.size
  return <div className="flex h-[calc(100dvh-2rem)] min-h-[30rem] flex-col gap-3 max-lg:h-[calc(100dvh-5.5rem)] lg:h-[calc(100dvh-3rem)]">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><Back /><h1 className="flex min-w-0 items-center gap-1 text-xl font-semibold"><span className="truncate">{list.name}</span><button className="p-1 text-soft hover:text-ink" aria-label="Rename the list" onClick={() => show("name")}><Pencil className="size-4" /></button></h1><SaveState saving={list.saving} />
      <p className="flex items-center gap-1.5 rounded-md bg-good-soft px-2 py-1 text-xs"><LockKeyhole aria-hidden className="size-3.5 text-good" />A working copy. Nothing you do here changes the original data. <button className="link" onClick={() => show("sources")}>Where it came from</button></p>
      <span className="ml-auto flex gap-2"><button className="btn" onClick={() => show("versions")}><History aria-hidden className="size-4" />Versions</button>{may && <button className="btn btn-main" disabled={!sheet.columns.length} onClick={() => show("export")}><Download aria-hidden className="size-4" />Export</button>}</span></div>
    <Trouble list={list} />
    {near.length > 1 && <nav aria-label="Lists" className="-mb-3 flex gap-1 overflow-x-auto">{near.map((l) => <Link key={l.id} href={`/workbench/${l.id}`} aria-current={l.id === id ? "page" : undefined} className={cx("max-w-52 truncate rounded-t-md border border-b-0 px-3 py-1.5 whitespace-nowrap", l.id === id ? "border-line bg-card font-medium" : "border-transparent text-soft hover:bg-quiet")}>{l.id === id ? list.name : l.name}</Link>)}{tabs.length > near.length && <Link href="/workbench" className="px-3 py-1.5 whitespace-nowrap text-soft hover:text-ink">{tabs.length - near.length} more</Link>}</nav>}
    <div className="card flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-0.5 border-b border-line px-2 py-1.5">
        <label className="relative mr-1 w-full sm:w-48"><span className="sr-only">Search this list</span><Search aria-hidden className="absolute top-2 left-2 size-4 text-soft" /><input type="search" className="box h-8 w-full pl-8" placeholder="Search this list" value={find} onChange={(e) => setFind(e.target.value)} /></label>
        <Tool short name={sheet.undoes ? `Undo: ${sheet.undoes}` : "Undo"} icon={Undo2} disabled={!sheet.undoes} onClick={() => sheet.undo()} /><Tool short name={sheet.redoes ? `Do again: ${sheet.redoes}` : "Do again"} icon={Redo2} disabled={!sheet.redoes} onClick={() => sheet.redo()} /><Line />
        <Tool name="Bring data in" icon={FileInput} onClick={() => show("bring")} /><Tool name="Add row" icon={Plus} disabled={!sheet.columns.length} onClick={() => addRow(sheet.order.length)} /><Tool name="Add column" icon={Columns3} onClick={() => addColumn(sheet.columns.length)} /><Line />
        <Tool name="Sort" icon={SortAsc} disabled={!sheet.order.length} onClick={() => show("sort")} /><Tool name={filters.length ? `Filter (${filters.length})` : "Filter"} icon={FilterIcon} on={filtering || filters.some((f) => f.value || !needsValue(f.how))} disabled={!sheet.order.length} onClick={() => { if (!filtering && !filters.length) setFilters([{ column: nameColumn(sheet), how: "has", value: "" }]); setFiltering(!filtering) }} /><Tool name="Group" icon={Group} on={sheet.groups.length > 0} disabled={!sheet.order.length} onClick={() => show("group")} /><Tool name="Duplicates" icon={Copy} disabled={!sheet.order.length} onClick={() => show("twice")} /><Tool name="Replace" icon={Eraser} disabled={!sheet.order.length} onClick={() => show("replace")} /><Line />
        <Tool short name={tall ? "Low rows" : "High rows, for long texts"} icon={Rows3} on={tall} onClick={() => setTall(!tall)} />
        {sheet.groups.length > 0 && <button className="link px-2 text-xs" onClick={() => setClosed(closed.size ? new Set() : new Set(items(sheet, rows, new Set()).flatMap((x) => ("heading" in x && x.level === 0 ? [x.key] : []))))}>{closed.size ? "Open all groups" : "Close all groups"}</button>}
        <p role="status" className="ml-auto px-2 text-xs text-soft">{rows.length < sheet.order.length ? `${count(rows.length)} of ${count(sheet.order.length)} rows shown` : `${count(rows.length)} rows`}, {sheet.columns.length} columns</p></div>
      {filtering && <FilterBar sheet={sheet} filters={filters} set={setFilters} />}
      {n > 0 && <div role="toolbar" aria-label="With the chosen rows" className="flex flex-wrap items-center gap-0.5 border-b border-line bg-accent/12 px-2 py-1"><b className="mr-1 px-1 font-medium">{count(n)} chosen</b>
        <Tool name="Delete" icon={Trash2} onClick={bin} /><Tool name="Move to a list" icon={FolderInput} onClick={() => show("move")} /><Tool name="Copy to a list" icon={CopyPlus} onClick={() => show("copy")} /><Tool name="Set a value" icon={Pencil} onClick={() => show("set")} />{n > 1 && n <= 200 && <Tool name="Join into one" icon={Merge} onClick={() => { const mine = picked(); sheet.join(mine, joined(sheet, mine)); choose(new Set([mine[0]!])); say("Joined. What differed stands under each other.") }} />}<Tool name="Double" icon={ListOrdered} onClick={() => { const mine = picked(), at = sheet.order.indexOf(mine.at(-1)!) + 1; choose(new Set(sheet.insert(at, mine.map((r) => sheet.copyOf(r)), "Double rows"))) }} /><Line />
        <Tool short name="Up" icon={ArrowUp} onClick={() => step(-1)} /><Tool short name="Down" icon={ArrowDown} onClick={() => step(1)} /><Tool short name="To the top" icon={ArrowUpToLine} onClick={() => toPlace(sheet, chosen, 0, "Move to the top")} /><Tool short name="To the end" icon={ArrowDownToLine} onClick={() => toPlace(sheet, chosen, Infinity, "Move to the end")} /><Tool name="To a place" icon={MoveVertical} onClick={() => show("place")} /><Line />
        <button className="link px-2" onClick={() => addRow(sheet.order.indexOf(picked()[0]!))}>Add a row above</button><button className="link px-2" onClick={() => addRow(sheet.order.indexOf(picked().at(-1)!) + 1)}>below</button><button className="ml-auto p-1.5 text-soft hover:text-ink" aria-label="Choose none" onClick={() => choose(new Set())}><X className="size-4" /></button></div>}
      <div className="relative min-h-0 flex-1">
        {!sheet.columns.length ? <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center"><p>This list is empty.</p><div className="flex gap-2"><button className="btn btn-main" onClick={() => show("bring")}>Bring data in</button><button className="btn" onClick={() => sheet.batch("Begin", () => { sheet.shape(["Name", "Group", "Notes"].map((x) => sheet.newColumn(x)), "Begin"); sheet.insert(0, Array.from({ length: 10 }, () => ({ source: null, cells: {} }))) })}>Start typing</button></div></div>
          : <Grid sheet={sheet} rows={rows} items={all} tall={tall} chosen={{ rows: chosen, set: choose }} toggle={(k) => { const x = new Set(closed); if (x.has(k)) x.delete(k); else x.add(k); setClosed(x) }} open={openRow} menu={menu} say={say} bin={bin} />}
        {sheet.columns.length > 0 && !rows.length && <p className="pointer-events-none absolute inset-x-0 top-16 text-center text-soft">{sheet.order.length ? "No row fits the search and filters." : "There are no rows yet."}</p>}
        {said && <div role="status" className="absolute bottom-4 left-1/2 z-30 flex -translate-x-1/2 items-center gap-3 rounded-md border border-line bg-card px-4 py-2 shadow-lg"><span>{said}</span><button aria-label="Close" className="text-soft hover:text-ink" onClick={() => setSaid(null)}><X className="size-3.5" /></button></div>}
      </div></div>
    {row !== null && sheet.rows.has(row) && <RowBox key={row} sheet={sheet} row={row} rows={rows} close={() => openRow(null)} go={openRow} />}
    {box === "bring" && <Bring here={{ id, name: list.name }} close={close} before={list.settled} done={done} />}
    {box === "sort" && <SortBox {...tool} />}{box === "group" && <GroupBox {...tool} {...(about ? { first: about } : {})} />}{box === "twice" && <TwiceBox {...tool} />}{box === "replace" && <ReplaceBox {...tool} {...(about ? { first: about } : {})} />}{box === "set" && <SetBox {...tool} />}{box === "place" && <PlaceBox {...tool} />}
    {box === "export" && <ExportBox {...tool} id={id} before={list.settled} />}{box === "versions" && <VersionsBox id={id} close={close} before={list.settled} back={async () => { choose(new Set()); await list.load() }} />}
    {(box === "copy" || box === "move") && <SendBox {...tool} id={id} move={box === "move"} before={list.settled} done={(to, moved) => { choose(new Set()); lists.again(); say(<>{count(to.added)} {to.added === 1 ? "row" : "rows"} {moved ? "moved" : "copied"} to <Link className="link" href={`/workbench/${to.id}`}>{to.name}</Link></>) }} />}
    {box === "name" && <AskName title="Rename the list" value={list.name} close={close} go={async (name) => { await send(`/workbench/lists/${id}/name`, { name }); list.setName(name); lists.again() }} />}
    {box === "column" && column && <AskName title="Name of the column" value={column.name} close={close} go={(name) => { if (name !== column.name) sheet.shape(sheet.columns.map((c) => (c.id === column.id ? { ...c, name: sheet.freeName(name, c.id) } : c)), "Rename a column") }} />}
    {box === "delete" && <Ask title={`Delete ${count(n)} rows?`} yes={`Delete ${count(n)} rows`} close={close} go={away}>{n === sheet.order.length ? "This is every row of the list. " : ""}They leave this list only. The original data stays as it is, and Undo brings them back.</Ask>}
    {box === "sources" && <Dialog title="Where the rows came from" about="Each row keeps its source. Open a row to see it, or add it as a column when you export." close={close}>{sheet.sources.length ? <ul className="divide-y divide-line">{sheet.sources.map((s) => <li key={s.id} className="flex items-start gap-3 py-2"><From kind={s.kind} /><span className="min-w-0 flex-1"><b className="font-medium">{s.name}</b>{s.about && <span className="block text-soft">{s.about}</span>}<span className="block text-xs text-soft">{time(s.at)}, {count(s.rows)} rows brought in, {count(sheet.order.filter((r) => sheet.rows.get(r)?.source === s.id).length)} here now</span></span></li>)}</ul> : <p className="text-soft">Everything here was typed in.</p>}</Dialog>}
  </div>
}
const SAVING: Record<Saving, readonly ["good" | "plain" | "warn" | "bad", string]> = { saved: ["good", "Saved"], saving: ["plain", "Saving"], offline: ["warn", "Not saved yet"], out: ["warn", "Not saved yet"], elsewhere: ["bad", "Not saved"], refused: ["bad", "Not saved"] }
const SaveState = ({ saving }: { saving: Saving }) => <span role="status"><Mark tone={SAVING[saving][0]}>{SAVING[saving][1]}</Mark></span>
function Trouble({ list }: { list: ReturnType<typeof useList> }) {
  const { saving, why, lost } = list
  if (lost) return <Note tone="warn">Some of your last changes could not be saved, because this list was changed in another window meanwhile. <button className="link" onClick={list.seen}>All right</button></Note>
  if (saving === "out") return <Note tone="warn">Your sign-in has ended, as it does after a while. Your work is still here. <button className="link font-medium" onClick={() => window.open("/auth/sign-in?returnTo=/workbench/signed-in", "sign-in", "width=520,height=680")}>Sign in again</button> in a small window, and it is saved by itself.</Note>
  if (saving === "offline") return <Note tone="warn">{why} Your work is still here and is sent again every few seconds.</Note>
  if (saving === "elsewhere" || saving === "refused") return <Note tone="bad">{why} <button className="link font-medium" onClick={() => void list.load()}>Load the list again</button></Note>
  return null
}
