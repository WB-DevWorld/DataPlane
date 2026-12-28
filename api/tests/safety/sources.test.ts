import { createHmac } from "node:crypto"
import { createServer } from "node:net"
import type { AddressInfo } from "node:net"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { Runner } from "../../src/intake/runner.js"
import { isInner, network } from "../../src/intake/network.js"
import { ORIGIN } from "../start.js"
import { stock, type World, world } from "./world.js"

// A name server that can be made to answer something else than the system's own.
const said = vi.hoisted(() => ({ address: null as string | null }))
vi.mock("node:dns/promises", async (real) => { const all = await real<typeof import("node:dns/promises")>(); return { ...all, lookup: async (...a: Parameters<typeof all.lookup>) => (said.address ? [{ address: said.address, family: 4 }] : all.lookup(...a)) } })

let w: World, files = 0
const was = process.env.INNER_HOSTS
beforeAll(async () => { delete process.env.INNER_HOSTS; w = await world(); files = await stock(w) }, 60_000)
afterAll(async () => { if (was !== undefined) process.env.INNER_HOSTS = was; await w?.stop() })
const feed = async (name: string, answer: string, settings: Record<string, string> = {}) => {
  w.app.get(Runner).fetch = async () => new Response(answer)
  const { json, text } = await w.send("super-admin", "/sources", { kind: "json-feed", name, shop: "safe", settings: { address: "https://feed.example/x", ...settings }, secrets: { key: "SENTINEL-KEY" } })
  expect(json?.id, text).toBeTruthy(); return json.id as number
}
const run = async (role: "super-admin" | "data-admin", id: number, set: string) => { await w.send(role, `/sources/${id}/${set}/fetch`, {}); while (await w.runner.next()); }

describe("a data administrator", () => {
  const ORDERS = JSON.stringify([{ nr: "F1", at: "2026-03-09 10:00", state: "completed", sort: "pos", sum: 987654.32 }]), COLUMNS = "number = nr\nplaced_at = at\nstatus = state\nchannel = sort\ntotal = sum"
  it("gets nothing of the orders a source brings in, in its history either", async () => {
    const id = await feed("Orders", ORDERS.replace("completed\"", "completed\",\"x\":1").replace("987654.32", '"987654.32 no number"'), { columns: COLUMNS })
    await run("super-admin", id, "orders")
    const { json: runs } = await w.ask("data-admin", `/sources/runs?source=${id}`)
    for (const p of ["/sources", "/sources/runs", `/sources/${id}`, `/sources/runs/${runs[0].id}/refused`, "/quality"]) expect((await w.ask("data-admin", p)).text, p).not.toMatch(/987654|SENTINEL-KEY/)
    expect(runs[0]).toMatchObject({ refused: 1 })
  })
  it("a new question to a source needs the key again", async () => {
    const id = await feed("Turned", ORDERS, { columns: COLUMNS })
    await w.send("data-admin", `/sources/${id}`, { settings: { address: "https://feed.example/x", columns: "number = nr\nname = sum" } }, "PATCH")
    await run("data-admin", id, "products")
    expect((await w.ask("viewer", "/tables/products?q=98765")).text).not.toContain("987654")
  })
  it("no refusal tells about a stored order", async () => {
    const up = await w.ask("data-admin", `/uploads?source=${files}&name=o.csv`, { method: "POST", body: "number,placed_at,status,channel,total\nTILL-NR-20,2020-01-01,completed,pos,1\n" })
    const { json } = await w.send("data-admin", `/uploads/${up.json.id}/store`, { record: "orders", columns: { number: "number", placed_at: "placed_at", status: "status", channel: "channel", total: "total" } })
    while (await w.runner.next());
    const { text } = await w.ask("data-admin", `/sources/runs/${json.run}/refused`), [o] = await w.db.query<{ day: string }>("select day from facts.orders where number = 'TILL-NR-20'")
    expect(text).toContain("reason"); expect(text).not.toContain(o!.day)
  })
  it("no fault quotes a cell", async () => {
    const id = await feed("Broken", 'number,placed_at,status,channel,total\n1,2026-03-01,completed,pos,987654.32"\n')
    await run("super-admin", id, "orders")
    const { text } = await w.ask("data-admin", `/sources/runs?source=${id}`)
    expect(text).toContain("failed"); expect(text).not.toContain("987654")
  })
})
describe("keys", () => {
  it("are shown nowhere, and go to no new address", async () => {
    const id = await feed("Keys", "[]")
    for (const p of ["/sources", `/sources/${id}`, "/sources/runs", "/people/actions", "/quality"]) expect((await w.ask("super-admin", p)).text, p).not.toContain("SENTINEL-KEY")
    expect((await w.db.query<{ s: Buffer }>("select secret as s from intake.sources where id = $1", [id]))[0]!.s.toString("latin1")).not.toContain("SENTINEL")
    for (const body of [{ settings: { address: "https://other.example/x" } }, { settings: { address: "https://other.example/x" }, secrets: { key: "" } }, { settings: { address: "https://other.example/x" }, secrets: {} }]) expect((await w.send("super-admin", `/sources/${id}`, body, "PATCH")).status).toBe(400)
    for (const address of ["ftp://a.example", "javascript:x", "file:///etc/passwd", "https://u:p@a.example"]) expect((await w.send("super-admin", "/sources", { kind: "json-feed", name: address, shop: "safe", settings: { address } })).status, address).toBe(400)
  })
  it("stand in no line of the log", async () => {
    const lines: string[] = [], log = vi.spyOn(console, "error").mockImplementation((...a) => { lines.push(a.join(" ")) })
    const id = await feed("Log", "[]"); w.app.get(Runner).fetch = async () => { throw new Error("SENTINEL-KEY in a fault") }
    await run("super-admin", id, "products"); log.mockRestore()
    expect(lines.join()).toContain("run_failed"); expect(lines.join()).not.toContain("SENTINEL")
    expect((await w.ask("super-admin", `/sources/runs?source=${id}`)).text).not.toContain("SENTINEL")
  })
})
describe("the way out", () => {
  it("leads to no inner address, however it is written", async () => {
    const go = network(async () => { throw new Error("went out") }, async () => {})
    for (const host of ["127.0.0.1", "localhost", "2130706433", "0x7f.1", "0177.0.0.1", "127.1", "0.0.0.0", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "[::1]", "[::]", "[::ffff:127.0.0.1]", "[::ffff:7f00:1]", "[::ffff:a9fe:a9fe]", "[0:0:0:0:0:ffff:10.0.0.1]", "[fd00::1]", "[fe80::1]", "[64:ff9b::7f00:1]", "127.0.0.1."]) await expect(go(`https://${host}/`), host).rejects.toThrow(/inside our own network|can't be found/)
    for (const address of ["http://8.8.8.8/", "file:///etc/passwd", "https://u:p@8.8.8.8/", "data:,x"]) await expect(go(address), address).rejects.toThrow(/must start with https/)
  })
  it("knows inner addresses in every spelling", () => { for (const ip of ["2002:7f00:1::1", "64:ff9b:1::7f00:1", "::7f00:1", "fec0::1"]) expect(isInner(ip), ip).toBe(true) })
  it("follows nobody who sends us on", async () => {
    let calls = 0
    const go = network(async () => { calls++; return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } }) }, async () => {})
    await expect(go("https://8.8.8.8/")).rejects.toThrow(/sends us on/); expect(calls).toBe(1)
  })
  it("connects to the address that was checked", async () => {
    let came = 0
    const server = createServer((c) => { came++; c.destroy() }); await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
    // Out there nobody may answer for a minute. A connection to this computer would be here at once.
    said.address = "8.8.8.8"
    try { await Promise.race([network(fetch, async () => {})(`https://localhost:${(server.address() as AddressInfo).port}/`).catch(() => {}), new Promise((r) => setTimeout(r, 3000))]) } finally { said.address = null; server.close() }
    expect(came).toBe(0)
  }, 30_000)
})
describe("calls of other systems", () => {
  it("count only with the right signature, and lead to one fetch a minute", async () => {
    const id = await feed("Hook", "[]"), { json: { secret } } = await w.send("super-admin", `/sources/${id}/webhook`, {}), body = '{"a":1}', sign = (b: string, s = secret) => createHmac("sha256", s).update(b).digest("hex")
    const call = (headers: Record<string, string>, to: number | string = id) => w.ask(null, `/hooks/${to}`, { method: "POST", body, headers })
    for (const h of [{}, { "x-signature-256": "" }, { "x-signature-256": sign("other") }, { "x-signature-256": sign(body, "") }, { "x-signature-256": sign(body, "undefined") }, { "x-signature-256": "0".repeat(64) }, { "x-wc-webhook-signature": "A".repeat(43) + "=" }]) expect((await call(h as Record<string, string>)).status).toBe(401)
    expect((await call({ "x-signature-256": sign(body) }, files)).status).toBe(401)
    expect((await call({ "x-signature-256": sign(body) }, "constructor")).status).toBe(401)
    await w.db.query("update intake.datasets set active = true where source_id = $1 and name = 'products'", [id])
    for (let i = 0; i < 5; i++) expect((await call({ "x-signature-256": sign(body) })).text).toBe('{"ok":true}')
    expect(await w.db.query("select 1 from intake.runs where source_id = $1 and why = 'call'", [id])).toHaveLength(1)
    await w.ask("super-admin", `/sources/${id}/webhook`, { method: "DELETE" }); expect((await call({ "x-signature-256": sign(body) })).status).toBe(401)
  })
})
describe("rights of others", () => {
  const PUT = (who: string, id: string, body: object) => w.sendAs(who, `/people/${id}`, body, "PUT")
  it("can't be given or taken by somebody who doesn't hold them", async () => {
    const owner = await w.person("owner"), top = await w.person("super-admin"), less = await w.person("owner", { without: ["costs.see"] }), other = "abababab-abab-4bab-8bab-abababababab"
    expect((await PUT(owner, top, { name: "x", role: "viewer" })).status).toBe(403)
    expect((await PUT(owner, other, { name: "x", role: "super-admin" })).status).toBe(403)
    expect((await PUT(owner, other, { name: "x", role: "viewer", also: ["sources.manage"] })).status).toBe(403)
    expect((await PUT(less, other, { name: "x", role: "management" })).status).toBe(403)
    expect((await PUT(owner, owner, { name: "x", role: "owner" })).status).toBe(400)
    for (const role of ["constructor", "__proto__", "", "Super-Admin"]) expect((await PUT(top, other, { name: "x", role })).status, role).toBe(400)
    expect(await w.db.query("select 1 from app.people where id = $1", [other])).toEqual([])
    expect((await w.as(top, "/views", { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: '{"name":"a","address":"/x","person":"1"}' })).status).toBe(400)
  })
})
