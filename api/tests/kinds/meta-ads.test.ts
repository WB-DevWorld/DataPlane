import { createHmac } from "node:crypto"
import { describe, expect, it } from "vitest"
import { metaAds } from "../../src/intake/kinds/meta-ads.js"
import { type Asked, fetchAll, pretend, troubleOf } from "./pretend.js"

const SET = { account: "act_1234567" }, secrets = { token: "made-up-token" }, NOW = "2026-12-20T12:00:00Z"
const line = (day: string, more: object = {}) => ({ campaign_id: "70", campaign_name: "Lamps", account_currency: "EUR", spend: "12.34", impressions: "900", clicks: "15", date_start: day, date_stop: day, ...more })
/** Meta as its documentation describes it: every number as text, pages by a mark, and an address of the next page that holds the token. */
const server = (rowsOf: (since: string, until: string) => object[], size = 500) => ({ url, method, headers }: Asked) => {
  expect([method, url.origin + url.pathname, headers.authorization]).toEqual(["GET", "https://graph.facebook.com/v27.0/act_1234567/insights", "Bearer made-up-token"])
  const q = url.searchParams, { since, until } = JSON.parse(q.get("time_range")!); expect(q.has("access_token")).toBe(false)
  const all = q.get("level") === "account" ? [{ clicks: "42" }] : rowsOf(since, until), from = Number(q.get("after") ?? 0), more = from + size < all.length
  return { data: all.slice(from, from + size), paging: { cursors: { before: "0", after: String(from + size) }, ...(more && { next: "https://graph.facebook.com/next?access_token=made-up-token" }) } }
}

describe("meta ads", () => {
  it("takes one of the names of a purchase, never their sum", async () => {
    const actions = [{ action_type: "link_click", value: "9" }, { action_type: "offsite_conversion.fb_pixel_purchase", value: "2" }, { action_type: "purchase", value: "2" }, { action_type: "omni_purchase", value: "3" }], action_values = [{ action_type: "purchase", value: "50.5" }]
    const { work, asked } = pretend(SET, secrets, server((_, until) => [line(until, { actions, action_values })]), NOW), { rows, batches, cursor, error } = await fetchAll(metaAds, work, "ads", { next: "2026-12-01" })
    expect(error).toBeUndefined()
    expect(rows.ads).toEqual([{ platform: "Meta Ads", account: "1234567", campaign: "70", name: "Lamps", day: "2026-12-19", currency: "EUR", cost: 12.34, clicks: 15, impressions: 900, conversions: 3, conversion_value: 50.5 }])
    expect(batches[0]!.days).toHaveLength(19); expect(cursor).toEqual({ next: "2026-11-20" })
    expect(asked[0]!.url.searchParams.get("time_increment")).toBe("1"); expect(asked[0]!.url.searchParams.get("level")).toBe("campaign")
  })
  it("says nothing instead of zero when Meta names no purchase", async () => {
    const { rows } = await fetchAll(metaAds, pretend(SET, secrets, server((_, until) => [line(until, { actions: [{ action_type: "link_click", value: "9" }] })]), NOW).work, "ads", { next: "2026-12-19" })
    expect(rows.ads![0]).toMatchObject({ conversions: null, conversion_value: null })
  })
  it("follows the pages, and begins no earlier than Meta allows", async () => {
    const { work, asked } = pretend(SET, secrets, server((since) => (since === "2023-12-20" ? Array.from({ length: 25 }, (_, i) => line(since, { campaign_id: String(i) })) : []), 10), NOW), { rows } = await fetchAll(metaAds, work, "ads")
    expect(new Set(rows.ads!.map((r) => r.campaign)).size).toBe(25); expect(JSON.parse(asked[0]!.url.searchParams.get("time_range")!).since).toBe("2023-12-20")
  })
  it("proves the app secret without sending it", async () => {
    const { work, asked } = pretend(SET, { ...secrets, app: "made-up-app-secret" }, server(() => []), NOW)
    await metaAds.test(work); expect(asked[0]!.url.searchParams.get("appsecret_proof")).toBe(createHmac("sha256", "made-up-app-secret").update("made-up-token").digest("hex"))
  })
  it("says what to do, and tries again when Meta may only be busy", async () => {
    expect(await metaAds.test(pretend(SET, secrets, server(() => []), NOW).work)).toMatch(/yesterday: 42/)
    expect(await troubleOf(metaAds.test(pretend({ account: "shop" }, secrets, () => 200).work))).toMatch(/digits only/)
    expect(await troubleOf(metaAds.test(pretend(SET, secrets, () => 403).work))).toMatch(/ads_read/)
    expect((await fetchAll(metaAds, pretend(SET, secrets, () => 400).work, "ads")).error).toMatchObject({ again: true })
  })
})
