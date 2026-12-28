import { type Batch, type Connector, Trouble, type Work } from "../connector.js"
import { adDays, addDays, ask, dayOf, given, isFault } from "./ask.js"
import { serviceAccount } from "./google.js"

/** Google switches each version off after about a year; v26 is announced to end in November 2027. */
const VERSION = "v26"
/** Numbers as text where they are whole, as Google writes them. */
type Found = { customer?: { currencyCode?: string }; campaign?: { id?: string; name?: string }; segments?: { date?: string }; metrics?: { costMicros?: string; clicks?: string; impressions?: string; conversions?: number; conversionsValue?: number } }

const plain = (x: string | undefined) => (x ?? "").trim().replace(/-/g, "")
function google(work: Work): (query: string) => Promise<Found[]> {
  const account = plain(work.settings.account), manager = plain(work.settings.manager), token = work.secrets.token?.trim()
  for (const [x, what] of [[account, "account"], ...(manager ? [[manager, "manager account"]] : [])] as const) if (!/^\d{10}$/.test(x!)) throw new Trouble(`The number of the ${what} has ten digits, such as 123-456-7890. It stands at the top right in Google Ads.`)
  const { email, signIn } = serviceAccount(work, "adwords")
  return async (query) => {
    const all: Found[] = []
    for (let pageToken = ""; ;) {
      const init = { method: "POST" as const, headers: { authorization: `Bearer ${await signIn()}`, "content-type": "application/json", ...(token && { "developer-token": token }), ...(manager && { "login-customer-id": manager }) }, body: JSON.stringify({ query, ...(pageToken && { pageToken }) }) }
      const { data } = await ask<{ results?: Found[]; nextPageToken?: string }>(work, `https://googleads.googleapis.com/${VERSION}/customers/${account}/googleAds:search`, init).catch((error: unknown) => {
        if (error instanceof Trouble && error.message.includes("refuses our key")) throw new Trouble(`Google doesn't let us see the account ${account}. In Google Ads, under Admin > Access and security, add ${email} with read-only access. Check too the developer token, the manager account, and that the Google Ads API is switched on in the Google Cloud project of the key.`)
        if (isFault(error, 400)) throw new Trouble(`Google can't answer for the account ${account}. Is it a manager account? Those have no adverts of their own: name the account below it.`)
        throw error
      })
      all.push(...(data?.results ?? []))
      if (!data?.nextPageToken) return all
      pageToken = data.nextPageToken
    }
  }
}
const number = (x: string | number | undefined) => (x === undefined ? null : Number(x))
/** Google counts money in millionths. */
const amount = (micros: string | undefined) => (micros === undefined ? null : Number(micros) / 1e6)

export const googleAds: Connector = {
  kind: "google-ads", name: "Google Ads", about: "What each campaign cost and brought on each day. Purchases and their value are what Google claims, not our sales. Nothing is changed in Google Ads.", group: "Search and marketing", shop: false,
  settings: [
    { name: "account", label: "Account number", type: "text", needed: true, help: "Ten digits, such as 123-456-7890, at the top right in Google Ads. The account with the campaigns, not the manager account above it." },
    { name: "manager", label: "Number of the manager account", type: "text", help: "Only if the key was given access to a manager account and not to the account itself." },
    { name: "key", label: "Key of the service account (JSON)", type: "secret", needed: true, help: "The whole content of the key file from Google Cloud. Then add the account's email address with read-only access under Admin > Access and security." },
    { name: "token", label: "Developer token", type: "secret", help: "From the API Center of a manager account. Google needs it, unless your Google Cloud organisation is registered instead." },
  ],
  offers: [{ name: "ads", label: "Campaigns for each day", record: "ads", everyMinutes: 1440, delay: "Until yesterday. Purchases are added to the day of the click, so the last 30 days are read again" }],
  async test(work) {
    const day = addDays(dayOf(work.now()), -1), rows = await google(work)(`SELECT customer.id, metrics.clicks FROM customer WHERE segments.date = '${day}'`)
    return rows.length ? `Google Ads answers. Clicks yesterday: ${number(rows[0]!.metrics?.clicks) ?? "unknown"}.` : "Google Ads answers, but has nothing for yesterday."
  },
  async *pull(work, _offer, cursor): AsyncGenerator<Batch> {
    const report = google(work), account = plain(work.settings.account)
    // Google keeps single days for 37 months and refuses a question that begins earlier.
    for (const { first, last, days, cursor: next } of adDays(work, cursor, { months: 36, step: 30, again: 30 })) {
      const found = await report(`SELECT customer.currency_code, campaign.id, campaign.name, segments.date, metrics.cost_micros, metrics.clicks, metrics.impressions, metrics.conversions, metrics.conversions_value FROM campaign WHERE segments.date BETWEEN '${first}' AND '${last}' ORDER BY segments.date, campaign.id`)
      const rows = found.map(({ customer, campaign, segments, metrics: m }) => ({ platform: "Google Ads", account, campaign: campaign?.id, name: campaign?.name, day: segments?.date, currency: customer?.currencyCode, cost: amount(m?.costMicros), clicks: number(m?.clicks), impressions: number(m?.impressions), conversions: number(m?.conversions), conversion_value: number(m?.conversionsValue) }))
      yield { rows: given(rows), days, cursor: next, until: `${last}T23:59:59Z` }
    }
  },
}
