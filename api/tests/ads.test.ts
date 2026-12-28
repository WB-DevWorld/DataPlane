import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { ROLES, type Role } from "../src/access/rights.js"
import type { Batch } from "../src/intake/connector.js"
import { googleAds } from "../src/intake/kinds/google-ads.js"
import { merchantCenter } from "../src/intake/kinds/merchant-center.js"
import { given } from "../src/intake/kinds/ask.js"
import { fill, start, type Started } from "./start.js"

let s: Started, files = 0
const MARCH = "from=2026-03-01&to=2026-03-31&compare=before", ALL = Object.keys(ROLES) as Role[], PAID: Role[] = ["super-admin", "owner", "management", "marketing"]
const get = async (path: string, role: Role = "management") => { const a = await s.ask(role, path); expect(a.status, a.text.slice(0, 300)).toBe(200); return a.json.data }
/** Runs batches through the runner as if this kind of source had given them. */
async function pulled(kind: typeof googleAds, source: number, set: string, batches: Batch[]) {
  const real = kind.pull
  kind.pull = async function* () { yield* batches }
  try { await s.send("super-admin", `/sources/${source}/${set}/fetch`, {}); while (await s.runner.next()); } finally { kind.pull = real }
  return (await s.db.query("select state, fresh, changed, same, refused from intake.runs where source_id = $1 order by id desc limit 1", [source]))[0]
}
// Counted by hand. March: Google 10 + 20 + 5 clicks for 100.5 + 50 dollars and 7 cedis; Meta 4 clicks for 30 dollars. February: Google 7 clicks.
const ADS = `platform,account,campaign,campaign_name,date,clicks,impressions,purchases,currency,cost,conv. value
Google Ads,1000000001,7,Old name,2026-03-02,10,100,1.5,USD,100.5,98765.4
Google Ads,1000000001,7,Lamps,2026-03-03,20,300,2,USD,50,10
Google Ads,1000000002,8,Ropes,2026-03-03,5,50,,GHS,7,
Meta Ads,2000001,9,=Lamps,2026-03-03,4,40,2,USD,30,60
Google Ads,1000000001,7,Old name,2026-02-10,7,70,1,USD,11,12
`
const LISTINGS = `platform,offer_id,title,status,issues
Google Merchant Center,1,Lamp there,disapproved,image link broken | missing brand
Google Merchant Center,rope,Rope there,eligible limited,missing shipping
Google Merchant Center,LAMP-R,Lamp red there,refused,wrong price
Google Merchant Center,999,Nobody knows,refused,
Google Merchant Center,3,Pan there,approved,
`
beforeAll(async () => { s = await start() }, 60_000)
afterAll(() => s?.stop())

it("says when nothing is connected, instead of zero", async () => { expect(await get(`/ads?${MARCH}`)).toMatchObject({ covers: [], platforms: [], listings: [] }); expect((await get(`/tables/ads?${MARCH}`)).whole).toBe(0) })
it("loads both records from a file, and the same file again changes nothing", async () => {
  files = await fill(s)
  const ads = await s.upload(files, "ads.csv", ADS); expect(ads.up.json.guess.record).toBe("ads"); expect(ads.run).toMatchObject({ state: "done", fresh: 5 })
  expect((await s.upload(files, "ads.csv", ADS)).run).toMatchObject({ state: "done", fresh: 0, changed: 0, same: 5 })
  const listed = await s.upload(files, "listings.csv", LISTINGS, "listings"); expect(listed.run).toMatchObject({ state: "done", fresh: 5 })
  expect((await s.upload(files, "listings.csv", LISTINGS, "listings")).run).toMatchObject({ fresh: 0, changed: 0, same: 5 })
  expect((await s.upload(files, "bad.csv", "platform,number,state\nX,1,maybe\n", "listings")).look!.json.reasons[0].reason).toMatch(/state must be/)
})

describe("figures counted by hand", () => {
  it("keeps platforms and currencies apart, and compares with the days before", async () => {
    const { platforms, points } = await get(`/ads?${MARCH}&step=day`), [google, meta] = platforms
    expect(platforms).toHaveLength(2)
    expect(google).toMatchObject({ platform: "Google Ads", clicks: 35, impressions: 450, conversions: 3.5, money: [{ currency: "GHS", cost: 7, claimed: null }, { currency: "USD", cost: 150.5, claimed: 98775.4 }] })
    expect(meta).toMatchObject({ platform: "Meta Ads", clicks: 4, conversions: 2, money: [{ currency: "USD", cost: 30, claimed: 60 }] })
    // The days before begin on 29 January, earlier than our first day, so there is no comparison.
    expect(google.before).toBeNull()
    expect((await get("/ads?from=2026-02-21&to=2026-03-03")).platforms[0]).toMatchObject({ before: { clicks: 7 }, changes: { clicks: 4 } })
    expect(points).toHaveLength(31); expect(points[0].by).toEqual([]); expect(points[2].by).toHaveLength(2); expect(points[1].money).toEqual([{ platform: "Google Ads", currency: "USD", cost: 100.5, claimed: 98765.4 }])
  })
  it("lists campaigns by their newest name", async () => {
    const { rows, whole } = await get(`/tables/ads?${MARCH}&sort=cost`)
    expect(whole).toBe(3); expect(rows.map((r: { name: string }) => r.name)).toEqual(["Ropes", "Lamps", "=Lamps"])
    expect(rows[1]).toMatchObject({ clicks: 30, cost: 150.5, conversion_value_claimed: 98775.4, currency: "USD" })
    expect((await get(`/tables/ads?${MARCH}&q=rope`)).whole).toBe(1); expect((await get(`/tables/ads?${MARCH}&platform=Meta Ads`)).whole).toBe(1)
  })
  it("finds the product by number or SKU, a colour under its product, and none where nobody knows", async () => {
    const { rows, whole } = await get("/tables/listings"), of = (number: string) => rows.find((r: { number: string }) => r.number === number)
    expect(whole).toBe(4)
    expect(of("1")).toMatchObject({ name: "Lamp", state: "refused", reasons: "image link broken; missing brand", address: "https://shop.example/product/lamp/" })
    expect(of("rope")).toMatchObject({ name: "Rope", state: "limited" }); expect(of("LAMP-R").product_id).toBe(of("1").product_id); expect(of("999")).toMatchObject({ name: "Nobody knows", product_id: null })
    expect((await get("/tables/listings?show=approved")).rows).toMatchObject([{ name: "Pan" }])
    expect((await get("/ads")).listings).toMatchObject([{ whole: 5, approved: 1, limited: 1, refused: 3, pending: 0 }])
  })
  it("never adds what a platform claims to sales", async () => { const d = await get(`/sales?${MARCH}`); expect(d.now.gross).toBe(210); expect(d.others).toEqual([{ currency: "USD", orders: 1 }]) })
})

describe("nobody sees more than their role", () => {
  const ADDRESSES = [`/ads?${MARCH}`, `/tables/ads?${MARCH}`, `/tables/listings?${MARCH}`], FILES = [`/download/ads?${MARCH}&as=csv`, `/download/listings?${MARCH}&as=csv`]
  const SECRET = /98765|98775|100\.5|150\.5|USD|"money"|cost|claimed|currency_?/
  it("gives the money to exactly these roles", () => expect(ALL.filter((r) => (ROLES[r].rights as readonly string[]).includes("ads.money"))).toEqual(PAID))
  it("answers nobody who is not signed in", async () => { for (const a of [...ADDRESSES, ...FILES]) expect((await s.ask(null, a)).status).toBe(401) })
  it.each(ALL)("%s: clicks and listings on the screen, money only with the right", async (role) => {
    const paid = PAID.includes(role)
    for (const a of ADDRESSES) {
      const { status, json } = await s.ask(role, a), text = JSON.stringify(json.data)
      expect([a, status]).toEqual([a, 200]); if (!a.startsWith("/tables/listings")) { expect(text).toMatch(/"clicks":(35|30)/); expect(SECRET.test(text), a).toBe(paid) } else { expect(text).toContain("image link broken"); expect(text).not.toMatch(SECRET) }
    }
    for (const sort of ["cost", "claimed"]) expect((await s.ask(role, `/tables/ads?${MARCH}&sort=${sort}`)).status).toBe(paid ? 200 : 403)
  })
  it.each(ALL)("%s: the same in a download", async (role) => {
    const may = (ROLES[role].rights as readonly string[]).includes("download")
    for (const a of [...FILES, `/download/ads?${MARCH}&as=xlsx`]) {
      const { status, text } = await s.ask(role, a); expect([a, status]).toEqual([a, may ? 200 : 403])
      if (may && a.endsWith("csv")) expect(SECRET.test(text), a).toBe(a.includes("/ads") && PAID.includes(role))
      if (may && a.includes("/ads") && a.endsWith("csv")) expect(text).toContain("'=Lamps")
    }
  })
  it("Postgres itself refuses, even if the code forgot to ask", async () => {
    for (const sales of ["none", "units", "money"] as const) {
      const reach = { sales, channels: ["till", "online"], costs: true, ranking: true, measures: ["money"] } as const
      for (const column of ["cost", "currency", "conversion_value", "*"]) await expect(s.db.read(reach, (tx) => tx.query(`select ${column} from facts.ads`))).rejects.toThrow(/permission denied/)
      expect(await s.db.read(reach, (tx) => tx.query("select * from facts.ads_money"))).toEqual([])
      expect(await s.db.read({ ...reach, ads: true }, (tx) => tx.query("select * from facts.ads_money"))).toHaveLength(5)
      expect(await s.db.read(reach, (tx) => tx.query("select clicks from facts.ads"))).toHaveLength(5)
    }
  })
  it("shows a refused row with a cost only to who may see costs of adverts", async () => {
    const { run } = await s.upload(files, "wrong.csv", "platform,account,campaign,day,cost\nX,1,1,no day,4242\n", "ads")
    expect((await s.ask("data-admin", `/sources/runs/${run!.id}/refused`)).json).toMatchObject([{ reason: "day is no date", given: null }])
    expect((await s.ask("super-admin", `/sources/runs/${run!.id}/refused`)).text).toContain("4242")
  })
})

describe("a second fetch", () => {
  const add = async (kind: string, name: string, settings: object, shop?: string) => (await s.send("super-admin", "/sources", { kind, name, settings, secrets: { key: "{}" }, ...(shop && { shop }) })).json.id as number
  it("replaces corrected days, takes out a campaign they lost, and leaves other days and accounts alone", async () => {
    const id = await add("google-ads", "Ads", { account: "3000000003" }), row = (campaign: string, day: string, clicks: number, account = "3000000003") => ({ platform: "Google Ads", account, campaign, name: campaign, day, clicks, cost: clicks, currency: "USD" })
    const rows = [row("a", "2026-05-01", 1), row("a", "2026-05-02", 2), row("b", "2026-05-02", 3)], all = () => s.db.query("select account, campaign, day, clicks from facts.ads where day >= '2026-05-01' order by day, campaign, account")
    expect(await pulled(googleAds, id, "ads", [{ rows: given(rows), days: ["2026-05-01", "2026-05-02"] }, { rows: given([row("b", "2026-05-02", 9, "4000000004")]) }])).toMatchObject({ state: "done", fresh: 4 })
    expect(await pulled(googleAds, id, "ads", [{ rows: given(rows), days: ["2026-05-01", "2026-05-02"] }])).toMatchObject({ fresh: 0, changed: 0, same: 3 })
    expect(await pulled(googleAds, id, "ads", [{ rows: given([row("a", "2026-05-02", 5)]), days: ["2026-05-02"] }])).toMatchObject({ fresh: 0, changed: 1 })
    expect(await all()).toEqual([{ account: "3000000003", campaign: "a", day: "2026-05-01", clicks: 1 }, { account: "3000000003", campaign: "a", day: "2026-05-02", clicks: 5 }, { account: "4000000004", campaign: "b", day: "2026-05-02", clicks: 9 }])
    expect((await s.db.query("select was->>'clicks' as clicks from intake.before where record = 'ads' order by id")).map((r) => r.clicks)).toEqual(["2", "3"])
    // An empty answer takes nothing out.
    await pulled(googleAds, id, "ads", [{ rows: [], days: ["2026-05-02"] }]); expect(await all()).toHaveLength(3)
  })
  it("takes out products that Merchant Center no longer lists, but not those of a file", async () => {
    const id = await add("merchant-center", "Merchant", { account: "5550001" }, "test"), row = (number: string, at: string, state = "refused") => ({ platform: "Google Merchant Center", number, name: number, state, reasons: ["x"], at }), one = "2099-01-01T00:00:00.000Z", two = "2099-01-02T00:00:00.000Z"
    await pulled(merchantCenter, id, "listings", [{ rows: given([row("A1", one), row("A2", one)]), since: one }])
    expect(await pulled(merchantCenter, id, "listings", [{ rows: given([row("A1", two)]), since: two }])).toMatchObject({ fresh: 0, changed: 0, same: 1 })
    expect((await s.db.query("select number from facts.listings order by number collate \"C\"")).map((r) => r.number)).toEqual(["1", "3", "999", "A1", "LAMP-R", "rope"])
  })
})
