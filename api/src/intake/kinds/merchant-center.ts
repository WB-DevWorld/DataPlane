import { type Batch, type Connector, Trouble, type Work } from "../connector.js"
import { adDays, ask, given, plainName, slices } from "./ask.js"
import { serviceAccount } from "./google.js"

/** Rows in one page; Google gives at most 100,000. */
const MOST = 5000
type Issue = { type?: { code?: string; canonicalAttribute?: string }; severity?: { aggregatedSeverity?: string }; resolution?: string }
type View = { offerId?: string; title?: string; aggregatedReportingContextStatus?: string; itemIssues?: Issue[] }
type Performance = { date?: { year: number; month: number; day: number }; clicks?: string; impressions?: string; conversions?: number }
type Found = { productView?: View; productPerformanceView?: Performance }

const accountOf = (settings: Record<string, string>) => (settings.account ?? "").trim()
function google(work: Work): (query: string, most?: number) => Promise<Found[]> {
  const account = accountOf(work.settings)
  if (!/^\d{4,20}$/.test(account)) throw new Trouble("The Merchant Center number holds digits only. It stands at the top right in Merchant Center.")
  const { email, signIn } = serviceAccount(work, "content")
  return async (query, most) => {
    const all: Found[] = []
    for (let pageToken = ""; ;) {
      const init = { method: "POST" as const, headers: { authorization: `Bearer ${await signIn()}`, "content-type": "application/json" }, body: JSON.stringify({ query, pageSize: most ?? MOST, ...(pageToken && { pageToken }) }) }
      const { data } = await ask<{ results?: Found[]; nextPageToken?: string }>(work, `https://merchantapi.googleapis.com/reports/v1/accounts/${account}/reports:search`, init).catch((error: unknown) => {
        if (error instanceof Trouble && error.message.includes("refuses our key")) throw new Trouble(`Google doesn't let us see the Merchant Center ${account}. Under Settings > Access and services > People and access, add ${email} with the right Read-only. Check too that the Merchant API is switched on in the Google Cloud project of the key, and that the project is registered with this Merchant Center: Google asks for that once.`)
        throw error
      })
      all.push(...(data?.results ?? []))
      if (most || !data?.nextPageToken) return all
      pageToken = data.nextPageToken
    }
  }
}
const STATE: Record<string, string> = { ELIGIBLE: "approved", ELIGIBLE_LIMITED: "limited", NOT_ELIGIBLE_OR_DISAPPROVED: "refused", PENDING: "pending" }
/** Google names a reason by a code such as image_link_broken. Its longer words are not in this report. */
const reason = ({ type, severity, resolution }: Issue) => {
  const about = type?.canonicalAttribute?.replace(/^n:/, ""), more = [about, severity?.aggregatedSeverity === "DEMOTED" && "shown less", resolution === "PENDING_PROCESSING" && "Google is still checking"].filter(Boolean)
  return plainName(`${type?.code ?? "no reason given"}${more.length ? ` (${more.join("; ")})` : ""}`.replaceAll("_", " "))
}
/** One product can be there for several countries and languages. If these differ, it is shown in some places only. */
function together(views: View[]) {
  const by = new Map<string, { name: string | undefined; states: Set<string>; reasons: Set<string> }>()
  for (const v of views) {
    const id = v.offerId ?? "", one = by.get(id) ?? { name: v.title, states: new Set(), reasons: new Set() }
    one.states.add(STATE[v.aggregatedReportingContextStatus ?? ""] ?? "unknown"); for (const i of v.itemIssues ?? []) one.reasons.add(reason(i))
    by.set(id, one)
  }
  return [...by].map(([number, { name, states, reasons }]) => ({ number, name, state: states.size === 1 ? [...states][0] : "limited", reasons: [...reasons] }))
}

async function* products(work: Work): AsyncGenerator<Batch> {
  const at = work.now().toISOString(), before = work.settings.before?.trim() ?? ""
  const found = await google(work)("SELECT id, offer_id, title, aggregated_reporting_context_status, item_issues FROM product_view")
  const rows = together(found.flatMap((f) => (f.productView ? [f.productView] : []))).map(({ number, ...r }) => ({ platform: "Google Merchant Center", number: before && number.startsWith(before) ? number.slice(before.length) : number, ...r, at })), some = slices(rows, 1000)
  // An empty answer takes nothing out: more likely something is wrong than that every product has gone.
  for (const [i, s] of some.entries()) yield { rows: given(s), ...(i === some.length - 1 && { since: at, until: at }) }
}
async function* clicks(work: Work, cursor: unknown): AsyncGenerator<Batch> {
  const report = google(work), account = accountOf(work.settings)
  for (const { first, last, days, cursor: next } of adDays(work, cursor, { months: 12, step: 30, again: 7 })) {
    // Clicks on paid adverts come from Google Ads itself; here they would count twice.
    const found = await report(`SELECT date, marketing_method, clicks, impressions, conversions FROM product_performance_view WHERE date BETWEEN '${first}' AND '${last}' AND marketing_method = 'ORGANIC' ORDER BY date`)
    const rows = found.flatMap(({ productPerformanceView: p }) => (p?.date ? [{ platform: "Google free listings", account, campaign: "Free listings", name: "Free listings", day: [p.date.year, String(p.date.month).padStart(2, "0"), String(p.date.day).padStart(2, "0")].join("-"), clicks: p.clicks, impressions: p.impressions, conversions: p.conversions }] : []))
    yield { rows: given(rows), days, cursor: next, until: `${last}T23:59:59Z` }
  }
}

export const merchantCenter: Connector = {
  kind: "merchant-center", name: "Google Merchant Center", about: "Which products Google shows, limits or refuses, and why. And clicks on the free listings. Nothing is changed in Merchant Center.", group: "Search and marketing", shop: true,
  settings: [
    { name: "account", label: "Merchant Center number", type: "text", needed: true, help: "Digits only, at the top right in Merchant Center." },
    { name: "before", label: "Letters before the product number", type: "text", help: "Some plugins write our product 12 as gla_12. Then put gla_ here. Otherwise leave it empty." },
    { name: "key", label: "Key of the service account (JSON)", type: "secret", needed: true, help: "The whole content of the key file from Google Cloud. Then add the account's email address with the right Read-only under Settings > Access and services." },
  ],
  offers: [
    { name: "listings", label: "Products: shown, limited or refused", record: "listings", everyMinutes: 1440, delay: "As Google sees it at this moment" },
    { name: "clicks", label: "Clicks on free listings for each day", record: "ads", everyMinutes: 1440, delay: "Until yesterday. The last 7 days are read again" },
  ],
  async test(work) {
    const [row] = await google(work)("SELECT id, offer_id FROM product_view", 1)
    return row ? `Google answers. A product there has the number ${row.productView?.offerId}. It must be a product number or SKU of ours; letters before it go into the box above.` : "Google answers, but this Merchant Center has no products."
  },
  pull: (work, offer, cursor) => (offer.name === "listings" ? products(work) : clicks(work, cursor)),
}
