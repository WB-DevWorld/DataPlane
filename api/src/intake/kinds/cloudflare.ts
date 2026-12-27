import { type Batch, type Connector, Trouble, type Work } from "../connector.js"
import { addDays, ask, dayOf, given, type Json, orSay } from "./ask.js"

const AGAIN = 2
type Zone = { name: string; id: string }
type Limits = { enabled: boolean; notOlderThan: number; maxDuration: number; maxPageSize: number } | null

function zonesOf(work: Work): Zone[] {
  const all = (work.settings.zones ?? "").split(/[\n,;]/).map((l) => l.trim()).filter(Boolean).map((line) => {
    const m = /^(\S+)[\s=:]+([0-9a-f]{32})$/i.exec(line)
    if (!m) throw new Trouble("Write each website on its own line: its name, a space, and its Zone ID of 32 letters and digits.")
    return { name: m[1]!, id: m[2]!.toLowerCase() }
  })
  if (!all.length) throw new Trouble("Name at least one website with its Zone ID.")
  return all
}
async function query(work: Work, zone: Zone, body: string): Promise<Json> {
  const { data } = await orSay(ask(work, "https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers: { authorization: `Bearer ${work.secrets.token?.trim()}`, "content-type": "application/json" },
    body: JSON.stringify({ query: `query ($zone: string!) { viewer { zones(filter: { zoneTag: $zone }) { ${body} } } }`, variables: { zone: zone.id } }) }), "Cloudflare refuses our question. Check the token and its right to read analytics.")
  // Cloudflare says "all is well" and puts the fault inside the answer.
  if (data?.errors?.length) {
    const said = String(data.errors[0]?.message ?? "")
    if (/limit reached|too many|rate/i.test(said)) throw new Trouble("Cloudflare is asked too often just now.", true)
    throw new Trouble(/auth|access|permission/i.test(said) ? `Cloudflare doesn't let this token read the figures of ${zone.name}. Give it the right to read analytics for this website.` : `Cloudflare can't answer for ${zone.name}. Its analytics may have changed: tell the technical administrator.`)
  }
  const found = data?.data?.viewer?.zones?.[0]
  if (!found) throw new Trouble(`Cloudflare doesn't know ${zone.name} by this Zone ID, or the token has no right to it.`)
  return found
}
const SETTINGS = "{ enabled notOlderThan maxDuration maxPageSize }"
const limitsOf = async (work: Work, zone: Zone) => (await query(work, zone, `settings { days: httpRequests1dGroups ${SETTINGS} visits: httpRequestsAdaptiveGroups ${SETTINGS} }`)).settings as { days: Limits; visits: Limits }

async function* pull(work: Work, _: unknown, cursor: unknown): AsyncGenerator<Batch> {
  const today = dayOf(work.now()), yesterday = addDays(today, -1), at = { ...(cursor ?? {}) as Record<string, string> }
  for (const zone of zonesOf(work)) {
    const { days, visits } = await limitsOf(work, zone)
    if (!days?.enabled) throw new Trouble(`The plan of ${zone.name} at Cloudflare gives no daily figures.`)
    // A day less than allowed, because the border moves on while we ask.
    const reach = (l: Limits) => addDays(today, 1 - Math.floor(l!.notOlderThan / 86_400)), late = (a: string, b: string) => (a > b ? a : b)
    let day = late(at[zone.id] ?? "", reach(days))
    const step = Math.max(1, Math.min(30, Math.floor(days.maxDuration / 86_400), days.maxPageSize))
    while (day <= yesterday) {
      const last = [addDays(day, step - 1), yesterday].sort()[0]!, rows: Json[] = []
      const row = (d: string, name: string, value: unknown, unit: string, kind = "system") => { if (value !== null && value !== undefined) rows.push({ name, at: d, about: zone.name, value, unit, kind }) }
      const { found } = await query(work, zone, `found: httpRequests1dGroups(limit: ${step}, filter: { date_geq: "${day}", date_leq: "${last}" }, orderBy: [date_ASC]) { dimensions { date } sum { requests pageViews threats } uniq { uniques } }`)
      for (const g of (found ?? []) as Json[]) {
        const d = g.dimensions.date as string
        row(d, "Requests", g.sum?.requests, "requests"); row(d, "Page views", g.sum?.pageViews, "views"); row(d, "Visitors", g.uniq?.uniques, "visitors"); row(d, "Threats", g.sum?.threats, "requests", "security")
      }
      // Visits are kept for a month only, and may be asked for one day at a time.
      if (visits?.enabled) for (let d = late(day, reach(visits)); d <= last; d = addDays(d, 1)) {
        const { found } = await query(work, zone, `found: httpRequestsAdaptiveGroups(limit: 1, filter: { datetime_geq: "${d}T00:00:00Z", datetime_lt: "${addDays(d, 1)}T00:00:00Z", requestSource: "eyeball" }) { sum { visits } }`)
        row(d, "Visits", found?.[0]?.sum?.visits, "visits")
      }
      day = addDays(last, 1); at[zone.id] = last === yesterday ? addDays(yesterday, 1 - AGAIN) : day
      yield { rows: given(rows), cursor: { ...at }, until: `${last}T23:59:59Z` }
    }
  }
}

export const cloudflare: Connector = {
  kind: "cloudflare", name: "Cloudflare", about: "Requests, visits and threats for each website and day, as Cloudflare counts them. Machines are counted too, so this is more than the number of people.", group: "Websites and servers", shop: false,
  settings: [
    { name: "zones", label: "Websites and their Zone IDs", type: "long text", needed: true, help: "One on each line: example.com, a space, then the Zone ID from the website's Overview page in Cloudflare." },
    { name: "token", label: "API token", type: "secret", needed: true, help: "In Cloudflare: My Profile > API Tokens > Create Token, with only the right Account Analytics: Read." },
  ],
  offers: [{ name: "days", label: "Traffic for each day", record: "measures", everyMinutes: 1440, delay: "Until yesterday. Visits go back about a month" }],
  async test(work) {
    const words: string[] = []
    for (const zone of zonesOf(work)) { const { days, visits } = await limitsOf(work, zone); words.push(days?.enabled ? `${zone.name}: figures for the last ${Math.floor(days.notOlderThan / 86_400)} days${visits?.enabled ? "" : ", without visits"}.` : `${zone.name}: its plan gives no daily figures.`) }
    return `Cloudflare answers. ${words.join(" ")}`
  },
  pull,
}
