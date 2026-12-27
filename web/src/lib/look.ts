/** The filters live in the address, so a link, the back button and a saved view all show the same figures. */
export const LOOK = ["channel", "from", "to", "last", "compare", "category", "brand", "payment", "place", "currency"] as const
export type LookKey = (typeof LOOK)[number]
type Params = { get(name: string): string | null }

export function lookOf(params: Params) { const out = new URLSearchParams(); for (const k of LOOK) { const v = params.get(k); if (v) out.set(k, v) } return out }
/** Another screen with the same filters. */
export function withLook(href: string, params: Params) {
  const [path, own] = href.split("?"), out = lookOf(params)
  for (const [k, v] of new URLSearchParams(own)) out.set(k, v)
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
/** How finely a line is cut, so that it stays readable. */
export const stepFor = (days: number) => (days <= 45 ? "day" : days <= 200 ? "week" : "month")
