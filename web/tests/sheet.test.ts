import { describe, expect, it } from "vitest"
import { drop, fromTabs, gather, fullest, items, joined, nudge, says, shown, sorted, sortInto, sortRows, suggest, together, toPlace, toTabs, twice, typed } from "../src/lib/arrange"
import { type Cell, Sheet, splice } from "../src/lib/sheet"

const make = (rows: Cell[][], names = ["Name", "Code", "Price"]) => new Sheet({ id: 1, name: "x", columns: names.map((name, i) => ({ id: `c${i + 1}`, name })), groups: [], sources: [], revision: 1, next: rows.length + 1, nextColumn: names.length + 1, changed_at: "", ids: rows.map((_, i) => i + 1), from: rows.map(() => null), cells: rows })
const tools = () => make([["Angle grinder", "A1", 30], ["Cordless drill", "D1", 20], ["Angle grinder 9 inch", "A2", 50], ["Corded drill", "D2", null], ["Hammer", "H1", 5]])
const names = (s: Sheet, rows = s.order) => rows.map((r) => s.value(r, "c1"))

describe("steps", () => {
  it("can all be undone and done again", () => {
    const s = tools(), states: string[] = [], state = () => JSON.stringify([s.columns, s.groups, s.order.map((r) => s.columns.map((c) => s.value(r, c.id)))]), did = (f: () => unknown) => { states.push(state()); f() }
    did(() => s.edit([[1, "c1", "Grinder"], [2, "c3", null]])); did(() => s.remove(new Set([3, 5]))); did(() => s.insert(1, [{ source: null, cells: { c1: "New" } }])); did(() => s.move(new Set([1]), null))
    const c = s.newColumn("Price"); did(() => s.shape([...s.columns, c], "Add", { edits: [[1, c.id, "x"]] })); did(() => s.group(["c1"], [...s.order].reverse())); did(() => s.shape(s.columns.slice(1), "Take away"))
    expect(c).toEqual({ id: "c4", name: "Price (2)" }); expect(s.groups).toEqual([])
    const last = state(); for (const was of states.toReversed()) { s.undo(); expect(state()).toBe(was) } expect(s.undoes).toBeNull()
    while (s.redoes) s.redo(); expect(state()).toBe(last)
    s.undo(); s.edit([[1, "c2", "y"]]); expect(s.redoes).toBeNull()
  })
  it("that change nothing are none", () => { const s = tools(); s.edit([[1, "c1", "Angle grinder"]]); s.move(new Set([1]), 2); s.remove(new Set()); expect(s.undoes).toBeNull(); expect(s.unsaved).toBe(false) })
  it("move rows before another, also when that one moves too, or a filter hides some", () => {
    const s = tools(); s.move(new Set([4, 1]), 3); expect(s.order).toEqual([2, 1, 4, 3, 5]); s.move(new Set([1, 4]), 1); expect(s.order).toEqual([2, 1, 4, 3, 5]); s.move(new Set([5]), 2); expect(s.order).toEqual([5, 2, 1, 4, 3])
    const t = tools(); t.rearrange([4, 2], "x"); expect(t.order).toEqual([1, 4, 3, 2, 5])
  })
  it("never give a new column the number of one that can come back", () => { const s = tools(); s.shape(s.columns.slice(0, 2), "x"); expect(s.newColumn("a").id).toBe("c4"); expect(s.newColumn("b").id).toBe("c5") })
})
describe("saving", () => {
  it("sends what changed since the last time, once", () => {
    const s = tools(); expect(s.take("a")).toBeNull()
    s.edit([[1, "c1", "x"]]); s.edit([[1, "c1", "y"], [2, "c3", null]]); const [id] = s.insert(5, [{ source: 2, cells: { c1: "New" } }]); s.edit([[id!, "c2", "N1"]])
    expect(s.take("a")).toEqual({ save: "a", revision: 1, cells: [[1, { c1: "y" }], [2, { c3: null }]], fresh: [{ id: 6, source: 2, cells: { c1: "New", c2: "N1" } }], order: { at: 5, gone: 0, put: [6] } })
    expect([s.unsaved, s.revision, s.take("b")]).toEqual([false, 2, null])
    // What was saved and is undone is a change again.
    s.undo(); s.undo(); expect(s.take("b")).toEqual({ save: "b", revision: 2, cells: [[6, { c2: null }]], order: { at: 5, gone: 1, put: [] } })
  })
  it("keeps what is on its way apart from later work", () => { const s = tools(); s.insert(0, [{ source: null, cells: { c1: "a" } }]); const c = s.take("a")!; s.edit([[6, "c1", "b"]]); expect(c.fresh![0]!.cells.c1).toBe("a"); expect(s.take("b")!.cells).toEqual([[6, { c1: "b" }]]) })
  it("finds the stretch that differs", () => { expect(splice([1, 2, 3, 4], [1, 3, 2, 4])).toEqual({ at: 1, gone: 2, put: [3, 2] }); expect(splice([1, 2], [1, 2])).toBeNull(); expect(splice([1, 2, 3], [1, 3])).toEqual({ at: 1, gone: 1, put: [] }); expect(splice([], [1])).toEqual({ at: 0, gone: 0, put: [1] }) })
})
describe("order and groups", () => {
  it("sorts by several columns, numbers as numbers, empty ones last both ways", () => {
    const s = make([["b", "10", 2], ["a", "9", null], ["B", "2", 10], ["a", "10", 1]]); expect(sorted(s, s.order, [{ column: "c3", down: false }])).toEqual([4, 1, 3, 2]); expect(sorted(s, s.order, [{ column: "c3", down: true }])).toEqual([3, 1, 4, 2]); expect(sorted(s, s.order, [{ column: "c1", down: false }, { column: "c2", down: false }])).toEqual([2, 4, 3, 1])
  })
  it("brings equal values together and leaves the rest alone", () => {
    const s = make([["1", "Drills", "Cord"], ["2", "Saws", "x"], ["3", "drills ", "Battery"], ["4", "Drills", "Cord"], ["5", null, null], ["6", "Saws", "x"]]); expect(together(s, s.order, ["c2", "c3"])).toEqual([1, 4, 3, 2, 6, 5])
    s.group(["c2", "c3"], together(s, s.order, ["c2", "c3"])); const say = (closed: string[] = []) => items(s, s.order, new Set(closed)).map((i) => ("row" in i ? i.row : `${i.level} ${i.heading} ${i.count}`))
    expect(say()).toEqual(["0 Drills 3", "1 Cord 2", 1, 4, "1 Battery 1", 3, "0 Saws 2", "1 x 2", 2, 6, "0 No Code 1", "1 No Price 1", 5])
    const [first, second] = items(s, s.order, new Set()); expect(say([(first as { key: string }).key])).toEqual(["0 Drills 3", "0 Saws 2", "1 x 2", 2, 6, "0 No Code 1", "1 No Price 1", 5]); expect(say([(second as { key: string }).key]).slice(0, 4)).toEqual(["0 Drills 3", "1 Cord 2", "1 Battery 1", 3])
    // The person's own order counts: a row that was moved away has a heading of its own there.
    s.move(new Set([1]), null); expect(say().slice(-3)).toEqual(["0 Drills 1", "1 Cord 1", 1])
  })
  it("moves rows into the group they are put in, and whole groups as a whole", () => {
    const begin = () => { const s = make([["1", "Drills", "Cord"], ["2", "Drills", "Cord"], ["3", "Drills", "Battery"], ["4", "Saws", "Hand"], ["5", "Saws", "Hand"], ["6", null, null]]); s.group(["c2", "c3"], s.order); return s }
    const list = (s: Sheet) => items(s, s.order, new Set()), say = (s: Sheet) => list(s).map((i) => ("row" in i ? i.row : i.heading)).join(" "), whole = "Drills Cord 1 2 Battery 3 Saws Hand 4 5 No Code No Price 6"
    let s = begin(); expect(say(s)).toBe(whole); drop(s, list(s), new Set([6]), 9, "x"); expect(say(s)).toBe("Drills Cord 1 2 Battery 3 Saws Hand 4 6 5"); s.undo(); expect(say(s)).toBe(whole)
    // A main group, dropped somewhere inside another, lands beside it.
    drop(s, list(s), new Set([4, 5]), 1, "x"); expect(say(s)).toBe("Saws Hand 4 5 Drills Cord 1 2 Battery 3 No Code No Price 6"); s.undo()
    // A subgroup joins the main group it is put into, and keeps its own name.
    drop(s, list(s), new Set([1, 2]), 8, "x"); expect(say(s)).toBe("Drills Battery 3 Saws Cord 1 2 Hand 4 5 No Code No Price 6"); s.undo()
    nudge(s, s.order, new Set([4, 5]), -1); expect(say(s)).toBe("Saws Hand 4 5 Drills Cord 1 2 Battery 3 No Code No Price 6"); nudge(s, s.order, new Set([4, 5]), 1); expect(say(s)).toBe(whole)
    nudge(s, s.order, new Set([3]), -1); expect(say(s)).toBe("Drills Cord 1 2 3 Saws Hand 4 5 No Code No Price 6"); nudge(s, s.order, new Set([3]), -1); expect(say(s)).toBe("Drills Cord 1 3 2 Saws Hand 4 5 No Code No Price 6")
    s = begin(); toPlace(s, new Set([4, 5]), 1, "x"); expect(say(s)).toBe("Saws Hand 4 5 Drills Cord 1 2 Battery 3 No Code No Price 6"); s.undo(); toPlace(s, new Set([1]), Infinity, "x"); expect(say(s)).toBe("Drills Cord 2 Battery 3 Saws Hand 4 5 No Code No Price 6 1"); s.undo()
    expect(sortRows(s, s.order, [{ column: "c1", down: true }])).toEqual([2, 1, 3, 5, 4, 6]); expect(sortRows(s, s.order, [{ column: "c2", down: true }])).toEqual([4, 5, 1, 2, 3, 6])
    s.edit([[1, "c2", "Saws"], [1, "c3", "Hand"], [6, "c2", "New"]]); expect(gather(s, new Set([1, 6]))).toEqual([2, 3, 4, 5, 1, 6])
  })
  it("sorts rows into groups by words, the first rule that fits", () => {
    const s = tools(), rules = [{ words: "cordless drill", value: "Cordless" }, { words: "drill", value: "Drills" }, { words: "grinders, sander", value: "Grinders" }, { words: "", value: "x" }]
    expect(sortInto(s, s.order, ["c1"], rules).map((x) => x.rule)).toEqual([2, 0, 2, 1, -1]); expect(says("Drilling machine", "drill")).toBe(false); expect(says("Drills, cordless", "cordless drill")).toBe(true)
    expect(suggest(s, s.order, ["c1"])).toEqual([{ words: "angle grinder", count: 2 }, { words: "drill", count: 2 }])
  })
})
describe("filters", () => {
  it("show what fits all of them, and hide nothing without a value", () => {
    const s = tools(), by = (how: string, value = "", column = "c1") => names(s, shown(s, "", [{ column, how: how as "is", value }]))
    expect(by("has", "DRILL, hammer")).toHaveLength(3); expect(by("hasnt", "drill")).toHaveLength(3); expect(by("is", "hammer")).toEqual(["Hammer"]); expect(by("starts", "cord")).toHaveLength(2); expect(by("empty", "", "c3")).toEqual(["Corded drill"]); expect(by("more", "20", "c3")).toHaveLength(2); expect(by("less", "20", "c3")).toEqual(["Hammer"]); expect(by("has")).toHaveLength(5)
    expect(names(s, shown(s, "grinder a2", []))).toEqual(["Angle grinder 9 inch"]); expect(shown(s, "", [])).toBe(s.order)
  })
})
describe("the same twice", () => {
  it("is found exactly or loosely, and never where nothing is written", () => {
    const s = make([["Drill 20V", "D-1", 1], ["drill 20v", "D1", 1], ["Drill 20V", "D-1", 1], ["20V drill", "X", 1], [null, null, null], [null, null, null], ["Drill 18V", "D-2", 1]]), all = ["c1", "c2", "c3"]
    expect(twice(s, s.order, all, "exact")).toEqual([[1, 3]]); expect(twice(s, s.order, all, "loose")).toEqual([[1, 2, 3]]); expect(twice(s, s.order, ["c1"], "words")).toEqual([[1, 2, 3, 4]])
  })
  it("keeps the fullest, or joins them without losing a word", () => { const s = make([["Drill", null, null], ["Drill", "D1", 5], ["Drill pro", "D1", null]]); expect(fullest(s, [1, 2, 3])).toBe(2); expect(joined(s, [1, 2, 3])).toEqual([["c1", "Drill\nDrill pro"], ["c2", "D1"], ["c3", 5]]) })
})
it("reads and writes what spreadsheets put on the clipboard", () => {
  const cells = [["a", 'b "x"\nc', ""], ["1", "2\t3", "9\""]]; expect(fromTabs(toTabs(cells))).toEqual(cells); expect(fromTabs("a\tb\r\nc\td\r\n")).toEqual([["a", "b"], ["c", "d"]]); expect(fromTabs("5\" pipe")).toEqual([["5\" pipe"]])
  const n = { id: "c1", name: "n", number: true }; expect([typed("5.50", n), typed("007", n), typed("5", { id: "c1", name: "n" }), typed("", n)]).toEqual([5.5, "007", "5", null])
})
