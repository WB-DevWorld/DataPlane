import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { Reach } from "../../src/base/database.js"
import { stock, type World, world } from "./world.js"

let w: World
beforeAll(async () => { w = await world(); await stock(w) }, 60_000)
afterAll(() => w?.stop())

/** What each login may read, table by table, written by hand. A new table fails here until somebody decides. */
const OPEN = ["facts.ads_money", "facts.costs", "facts.listings", "facts.measures", "facts.product_categories", "facts.products", "facts.rankings", "facts.search_pages", "facts.search_totals", "facts.search_words", "facts.shops", "facts.stock", "facts.visits"]
const MAY: Record<string, string[]> = { data_open: OPEN, data_units: [...OPEN, "facts.ranked_place", "facts.units"], data_money: [...OPEN, "facts.order_lines", "facts.orders", "facts.ranked_money", "facts.ranked_place", "facts.refund_lines", "facts.refunds", "facts.units"] }
/** These give nothing until the question says what the person may see. */
const GUARDED = ["facts.ads_money", "facts.costs", "facts.measures", "facts.order_lines", "facts.orders", "facts.ranked_money", "facts.ranked_place", "facts.refund_lines", "facts.refunds", "facts.units"]
const LOGINS = { data_open: "none", data_units: "units", data_money: "money" } as const
const reach = (login: string, more: Partial<Reach> = {}): Reach => ({ sales: LOGINS[login as "data_open"], channels: [], costs: false, ranking: false, measures: [], ...more })
const tables = async () => (await w.db.query<{ t: string }>("select n.nspname || '.' || c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r', 'v', 'm', 'p', 'f') and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_toast%' and c.relname not like 'pg_stat%' order by 1")).map((r) => r.t)

describe.each(Object.keys(MAY))("%s", (login) => {
  it("reads these tables and no others", async () => {
    const can: string[] = []
    for (const t of await tables()) if (await w.db.read(reach(login), (tx) => tx.query(`select * from ${t} limit 1`)).then(() => true, (e: Error) => { expect(e.message, t).toMatch(/permission denied/); return false })) can.push(t)
    expect(can.sort()).toEqual([...MAY[login]!].sort())
  })
  it("reads nothing guarded before it is said what the person may see", async () => {
    for (const t of GUARDED.filter((x) => MAY[login]!.includes(x))) expect(await w.db.read(reach(login), (tx) => tx.query(`select * from ${t} limit 1`)), t).toEqual([])
  })
  it("sees one channel, one kind of figure and only the open side of the ranking", async () => {
    const one = reach(login, { channels: ["online"], measures: ["business"] })
    for (const t of ["facts.orders", "facts.order_lines", "facts.refunds", "facts.refund_lines", "facts.units"].filter((x) => MAY[login]!.includes(x))) expect(await w.db.read(one, (tx) => tx.query(`select distinct channel from ${t}`)), t).toEqual([{ channel: "online" }])
    expect(await w.db.read(one, (tx) => tx.query("select distinct kind from facts.measures"))).toEqual([{ kind: "business" }])
    for (const c of ["place", "part", "confidence", "shop_action", "score", "sales_score", "commercial_score", "why_sales", "why_part"]) await expect(w.db.read(one, (tx) => tx.query(`select ${c} from facts.ranked`)), c).rejects.toThrow(/permission denied/)
    if (login === "data_units") expect(Object.keys((await w.db.read(one, (tx) => tx.query("select * from facts.units limit 1")))[0]!).sort()).toEqual(["channel", "choice_id", "day", "order_id", "product_id", "quantity"])
  })
  it("writes nothing, reads no file and has no rights of its own", async () => {
    const all = reach(login, { channels: ["till", "online"], costs: true, ranking: true, measures: ["money"] })
    for (const sql of ["update facts.products set name = 'x'", "delete from facts.stock", "create table facts.x (a int)", "create temp table x (a int)", "select pg_read_file('/etc/passwd')", "select pg_ls_dir('.')", "copy facts.products to program 'true'", "select lo_create(0)"]) await expect(w.db.read(all, (tx) => tx.query(sql)), sql).rejects.toThrow(/permission denied|read-only/)
    expect(await w.db.query("select rolsuper, rolcanlogin, rolcreaterole, rolbypassrls from pg_roles where rolname = $1", [login])).toEqual([{ rolsuper: false, rolcanlogin: false, rolcreaterole: false, rolbypassrls: false }])
    // Statistics of a guarded table hold its commonest values.
    expect(await w.db.read(all, (tx) => tx.query("select tablename from pg_stats where schemaname = 'facts' and tablename in ('orders', 'order_lines', 'refunds', 'refund_lines', 'costs', 'measures')"))).toEqual([])
  })
})
it("keeps nothing of one person's question for the next on the same connection", async () => {
  await w.db.read(reach("data_money", { channels: ["till", "online"], costs: true }), (tx) => tx.query("select 1"))
  await w.db.read(reach("data_money", { channels: ["till", "online"] }), () => { throw new Error("broken") }).catch(() => {})
  for (let i = 0; i < 12; i++) expect((await w.db.query<{ u: boolean; c: string | null }>("select current_user = session_user as u, nullif(current_setting('data.channels', true), '') as c"))[0]).toEqual({ u: true, c: null })
})
