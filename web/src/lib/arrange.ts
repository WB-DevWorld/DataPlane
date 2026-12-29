import type { Cell, Column, Sheet } from "./sheet"

/** Sorting, filtering, grouping and comparing the rows of a working list. Nothing here changes a list; it answers with rows. */
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" }), blank = (v: Cell) => v === null || (typeof v === "string" && !v.trim())
/** Numbers before words, and empty cells always last. */
function compare(a: Cell, b: Cell, down: boolean) {
  const x = blank(a), y = blank(b)
  if (x || y) return x === y ? 0 : x ? 1 : -1
  const n = typeof a === "number" && typeof b === "number" ? a - b : typeof a === "number" ? (typeof b === "string" && !Number.isNaN(Number(b)) ? a - Number(b) : -1) : typeof b === "number" ? (Number.isNaN(Number(a)) ? 1 : Number(a) - b) : collator.compare(String(a), String(b))
  return down ? -n : n
}
export type SortBy = { column: string; down: boolean }
export const sorted = (s: Sheet, rows: number[], by: SortBy[]) => [...rows].sort((a, b) => { for (const { column, down } of by) { const n = compare(s.value(a, column), s.value(b, column), down); if (n) return n } return 0 })
/** Brings rows of equal value together, and keeps everything else as it was: the group that comes first stays first. */
export function together(s: Sheet, rows: number[], columns: string[]): number[] {
  const [first, ...rest] = columns
  if (!first) return rows
  const by = new Map<string, number[]>()
  for (const r of rows) { const k = groupKey(s, r, first), g = by.get(k); if (g) g.push(r); else by.set(k, [r]) }
  return [...by.values()].flatMap((g) => together(s, g, rest))
}
const groupKey = (s: Sheet, row: number, column: string) => s.text(row, column).trim().toLowerCase()

// Filters ---------------------------------------------------------------------------------------------------------------
export const HOWS = { has: "contains", hasnt: "doesn't contain", is: "is", isnt: "is not", starts: "begins with", empty: "is empty", full: "is not empty", more: "is more than", less: "is less than" } as const
export type How = keyof typeof HOWS
export type Filter = { column: string; how: How; value: string }
export const needsValue = (how: How) => how !== "empty" && how !== "full"
function fits(v: Cell, { how, value }: Filter) {
  const x = String(v ?? "").trim().toLowerCase(), y = value.trim().toLowerCase()
  switch (how) {
    case "empty": return !x
    case "full": return Boolean(x)
    case "more": case "less": { const n = typeof v === "number" ? v : x ? Number(x.replaceAll(",", "")) : NaN, m = Number(y.replaceAll(",", "")); if (Number.isNaN(n) || Number.isNaN(m)) return Boolean(x) && Number.isNaN(m) && (how === "more" ? collator.compare(x, y) > 0 : collator.compare(x, y) < 0); return how === "more" ? n > m : n < m }
    // Several words separated by a comma: any of them.
    case "has": return y.split(",").some((w) => w.trim() && x.includes(w.trim()))
    case "hasnt": return !y.split(",").some((w) => w.trim() && x.includes(w.trim()))
    case "is": return x === y
    case "isnt": return x !== y
    case "starts": return x.startsWith(y)
  }
}
export function shown(s: Sheet, find: string, filters: Filter[]): number[] {
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean), active = filters.filter((f) => s.column(f.column) && (!needsValue(f.how) || f.value.trim()))
  if (!words.length && !active.length) return s.order
  return s.order.filter((r) => { if (!active.every((f) => fits(s.value(r, f.column), f))) return false; if (!words.length) return true; const all = s.columns.map((c) => s.text(r, c.id)).join("\n").toLowerCase(); return words.every((w) => all.includes(w)) })
}

// Headings --------------------------------------------------------------------------------------------------------------
export type Item = { row: number } | { heading: string; level: number; count: number; /** Its rows, from this one to that one. */ first: number; last: number; key: string; closed: boolean }
/** The rows with a heading wherever a group begins. The rows' own order decides, so a group that stands in two places has two headings. */
export function items(s: Sheet, rows: number[], closed: ReadonlySet<string>): Item[] {
  const groups = s.groups.filter((g) => s.column(g))
  if (!groups.length) return rows.map((row) => ({ row }))
  const out: Item[] = [], keys = rows.map((r) => groups.map((g) => groupKey(s, r, g))), seen = new Map<string, number>(), same = (i: number, j: number, level: number) => { for (let k = 0; k <= level; k++) if (keys[i]![k] !== keys[j]![k]) return false; return true }
  let hidden = -1
  rows.forEach((row, i) => {
    for (let level = 0; level < groups.length; level++) {
      if (i && same(i, i - 1, level)) continue
      if (hidden >= level) hidden = -1
      if (hidden >= 0) continue
      let count = 1; while (i + count < rows.length && same(i, i + count, level)) count++
      const path = `${level}:${JSON.stringify(keys[i]!.slice(0, level + 1))}`, nth = seen.get(path) ?? 0, key = nth ? `${path}#${nth}` : path, shut = closed.has(key)
      seen.set(path, nth + 1); out.push({ heading: s.text(row, groups[level]!).trim() || `No ${s.column(groups[level]!)!.name}`, level, count, first: row, last: rows[i + count - 1]!, key, closed: shut })
      if (shut) hidden = level
    }
    if (hidden < 0) out.push({ row })
  })
  return out
}

// Moving among groups: a row that is put among others joins their group, and a whole group stays whole. -------------------
const groupsOf = (s: Sheet) => s.groups.filter((g) => s.column(g)), pathOf = (s: Sheet, row: number, groups: string[], upTo: number) => JSON.stringify(groups.slice(0, upTo).map((g) => groupKey(s, row, g)))
/** 0 for whole main groups, 1 for whole subgroups, and so on; the number of groupings for rows by themselves. */
export function depth(s: Sheet, rows: ReadonlySet<number>): number {
  const groups = groupsOf(s); if (rows.size < 2) return groups.length
  for (let level = 0; level < groups.length; level++) { const paths = new Set([...rows].map((r) => pathOf(s, r, groups, level + 1))); if (s.order.every((r) => rows.has(r) || !paths.has(pathOf(s, r, groups, level + 1)))) return level }
  return groups.length
}
/** `beside`: the row whose groups they join. `before`: null for the end, undefined where they stay. */
export function put(s: Sheet, rows: ReadonlySet<number>, before: number | null | undefined, beside: number | null, words: string, level = depth(s, rows)) {
  const into = beside === null ? [] : groupsOf(s).slice(0, level)
  s.batch(words, () => { if (into.length) s.edit([...rows].flatMap((r) => into.filter((g) => groupKey(s, r, g) !== groupKey(s, beside!, g)).map((g): [number, string, Cell] => [r, g, s.value(beside!, g)])), words); if (before !== undefined) s.move(rows, before, words) })
}
/** Where a drop at this item really goes: whole groups land between groups. */
export function landing(list: Item[], to: number, level: number, levels: number): number {
  const fits = (i: number) => { const x = list[i]; return !x || ("heading" in x && x.level <= level) }; if (level >= levels) return to
  for (let d = 0; d <= list.length; d++) { if (to - d >= 0 && fits(to - d)) return to - d; if (to + d <= list.length && fits(to + d)) return to + d } return list.length
}
export function drop(s: Sheet, list: Item[], rows: ReadonlySet<number>, to: number, words: string, level = depth(s, rows)) {
  const levels = groupsOf(s).length, at = landing(list, to, level, levels), next = list[at], last = list[at - 1], lastRow = last && ("row" in last ? last.row : last.last)
  // Dropped at the end of what is shown: after the last shown row, not after rows that a filter hides.
  const before = next ? ("row" in next ? next.row : next.first) : lastRow === undefined ? null : s.order[s.order.indexOf(lastRow) + 1] ?? null
  const beside = level < levels ? (next && "heading" in next && next.level === level ? next.first : lastRow ?? null) : last ? ("row" in last ? last.row : last.closed ? last.last : last.first) : next ? ("row" in next ? next.row : next.first) : null
  put(s, rows, before, beside, words, level)
}
/** One step up or down among the shown rows. At the edge of a group the first step only changes the group. */
export function nudge(s: Sheet, shown: number[], rows: ReadonlySet<number>, by: -1 | 1) {
  const level = depth(s, rows), groups = groupsOf(s), mine = shown.filter((r) => rows.has(r)), edge = by < 0 ? mine[0] : mine.at(-1), i = edge === undefined ? -1 : shown.indexOf(edge) + by, near = shown[i], words = by < 0 ? "Move up" : "Move down"
  if (near === undefined || i < 0) return
  if (level && pathOf(s, near, groups, level) !== pathOf(s, edge!, groups, level)) return put(s, rows, undefined, near, words, level)
  let j = i; if (level < groups.length) { const block = pathOf(s, near, groups, level + 1); while (shown[j + by] !== undefined && pathOf(s, shown[j + by]!, groups, level + 1) === block) j += by }
  put(s, rows, by < 0 ? shown[j]! : s.order[s.order.indexOf(shown[j]!) + 1] ?? null, null, words, level)
}
/** So that the first stands at this place of the whole list, from 0. */
export function toPlace(s: Sheet, rows: ReadonlySet<number>, at: number, words: string) {
  const level = depth(s, rows), groups = groupsOf(s), rest = s.order.filter((r) => !rows.has(r)), row = rest[at]
  if (row === undefined) return put(s, rows, null, rest.at(-1) ?? null, words, level)
  let i = at; if (level < groups.length) { const block = pathOf(s, row, groups, level + 1); while (i && pathOf(s, rest[i - 1]!, groups, level + 1) === block) i-- }
  put(s, rows, rest[i]!, rest[i]!, words, level)
}
/** Sorts these rows; groups stay together and, unless one is sorted by, in their order. */
export function sortRows(s: Sheet, rows: number[], by: SortBy[]): number[] {
  const groups = groupsOf(s), order = sorted(s, rows, by); if (!groups.length) return order
  if (!by.some((b) => groups.includes(b.column))) { const rank = new Map<string, number>(); for (const r of rows) { const p = pathOf(s, r, groups, groups.length); if (!rank.has(p)) rank.set(p, rank.size) } order.sort((a, b) => rank.get(pathOf(s, a, groups, groups.length))! - rank.get(pathOf(s, b, groups, groups.length))!) }
  return together(s, order, groups)
}
/** After rows got another group: they go to the rest of it, which stays where it is. */
export function gather(s: Sheet, changed: ReadonlySet<number>): number[] {
  const groups = groupsOf(s); if (!groups.length) return s.order
  const there = new Set(s.order.filter((r) => !changed.has(r)).map((r) => pathOf(s, r, groups, 1))), late = (r: number) => changed.has(r) && there.has(pathOf(s, r, groups, 1))
  return together(s, [...s.order.filter((r) => !late(r)), ...s.order.filter(late)], groups)
}

// The same twice --------------------------------------------------------------------------------------------------------
export const LIKE = { exact: "Exactly the same", loose: "The same, but for capitals, spaces and signs", words: "The same words in any order" } as const
export type Like = keyof typeof LIKE
const plain = (x: string) => x.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
const alike: Record<Like, (x: string) => string> = { exact: (x) => x.trim(), loose: (x) => plain(x).replace(/[^\p{L}\p{N}]+/gu, ""), words: (x) => [...new Set(plain(x).split(/[^\p{L}\p{N}]+/u).filter(Boolean))].sort().join(" ") }
/** Rows that are alike in every one of these columns. Rows that are empty in all of them say nothing. */
export function twice(s: Sheet, rows: number[], columns: string[], like: Like): number[][] {
  const by = new Map<string, number[]>()
  for (const r of rows) { const parts = columns.map((c) => alike[like](s.text(r, c))); if (parts.every((p) => !p)) continue; const k = JSON.stringify(parts), g = by.get(k); if (g) g.push(r); else by.set(k, [r]) }
  return [...by.values()].filter((g) => g.length > 1)
}
export const filledIn = (s: Sheet, row: number) => s.columns.filter((c) => !blank(s.value(row, c.id))).length
/** The row that holds the most; of equals the first. */
export const fullest = (s: Sheet, rows: number[]) => rows.reduce((best, r) => (filledIn(s, r) > filledIn(s, best) ? r : best))
/** Several rows as one: what differs stands under each other, and nothing is lost. */
export const joined = (s: Sheet, rows: number[]) => s.columns.map((c): [string, Cell] => { const all = rows.map((r) => s.value(r, c.id)).filter((v) => !blank(v)), different = all.filter((v, i) => all.findIndex((x) => String(x).trim() === String(v).trim()) === i); return [c.id, different.length > 1 ? different.join("\n") : different[0] ?? null] })

// Groups by words -------------------------------------------------------------------------------------------------------
export type Rule = { words: string; value: string }
const wordsOf = (x: string) => plain(x).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
const sameWord = (there: string, w: string) => there === w || there === `${w}s` || there === `${w}es` || w === `${there}s` || w === `${there}es`
/** "angle grinder, disc grinder": any of the phrases, and of a phrase every word, in any order. */
export const says = (text: string, words: string) => { const all = wordsOf(text); return words.split(",").some((phrase) => { const need = wordsOf(phrase); return need.length > 0 && need.every((w) => all.some((x) => sameWord(x, w))) }) }
/** What each row would get: the first rule that fits decides, so finer ones stand above. */
export function sortInto(s: Sheet, rows: number[], columns: string[], rules: Rule[]) { const active = rules.filter((r) => r.words.trim() && r.value.trim()); return rows.map((row) => { const text = columns.map((c) => s.text(row, c)).join(" "); return { row, rule: active.findIndex((r) => says(text, r.words)) } }) }
const EMPTY_WORDS = new Set("the and for with from set pcs per new all size inch blue red black white green yellow total type model include includes packed color colour box unit".split(" "))
/** The commonest names in these rows, of one or two words, as a start for the rules. */
export function suggest(s: Sheet, rows: number[], columns: string[], most = 24): { words: string; count: number }[] {
  const n = new Map<string, number>()
  for (const r of rows) {
    const all = wordsOf(columns.map((c) => s.text(r, c)).join(" ")), here = new Set<string>(), good = (w: string | undefined): w is string => w !== undefined && w.length > 2 && !/\d/.test(w) && !EMPTY_WORDS.has(w)
    all.forEach((w, i) => { if (!good(w)) return; here.add(w); if (good(all[i + 1])) here.add(`${w} ${all[i + 1]}`) })
    for (const w of here) n.set(w, (n.get(w) ?? 0) + 1)
  }
  const often = [...n].filter(([, c]) => c >= 2)
  // "circular" says no more than "circular saw" when it nearly always stands there.
  const inPairs = new Set(often.filter(([w]) => w.includes(" ")).flatMap(([w, c]) => w.split(" ").filter((x) => c >= n.get(x)! * 0.8)))
  return often.filter(([w]) => !inPairs.has(w)).sort((a, b) => b[1] - a[1] || b[0].length - a[0].length).slice(0, most).map(([words, count]) => ({ words, count }))
}

// Cells as text -----------------------------------------------------------------------------------------------------------
/** What somebody typed, as the column holds it. "0012" and "1e5" stay text. */
export function typed(text: string, column: Column | undefined): Cell { return text === "" ? null : column?.number && /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(text.trim()) ? Number(text.trim()) : text }
/** Cells as spreadsheets put them on the clipboard. */
export const toTabs = (rows: string[][]) => rows.map((r) => r.map((v) => (/[\t\n\r"]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v)).join("\t")).join("\n")
export function fromTabs(text: string): string[][] {
  const out: string[][] = [[]]; let cell = "", quoted = false, began = true
  const x = text.replace(/\r\n?/g, "\n").replace(/\n$/, "")
  for (let i = 0; i < x.length; i++) {
    const c = x[i]!
    if (quoted) { if (c === '"') { if (x[i + 1] === '"') { cell += c; i++ } else quoted = false } else cell += c }
    else if (c === '"' && began) { quoted = true; began = false }
    else if (c === "\t" || c === "\n") { out.at(-1)!.push(cell); cell = ""; began = true; if (c === "\n") out.push([]) }
    else { cell += c; began = false }
  }
  out.at(-1)!.push(cell)
  return out
}
