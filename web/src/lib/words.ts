/** How figures and dates are written, everywhere alike. Unknown is a dash, never a zero. */
type N = number | null | undefined
const none = (n: N): n is null | undefined => n === null || n === undefined
const whole = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 }), cents = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), short = new Intl.NumberFormat("en-GB", { notation: "compact", maximumFractionDigits: 1 })
export const NONE = "–"
export const count = (n: N) => (none(n) ? NONE : whole.format(n))
export const few = (n: N, digits = 1) => (none(n) ? NONE : n.toFixed(digits))
export const money = (n: N, currency = "GHS", exact = false) => (none(n) ? NONE : `${n < 0 ? "−" : ""}${currency} ${(exact ? cents : whole).format(Math.abs(n))}`)
export const brief = (n: number) => short.format(n)
export const percent = (n: N, digits = 1) => (none(n) ? NONE : `${(n * 100).toFixed(digits)}%`)
/** With its sign: +12%, −3%. */
export const moved = (n: N) => (none(n) ? null : `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n * 100) >= 1000 ? "over 1,000" : Math.abs(n * 100).toFixed(Math.abs(n) < 0.1 ? 1 : 0)}%`)
const day_ = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }), dayShort = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }), month_ = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }), time_ = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })
export const day = (d: string | null | undefined) => (d ? day_.format(new Date(d)) : NONE)
/** Ghana's time is UTC all year. */
export const time = (d: string | null | undefined) => (d ? time_.format(new Date(d)) : NONE)
export const piece = (d: string, step: string) => (step === "month" ? month_ : dayShort).format(new Date(d))
export const ago = (d: string | null | undefined, now = Date.now()) => {
  if (!d) return "never"
  const m = Math.round((now - Date.parse(d)) / 60_000)
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`
}
export const CHANNEL = { all: "All channels", till: "Physical store", online: "Online store" } as const
export type Channel = keyof typeof CHANNEL
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
