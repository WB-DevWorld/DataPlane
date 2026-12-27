import { type Batch, type Connector, Trouble, type Work } from "../connector.js"
import { addDays, ask, dayOf, given, isFault, type Json, orSay } from "./ask.js"

const AGAIN = 2, AT_ONCE = 30
/** Umami Cloud has its own address and its own name for the key. */
async function umami(work: Work): Promise<(path: string) => Promise<Json>> {
  const address = work.settings.address!.trim().replace(/\/+$/, "").replace(/\/api$/, ""), cloud = /\/v1$/.test(address), base = cloud ? address : `${address}/api`, id = work.settings.website!.trim()
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Trouble("The website ID is the long code from Umami's settings of the website, such as 1a2b3c4d-….")
  let headers: Record<string, string>
  if (work.secrets.key?.trim()) headers = cloud ? { "x-umami-api-key": work.secrets.key.trim() } : { authorization: `Bearer ${work.secrets.key.trim()}` }
  else if (work.settings.user?.trim() && work.secrets.password) {
    const { data } = await orSay(ask(work, `${base}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: work.settings.user.trim(), password: work.secrets.password }) }), "Umami refuses this user name and password.")
    if (!data?.token) throw new Trouble("Umami asks this user for a second code. Use an API key, or a user without one.")
    headers = { authorization: `Bearer ${data.token}` }
  } else throw new Trouble("Give an API key, or a user name with its password.")
  return async (path) => (await ask(work, `${base}/websites/${id}${path}`, { headers: { ...headers, accept: "application/json" } }).catch((error: unknown) => { if (isFault(error, 404)) throw new Trouble("Umami doesn't know this website ID, or the address is wrong."); throw error })).data
}
/** Umami 2 wrote { value, prev }, Umami 3 writes the number. */
const count = (x: unknown): number | null => { const v = x !== null && typeof x === "object" ? (x as Json).value : x; return v === null || v === undefined ? null : Number(v) }
const oneDay = (day: string) => `/stats?startAt=${Date.parse(`${day}T00:00:00Z`)}&endAt=${Date.parse(`${addDays(day, 1)}T00:00:00Z`) - 1}`

export const umamiVisits: Connector = {
  kind: "umami", name: "Umami", about: "Visits, visitors and page views of a website for each day. Umami keeps no personal details.", group: "Websites and servers", shop: false,
  settings: [
    { name: "address", label: "Address of Umami", type: "address", needed: true, help: "Such as https://umami.example.com. For Umami Cloud: https://api.umami.is/v1" },
    { name: "website", label: "Website ID", type: "text", needed: true, help: "In Umami: Settings > Websites > Edit." },
    { name: "site", label: "Name of the website", type: "text", needed: true, help: "Such as example.com. The figures are kept under this name." },
    { name: "key", label: "API key", type: "secret", help: "Leave empty if your Umami has no API keys, and use a user name instead." },
    { name: "user", label: "User name", type: "text", help: "Best a user who may only view." },
    { name: "password", label: "Password", type: "secret" },
  ],
  offers: [{ name: "visits", label: "Visits for each day", record: "visits", everyMinutes: 1440, delay: "Until yesterday" }],
  async test(work) {
    const get = await umami(work), day = addDays(dayOf(work.now()), -1), visits = count((await get(oneDay(day))).visits)
    return `Umami answers. Visits yesterday: ${visits ?? "not known"}.`
  },
  async *pull(work, _offer, cursor): AsyncGenerator<Batch> {
    const get = await umami(work), yesterday = addDays(dayOf(work.now()), -1)
    let day = (cursor as { next?: string } | null)?.next
    if (!day) {
      const range = await get("/daterange"), first = range?.startDate ?? range?.mindate
      // Nothing was ever counted: that is not the same as no visits.
      if (!first) return
      day = dayOf(new Date(first))
    }
    while (day <= yesterday) {
      const rows: Json[] = []
      let last = day
      for (; day <= yesterday && rows.length < AT_ONCE; day = addDays(day, 1)) { const s = await get(oneDay(day)); rows.push({ day, visits: count(s.visits), visitors: count(s.visitors), views: count(s.pageviews) }); last = day }
      yield { rows: given(rows), cursor: { next: last === yesterday ? addDays(yesterday, 1 - AGAIN) : day }, until: `${last}T23:59:59Z` } satisfies Batch
    }
  },
  reading: (settings) => (settings.site?.trim() ? { property: settings.site.trim() } : {}),
}
