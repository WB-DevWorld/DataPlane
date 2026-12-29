import { readSheet } from "read-excel-file/node"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { ROLES, type Role } from "../../src/access/rights.js"
import { addresses, COSTS, MONEY_FIGURE, ONLINE, RANKED, stock, tableNames, TILL, type World, world } from "./world.js"

/**
 * Who may use which address, written down by hand from docs/SECURITY.md and not taken from the code. A new address or
 * table fails here until somebody decides: add one line.
 */
const ALL = Object.keys(ROLES) as Role[], LEAD: Role[] = ["super-admin", "owner", "management"], UNITS: Role[] = [...LEAD, "store-manager", "online-manager", "sales-analyst", "stock-manager"], ORDERS = UNITS.filter((r) => r !== "stock-manager")
const LOOK: Role[] = [...LEAD, "data-admin"], KEEP: Role[] = ["super-admin", "data-admin"], PEOPLE: Role[] = ["super-admin", "owner"], LOAD: Role[] = ALL.filter((r) => r !== "viewer" && r !== "data-admin")
const WHO: Record<string, Role[] | "everybody"> = {
  "GET /healthz": "everybody", "GET /visitor": "everybody", "GET /auth/:step": "everybody", "POST /auth/sign-out": "everybody", "POST /hooks/:source": "everybody",
  "GET /me": ALL, "GET /filters": ALL, "GET /measures": ALL, "GET /freshness": ALL, "GET /views": ALL, "POST /views": ALL, "DELETE /views/:id": ALL,
  "GET /findings": ALL, "GET /products/:id": ALL, "GET /search": ALL, "GET /search/words": ALL, "GET /visits": ALL, "GET /ads": ALL,
  "GET /sales": UNITS, "GET /sales/time": UNITS, "GET /sales/by": UNITS, "GET /orders/:id": ORDERS,
  "GET /people": PEOPLE, "PUT /people/:id": PEOPLE, "GET /people/actions": PEOPLE,
  "GET /quality": LOOK, "GET /sources": LOOK, "GET /sources/kinds": LOOK, "GET /sources/runs": LOOK,
  "GET /sources/runs/:id/refused": KEEP, "GET /sources/:id": KEEP, "POST /sources": KEEP, "PATCH /sources/:id": KEEP, "POST /sources/:id/disconnect": KEEP, "POST /sources/:id/webhook": KEEP, "DELETE /sources/:id/webhook": KEEP,
  "POST /sources/:id/test": KEEP, "PATCH /sources/:id/:set": KEEP, "POST /sources/:id/:set/fetch": KEEP,
  "GET /uploads/records": KEEP, "POST /uploads": KEEP, "POST /uploads/package": KEEP, "GET /uploads/:id/columns": KEEP, "POST /uploads/:id/check": KEEP, "POST /uploads/:id/store": KEEP,
  "GET /workbench/lists": LOAD, "POST /workbench/lists": LOAD, "GET /workbench/lists/:id": LOAD, "DELETE /workbench/lists/:id": LOAD, "POST /workbench/lists/:id/save": LOAD, "POST /workbench/lists/:id/name": LOAD, "POST /workbench/lists/:id/copy": LOAD, "POST /workbench/lists/:id/back": LOAD, "POST /workbench/lists/:id/send": LOAD, "POST /workbench/lists/:id/export": LOAD,
  "GET /workbench/lists/:id/versions": LOAD, "POST /workbench/lists/:id/versions": LOAD, "POST /workbench/lists/:id/versions/:version/restore": LOAD, "DELETE /workbench/lists/:id/versions/:version": LOAD,
  "GET /workbench/offers": LOAD, "POST /workbench/offers/:offer/look": LOAD, "POST /workbench/bring": LOAD, "POST /workbench/files": LOAD, "POST /workbench/files/:id/bring": LOAD,
}
const TABLES: Record<string, Role[]> = { products: ALL, orders: ORDERS, "search-pages": ALL, "search-words": ALL, together: UNITS, ranking: ALL, ads: ALL, listings: ALL }
/** What must stand nowhere in any answer to this role. */
const NEVER: Record<Role, string[]> = {
  "super-admin": [], owner: [], management: [], "sales-analyst": [...COSTS, "STAFF-770077"], "store-manager": [...ONLINE, ...COSTS, ...RANKED], "online-manager": [...TILL, ...COSTS, ...RANKED],
  "stock-manager": [...TILL, ...ONLINE, "SENTINEL-RANK-SALES", ...MONEY_FIGURE], marketing: [...TILL, ...ONLINE, ...COSTS, ...RANKED, ...MONEY_FIGURE], viewer: [...TILL, ...ONLINE, ...COSTS, ...RANKED, ...MONEY_FIGURE], "data-admin": [...TILL, ...ONLINE, ...COSTS, ...RANKED, ...MONEY_FIGURE],
}
let w: World
beforeAll(async () => { w = await world(); await stock(w) }, 60_000)
afterAll(() => w?.stop())

const decided = (q: { name: string }) => (/^GET \/(tables|download)\/:table /.test(q.name) ? Object.hasOwn(TABLES, q.name.split(" ")[2]!) : Object.hasOwn(WHO, q.name))
/** The addresses with every table, and a number that exists where reading, and none where something would change. */
function questions() {
  const out: { name: string; method: string; path: string; who: Role[] | "everybody" }[] = []
  for (const name of addresses(w)) {
    const [method, path] = name.split(" ") as [string, string]
    if (path.endsWith("/:table")) { for (const t of tableNames()) { const load = path.startsWith("/download"), who = TABLES[t] ?? []; for (const as of load ? ["csv", "xlsx"] : [""]) out.push({ name: `${name} ${t} ${as}`, method, path: `${path.replace(":table", t)}?size=200${as && `&as=${as}`}`, who: load ? who.filter((r) => LOAD.includes(r)) : who }) } continue }
    const at = path.replace(":id", method === "GET" ? "1" : "0").replace(":set", "none").replace(":step", "none").replace(":source", "0")
    out.push({ name, method, path: `${at}${name === "GET /sales/by" ? "?by=category" : name === "POST /uploads" ? "?source=0&name=a.csv" : ""}`, who: WHO[name] ?? [] })
  }
  // One without a decision fails once, in the first test, and not again for every role.
  return out.filter(decided)
}
const ask = (role: Role | null, q: { method: string; path: string }) => (q.method === "GET" ? w.ask(role, q.path) : w.send(role, q.path, {}, q.method))

it("has a decision for every address and every table", () => {
  expect(addresses(w).filter((a) => !a.endsWith("/:table"))).toEqual(Object.keys(WHO).sort())
  expect(tableNames().sort()).toEqual(Object.keys(TABLES).sort())
})
describe("each role", () => {
  it.each(ALL)("%s gets what it may, and nothing else", async (role) => {
    for (const q of questions()) {
      const { status, text, bytes, headers } = await ask(role, q), may = q.who === "everybody" || q.who.includes(role)
      if (q.who !== "everybody") expect([401, 403].includes(status), `${role} ${q.name}: ${status} ${text.slice(0, 200)}`).toBe(!may)
      expect(status, `${q.name} ${text.slice(0, 200)}`).toBeLessThan(500)
      const all = text + (q.path.includes("as=xlsx") && status === 200 ? JSON.stringify(await readSheet(bytes)) : "")
      for (const x of NEVER[role]) expect(all.includes(x), `${role} ${q.name} shows ${x}`).toBe(false)
      expect(headers.get("cache-control"), q.name).toMatch(/no-store/)
      expect(headers.get("access-control-allow-origin"), q.name).toBeNull()
    }
  }, 60_000)
  it("shows the hidden values to somebody who may see them, so the search above means something", async () => {
    const all = (await Promise.all(["/tables/orders?size=200&last=all", "/tables/ranking?last=all", "/filters", "/orders/1", "/orders/2", "/measures?from=2026-03-01&to=2026-03-31", "/products/3?last=all"].map((p) => w.ask("super-admin", p)))).map((a) => a.text).join()
    for (const x of [...TILL, ...ONLINE, ...COSTS, ...RANKED, ...MONEY_FIGURE]) expect(all, x).toContain(x)
  })
})
it("gives nothing to somebody without a role, switched off, with an unknown role, or not signed in", async () => {
  const off = await w.person("super-admin", { active: false }), odd = await w.person("super-admin")
  await w.db.query("update app.people set role = 'constructor' where id = $1", [odd])
  for (const [who, code] of [[null, 401], ["12345678-1234-4234-8234-123456789012", 403], [off, 403], [odd, 403]] as const) for (const q of questions()) {
    if (q.who === "everybody") continue
    const a = q.method === "GET" ? await w.as(who, q.path) : await w.sendAs(who, q.path, {}, q.method)
    expect(a.status, `${who} ${q.name}`).toBe(code)
    expect(Object.keys(a.json), q.name).toEqual(["error"])
  }
}, 60_000)
