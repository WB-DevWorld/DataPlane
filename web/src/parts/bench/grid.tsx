"use client"
import { ChevronDown, ChevronRight, GripVertical, Maximize2, MoreVertical } from "lucide-react"
import { type ClipboardEvent, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { depth, drop, fromTabs, type Item, landing, toTabs, typed } from "@/lib/arrange"
import type { Cell, Sheet } from "@/lib/sheet"
import { count } from "@/lib/words"
import { cx } from "../basic"

const GUTTER = 84, HEAD = 34, USUAL = 160, SPARE = 6
type At = { i: number; c: number }
export type Chosen = { rows: ReadonlySet<number>; set(rows: ReadonlySet<number>): void }
/**
 * The spreadsheet. Only what can be seen is drawn, so a list of a hundred thousand rows moves like one of a hundred.
 * `items`: the rows that are shown, with their headings, in order.
 */
export function Grid({ sheet, rows, items, tall, chosen, toggle, open, menu, say, bin }: { sheet: Sheet; /** All that are shown, also in closed groups. */ rows: number[]; items: Item[]; tall: boolean; chosen: Chosen; toggle(key: string): void; open(row: number): void; /** What can be done with a column. */ menu(column: string, close: () => void): ReactNode; say(words: string): void; /** The Delete key with rows chosen. */ bin(): void }) {
  const box = useRef<HTMLDivElement>(null), HIGH = tall ? 76 : 32, [view, look] = useState({ top: 0, left: 0, height: 600, width: 1000 }), [at, setAt] = useState<At>({ i: -1, c: 0 }), [end, setEnd] = useState<At | null>(null), [edit, setEdit] = useState<{ text: string; whole: boolean } | null>(null), [menuOf, setMenu] = useState<string | null>(null)
  const last = useRef<number | null>(null), [dragRow, setDragRow] = useState<{ rows: ReadonlySet<number>; to: number } | null>(null), [dragColumn, setDragColumn] = useState<{ id: string; to: number } | null>(null), [sizing, setSizing] = useState<{ id: string; width: number } | null>(null), pulling = useRef(false)
  // What is typed so far. The cell itself can be scrolled out of sight and is then not drawn.
  const draft = useRef("")
  const columns = sheet.columns, widths = columns.map((c) => (sizing?.id === c.id ? sizing.width : c.width ?? USUAL)), lefts = widths.reduce<number[]>((all, w) => [...all, all.at(-1)! + w], [0]), whole = lefts.at(-1)!
  // Rows count without the headings.
  const numbers = useMemo(() => { let n = 0; return items.map((x) => ("row" in x ? ++n : 0)) }, [items])
  const places = useMemo(() => { const m = new Map<number, number>(); items.forEach((x, i) => { if ("row" in x) m.set(x.row, i) }); return m }, [items])
  useLayoutEffect(() => { const b = box.current!, see = () => look({ top: b.scrollTop, left: b.scrollLeft, height: b.clientHeight, width: b.clientWidth }); see(); b.addEventListener("scroll", see, { passive: true }); const o = new ResizeObserver(see); o.observe(b); return () => { b.removeEventListener("scroll", see); o.disconnect() } }, [])
  useEffect(() => { if (at.i >= items.length) setAt({ i: items.length - 1, c: at.c }); if (end && end.i >= items.length) setEnd(null) }, [items.length, at, end])
  const from = Math.max(0, Math.floor(view.top / HIGH) - SPARE), to = Math.min(items.length, Math.ceil((view.top + view.height) / HIGH) + SPARE)
  let c0 = 0; while (c0 < columns.length - 1 && lefts[c0 + 1]! < view.left - 200) c0++
  let c1 = c0; while (c1 < columns.length && lefts[c1]! < view.left + view.width + 200) c1++
  const rowAt = (i: number) => { const x = items[i]; return x && "row" in x ? x.row : null }, here = rowAt(at.i), column = columns[at.c]

  const show = (p: At) => {
    const b = box.current!, y = p.i * HIGH, x = lefts[p.c] ?? 0, w = widths[p.c] ?? 0, room = b.clientWidth - GUTTER
    if (y < b.scrollTop) b.scrollTop = y; else if (y + HIGH > b.scrollTop + b.clientHeight - HEAD) b.scrollTop = y + HIGH - b.clientHeight + HEAD
    if (x < b.scrollLeft) b.scrollLeft = x; else if (x + w > b.scrollLeft + room) b.scrollLeft = Math.min(x, x + w - room)
  }
  /** Steps over headings. */
  const step = (p: At, di: number, dc: number): At => { let i = p.i; if (di) { const sign = Math.sign(di); let n = Math.max(0, Math.min(items.length - 1, p.i + di)); while (n >= 0 && n < items.length && rowAt(n) === null) n += sign; if (rowAt(n) !== null) i = n } return { i, c: Math.max(0, Math.min(columns.length - 1, p.c + dc)) } }
  const go = (p: At, stretch = false) => { if (stretch) setEnd(p); else { setAt(p); setEnd(null) } show(p) }
  const range = () => { const e = end ?? at, i0 = Math.min(at.i, e.i), i1 = Math.max(at.i, e.i), k0 = Math.min(at.c, e.c), k1 = Math.max(at.c, e.c), rows: number[] = []; for (let i = Math.max(0, i0); i <= i1; i++) { const r = rowAt(i); if (r !== null) rows.push(r) } return { i0, i1, k0, k1, rows, ids: columns.slice(k0, k1 + 1).map((c) => c.id) } }
  const start = (text?: string) => { if (here !== null && column) { show(at); setEnd(null); draft.current = text ?? sheet.text(here, column.id); setEdit({ text: draft.current, whole: text === undefined }) } }
  const put = (text: string) => { if (here !== null && column && text !== sheet.text(here, column.id)) sheet.edit([[here, column.id, typed(text, column)]]); setEdit(null) }
  const commit = (text: string, di: number, dc: number) => { put(text); box.current?.focus({ preventScroll: true }); if (di || dc) go(step(at, di, dc)) }
  const empty = () => { const { rows, ids } = range(); sheet.edit(rows.flatMap((r) => ids.map((c): [number, string, Cell] => [r, c, null])), "Empty cells") }

  function key(e: KeyboardEvent) {
    if (edit || e.target !== box.current) return
    const fast = e.ctrlKey || e.metaKey, p = end && e.shiftKey ? end : at, page = Math.max(1, Math.floor(view.height / HIGH) - 2)
    if (fast && !e.altKey) {
      const k = e.key.toLowerCase()
      if (k === "z" || k === "y") { e.preventDefault(); if (k === "y" || e.shiftKey) sheet.redo(); else sheet.undo(); return }
      if (k === "a") { e.preventDefault(); chosen.set(new Set(rows)); return }
      if (k === "d") { e.preventDefault(); const { rows, ids } = range(); if (rows.length > 1) sheet.edit(rows.slice(1).flatMap((r) => ids.map((c): [number, string, Cell] => [r, c, sheet.value(rows[0]!, c)])), "Fill down"); return }
      if (k === "home") { e.preventDefault(); go(step({ i: -1, c: 0 }, 1, 0), e.shiftKey); return }
      if (k === "end") { e.preventDefault(); go(step({ i: items.length, c: columns.length - 1 }, -1, 0), e.shiftKey); return }
      if (!k.startsWith("arrow")) return
    }
    const moves: Record<string, [number, number]> = { ArrowUp: [fast ? -items.length : -1, 0], ArrowDown: [fast ? items.length : 1, 0], ArrowLeft: [0, fast ? -columns.length : -1], ArrowRight: [0, fast ? columns.length : 1], PageUp: [-page, 0], PageDown: [page, 0], Home: [0, -columns.length], End: [0, columns.length], Tab: [0, e.shiftKey ? -1 : 1], Enter: [e.shiftKey ? -1 : 1, 0] }
    // At the edge Tab leaves the table, so that nobody is caught in it.
    if (e.key === "Tab" && (at.i < 0 || (e.shiftKey ? at.c === 0 : at.c >= columns.length - 1))) return
    if (e.key === "Enter" && !e.shiftKey || e.key === "F2") { e.preventDefault(); start(); return }
    if (moves[e.key]) { e.preventDefault(); const [di, dc] = moves[e.key]!; go(step(p.i < 0 && di >= 0 ? { ...p, i: -1 } : p, p.i < 0 && !di ? 1 : di, dc), e.shiftKey && e.key.startsWith("Arrow") || e.shiftKey && /^(Page|Home|End)/.test(e.key)); return }
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); if (chosen.rows.size) bin(); else empty(); return }
    if (e.key === "Escape") { setEnd(null); if (chosen.rows.size) chosen.set(new Set()); return }
    if (e.key === " " && here !== null && (e.shiftKey || chosen.rows.size)) { e.preventDefault(); pick(at.i, false); return }
    if (e.key.length === 1 && !e.altKey) { e.preventDefault(); start(e.key) }
  }
  const taken = (e: ClipboardEvent) => { if (edit || !e.clipboardData) return null; const { rows, ids } = chosen.rows.size ? { rows: sheet.order.filter((r) => chosen.rows.has(r)), ids: columns.map((c) => c.id) } : range(); if (!rows.length || !ids.length) return null; e.preventDefault(); e.clipboardData.setData("text/plain", toTabs(rows.map((r) => ids.map((c) => sheet.text(r, c))))); say(`${count(rows.length * ids.length)} ${rows.length * ids.length === 1 ? "cell" : "cells"} copied`); return { rows, ids } }
  function paste(e: ClipboardEvent) {
    if (edit || at.i < 0) return
    e.preventDefault(); const cells = fromTabs(e.clipboardData.getData("text/plain")), { rows, ids } = range(), one = cells.length === 1 && cells[0]!.length === 1
    if (!rows.length || !cells.length) return
    if (one) { sheet.edit(rows.flatMap((r) => ids.map((c): [number, string, Cell] => [r, c, typed(cells[0]![0]!, sheet.column(c))])), "Paste"); return }
    const under: number[] = []; for (let i = Math.min(at.i, end?.i ?? at.i); i < items.length && under.length < cells.length; i++) { const r = rowAt(i); if (r !== null) under.push(r) }
    const c = Math.min(at.c, end?.c ?? at.c), wide = columns.slice(c), more = cells.slice(under.length)
    const said = Math.max(...cells.map((r) => r.length)) > wide.length ? " Columns on the right that don't exist here were left out." : ""
    sheet.edit(under.flatMap((r, i) => cells[i]!.slice(0, wide.length).map((v, j): [number, string, Cell] => [r, wide[j]!.id, typed(v, wide[j])])), "Paste")
    if (more.length) { const after = sheet.order.indexOf(under.at(-1)!) + 1; sheet.insert(after, more.map((r) => ({ source: null, cells: Object.fromEntries(r.slice(0, wide.length).flatMap((v, j) => { const x = typed(v, wide[j]); return x === null ? [] : [[wide[j]!.id, x]] })) })), "Paste more rows") }
    say(`${count(cells.length)} rows pasted.${said}`)
  }

  /** Chooses a row, or with Shift every shown row up to it. */
  function pick(i: number, upTo: boolean) {
    const r = rowAt(i); if (r === null) return
    const next = new Set(chosen.rows), before = last.current === null ? undefined : places.get(last.current)
    if (upTo && before !== undefined) for (let k = Math.min(before, i); k <= Math.max(before, i); k++) { const x = rowAt(k); if (x !== null) next.add(x) } else if (next.has(r)) next.delete(r); else next.add(r)
    last.current = r; chosen.set(next)
  }
  const rowsOf = (x: { first: number; count: number }) => { const at = whereabouts.get(x.first) ?? 0; return rows.slice(at, at + x.count) }
  const all = chosen.rows.size > 0 && rows.length > 0 && rows.every((r) => chosen.rows.has(r))

  const whereabouts = useMemo(() => new Map(rows.map((r, i) => [r, i])), [rows])
  // Dragging: rows by their handle, columns by their heading, widths by the edge of a heading.
  const track = (e: PointerEvent, move: (e: globalThis.PointerEvent) => void, done: (e: globalThis.PointerEvent, kept: boolean) => void) => {
    e.preventDefault(); const target = e.currentTarget as HTMLElement; target.setPointerCapture(e.pointerId)
    const stop = (x: globalThis.PointerEvent) => { target.removeEventListener("pointermove", move); target.removeEventListener("pointerup", stop); target.removeEventListener("pointercancel", stop); done(x, x.type === "pointerup") }
    target.addEventListener("pointermove", move); target.addEventListener("pointerup", stop); target.addEventListener("pointercancel", stop)
  }
  function pullRows(e: PointerEvent, rows: ReadonlySet<number>, level = depth(sheet, rows)) {
    const b = box.current!; let y = e.clientY, to = -1, timer = 0
    const place = () => { const r = b.getBoundingClientRect(); to = Math.max(0, Math.min(items.length, Math.round((y - r.top - HEAD + b.scrollTop) / HIGH))); to = landing(items, to, level, sheet.groups.length); setDragRow({ rows, to }) }
    const roll = () => { const r = b.getBoundingClientRect(), up = y - r.top - HEAD, down = r.bottom - y, by = up < 40 ? up - 40 : down < 40 ? 40 - down : 0; if (by) { b.scrollTop += by; place() } timer = requestAnimationFrame(roll) }
    timer = requestAnimationFrame(roll)
    track(e, (x) => { y = x.clientY; place() }, (_, kept) => { cancelAnimationFrame(timer); setDragRow(null); if (kept && to >= 0) drop(sheet, items, rows, to, rows.size === 1 ? "Move a row" : `Move ${count(rows.size)} rows`, level) })
  }
  function pullColumn(e: PointerEvent, id: string) {
    if (e.button || (e.target as HTMLElement).closest("button")) return
    const b = box.current!, x0 = e.clientX; let to = -1
    track(e, (x) => { if (to < 0 && Math.abs(x.clientX - x0) < 6) return; const px = x.clientX - b.getBoundingClientRect().left - GUTTER + b.scrollLeft; to = columns.findIndex((_, i) => px < lefts[i]! + widths[i]! / 2); if (to < 0) to = columns.length; setDragColumn({ id, to }) }, (_, kept) => { setDragColumn(null); if (!kept || to < 0) return; const i = columns.findIndex((c) => c.id === id), next = columns.filter((c) => c.id !== id); next.splice(to > i ? to - 1 : to, 0, columns[i]!); if (next.some((c, k) => c !== columns[k])) sheet.shape(next, "Move a column") })
  }
  function pullEdge(e: PointerEvent, id: string, was: number) { e.stopPropagation(); const x0 = e.clientX; let width = was; track(e, (x) => { width = Math.round(Math.max(50, Math.min(1000, was + x.clientX - x0))); setSizing({ id, width }) }, (_, kept) => { setSizing(null); if (kept && width !== was) sheet.shape(columns.map((c) => (c.id === id ? { ...c, width } : c)), "Change a width") }) }
  const down = (e: PointerEvent, p: At) => { if (e.button) return; if (edit) commitOpen(); setMenu(null); pulling.current = e.pointerType === "mouse"; go(p, e.shiftKey && at.i >= 0); box.current?.focus({ preventScroll: true }) }
  const editor = useRef<HTMLTextAreaElement>(null), commitOpen = () => { if (edit) put(draft.current) }
  useEffect(() => { const up = () => { pulling.current = false }; addEventListener("pointerup", up); return () => removeEventListener("pointerup", up) }, [])
  useEffect(() => { const t = editor.current; if (t && edit) { t.focus({ preventScroll: true }); if (edit.whole) t.select(); else t.setSelectionRange(t.value.length, t.value.length) } }, [edit !== null]) // eslint-disable-line

  const e = end ?? at, inside = (i: number, c: number) => i >= Math.min(at.i, e.i) && i <= Math.max(at.i, e.i) && c >= Math.min(at.c, e.c) && c <= Math.max(at.c, e.c)
  return <div ref={box} role="grid" tabIndex={0} aria-label={`Rows of the list`} aria-rowcount={items.length + 1} aria-colcount={columns.length + 1} aria-multiselectable aria-activedescendant={here !== null && column ? `cell-${here}-${column.id}` : undefined} onKeyDown={key} onCopy={taken} onCut={(x) => { if (taken(x) && !chosen.rows.size) empty() }} onPaste={paste} className="relative h-full overflow-auto outline-none select-none focus-visible:outline-none">
    <div style={{ width: GUTTER + whole, height: HEAD + items.length * HIGH }} className="relative min-w-full">
      <div role="row" aria-rowindex={1} className="sticky top-0 z-20 flex border-b border-line bg-quiet text-xs font-medium" style={{ height: HEAD, width: GUTTER + whole }}>
        <div className="sticky left-0 z-10 flex shrink-0 items-center border-r border-line bg-quiet pl-7" style={{ width: GUTTER }}><input type="checkbox" aria-label="Choose all rows that are shown" checked={all} ref={(x) => { if (x) x.indeterminate = !all && chosen.rows.size > 0 }} onChange={() => { chosen.set(all ? new Set() : new Set(rows)) }} /></div>
        <div style={{ width: lefts[c0] }} className="shrink-0" />
        {columns.slice(c0, c1).map((c, k) => { const i = c0 + k; return <div key={c.id} role="columnheader" aria-colindex={i + 2} title={c.name} onPointerDown={(x) => pullColumn(x, c.id)} className={cx("relative flex shrink-0 cursor-grab items-center border-r border-line pl-2", dragColumn?.id === c.id && "opacity-50", dragColumn?.to === i && "shadow-[inset_3px_0_0_var(--accent)]", dragColumn?.to === i + 1 && i === columns.length - 1 && "shadow-[inset_-3px_0_0_var(--accent)]")} style={{ width: widths[i] }}>
          <span className="flex-1 truncate">{c.name}</span><button className="p-1.5 text-soft hover:text-ink" aria-label={`What to do with the column ${c.name}`} aria-expanded={menuOf === c.id} onClick={() => setMenu(menuOf === c.id ? null : c.id)}><MoreVertical className="size-3.5" /></button>
          <span aria-hidden onPointerDown={(x) => pullEdge(x, c.id, widths[i]!)} className="absolute top-0 -right-1 z-10 h-full w-2 cursor-col-resize hover:bg-accent/40" />
          {menuOf === c.id && <div role="menu" className="absolute top-full left-0 z-30 w-56 cursor-default rounded-md border border-line bg-card p-1 text-sm font-normal shadow-lg" onPointerDown={(x) => x.stopPropagation()} onKeyDown={(x) => { x.stopPropagation(); if (x.key === "Escape") setMenu(null) }} onBlur={(x) => { if (!x.currentTarget.contains(x.relatedTarget as Node) && x.relatedTarget) setMenu(null) }}>{menu(c.id, () => { setMenu(null); box.current?.focus({ preventScroll: true }) })}</div>}
        </div> })}
      </div>
      {items.slice(from, to).map((x, k) => { const i = from + k, top = HEAD + i * HIGH, line = dragRow?.to === i
        if ("heading" in x) return <div key={x.key} role="row" aria-rowindex={i + 2} className={cx("absolute flex items-center border-b border-line", x.level === 0 ? "bg-accent/12 font-semibold" : x.level === 1 ? "bg-quiet font-medium" : "bg-quiet/60 text-soft", line && "shadow-[0_-3px_0_var(--accent)]")} style={{ top, height: HIGH, width: "100%", minWidth: GUTTER + whole }}><div className="sticky left-0 flex items-center" style={{ paddingLeft: x.level * 18 }}><span onPointerDown={(y) => { if (!y.button) pullRows(y, new Set(rowsOf(x)), x.level) }} title="Pull to move the group" className="cursor-grab touch-none px-1 py-0.5 opacity-40 hover:opacity-100"><GripVertical aria-hidden className="size-4" /></span><input type="checkbox" className="mr-1" aria-label={`Choose the group ${x.heading}`} checked={rowsOf(x).every((r) => chosen.rows.has(r))} onChange={(y) => { const n = new Set(chosen.rows); for (const r of rowsOf(x)) if (y.target.checked) n.add(r); else n.delete(r); chosen.set(n) }} /><button role="gridcell" className="flex items-center gap-1.5 py-1" aria-expanded={!x.closed} onClick={() => toggle(x.key)}>{x.closed ? <ChevronRight aria-hidden className="size-4" /> : <ChevronDown aria-hidden className="size-4" />}<span className="max-w-md truncate">{x.heading.split("\n")[0]}</span> <span className="font-normal text-soft">{count(x.count)}</span></button></div></div>
        const on = chosen.rows.has(x.row), moving = dragRow?.rows.has(x.row)
        return <div key={x.row} role="row" aria-rowindex={i + 2} aria-selected={on} className={cx("group absolute flex border-b border-line", on ? "bg-[color-mix(in_srgb,var(--accent)_14%,var(--card))]" : "bg-card", moving && "opacity-40", line && "shadow-[0_-3px_0_var(--accent)]")} style={{ top, height: HIGH, width: GUTTER + whole }}>
          <div role="rowheader" className="sticky left-0 z-10 flex shrink-0 items-start border-r border-line bg-inherit pt-1.5 text-xs text-soft" style={{ width: GUTTER }}>
            <span onPointerDown={(y) => { if (!y.button) pullRows(y, on ? chosen.rows : new Set([x.row])) }} title="Pull to move" className="cursor-grab touch-none px-1 py-0.5 opacity-40 group-hover:opacity-100"><GripVertical aria-hidden className="size-4" /></span>
            <input type="checkbox" className="mt-1" aria-label={`Choose row ${numbers[i]}`} checked={on} onChange={() => {}} onClick={(y) => pick(i, y.shiftKey)} />
            <button className="min-w-0 flex-1 pt-0.5 text-right tabular-nums hover:text-accent" title="Open this row" aria-label={`Open row ${numbers[i]}`} onClick={() => open(x.row)}><span className="group-hover:hidden">{numbers[i]}</span><Maximize2 aria-hidden className="ml-auto hidden size-3.5 group-hover:block" /></button><span className="w-1.5" />
          </div>
          <div style={{ width: lefts[c0] }} className="shrink-0" />
          {columns.slice(c0, c1).map((c, m) => { const j = c0 + m, v = sheet.value(x.row, c.id), active = at.i === i && at.c === j, text = v === null ? "" : typeof v === "boolean" ? (v ? "Yes" : "No") : String(v)
            return <div key={c.id} id={`cell-${x.row}-${c.id}`} role="gridcell" aria-colindex={j + 2} aria-selected={inside(i, j)} onPointerDown={(y) => down(y, { i, c: j })} onPointerEnter={() => { if (pulling.current && at.i >= 0) setEnd({ i, c: j }) }} onDoubleClick={() => start()} className={cx("relative shrink-0 border-r border-line px-2 py-1.5 leading-5", inside(i, j) && !active && "bg-accent/12", active && "z-[5] shadow-[inset_0_0_0_2px_var(--accent)]", typeof v === "number" && "text-right tabular-nums")} style={{ width: widths[j] }}>
              {active && edit ? <textarea ref={editor} aria-label={c.name} defaultValue={draft.current} onChange={(y) => { draft.current = y.target.value }} onPointerDown={(y) => y.stopPropagation()} onDoubleClick={(y) => y.stopPropagation()} onCopy={(y) => y.stopPropagation()} onCut={(y) => y.stopPropagation()} onPaste={(y) => y.stopPropagation()} onBlur={(y) => put(y.target.value)} onKeyDown={(y) => { y.stopPropagation(); if (y.nativeEvent.isComposing) return; if (y.key === "Escape") { y.preventDefault(); y.currentTarget.value = draft.current = sheet.text(x.row, c.id); setEdit(null); box.current?.focus({ preventScroll: true }) } else if (y.key === "Enter" && !y.altKey && !y.shiftKey) { y.preventDefault(); commit(y.currentTarget.value, 1, 0) } else if (y.key === "Enter" && y.altKey) { y.preventDefault(); y.currentTarget.setRangeText("\n", y.currentTarget.selectionStart, y.currentTarget.selectionEnd, "end"); draft.current = y.currentTarget.value } else if (y.key === "Tab") { y.preventDefault(); commit(y.currentTarget.value, 0, y.shiftKey ? -1 : 1) } }}
                className="absolute top-0 left-0 z-20 resize-none rounded-sm border-2 border-accent bg-card px-1.5 py-1 leading-5 text-ink shadow-lg outline-none select-text" style={{ width: Math.max(widths[j]!, 220), height: edit.text.includes("\n") || edit.text.length > 40 ? 150 : Math.max(HIGH, 34) }} />
                : <span className={cx("block overflow-hidden", tall ? "line-clamp-3 whitespace-pre-line" : "truncate")} title={text.length > 20 ? text.slice(0, 600) : undefined}>{tall ? text : text.replaceAll("\n", " · ")}</span>}
            </div> })}
        </div> })}
      {dragRow?.to === items.length && <div className="absolute h-[3px] bg-accent" style={{ top: HEAD + items.length * HIGH - 3, width: GUTTER + whole }} />}
    </div>
  </div>
}
