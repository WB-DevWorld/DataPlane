import type { Given, Reading, RecordKind } from "./records.js"

/** One box on the form that adds a source. */
export type Setting = { name: string; label: string; help?: string; type: "text" | "address" | "secret" | "choice" | "number" | "long text"; choices?: { value: string; label: string }[]; needed?: boolean; usual?: string; /** The key goes where this says, as with every address: whoever changes it types the key again. */ leads?: boolean }

/** One thing a source can deliver, such as orders. */
export type Offer = { name: string; label: string; record: RecordKind; /** Usual pause between two fetches. Null: only by hand. */ everyMinutes: number | null; /** For the person: how old the newest data normally is. */ delay?: string; /** Offers that must be fetched before this one. */ after?: string[] }

/** What the connector works with. `fetch` is the only way out to the network: it refuses inner addresses, waits when asked to and gives up in time. */
export type Work = {
  settings: Record<string, string>; secrets: Record<string, string>
  fetch(address: string, init?: { method?: "GET" | "POST"; headers?: Record<string, string>; body?: string }): Promise<Response>
  now(): Date
}

/**
 * One page of what a source delivered. `original` is kept as it came. After the batch is stored, `cursor` is kept too,
 * in the same transaction: a fetch that breaks goes on from there, and nothing is missed or counted twice.
 */
export type Batch = { rows: Given[]; record?: RecordKind; original?: { name: string; bytes: Uint8Array }; cursor?: unknown; /** The newest moment the data speaks of. */ until?: string; reading?: Partial<Reading>; /** For products in orders or refunds: these are all lines of the orders they name, so a line that was taken out of an order goes here too. */ whole?: boolean; /** For refunds: these are all refunds of these orders, so one that was deleted goes here too. */ allOf?: string[]; /** For listings: the moment at which a whole list began. What this source brought before and no longer has is older, and goes too. */ since?: string; /** For visits, and for adverts of the accounts in the rows: these are all rows of these days, so a row the source no longer has goes here too. */ days?: string[] }

/**
 * A kind of source. Adding one: a file in kinds/, and its line in kinds/index.ts. Screens, schedules, checks, history,
 * retries and rights come by themselves.
 */
export interface Connector {
  kind: string; name: string; about: string; group: "Shops and tills" | "Business systems" | "Search and marketing" | "Websites and servers" | "Files and other"
  settings: Setting[]
  offers: Offer[]
  /** Does it need the name of a shop, whose order and product numbers it brings? */
  shop: boolean
  /** Reads something small and says in words what it found. Throws `Trouble` when it can't. */
  test(work: Work): Promise<string>
  /** Everything new since `cursor`, oldest first. Without one: from the beginning. */
  pull(work: Work, offer: Offer, cursor: unknown): AsyncIterable<Batch>
  /** How rows are read when the person set nothing else. */
  reading?(settings: Record<string, string>): Partial<Reading>
}

/** A fault said in words a person can act on. `again`: trying later may help. */
export class Trouble extends Error { constructor(words: string, readonly again = false) { super(words) } }
