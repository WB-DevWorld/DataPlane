import { createHmac } from "node:crypto"
import { type Batch, type Connector, Trouble, type Work } from "../connector.js"
import { adDays, addDays, ask, dayOf, given, isFault } from "./ask.js"

/** Meta switches a version off some months after the next one: v27.0 is of November 2026. */
const VERSION = "v27.0"
type Action = { action_type?: string; value?: string }
type Found = { campaign_id?: string; campaign_name?: string; account_currency?: string; date_start?: string; spend?: string; impressions?: string; clicks?: string; actions?: Action[]; action_values?: Action[] }

const accountOf = (settings: Record<string, string>) => (settings.account ?? "").trim().replace(/^act[_=]/, "")
function meta(work: Work): (question: Record<string, string>) => Promise<Found[]> {
  const account = accountOf(work.settings), token = work.secrets.token?.trim() ?? "", secret = work.secrets.app?.trim()
  if (!/^\d{5,20}$/.test(account)) throw new Trouble("The number of the ad account holds digits only. It stands in the Ads Manager's address after act=.")
  return async (question) => {
    const all: Found[] = []
    for (let after = ""; ;) {
      const asked = new URLSearchParams({ ...question, limit: "500", ...(after && { after }), ...(secret && { appsecret_proof: createHmac("sha256", secret).update(token).digest("hex") }) })
      const { data } = await ask<{ data?: Found[]; paging?: { next?: string; cursors?: { after?: string } } }>(work, `https://graph.facebook.com/${VERSION}/act_${account}/insights?${asked}`, { headers: { authorization: `Bearer ${token}` } }).catch((error: unknown) => {
        if (error instanceof Trouble && error.message.includes("refuses our key")) throw new Trouble(`Meta refuses this token for the ad account ${account}. In the business settings, give the system user the ad account with "View performance", and make a new token with the permission ads_read.`)
        // Meta uses this fault also for "too many questions", and which one it was isn't told to us. So it is tried again.
        if (isFault(error, 400)) throw new Trouble(`Meta can't answer for the ad account ${account} now. If this stays, the token has ended or the number is wrong: make a new token with the permission ads_read.`, true)
        throw error
      })
      all.push(...(data?.data ?? []))
      const next = data?.paging?.cursors?.after
      // `next` is a whole address with the token in it, so only the mark is taken from the answer.
      if (!data?.paging?.next || !next || next === after) return all
      after = next
    }
  }
}
const number = (x: string | undefined) => (x === undefined ? null : Number(x))
/** Meta gives the same purchase under several names, so one is taken and none are added up: the widest first. */
const PURCHASE = ["omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase"]
const bought = (all: Action[] | undefined) => { for (const name of PURCHASE) { const a = all?.find((x) => x.action_type === name); if (a) return number(a.value) } return null }

export const metaAds: Connector = {
  kind: "meta-ads", name: "Meta Ads (Facebook and Instagram)", about: "What each campaign cost and brought on each day. Purchases and their value are what Meta claims, not our sales. Nothing is changed at Meta.", group: "Search and marketing", shop: false,
  settings: [
    { name: "account", label: "Number of the ad account", type: "text", needed: true, help: "Digits only. In the Ads Manager it stands in the address after act=." },
    { name: "token", label: "Token of a system user", type: "secret", needed: true, help: "From the business settings, with the permission ads_read and nothing else. The token of a person ends after about 60 days." },
    { name: "app", label: "App secret", type: "secret", help: "Only if the app has “Require App Secret” switched on." },
  ],
  offers: [{ name: "ads", label: "Campaigns for each day", record: "ads", everyMinutes: 1440, delay: "Until yesterday. Meta corrects its figures for 28 days, so the last 30 are read again" }],
  async test(work) {
    const day = addDays(dayOf(work.now()), -1), [row] = await meta(work)({ level: "account", fields: "clicks", time_range: JSON.stringify({ since: day, until: day }) })
    return row ? `Meta answers. Clicks yesterday: ${number(row.clicks) ?? "unknown"}.` : "Meta answers, but has no adverts for yesterday."
  },
  async *pull(work, _offer, cursor): AsyncGenerator<Batch> {
    const report = meta(work), account = accountOf(work.settings)
    // Meta refuses a question that begins more than 37 months ago.
    for (const { first, last, days, cursor: next } of adDays(work, cursor, { months: 36, step: 30, again: 30 })) {
      const found = await report({ level: "campaign", time_increment: "1", time_range: JSON.stringify({ since: first, until: last }), fields: "campaign_id,campaign_name,account_currency,spend,impressions,clicks,actions,action_values" })
      const rows = found.map((r) => ({ platform: "Meta Ads", account, campaign: r.campaign_id, name: r.campaign_name, day: r.date_start, currency: r.account_currency, cost: number(r.spend), clicks: number(r.clicks), impressions: number(r.impressions), conversions: bought(r.actions), conversion_value: bought(r.action_values) }))
      yield { rows: given(rows), days, cursor: next, until: `${last}T23:59:59Z` }
    }
  },
}
