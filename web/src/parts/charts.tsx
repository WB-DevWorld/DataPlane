"use client"
import { type ReactNode, useState } from "react"
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { brief } from "@/lib/words"
import { cx } from "./basic"

/** `color` follows the thing and not its place: the physical store is always 1, the online store always 2. */
export type Series = { key: string; name: string; color: 1 | 2 | 3 | 4 | 5; dashed?: boolean }
export type Row = Record<string, unknown> & { name: string; title?: string; note?: string }
const color = (n: number) => `var(--c${n})`, axis = { tick: { fill: "var(--soft)", fontSize: 11 }, tickLine: false, axisLine: false } as const

function Tip({ active, payload, series, say }: { active?: boolean; payload?: readonly { payload?: Row }[]; series: Series[]; say(n: number): string }) {
  const row = active ? payload?.[0]?.payload : undefined
  if (!row) return null
  return <div className="rounded-md border border-line bg-card px-3 py-2 text-xs shadow-md"><p className="mb-1 font-medium">{row.title ?? row.name}</p>
    {series.map((s) => <p key={s.key} className="flex items-center gap-2"><span aria-hidden className="size-2 rounded-full" style={{ background: color(s.color), opacity: s.dashed ? 0.6 : 1 }} /><span className="text-soft">{s.name}</span><span className="ml-auto pl-3 font-medium tabular-nums">{typeof row[s.key] === "number" ? say(row[s.key] as number) : "–"}</span></p>)}
    {row.note && <p className="mt-1 text-soft">{row.note}</p>}</div>
}
/** What a click on a column or a point opens, and the words that tell it. */
type Pick = { onPick?: ((row: Row) => void) | undefined; hint?: string | undefined }
/** The whole height above a name counts as a click on it, so that days without a sale can be reached too. The mouse is followed without a pause: else a tap, or a click right after a move, finds no row or the one before. */
const picking = (rows: Row[], onPick: Pick["onPick"]) => (onPick ? { style: { cursor: "pointer" }, throttledEvents: [], onClick: (at: { activeTooltipIndex?: unknown }) => { const i = at.activeTooltipIndex, row = i === null || i === undefined ? undefined : rows[Number(i)]; if (row) onPick(row) } } : {})
/** Every chart can be read as a table too: for exact figures, for those who can't see it, and to choose a row with the keyboard. */
function Framed({ label, rows, series, say, children, onPick, hint = "Click to look closer" }: { label: string; rows: Row[]; series: Series[]; say(n: number): string; children: ReactNode } & Pick) {
  const [table, set] = useState(false)
  return <figure><div className="mb-1 flex items-baseline justify-end gap-3">{onPick && <p className="mr-auto text-xs text-soft">{hint}{table ? "." : ", or choose it in the table."}</p>}<button className="link text-xs whitespace-nowrap" onClick={() => set(!table)}>{table ? "Show the chart" : "Show as a table"}</button></div>
    {table ? <div className="max-h-72 overflow-auto"><table className="w-full text-sm"><thead className="sticky top-0 bg-card text-left text-soft"><tr><th className="py-1 font-medium">{label}</th>{series.map((s) => <th key={s.key} className="py-1 text-right font-medium">{s.name}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-line"><td className="py-1">{onPick ? <button className="link" onClick={() => onPick(r)}>{r.title ?? r.name}</button> : r.title ?? r.name}</td>{series.map((s) => <td key={s.key} className="py-1 text-right tabular-nums">{typeof r[s.key] === "number" ? say(r[s.key] as number) : "–"}</td>)}</tr>)}</tbody></table></div>
      : <div role="img" aria-label={`${label}. Choose "Show as a table" for the figures.`}>{children}</div>}</figure>
}
const legend = <Legend itemSorter={null} iconType="circle" iconSize={8} formatter={(x) => <span className="text-xs text-soft">{x}</span>} />

export function Columns({ label, rows, series, say = brief, stacked, height = 260, onPick, hint }: { label: string; rows: Row[]; series: Series[]; say?: (n: number) => string; stacked?: boolean; height?: number } & Pick) {
  return <Framed {...{ label, rows, series, say, onPick, hint }}><ResponsiveContainer width="100%" height={height}><BarChart data={rows} {...picking(rows, onPick)} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barGap={2} {...(stacked ? { stackOffset: "sign" as const } : {})}>
    <CartesianGrid vertical={false} stroke="var(--line)" /><XAxis dataKey="name" {...axis} minTickGap={16} /><YAxis {...axis} width={48} tickFormatter={brief} />
    <Tooltip cursor={{ fill: "var(--quiet)" }} isAnimationActive={false} content={(p) => <Tip {...(p as object)} {...{ series, say }} />} />{series.length > 1 && legend}
    {series.map((s, i) => <Bar key={s.key} dataKey={s.key} name={s.name} fill={color(s.color)} maxBarSize={24} isAnimationActive={false} stroke="var(--card)" strokeWidth={stacked ? 1 : 0} {...(stacked ? { stackId: "all" } : {})} radius={!stacked || i === series.length - 1 ? [4, 4, 0, 0] : 0} />)}
  </BarChart></ResponsiveContainer></Framed>
}
export function Lines({ label, rows, series, say = brief, height = 260, upsideDown, onPick, hint }: { label: string; rows: Row[]; series: Series[]; say?: (n: number) => string; height?: number; /** For places in a list: 1 is on top. */ upsideDown?: boolean } & Pick) {
  return <Framed {...{ label, rows, series, say, onPick, hint }}><ResponsiveContainer width="100%" height={height}><LineChart data={rows} {...picking(rows, onPick)} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
    <CartesianGrid vertical={false} stroke="var(--line)" /><XAxis dataKey="name" {...axis} minTickGap={24} /><YAxis {...axis} width={48} tickFormatter={brief} reversed={upsideDown ?? false} domain={upsideDown ? ["dataMin", "dataMax"] : [0, "auto"]} />
    <Tooltip cursor={{ stroke: "var(--soft)", strokeWidth: 1 }} isAnimationActive={false} content={(p) => <Tip {...(p as object)} {...{ series, say }} />} />{series.length > 1 && legend}
    {series.map((s) => <Line key={s.key} dataKey={s.key} name={s.name} type="linear" stroke={color(s.color)} strokeWidth={2} strokeDasharray={s.dashed ? "4 4" : undefined} strokeOpacity={s.dashed ? 0.7 : 1} dot={rows.length === 1} activeDot={{ r: 4 }} isAnimationActive={false} connectNulls={false} />)}
  </LineChart></ResponsiveContainer></Framed>
}
/** Names with a bar each, for lists where the name matters more than the shape. Plain HTML, so long names stay readable. */
export function Ranked({ rows, say, color: c = 1, href }: { rows: { name: string; value: number; more?: string }[]; say(n: number): string; color?: Series["color"]; href?(name: string): (() => void) | undefined }) {
  const most = Math.max(...rows.map((r) => r.value), 0)
  return <ol className="space-y-2">{rows.map((r) => { const go = href?.(r.name); return <li key={r.name}><div className="flex items-baseline justify-between gap-3">{go ? <button className="link min-w-0 truncate text-left" onClick={go}>{r.name}</button> : <span className="min-w-0 truncate" title={r.name}>{r.name}</span>}<span className="shrink-0 tabular-nums">{say(r.value)}{r.more && <span className="ml-2 text-xs text-soft">{r.more}</span>}</span></div>
    <div aria-hidden className={cx("mt-1 h-1.5 rounded bg-quiet")}><div className="h-full rounded" style={{ width: `${most > 0 ? Math.max(0, r.value) / most * 100 : 0}%`, background: color(c) }} /></div></li> })}</ol>
}
