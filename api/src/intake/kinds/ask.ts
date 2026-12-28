import { Trouble, type Work } from "../connector.js"

/** What the connectors in this folder share. No kind of source by itself. */
export type Json = Record<string, any>

/** Asks and reads JSON. A login page or a "checking your browser" page also comes with "all is well", so it is named here. */
export async function ask<T = Json>(work: Work, address: string, init?: Parameters<Work["fetch"]>[1]): Promise<{ data: T; headers: Headers }> {
  const answer = await work.fetch(address, init), text = await answer.text()
  try { return { data: JSON.parse(text) as T, headers: answer.headers } }
  catch { throw new Trouble(`${new URL(address).host} answered with a web page or something else that is no data. Is the address right, and does a firewall let us through?`) }
}
/** Did the other side answer with this fault? */
export const isFault = (error: unknown, status: number) => error instanceof Trouble && error.message.endsWith(` fault ${status}.`)
/** Says a refusal in better words. A fault that may pass by itself stays as it is, so that it is tried again. */
export async function orSay<T>(work: Promise<T>, words: string): Promise<T> {
  try { return await work } catch (error) { if (error instanceof Trouble && !error.again) throw new Trouble(words); throw error }
}

/** Asks for a page after `after`; `page` counts only within the same `after`. */
export type Step = { after?: string; page: number }
/** What changes while we read moves to the end and shifts the pages. So we go on from the last moment seen, not from a page number, unless a whole page has the same moment. */
export const onward = (step: Step, last: string | null | undefined, back: (at: string) => string): Step => {
  const after = last ? back(last) : undefined
  return after && (!step.after || after > step.after) ? { after, page: 1 } : { ...step, page: step.page + 1 }
}

export const dayOf = (at: Date) => at.toISOString().slice(0, 10)
export const addDays = (day: string, days: number) => dayOf(new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000))
export const slices = <T>(all: T[], size: number): T[][] => Array.from({ length: Math.ceil(all.length / size) }, (_, i) => all.slice(i * size, (i + 1) * size))
export const given = (rows: Json[]) => rows.map((row, i) => ({ line: i + 1, row }))
/** Commas and > have a meaning in our lists of categories. */
export const plainName = (name: string) => name.replace(/\s*[|,>]\s*/g, " ").trim()
/** Parts of a list that a person typed: split at commas and line ends. */
export const parts = (typed: string | undefined) => (typed ?? "").split(/[,\n]/).map((x) => x.trim()).filter(Boolean)

/** The whole way down to a category, written "Larger > Smaller". */
export function wayTo<T extends string | number>(id: T, all: Map<T, { name: string; above: T | null }>): string {
  const way: string[] = [], seen = new Set<T>()
  for (let at: T | null = id; at !== null && all.has(at) && !seen.has(at); at = all.get(at)!.above) { seen.add(at); way.unshift(plainName(all.get(at)!.name)) }
  return way.join(" > ")
}

/** The way through days that adverts share: from the oldest day a platform still has to yesterday, `step` days at a time, and the last `again` days each time anew, because platforms go on correcting them. */
export function* adDays(work: Work, cursor: unknown, { months, step, again }: { months: number; step: number; again: number }): Generator<{ first: string; last: string; days: string[]; cursor: { next: string } }> {
  const yesterday = addDays(dayOf(work.now()), -1), oldest = new Date(work.now()); oldest.setUTCMonth(oldest.getUTCMonth() - months)
  // After a long pause the place to go on from can be older than what the platform still gives.
  let first = (cursor as { next?: string } | null)?.next ?? ""
  if (first < dayOf(oldest)) first = dayOf(oldest)
  while (first <= yesterday) {
    const end = addDays(first, step - 1), last = end < yesterday ? end : yesterday, days: string[] = []
    for (let d = first; d <= last; d = addDays(d, 1)) days.push(d)
    yield { first, last, days, cursor: { next: last === yesterday ? addDays(yesterday, 1 - again) : addDays(last, 1) } }
    first = addDays(last, 1)
  }
}
