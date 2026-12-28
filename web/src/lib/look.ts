/** The filters live in the address, so a link, the back button and a saved view all show the same figures. */
export const LOOK = ["channel", "from", "to", "last", "compare", "category", "brand", "supplier", "payment", "place", "status", "shop", "currency"] as const
export type LookKey = (typeof LOOK)[number]
type Params = { get(name: string): string | null }

const DATES: readonly LookKey[] = ["from", "to", "last", "compare"], PRODUCTS: readonly LookKey[] = ["channel", ...DATES, "category", "brand", "supplier", "currency"], but = (keys: readonly LookKey[], ...not: LookKey[]) => keys.filter((k) => !not.includes(k))
/** Which filters mean something on which screen, as `filters` says in SCREENS. The physical and the online store are their own channel, and a comparison needs both. */
const TAKES: Record<string, readonly LookKey[]> = { "": LOOK, orders: LOOK, till: but(LOOK, "channel"), online: but(LOOK, "channel"), products: PRODUCTS, ranking: PRODUCTS, stock: PRODUCTS, together: PRODUCTS, todo: PRODUCTS, compare: but(PRODUCTS, "channel"), search: DATES, ads: DATES, systems: DATES }
/** The filters of a screen. Screens without the bar show no filtered figures, so they only pass the filters on. */
export const takes = (path: string) => TAKES[path.split(/[/?]/)[1] ?? ""] ?? LOOK
/** Filters in the address that this screen can't use, so that it can say so. */
export const unused = (params: Params, path: string) => LOOK.filter((k) => params.get(k) && !takes(path).includes(k))

export function lookOf(params: Params, path: string) { const out = new URLSearchParams(); for (const k of takes(path)) { const v = params.get(k); if (v) out.set(k, v) } return out }
/** Another screen with the same filters, as far as they mean something there. A word that `href` leaves empty is taken out. */
export function withLook(href: string, params: Params) {
  const [path, own] = href.split("?"), out = lookOf(params, path!)
  for (const [k, v] of new URLSearchParams(own)) if (v) out.set(k, v); else out.delete(k)
  const q = out.toString()
  return q ? `${path}?${q}` : path!
}
/** Changes some words of an address. An empty value takes the word out, and any change goes back to the first page. */
export function changed(params: URLSearchParams | { toString(): string }, change: Record<string, string | number | null | undefined>) {
  const out = new URLSearchParams(params.toString())
  if (!("page" in change)) out.delete("page")
  for (const [k, v] of Object.entries(change)) if (v === null || v === undefined || v === "") out.delete(k); else out.set(k, String(v))
  return out.toString()
}
export const PRESETS = [["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"], ["month", "This month"], ["year", "This year"], ["365", "Last 12 months"], ["all", "Everything"]] as const
/** The days of one column, cut to the chosen dates: a week that began before them shows only its later days. */
export function pieceDays(at: string, step: string, { from, to }: { from: string; to: string }) {
  const [y, m, d] = at.split("-").map(Number) as [number, number, number], last = new Date(step === "month" ? Date.UTC(y, m, 0) : Date.UTC(y, m - 1, d + (step === "week" ? 6 : 0))).toISOString().slice(0, 10)
  return { from: at < from ? from : at, to: last > to ? to : last }
}
/** How finely a line is cut, so that it stays readable. */
export const stepFor = (days: number) => (days <= 45 ? "day" : days <= 200 ? "week" : "month")
