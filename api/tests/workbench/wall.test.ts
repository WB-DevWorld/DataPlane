import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { ALL_RIGHTS, type Right, type Role, ROLES } from "../../src/access/rights.js"
import { OFFERS } from "../../src/workbench/offers.js"
import { COSTS, MONEY_FIGURE, ONLINE, RANKED, stock, TILL, type World, world } from "../safety/world.js"

let w: World, jo: string, ann: string
beforeAll(async () => { w = await world(); await stock(w); jo = await w.person("super-admin"); ann = await w.person("super-admin") }, 60_000)
afterAll(() => w?.stop())

const everything = { id: "99999999-9999-4999-8999-999999999999", rights: new Set<string>(ALL_RIGHTS) }
const tables = async () => (await w.db.query<{ s: string; t: string }>("select n.nspname as s, n.nspname || '.' || quote_ident(c.relname) as t from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r', 'v', 'm', 'p', 'f') and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_toast%' and c.relname not like 'pg_stat%' order by 1, 2"))
/** Prints of every table outside the workbench, to see that nothing changed. The log of actions grows, as it should. */
const prints = async () => Object.fromEntries(await Promise.all((await tables()).filter((t) => t.s !== "bench" && t.t !== "app.actions" && t.t !== "app.people").map(async ({ t }) => [t, (await w.db.query(`select count(*)::int as n, md5(coalesce(string_agg(x::text, '|' order by x::text), '')) as p from ${t} x`))[0]])))

describe("the wall around the workbench", () => {
  it("lets its login read, write, change or delete nothing outside, whatever rights the person has", async () => {
    const outside = (await tables()).filter((t) => t.s !== "bench")
    expect(outside.length).toBeGreaterThan(30)
    for (const { t } of outside) for (const sql of [`select * from ${t} limit 1`, `delete from ${t}`, `insert into ${t} default values`, `truncate ${t}`, `alter table ${t} add column x int`, `drop table ${t}`]) await expect(w.db.bench(everything, (tx) => tx.query(sql)), sql).rejects.toThrow(/permission denied|must be owner|is not a table|is not a view/)
    for (const { s, name, c } of await w.db.query<{ s: string; name: string; c: string }>("select distinct on (table_schema, table_name) table_schema as s, table_name as name, column_name as c from information_schema.columns where table_schema in ('facts', 'intake', 'app') order by 1, 2")) await expect(w.db.bench(everything, (tx) => tx.query(`update ${s}."${name}" set "${c}" = null`)), name).rejects.toThrow(/permission denied/)
    for (const sql of ["create schema x", "create table public.x (a int)", "create table facts.x (a int)", "create table bench.x (a int)", "select pg_read_file('/etc/passwd')", "copy bench.lists to program 'true'"]) await expect(w.db.bench(everything, (tx) => tx.query(sql)), sql).rejects.toThrow(/permission denied/)
  })
  it("gives its login no way to another one", async () => {
    expect(await w.db.query("select rolsuper, rolcanlogin, rolcreaterole, rolbypassrls from pg_roles where rolname = 'data_bench'")).toEqual([{ rolsuper: false, rolcanlogin: false, rolcreaterole: false, rolbypassrls: false }])
    expect(await w.db.query("select 1 from pg_auth_members m join pg_roles r on r.oid = m.member where r.rolname = 'data_bench'")).toEqual([])
  })
  it("lets the logins that read the business data see nothing of the workbench", async () => {
    for (const sales of ["none", "units", "money"] as const) for (const { t } of (await tables()).filter((t) => t.s === "bench")) await expect(w.db.read({ sales, channels: ["till", "online"], costs: true, ranking: true, measures: [] }, (tx) => tx.query(`select * from ${t}`)), t).rejects.toThrow(/permission denied/)
  })
  it("leaves the original data as it was, whatever is done to a copy", async () => {
    const before = await prints(), { json: made } = await w.sendAs(jo, "/workbench/bring", { offer: "all-products", into: { name: "Copy" } }), at = `/workbench/lists/${made.id}`
    const { json: l } = await w.as(jo, at)
    expect(l.ids).toHaveLength(12)
    expect((await w.sendAs(jo, `${at}/save`, { save: "12345678", revision: l.revision, cells: l.ids.map((i: number) => [i, { c3: "Changed" }]), order: { at: 0, gone: 6, put: [] } })).status).toBe(201)
    expect((await w.sendAs(jo, `${at}/send`, { rows: l.ids.slice(6, 8), into: { name: "Other" } })).status).toBe(201)
    expect((await w.as(jo, at, { method: "DELETE", headers: { origin: "http://localhost:3000" } })).status).toBe(200)
    expect(await prints()).toEqual(before)
  })
})

describe("one person's lists", () => {
  it("can't be opened, changed, exported or named by another, not even a super administrator", async () => {
    const { json: { id } } = await w.sendAs(jo, "/workbench/bring", { offer: "categories", into: { name: "SECRET-NAME" } }), { json: l } = await w.as(jo, `/workbench/lists/${id}`), { json: [v] } = await w.as(jo, `/workbench/lists/${id}/versions`), mine = (await w.sendAs(ann, "/workbench/lists", { name: "Ann's" })).json.id, at = `/workbench/lists/${id}`
    const tries: [string, unknown, string][] = [[at, null, "GET"], [`${at}/save`, { save: "12345678", revision: l.revision, order: { at: 0, gone: 1, put: [] } }, "POST"], [`${at}/name`, { name: "x" }, "POST"], [`${at}/copy`, { name: "x" }, "POST"], [`${at}/send`, { rows: [l.ids[0]], into: { list: mine } }, "POST"], [`${at}/send`, { rows: [l.ids[0]], into: { name: "x" } }, "POST"], [`${at}/export`, { as: "csv" }, "POST"], [`${at}/export`, { as: "xlsx" }, "POST"], [`${at}/versions`, null, "GET"], [`${at}/versions`, { name: "x" }, "POST"], [`${at}/versions/${v.id}/restore`, {}, "POST"], [`${at}/back`, {}, "POST"], [at, {}, "DELETE"]]
    for (const [path, body, method] of tries) { const a = body === null ? await w.as(ann, path) : await w.sendAs(ann, path, body, method); expect(a.status, `${method} ${path} ${a.text}`).toBe(404); expect(a.text).not.toContain("SECRET-NAME") }
    expect((await w.sendAs(ann, "/workbench/bring", { offer: "categories", into: { list: id } })).status).toBe(404)
    await w.sendAs(ann, `/workbench/lists/${mine}/versions/${v.id}/restore`, {})
    await w.sendAs(ann, `${at}/versions/${v.id}`, {}, "DELETE")
    expect((await w.as(ann, `/workbench/lists/${mine}`)).json.ids).toEqual([])
    expect((await w.as(ann, "/workbench/lists")).text).not.toContain("SECRET-NAME")
    const again = (await w.as(jo, at)).json
    expect([again.name, again.revision, again.cells, (await w.as(jo, `${at}/versions`)).json.length]).toEqual([l.name, l.revision, l.cells, 1])
  })
  it("keep an uploaded file from others", async () => {
    const f = await w.as(jo, "/workbench/files?name=a.csv", { method: "POST", body: "name\nx\n", headers: { origin: "http://localhost:3000" } })
    expect((await w.sendAs(ann, `/workbench/files/${f.json.id}/bring`, { into: { name: "x" }, sheets: [{ sheet: 0, heading: 0 }] })).status).toBe(404)
  })
})

describe("what a role may not see", () => {
  const NEVER: Partial<Record<Role, string[]>> = { "sales-analyst": [...COSTS, "STAFF-770077"], "store-manager": [...ONLINE, ...COSTS, ...RANKED], "online-manager": [...TILL, ...COSTS, ...RANKED], "stock-manager": [...TILL, ...ONLINE, "SENTINEL-RANK-SALES", ...MONEY_FIGURE], marketing: [...TILL, ...ONLINE, ...COSTS, ...RANKED, ...MONEY_FIGURE] }
  it.each(Object.keys(NEVER) as Role[])("never comes into a list of the role %s, nor can it be asked for", async (role) => {
    const me = await w.person(role), { json: mine } = await w.as(me, "/workbench/offers"), can = new Map<string, string[]>(mine.map((o: { id: string; columns: { id: string }[] }) => [o.id, o.columns.map((c) => c.id)]))
    for (const [id, offer] of Object.entries(OFFERS)) {
      const query = { last: "all" }, a = await w.sendAs(me, "/workbench/bring", { offer: id, query, into: { name: id } })
      if (!can.has(id)) { expect(a.status, `${id} ${a.text}`).toBe(403); continue }
      // Some have no rows in this made-up world.
      if (a.status === 400) { expect(a.text, id).toContain("no rows"); continue }
      expect(a.status, `${id} ${a.text}`).toBe(201)
      const all = (await w.as(me, `/workbench/lists/${a.json.id}`)).text + (await w.sendAs(me, `/workbench/lists/${a.json.id}/export`, { as: "csv" })).text + (await w.sendAs(me, `/workbench/offers/${id}/look`, { query })).text
      for (const x of NEVER[role]!) expect(all.includes(x), `${role} ${id} ${x}`).toBe(false)
      for (const c of offer.columns.filter((c) => !can.get(id)!.includes(c.id))) for (const path of [`/workbench/offers/${id}/look`]) expect((await w.sendAs(me, path, { columns: [c.id], query })).status, `${id} ${c.id}`).toBe(403)
    }
  }, 60_000)
  it("closes a list when the person loses a right that its data came by, also in copies, moves and mixtures", async () => {
    const set = (without: Right[]) => w.db.query("update app.people set without = $2 where id = $1", [me, without]), me = await w.person("management")
    const bring = async (offer: string, columns: string[], into: object = { name: `${offer} ${columns}` }, query = {}) => (await w.sendAs(me, "/workbench/bring", { offer, columns, into, query: { last: "all", ...query } })).json.id as number
    const plain = await bring("products", ["name"]), cost = await bring("products", ["name", "cost"]), sales = await bring("products", ["gross"]), sold = await bring("products", ["name"], undefined, { show: "sold" }), sorted = await bring("products", ["name"], undefined, { sort: "gross" }), change = await bring("products", ["growth"]), orders = await bring("orders", ["number"]), staff = await bring("orders", ["staff"]), kept = await bring("all-products", ["name", "stock"])
    const mixed = await bring("products", ["name"]); await bring("products", ["cost"], { list: mixed })
    const l = (await w.as(me, `/workbench/lists/${cost}`)).json, moved = (await w.sendAs(me, `/workbench/lists/${cost}/send`, { rows: [l.ids[0]], into: { name: "moved" } })).json.id, copied = (await w.sendAs(me, `/workbench/lists/${cost}/copy`, { name: "copied" })).json.id
    const all = { plain, cost, sales, sold, sorted, change, orders, staff, kept, mixed, moved, copied }, closed = async () => (await Promise.all(Object.entries(all).map(async ([n, id]) => ((await w.as(me, `/workbench/lists/${id}`)).status === 404 ? n : null)))).filter(Boolean).sort()
    expect(await closed()).toEqual([])
    for (const [without, gone] of [[["costs.see"], ["copied", "cost", "mixed", "moved"]], [["sales.money"], ["change", "orders", "sales", "sorted", "staff"]], [["sales.units"], ["change", "orders", "sales", "sold", "sorted", "staff"]], [["staff.see"], ["staff"]], [["stock.see"], ["kept"]], [["channel.till"], ["change", "orders", "sales", "sold", "sorted", "staff"]]] as [Right[], string[]][]) {
      await set(without); expect(await closed(), without.join()).toEqual(gone)
      const { json } = await w.as(me, "/workbench/lists"); expect(json.closed).toBe(gone.length); expect(json.lists).toHaveLength(Object.keys(all).length - gone.length)
      for (const n of gone) expect((await w.sendAs(me, `/workbench/lists/${all[n as "cost"]}/export`, { as: "csv" })).status).toBe(404)
    }
    await set([]); expect(await closed()).toEqual([])
  })
  it("knows every column that a table of the screens gives", async () => {
    const other: Record<string, string[]> = { products: ["id"], orders: ["id"], "search-pages": ["product_id", "sure"], ranking: ["id"], together: ["a", "b"], listings: ["product_id"], ads: ["campaign"] }
    for (const t of ["products", "orders", "search-pages", "search-words", "together", "ranking", "ads", "listings"]) for (const role of ["super-admin", "marketing"] as const) {
      const row = (await w.ask(role, `/tables/${t}?last=all`)).json?.data?.rows?.[0]; if (!row) continue
      expect(Object.keys(row).filter((k) => !OFFERS[t]!.columns.some((c) => c.id === k) && !other[t]?.includes(k)), t).toEqual([])
    }
  })
  it("is only for the roles that may download, and an export needs that right as well", async () => {
    for (const r of Object.keys(ROLES) as Role[]) expect((ROLES[r].rights as readonly string[]).includes("workbench.use"), r).toBe((ROLES[r].rights as readonly string[]).includes("download"))
    const me = await w.person("viewer", { also: ["workbench.use"] }), { json: { id } } = await w.sendAs(me, "/workbench/bring", { offer: "products", columns: ["name"], into: { name: "x" } })
    expect((await w.as(me, `/workbench/lists/${id}`)).status).toBe(200)
    expect((await w.sendAs(me, `/workbench/lists/${id}/export`, { as: "csv" })).status).toBe(403)
  })
})
