import { exportPKCS8, generateKeyPair } from "jose"
import { describe, expect, it } from "vitest"
import { merchantCenter } from "../../src/intake/kinds/merchant-center.js"
import { type Asked, fetchAll, pretend, troubleOf } from "./pretend.js"

const pair = await generateKeyPair("RS256", { extractable: true }), secrets = { key: JSON.stringify({ client_email: "reader@project.example", private_key: await exportPKCS8(pair.privateKey) }) }
const SET = { account: "5550001", before: "gla_" }, NOW = "2026-12-20T12:00:00.000Z"
const view = (offerId: string, aggregatedReportingContextStatus: string, itemIssues: object[] = [], feed = "GH") => ({ productView: { id: `en~${feed}~${offerId}`, offerId, title: `Title ${offerId}`, aggregatedReportingContextStatus, itemIssues } })
const issue = (code: string, canonicalAttribute: string, aggregatedSeverity = "DISAPPROVED", resolution = "MERCHANT_ACTION") => ({ type: { code, canonicalAttribute }, severity: { aggregatedSeverity }, resolution })
/** The Merchant API as its documentation describes it: pages by a token, whole numbers as text. */
const server = (views: object[], days: object[] = [], size = 100_000) => ({ url, method, headers, body }: Asked) => {
  if (url.hostname === "oauth2.googleapis.com") return { access_token: "pass" }
  expect([method, url.href, headers.authorization]).toEqual(["POST", "https://merchantapi.googleapis.com/reports/v1/accounts/5550001/reports:search", "Bearer pass"])
  const { query, pageToken, pageSize } = JSON.parse(body), all = query.includes("product_performance_view") ? days : views, from = Number(pageToken ?? 0), most = Math.min(size, pageSize)
  if (query.includes("product_performance_view")) expect(query).toMatch(/WHERE date BETWEEN .* AND marketing_method = 'ORGANIC'/)
  return { results: all.slice(from, from + most), ...(from + most < all.length && { nextPageToken: String(from + most) }) }
}

describe("google merchant center", () => {
  it("says which products are refused or limited, and why", async () => {
    const { work, asked } = pretend(SET, secrets, server([view("gla_1", "ELIGIBLE"), view("gla_2", "NOT_ELIGIBLE_OR_DISAPPROVED", [issue("image_link_broken", "n:image_link"), issue("missing_brand", "n:brand", "DEMOTED")]), view("ROPE", "PENDING", [issue("image_link_pending_crawl", "n:image_link", "PENDING", "PENDING_PROCESSING")]), view("gla_3", "ELIGIBLE", [], "GH"), view("gla_3", "NOT_ELIGIBLE_OR_DISAPPROVED", [], "NG")]), NOW)
    const { rows, batches, error } = await fetchAll(merchantCenter, work, "listings"), at = NOW, platform = "Google Merchant Center"
    expect(error).toBeUndefined()
    expect(rows.listings).toEqual([
      { platform, number: "1", name: "Title gla_1", state: "approved", reasons: null, at }, { platform, number: "2", name: "Title gla_2", state: "refused", reasons: ["image link broken (image link)", "missing brand (brand; shown less)"], at },
      { platform, number: "ROPE", name: "Title ROPE", state: "pending", reasons: ["image link pending crawl (image link; Google is still checking)"], at }, { platform, number: "3", name: "Title gla_3", state: "limited", reasons: null, at },
    ])
    expect(batches.at(-1)!.since).toBe(at)
    expect(JSON.parse(Buffer.from(new URLSearchParams(asked[0]!.body).get("assertion")!.split(".")[1]!, "base64url").toString()).scope).toBe("https://www.googleapis.com/auth/content")
  })
  it("follows the pages, and calls the list whole only at its end", async () => {
    const { rows, batches } = await fetchAll(merchantCenter, pretend(SET, secrets, server(Array.from({ length: 2500 }, (_, i) => view(`gla_${i}`, "ELIGIBLE")), [], 700), NOW).work, "listings")
    expect(rows.listings).toHaveLength(2500); expect(batches.map((b) => Boolean(b.since))).toEqual([false, false, true])
    expect((await fetchAll(merchantCenter, pretend(SET, secrets, server([]), NOW).work, "listings")).batches).toEqual([])
  })
  it("counts clicks on free listings, without money", async () => {
    const { rows, cursor } = await fetchAll(merchantCenter, pretend(SET, secrets, server([], [{ productPerformanceView: { marketingMethod: "ORGANIC", date: { year: 2026, month: 12, day: 5 }, clicks: "8", impressions: "300", conversions: 1 } }]), NOW).work, "clicks", { next: "2026-12-01" })
    expect(rows.ads).toEqual([{ platform: "Google free listings", account: "5550001", campaign: "Free listings", name: "Free listings", day: "2026-12-05", clicks: 8, impressions: 300, conversions: 1, currency: null, cost: null, conversion_value: null }]); expect(cursor).toEqual({ next: "2026-12-13" })
  })
  it("says what to do", async () => {
    expect(await merchantCenter.test(pretend(SET, secrets, server([view("gla_1", "ELIGIBLE")]), NOW).work)).toMatch(/number gla_1/)
    expect(await troubleOf(merchantCenter.test(pretend({ account: "shop" }, secrets, () => 200).work))).toMatch(/digits only/)
    expect(await troubleOf(merchantCenter.test(pretend(SET, secrets, ({ url }) => (url.hostname.startsWith("oauth2") ? { access_token: "p" } : 401)).work))).toMatch(/add reader@project.example.*registered/)
  })
})
