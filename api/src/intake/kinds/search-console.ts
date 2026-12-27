import { importPKCS8, SignJWT } from "jose"
import { type Batch, type Connector, type Offer, Trouble, type Work } from "../connector.js"
import { pathOf } from "../records.js"
import { addDays, ask, dayOf, given, isFault, type Json, orSay, slices } from "./ask.js"

const MOST = 25_000, AGAIN = 2, TOKENS = "https://oauth2.googleapis.com/token"
type Found = { keys?: string[]; clicks: number; impressions: number; position?: number }
type Ask = (first: string, last: string, dimensions: string[]) => Promise<Found[]>

/** Signs in with the key file, and again when the pass is nearly over: a first fetch can last longer than its hour. */
function google(work: Work): { ask: Ask; email: string } {
  let key: { client_email?: string; private_key?: string }
  try { key = JSON.parse(work.secrets.key ?? "") } catch { throw new Trouble("The key must be the whole JSON file that Google gave, from { to }.") }
  if (!key?.client_email || !key.private_key) throw new Trouble("This JSON is no key of a service account: client_email or private_key is missing.")
  const email = key.client_email, property = work.settings.property!.trim(), site = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`
  let pass = "", until = 0
  const signIn = async () => {
    if (+work.now() < until) return pass
    const now = Math.floor(+work.now() / 1000), rsa = await importPKCS8(key.private_key!, "RS256").catch(() => { throw new Trouble("The private key in the JSON file can't be read. Copy the whole file again.") })
    const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/webmasters.readonly" }).setProtectedHeader({ alg: "RS256", typ: "JWT" }).setIssuer(email).setAudience(TOKENS).setIssuedAt(now).setExpirationTime(now + 3600).sign(rsa)
    const { data } = await orSay(ask(work, TOKENS, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString() }), "Google refuses this key. It may have been deleted or switched off: make a new one for the service account.")
    if (!data?.access_token) throw new Trouble("Google gave no pass for this key.")
    pass = data.access_token; until = +work.now() + 50 * 60_000
    return pass
  }
  return { email, ask: async (startDate, endDate, dimensions) => {
    const all: Found[] = []
    for (let startRow = 0; ; startRow += MOST) {
      const init = { method: "POST" as const, headers: { authorization: `Bearer ${await signIn()}`, "content-type": "application/json" }, body: JSON.stringify({ startDate, endDate, dimensions, type: "web", dataState: "final", rowLimit: MOST, startRow }) }
      const { data } = await ask<{ rows?: Found[] }>(work, site, init).catch((error: unknown) => {
        if (error instanceof Trouble && !error.again && (isFault(error, 404) || error.message.includes("refuses our key"))) throw new Trouble(`Google doesn't let us see ${property}. In Search Console, under Settings > Users and permissions, add ${email} with the right Restricted. Check too that the website is written exactly as there.`)
        throw error
      })
      all.push(...(data?.rows ?? []))
      if ((data?.rows?.length ?? 0) < MOST) return all
    }
  } }
}

const figures = (r: Found) => ({ clicks: r.clicks, impressions: r.impressions, position: r.position ?? null })
/** Pages that differ only in what follows ? or # are one page here, so their figures are added up. */
function onePage(rows: Found[]) {
  const pages = new Map<string, Json>()
  for (const r of rows) {
    const path = pathOf(r.keys![0]!), old = pages.get(path)
    if (!old) { pages.set(path, { address: r.keys![0], ...figures(r) }); continue }
    const shown = old.impressions + r.impressions
    // The address with the most clicks comes first and stays.
    old.position = old.position === null || r.position === undefined || !shown ? old.position : (old.position * old.impressions + r.position * r.impressions) / shown
    old.clicks += r.clicks; old.impressions = shown
  }
  return [...pages.values()]
}

async function* pull(work: Work, offer: Offer, cursor: unknown): AsyncGenerator<Batch> {
  const { ask } = google(work), today = dayOf(work.now())
  // Google keeps 16 months.
  const oldest = new Date(work.now()); oldest.setUTCMonth(oldest.getUTCMonth() - 16)
  let day = (cursor as { next?: string } | null)?.next ?? dayOf(oldest)
  if (day > today) return
  const totals = await ask(day, today, ["date"]), final = totals.map((r) => r.keys![0]!).sort().at(-1)
  // Nothing final yet: ask for the same days next time.
  if (!final) return
  const next = (last: string) => (last >= final ? addDays(final, -AGAIN) : addDays(last, 1)), one = (d: string) => ({ first_day: d, last_day: d })
  if (offer.name === "totals") {
    yield { rows: given(totals.map((r) => ({ ...one(r.keys![0]!), part: "all", value: "", ...figures(r) }))), cursor: { next: next(final) }, until: final }
    return
  }
  while (day <= final) {
    let rows: Json[], last = day
    if (offer.name === "parts") {
      last = addDays(day, 27) < final ? addDays(day, 27) : final; rows = []
      for (const part of ["device", "country"]) rows.push(...(await ask(day, last, ["date", part])).map((r) => ({ ...one(r.keys![0]!), part, value: r.keys![1], ...figures(r) })))
    }
    else if (offer.name === "pages") rows = onePage(await ask(day, day, ["page"])).map((r) => ({ ...one(day), ...r }))
    else rows = (await ask(day, day, ["query"])).map((r) => ({ ...one(day), word: r.keys![0], ...figures(r) }))
    const some = slices(rows, 5000)
    for (const s of some.slice(0, -1)) yield { rows: given(s) }
    yield { rows: given(some.at(-1) ?? []), cursor: { next: next(last) }, until: last }
    day = addDays(last, 1)
  }
}

const LATE = "2 to 3 days: only days that Google calls final are fetched"
export const searchConsole: Connector = {
  kind: "search-console", name: "Google Search Console", about: "How often the website was shown and clicked in Google. Google leaves out words that few people typed and lists only the top rows, so words and pages add up to less than the totals.", group: "Search and marketing", shop: false,
  settings: [
    { name: "property", label: "Website, as written in Search Console", type: "text", needed: true, help: "sc-domain:example.com for a whole domain, or https://www.example.com/ for one address, with the last slash." },
    { name: "key", label: "Key of the service account (JSON)", type: "secret", needed: true, help: "The whole content of the key file from Google Cloud. Then add the account's email address as a user with the right Restricted in Search Console." },
  ],
  offers: [
    { name: "totals", label: "Totals for each day", record: "search_totals", everyMinutes: 1440, delay: LATE },
    { name: "pages", label: "Pages for each day", record: "search_pages", everyMinutes: 1440, delay: `${LATE}. Only the top pages of each day` },
    { name: "words", label: "Searches for each day", record: "search_words", everyMinutes: 1440, delay: `${LATE}. Google hides rare words and gives only the top ones` },
    { name: "parts", label: "Devices and countries for each day", record: "search_totals", everyMinutes: 1440, delay: LATE },
  ],
  async test(work) {
    const { ask } = google(work), today = dayOf(work.now()), rows = await ask(addDays(today, -10), today, ["date"]), last = rows.at(-1)
    return last ? `Google answers. The newest final day is ${last.keys![0]}, with ${last.clicks} clicks.` : "Google answers, but has no figures for the last 10 days."
  },
  pull,
  reading: (settings) => ({ span: "day", ...(settings.property?.trim() && { property: settings.property.trim() }) }),
}
