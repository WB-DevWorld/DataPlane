import { exportPKCS8, generateKeyPair } from "jose"
import { describe, expect, it } from "vitest"
import { googleAds } from "../../src/intake/kinds/google-ads.js"
import { type Asked, fetchAll, pretend, troubleOf } from "./pretend.js"

const pair = await generateKeyPair("RS256", { extractable: true }), secrets = { key: JSON.stringify({ client_email: "reader@project.example", private_key: await exportPKCS8(pair.privateKey) }), token: "made-up-token" }
const SET = { account: "123-456-7890", manager: "098-765-4321" }, NOW = "2026-12-20T12:00:00Z"
const line = (date: string, id = "7", metrics: object = { costMicros: "1234560", clicks: "5", impressions: "90", conversions: 1.5, conversionsValue: 20.25 }) => ({ customer: { currencyCode: "USD" }, campaign: { id, name: `Lamps ${id}` }, segments: { date }, metrics })
const between = (query: string) => /BETWEEN '([\d-]+)' AND '([\d-]+)'/.exec(query)!.slice(1) as [string, string]
/** Google Ads as its documentation describes it: whole numbers as text, pages by a token. */
const server = (rowsOf: (first: string, last: string) => object[], size = 10_000) => ({ url, method, headers, body }: Asked) => {
  if (url.hostname === "oauth2.googleapis.com") return { access_token: "pass" }
  expect([method, url.href]).toEqual(["POST", "https://googleads.googleapis.com/v26/customers/1234567890/googleAds:search"])
  expect(headers).toMatchObject({ authorization: "Bearer pass", "developer-token": "made-up-token", "login-customer-id": "0987654321" })
  const { query, pageToken, ...more } = JSON.parse(body); expect(more).toEqual({}); expect(query).toMatch(/^SELECT /)
  const all = query.includes("BETWEEN") ? rowsOf(...between(query)) : [{ metrics: { clicks: "42" } }], from = Number(pageToken ?? 0)
  return { results: all.slice(from, from + size), ...(from + size < all.length && { nextPageToken: String(from + size) }) }
}

describe("google ads", () => {
  it("gives cost in the account's currency, and reads the last 30 days again", async () => {
    const { work, asked } = pretend(SET, secrets, server((_, last) => [line(last)]), NOW), { rows, batches, cursor, error } = await fetchAll(googleAds, work, "ads", { next: "2026-11-10" })
    expect(error).toBeUndefined()
    expect(rows.ads![0]).toEqual({ platform: "Google Ads", account: "1234567890", campaign: "7", name: "Lamps 7", day: "2026-12-09", currency: "USD", cost: 1.23456, clicks: 5, impressions: 90, conversions: 1.5, conversion_value: 20.25 })
    expect(batches.map((b) => [b.days!.length, b.days![0], b.days!.at(-1)])).toEqual([[30, "2026-11-10", "2026-12-09"], [10, "2026-12-10", "2026-12-19"]])
    expect(cursor).toEqual({ next: "2026-11-20" })
    expect(JSON.parse(Buffer.from(new URLSearchParams(asked[0]!.body).get("assertion")!.split(".")[1]!, "base64url").toString()).scope).toBe("https://www.googleapis.com/auth/adwords")
  })
  it("never asks for days that Google no longer has, also after a long pause", async () => {
    for (const cursor of [null, { next: "2020-01-01" }]) { const { work, asked } = pretend(SET, secrets, server(() => []), NOW); await fetchAll(googleAds, work, "ads", cursor); expect(between(JSON.parse(asked[1]!.body).query)[0]).toBe("2023-12-20") }
  })
  it("follows the pages", async () => {
    const { work } = pretend(SET, secrets, server((_, last) => Array.from({ length: 25 }, (_, i) => line(last, String(i))), 10), NOW), { rows } = await fetchAll(googleAds, work, "ads", { next: "2026-12-10" })
    expect(new Set(rows.ads!.map((r) => r.campaign)).size).toBe(25)
  })
  it("leaves empty what Google doesn't say", async () => {
    const { rows } = await fetchAll(googleAds, pretend(SET, secrets, server((_, last) => [line(last, "7", { clicks: "0" })]), NOW).work, "ads", { next: "2026-12-19" })
    expect(rows.ads![0]).toMatchObject({ clicks: 0, cost: null, conversions: null, conversion_value: null, currency: null })
  })
  it("goes on where it broke", async () => {
    let calls = 0
    const plain = server((_, last) => [line(last)]), first = await fetchAll(googleAds, pretend(SET, secrets, (a) => (++calls === 3 ? "broken" : plain(a)), NOW).work, "ads", { next: "2026-11-10" })
    expect(first.error).toMatchObject({ again: true }); expect(first.cursor).toEqual({ next: "2026-12-10" })
  })
  it("says what to do", async () => {
    const answering = (status: number) => pretend(SET, secrets, ({ url }) => (url.hostname.startsWith("oauth2") ? { access_token: "p" } : status)).work
    expect(await googleAds.test(pretend(SET, secrets, server(() => []), NOW).work)).toMatch(/yesterday: 42/)
    expect(await troubleOf(googleAds.test(pretend({ account: "12" }, secrets, () => 200).work))).toMatch(/ten digits/)
    expect(await troubleOf(googleAds.test(answering(403)))).toMatch(/add reader@project.example/)
    expect(await troubleOf(googleAds.test(answering(400)))).toMatch(/manager account/)
  })
})
