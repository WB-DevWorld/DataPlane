import { exportPKCS8, generateKeyPair } from "jose"
import { describe, expect, it } from "vitest"
import { analytics } from "../../src/intake/kinds/analytics.js"
import { type Asked, fetchAll, pretend, troubleOf } from "./pretend.js"

const pair = await generateKeyPair("RS256", { extractable: true }), secrets = { key: JSON.stringify({ client_email: "reader@project.example", private_key: await exportPKCS8(pair.privateKey) }) }
const SET = { property: "123456789" }, NOW = "2026-12-20T12:00:00Z"
type Line = [string, string, string, number, number, number]
const row = (names: string[], figures: number[]) => ({ dimensionValues: names.map((value) => ({ value })), metricValues: figures.map((n) => ({ value: String(n) })) })
/** Google Analytics as its documentation describes it: numbers as text, days as 20261217, at most `most` rows a page. */
const server = (rowsOf: (day: string) => Line[], most = 250_000) => ({ url, headers, body }: Asked) => {
  if (url.hostname === "oauth2.googleapis.com") return { access_token: "pass" }
  expect(url.href).toBe("https://analyticsdata.googleapis.com/v1beta/properties/123456789:runReport"); expect(headers.authorization).toBe("Bearer pass")
  const q = JSON.parse(body), { startDate, endDate } = q.dateRanges[0]
  if (q.dimensions?.[0].name === "date") return { rows: [row(["20261215"], [3])], rowCount: 5 }
  if (!q.dimensions) return { rows: [row([], [42])], rowCount: 1 }
  expect(startDate).toBe(endDate); expect(q.dimensions.map((d: { name: string }) => d.name)).toEqual(["country", "deviceCategory", "sessionDefaultChannelGroup"]); expect(q.metrics.map((d: { name: string }) => d.name)).toEqual(["sessions", "totalUsers", "screenPageViews"])
  const all = rowsOf(startDate), page = all.slice(Number(q.offset), Number(q.offset) + Math.min(Number(q.limit), most))
  return { ...(page.length && { rows: page.map(([a, b, c, ...n]) => row([a, b, c], n)) }), rowCount: all.length }
}
const LINE: Line = ["Ghana", "mobile", "Organic Search", 5, 4, 9]

describe("google analytics", () => {
  it("begins with the first day that has visits, gives day by day, and reads the last 3 days again", async () => {
    const { work, asked } = pretend(SET, secrets, server(() => [LINE]), NOW), { rows, batches, cursor, error } = await fetchAll(analytics, work, "visits")
    expect(error).toBeUndefined()
    expect(rows.visits!.map((r) => r.day)).toEqual(["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19"])
    expect(rows.visits![0]).toEqual({ day: "2026-12-15", country: "Ghana", device: "mobile", came_from: "Organic Search", visits: 5, visitors: 4, views: 9 })
    expect(batches[0]!.days).toEqual(["2026-12-15"]); expect(cursor).toEqual({ next: "2026-12-17" })
    expect(JSON.parse(Buffer.from(new URLSearchParams(asked[0]!.body).get("assertion")!.split(".")[1]!, "base64url").toString()).scope).toBe("https://www.googleapis.com/auth/analytics.readonly")
    expect((await fetchAll(analytics, work, "visits", cursor)).rows.visits!.map((r) => r.day)).toEqual(["2026-12-17", "2026-12-18", "2026-12-19"])
    expect(analytics.reading!(SET)).toEqual({ property: "Google Analytics 123456789" })
  })
  it("follows the pages, also when Google gives fewer rows than asked for", async () => {
    const { work, asked } = pretend(SET, secrets, server(() => Array.from({ length: 25 }, (_, i) => [`Country ${i}`, "mobile", "Direct", 1, 1, 1] as Line), 10), NOW), { rows } = await fetchAll(analytics, work, "visits", { next: "2026-12-19" })
    expect(new Set(rows.visits!.map((r) => r.country)).size).toBe(25); expect(asked.slice(1).map((a) => JSON.parse(a.body).offset)).toEqual(["0", "10", "20"])
  })
  it("goes on with the day where it broke, and takes nothing out for a day without rows", async () => {
    let calls = 0
    const plain = server((day) => (day === "2026-12-18" ? [] : [LINE])), first = await fetchAll(analytics, pretend(SET, secrets, (a) => (++calls === 4 ? "broken" : plain(a)), NOW).work, "visits", { next: "2026-12-16" })
    expect(first.error).toMatchObject({ again: true }); expect(first.cursor).toEqual({ next: "2026-12-18" })
    const { batches, rows } = await fetchAll(analytics, pretend(SET, secrets, plain, NOW).work, "visits", first.cursor)
    expect(rows.visits!.map((r) => r.day)).toEqual(["2026-12-19"]); expect(batches[0]!.days).toBeUndefined()
  })
  it("says what to do", async () => {
    expect(await analytics.test(pretend(SET, secrets, server(() => []), NOW).work)).toMatch(/yesterday: 42/)
    expect(await troubleOf(analytics.test(pretend({ property: "G-ABC123" }, secrets, () => 200).work))).toMatch(/digits only/)
    expect(await troubleOf(analytics.test(pretend(SET, secrets, ({ url }) => (url.hostname.startsWith("oauth2") ? { access_token: "p" } : 403)).work))).toMatch(/add reader@project.example/)
    expect((await fetchAll(analytics, pretend(SET, secrets, ({ url }) => (url.hostname.startsWith("oauth2") ? { access_token: "p" } : {})).work, "visits")).batches).toEqual([])
  })
})
