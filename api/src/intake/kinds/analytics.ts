import { type Batch, type Connector, Trouble, type Work } from "../connector.js"
import { addDays, ask, dayOf, given, type Json } from "./ask.js"
import { serviceAccount } from "./google.js"

/** Rows in one page (Google gives at most 250,000), and how many days before yesterday are read again. */
const MOST = 100_000, AGAIN = 2
/** Google Analytics 4 is younger than this, so no property has an earlier day. */
const OLDEST = "2019-01-01"
type Found = { dimensionValues?: { value?: string }[]; metricValues?: { value?: string }[] }
type Report = (question: Json) => Promise<Found[]>

const numberOf = (settings: Record<string, string>) => (settings.property ?? "").trim().replace(/^properties\//, "")
function google(work: Work): Report {
  const property = numberOf(work.settings)
  if (!/^\d{4,15}$/.test(property)) throw new Trouble("The property number holds digits only, such as 123456789. A code that begins with G- is something else: look in Google Analytics under Admin > Property details.")
  const { email, signIn } = serviceAccount(work, "analytics.readonly")
  return async (question) => {
    const all: Found[] = []
    for (;;) {
      const init = { method: "POST" as const, headers: { authorization: `Bearer ${await signIn()}`, "content-type": "application/json" }, body: JSON.stringify({ limit: String(MOST), ...question, offset: String(all.length) }) }
      const { data } = await ask<{ rows?: Found[]; rowCount?: number }>(work, `https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`, init).catch((error: unknown) => {
        if (error instanceof Trouble && !error.again && error.message.includes("refuses our key")) throw new Trouble(`Google doesn't let us see property ${property}. In Google Analytics, under Admin > Property access management, add ${email} with the role Viewer. Check too that the Google Analytics Data API is switched on in the Google Cloud project of the key.`)
        throw error
      })
      all.push(...(data?.rows ?? []))
      // rowCount is the size of the whole answer, whatever a page holds.
      if (!data?.rows?.length || question.limit || all.length >= (data.rowCount ?? 0)) return all
    }
  }
}
const names = (...all: string[]) => all.map((name) => ({ name })), days = (startDate: string, endDate: string) => [{ startDate, endDate }]
/** Google writes days as 20261217. */
const dayFrom = (x: string | undefined) => (/^\d{8}$/.test(x ?? "") ? `${x!.slice(0, 4)}-${x!.slice(4, 6)}-${x!.slice(6)}` : null)
const count = (r: Found, i: number) => { const v = r.metricValues?.[i]?.value; return v === undefined ? null : Number(v) }
const SPLIT = ["country", "deviceCategory", "sessionDefaultChannelGroup"]

export const analytics: Connector = {
  kind: "analytics", name: "Google Analytics 4", about: "Visits, visitors and page views for each day, by country, device and where people came from. Nothing about single persons is fetched.", group: "Search and marketing", shop: false,
  settings: [
    { name: "property", label: "Property number", type: "text", needed: true, help: "Digits only, from Admin > Property details. Not the code that begins with G-." },
    { name: "key", label: "Key of the service account (JSON)", type: "secret", needed: true, help: "The whole content of the key file from Google Cloud. Then add the account's email address with the role Viewer under Admin > Property access management." },
  ],
  offers: [{ name: "visits", label: "Visits for each day", record: "visits", everyMinutes: 1440, delay: "Until yesterday. Google still corrects the newest days, so the last 3 are read again" }],
  async test(work) {
    const day = addDays(dayOf(work.now()), -1), [row] = await google(work)({ dateRanges: days(day, day), metrics: names("sessions") })
    return row ? `Google answers. Visits yesterday: ${count(row, 0)}.` : "Google answers, but has no visits for yesterday yet."
  },
  async *pull(work, _offer, cursor): AsyncGenerator<Batch> {
    const report = google(work), yesterday = addDays(dayOf(work.now()), -1)
    let day = (cursor as { next?: string } | null)?.next
    if (!day) {
      const [first] = await report({ dateRanges: days(OLDEST, yesterday), dimensions: names("date"), metrics: names("sessions"), orderBys: [{ dimension: { dimensionName: "date" } }], limit: "1" })
      // Nothing was ever counted: that is not the same as no visits.
      day = dayFrom(first?.dimensionValues?.[0]?.value) ?? undefined
      if (!day) return
    }
    for (; day <= yesterday; day = addDays(day, 1)) {
      // In a fixed order, so that no row slips from one page to the next.
      const found = await report({ dateRanges: days(day, day), dimensions: names(...SPLIT), metrics: names("sessions", "totalUsers", "screenPageViews"), orderBys: SPLIT.map((dimensionName) => ({ dimension: { dimensionName } })) })
      const rows = found.map((r) => { const [country, device, came_from] = (r.dimensionValues ?? []).map((d) => d.value ?? ""); return { day, country, device, came_from, visits: count(r, 0), visitors: count(r, 1), views: count(r, 2) } })
      // Google moves visits to another origin later. `days` takes the old row out, or they would count twice.
      yield { rows: given(rows), ...(rows.length && { days: [day] }), cursor: { next: day === yesterday ? addDays(yesterday, -AGAIN) : addDays(day, 1) }, until: `${day}T23:59:59Z` }
    }
  },
  reading: (settings) => (numberOf(settings) ? { property: `Google Analytics ${numberOf(settings)}` } : {}),
}
