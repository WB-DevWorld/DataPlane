import { describe, expect, it } from "vitest"
import { cloudflare } from "../../src/intake/kinds/cloudflare.js"
import { KINDS } from "../../src/intake/kinds/index.js"
import { jsonFeed } from "../../src/intake/kinds/json-feed.js"
import { umamiVisits as umami } from "../../src/intake/kinds/umami.js"
import { isRecord } from "../../src/intake/records.js"
import { type Asked, fetchAll, pretend, troubleOf } from "./pretend.js"

it("every kind has its own name, and offers what can be stored", () => {
  expect(new Set(KINDS.map((k) => k.kind)).size).toBe(KINDS.length)
  for (const k of KINDS) { expect(new Set(k.offers.map((o) => o.name)).size).toBe(k.offers.length); for (const o of k.offers) { expect(isRecord(o.record)).toBe(true); for (const a of o.after ?? []) expect(k.offers.some((x) => x.name === a)).toBe(true) } }
})

describe("cloudflare", () => {
  const ID = "0123456789abcdef0123456789abcdef", SET = { zones: `example.com ${ID}` }, KEY = { token: "t1" }
  const zones = (z: unknown) => ({ data: { viewer: { zones: [z] } }, errors: null })
  const server = ({ body, headers }: Asked) => {
    expect(headers.authorization).toBe("Bearer t1"); const q = JSON.parse(body); expect(q.variables).toEqual({ zone: ID })
    if (q.query.includes("settings")) return zones({ settings: { days: { enabled: true, notOlderThan: 40 * 86400, maxDuration: 40 * 86400, maxPageSize: 1000 }, visits: { enabled: true, notOlderThan: 5 * 86400, maxDuration: 86400, maxPageSize: 1000 } } })
    if (q.query.includes("Adaptive")) return zones({ found: [{ sum: { visits: 7 } }] })
    const [, first, last, all] = /date_geq: "(.+?)", date_leq: "(.+?)"()/.exec(q.query)!, found = []
    for (let t = Date.parse(first!); t <= Date.parse(last!); t += 86_400_000) found.push({ dimensions: { date: new Date(t).toISOString().slice(0, 10) }, sum: { requests: 100, pageViews: 40, threats: 3 }, uniq: { uniques: 20 } })
    return zones({ found, all })
  }
  it("gives figures for each day, and reads the last days again", async () => {
    const { rows, cursor, error } = await fetchAll(cloudflare, pretend(SET, KEY, server).work, "days"), of = (n: string) => rows.measures!.filter((m) => m.name === n)
    expect(error).toBeUndefined()
    expect([of("Requests").length, of("Visits").length]).toEqual([39, 4])
    expect(of("Threats")[0]).toMatchObject({ kind: "security", about: "example.com", value: 3 }); expect(of("Requests").at(-1)).toMatchObject({ kind: "system", at: "2026-12-19T00:00:00.000Z" })
    expect(cursor).toEqual({ [ID]: "2026-12-18" })
    expect((await fetchAll(cloudflare, pretend(SET, KEY, server).work, "days", cursor)).rows.measures!.filter((m) => m.name === "Requests")).toHaveLength(2)
  })
  it("goes on after a break, and leaves a day without figures out", async () => {
    let calls = 0
    const { work } = pretend(SET, KEY, (a) => (++calls === 3 ? "broken" : server(a))), first = await fetchAll(cloudflare, work, "days")
    expect(first.cursor).toEqual({ [ID]: "2026-12-11" })
    const none = await fetchAll(cloudflare, pretend(SET, KEY, (a) => (a.body.includes("settings") ? server(a) : zones({ found: [] }))).work, "days", first.cursor); expect(none.rows.measures).toEqual([]); expect(none.error).toBeUndefined()
  })
  it("explains refusals", async () => {
    expect(await troubleOf(cloudflare.test(pretend(SET, KEY, () => 403).work))).toMatch(/Check the token/)
    expect(await troubleOf(cloudflare.test(pretend(SET, KEY, () => ({ data: null, errors: [{ message: "zone does not have access to the path" }] })).work))).toMatch(/right to read analytics/)
    expect(await troubleOf(cloudflare.test(pretend({ zones: "example.com" }, KEY, server).work))).toMatch(/on its own line/)
  })
})

describe("umami", () => {
  const SET = { address: "https://umami.example", website: "11111111-2222-3333-4444-555555555555", site: "example.com" }
  const server = (shape: (n: number) => unknown) => ({ url, headers, body }: Asked) => {
    if (url.pathname === "/api/auth/login") return JSON.parse(body).password === "p1" ? { token: "tok" } : 401
    if (!["Bearer umami_1", "Bearer tok"].includes(headers.authorization ?? "")) return 401
    if (url.pathname.endsWith("/daterange")) return { startDate: "2026-11-01T08:00:00Z", endDate: "2026-12-20T00:00:00Z" }
    expect(Number(url.searchParams.get("endAt")) - Number(url.searchParams.get("startAt"))).toBe(86_399_999)
    return { visits: shape(5), visitors: shape(4), pageviews: shape(9) }
  }
  it("gives visits for each day in both versions of the answer", async () => {
    for (const shape of [(n: number) => n, (n: number) => ({ value: n, prev: 0 })]) {
      const { rows, cursor } = await fetchAll(umami, pretend(SET, { key: "umami_1" }, server(shape)).work, "visits")
      expect(rows.visits).toHaveLength(49); expect(rows.visits![0]).toMatchObject({ day: "2026-11-01", visits: 5, visitors: 4, views: 9 }); expect(cursor).toEqual({ next: "2026-12-18" })
    }
    expect(umami.reading!(SET)).toEqual({ property: "example.com" })
  })
  it("goes on after a break", async () => {
    let calls = 0
    const first = await fetchAll(umami, pretend(SET, { key: "umami_1" }, (a) => (++calls === 35 ? "broken" : server((n) => n)(a))).work, "visits"); expect(first.cursor).toEqual({ next: "2026-12-01" })
    expect((await fetchAll(umami, pretend(SET, { key: "umami_1" }, server((n) => n)).work, "visits", first.cursor)).rows.visits![0]!.day).toBe("2026-12-01")
  })
  it("signs in by name, and in the cloud with the cloud's header", async () => {
    expect(await umami.test(pretend({ ...SET, user: "viewer" }, { password: "p1" }, server((n) => n)).work)).toMatch(/yesterday: 5/)
    const cloud = pretend({ ...SET, address: "https://api.umami.is/v1" }, { key: "api_1" }, () => ({ visits: 1 })); await umami.test(cloud.work)
    expect(cloud.asked[0]!.url.pathname).toMatch(/^\/v1\/websites\//); expect(cloud.asked[0]!.headers["x-umami-api-key"]).toBe("api_1")
  })
  it("explains refusals, and says nothing where nothing was counted", async () => {
    expect(await troubleOf(umami.test(pretend({ ...SET, user: "viewer" }, { password: "no" }, server((n) => n)).work))).toMatch(/refuses this user name/)
    expect(await troubleOf(umami.test(pretend(SET, { key: "bad" }, server((n) => n)).work))).toMatch(/refuses our key/)
    expect((await fetchAll(umami, pretend(SET, { key: "umami_1" }, () => ({ startDate: null })).work, "visits")).batches).toEqual([])
  })
})

describe("other web address", () => {
  const SET = { address: "https://feed.example/list" }
  it("reads JSON and CSV by usual names", async () => {
    const orders = [{ order_id: 1, created_utc: "2026-12-01 10:00", status: "completed", source: "vitepos", total: "12.50", customer_name: "Ama Mensah" }]
    for (const answer of [() => orders, () => ({ page: 1, data: orders }), () => new Response("order_id;created_utc;status;source;total;customer_name\n1;2026-12-01 10:00;completed;vitepos;12.50;Ama Mensah\n")]) {
      const { rows, batches } = await fetchAll(jsonFeed, pretend(SET, {}, answer).work, "orders")
      expect(rows.orders).toEqual([expect.objectContaining({ number: "1", channel: "till", total: 12.5 })]); expect(JSON.stringify(batches)).not.toContain("Ama")
    }
  })
  it("finds a list deep inside, with named columns and a key in a header", async () => {
    const p = pretend({ ...SET, list: "data.items", header: "X-Api-Key", columns: "name = metric\nat=when\nvalue = v" }, { key: "k1" }, ({ headers }) => (headers["X-Api-Key"] === "k1" ? { data: { items: Array.from({ length: 2500 }, (_, i) => ({ metric: "Load", when: new Date(1.7e12 + i * 1000).toISOString(), v: i })) } } : 401))
    const { rows, batches } = await fetchAll(jsonFeed, p.work, "measures"); expect(rows.measures).toHaveLength(2500); expect(batches).toHaveLength(3)
    expect(await jsonFeed.test(p.work)).toMatch(/2500 rows.*They fit: Other figures/)
  })
  it("takes an empty list, and explains what is wrong", async () => {
    for (const empty of [[], { data: [] }, new Response("")]) expect(await fetchAll(jsonFeed, pretend(SET, {}, () => empty).work, "stock")).toMatchObject({ batches: [], error: undefined })
    const wrong = async (answer: unknown, settings = {}) => (await fetchAll(jsonFeed, pretend({ ...SET, ...settings }, {}, () => answer).work, "stock")).error
    expect(await wrong(new Response("<html>"))).toMatchObject({ message: expect.stringMatching(/web page/) })
    expect(await wrong([{ a: 1 }])).toMatchObject({ message: expect.stringMatching(/needs a column for: number/) })
    expect(await wrong([{ a: 1 }], { columns: "number = b" })).toMatchObject({ message: expect.stringMatching(/no column named b/) })
    expect(await wrong([{ a: 1 }], { address: "https://feed.example/list?api_key=s3cret" })).toMatchObject({ message: expect.not.stringMatching(/s3cret/) })
    expect(await wrong(401)).toMatchObject({ message: expect.stringMatching(/refuses our key/) })
  })
})
