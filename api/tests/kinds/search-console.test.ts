import { decodeProtectedHeader, exportPKCS8, exportSPKI, generateKeyPair, importSPKI, jwtVerify } from "jose"
import { beforeAll, describe, expect, it } from "vitest"
import { searchConsole as google } from "../../src/intake/kinds/search-console.js"
import { type Asked, fetchAll, pretend, troubleOf } from "./pretend.js"

let secrets: { key: string }, open: string
const SITE = { property: "sc-domain:example.com" }, NOW = "2026-12-20T12:00:00Z"
beforeAll(async () => {
  const pair = await generateKeyPair("RS256", { extractable: true })
  open = await exportSPKI(pair.publicKey)
  secrets = { key: JSON.stringify({ type: "service_account", client_email: "reader@project.example", private_key: await exportPKCS8(pair.privateKey) }) }
})
/** Final until the 17th; `rowsFor` gives the rows of one question before paging. */
const server = (rowsFor: (q: { startDate: string; endDate: string; dimensions: string[] }) => unknown[]) => ({ url, body, headers }: Asked) => {
  if (url.hostname === "oauth2.googleapis.com") return { access_token: "pass", expires_in: 3600 }
  expect(url.href).toBe("https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aexample.com/searchAnalytics/query"); expect(headers.authorization).toBe("Bearer pass")
  const q = JSON.parse(body); expect(q).toMatchObject({ dataState: "final", rowLimit: 25000 })
  const rows = (q.dimensions.join() === "date" ? days(q.startDate, "2026-12-17").map((d) => ({ keys: [d], clicks: 5, impressions: 50, ctr: 0.1, position: 4.5 })) : rowsFor(q)).slice(q.startRow, q.startRow + q.rowLimit)
  return rows.length ? { rows, responseAggregationType: "byProperty" } : { responseAggregationType: "byProperty" }
}
const days = (from: string, to: string) => { const all: string[] = []; for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000) all.push(new Date(t).toISOString().slice(0, 10)); return all }
const r = (...keys: string[]) => ({ keys, clicks: 1, impressions: 10, position: 2 })

describe("search console", () => {
  it("signs in with the key file and gives final days, then reads the last days again", async () => {
    const { work, asked } = pretend(SITE, secrets, server(() => []), NOW), { rows, cursor, error } = await fetchAll(google, work, "totals")
    expect(error).toBeUndefined()
    expect(rows.search_totals!.at(-1)).toMatchObject({ first_day: "2026-12-17", last_day: "2026-12-17", span: "day", part: "all", value: "", clicks: 5, position: 4.5 })
    expect(rows.search_totals![0]!.first_day).toBe("2025-08-20")
    expect(cursor).toEqual({ next: "2026-12-15" })
    const jwt = new URLSearchParams(asked[0]!.body).get("assertion")!
    const { payload } = await jwtVerify(jwt, await importSPKI(open, "RS256"), { audience: "https://oauth2.googleapis.com/token", issuer: "reader@project.example", currentDate: new Date(NOW) })
    expect(payload).toMatchObject({ scope: "https://www.googleapis.com/auth/webmasters.readonly" }); expect(payload.exp! - payload.iat!).toBe(3600); expect(decodeProtectedHeader(jwt).alg).toBe("RS256")
  })
  it("pages through more than 25,000 words of one day", async () => {
    const { work, asked } = pretend(SITE, secrets, server(() => Array.from({ length: 30_000 }, (_, i) => r(`word ${i}`))), NOW), { rows, cursor } = await fetchAll(google, work, "words", { next: "2026-12-17" })
    expect(rows.search_words).toHaveLength(30_000); expect(cursor).toEqual({ next: "2026-12-15" })
    expect(asked.slice(2).map((a) => JSON.parse(a.body).startRow)).toEqual([0, 25_000])
  })
  it("goes on with the day where it broke", async () => {
    let calls = 0
    const plain = server((q) => [r("cable " + q.startDate)]), { work } = pretend(SITE, secrets, (a) => (++calls === 5 ? "broken" : plain(a)), NOW), first = await fetchAll(google, work, "words", { next: "2026-12-14" })
    expect(first.error).toMatchObject({ again: true }); expect(first.cursor).toEqual({ next: "2026-12-16" })
    expect((await fetchAll(google, pretend(SITE, secrets, plain, NOW).work, "words", first.cursor)).rows.search_words!.map((x) => x.first_day)).toEqual(["2026-12-16", "2026-12-17"])
  })
  it("adds up addresses that are one page", async () => {
    const { work } = pretend(SITE, secrets, server(() => [{ keys: ["https://example.com/a/"], clicks: 9, impressions: 30, position: 2 }, { keys: ["https://example.com/a?x=1"], clicks: 1, impressions: 10, position: 6 }]), NOW)
    expect((await fetchAll(google, work, "pages", { next: "2026-12-17" })).rows.search_pages).toEqual([expect.objectContaining({ address: "https://example.com/a/", clicks: 10, impressions: 40, position: 3 })])
  })
  it("gives devices and countries", async () => {
    const { work } = pretend(SITE, secrets, server((q) => [r("2026-12-16", q.dimensions[1] === "device" ? "MOBILE" : "gha")]), NOW)
    expect((await fetchAll(google, work, "parts", { next: "2026-12-16" })).rows.search_totals!.map((x) => [x.part, x.value])).toEqual([["device", "MOBILE"], ["country", "gha"]])
  })
  it("keeps its place when nothing is final yet", async () => {
    const { work } = pretend(SITE, secrets, ({ url }) => (url.hostname.startsWith("oauth2") ? { access_token: "p" } : {}), NOW), { batches, cursor } = await fetchAll(google, work, "words", { next: "2026-12-18" })
    expect(batches).toEqual([]); expect(cursor).toEqual({ next: "2026-12-18" })
  })
  it("says what to do when the key is wrong or has no right", async () => {
    expect(await troubleOf(google.test(pretend(SITE, secrets, () => 400).work))).toMatch(/make a new one/)
    expect(await troubleOf(google.test(pretend(SITE, secrets, ({ url }) => (url.hostname.startsWith("oauth2") ? { access_token: "p" } : 403)).work))).toMatch(/add reader@project.example/)
    expect(await troubleOf(google.test(pretend(SITE, { key: "abc" }, () => 200).work))).toMatch(/whole JSON file/)
    const broken = await troubleOf(google.test(pretend(SITE, { key: JSON.stringify({ client_email: "a@b.c", private_key: "SECRET" }) }, () => 200).work))
    expect(broken).toMatch(/private key/); expect(broken).not.toMatch(/SECRET/)
  })
})
