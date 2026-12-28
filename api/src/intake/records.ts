import type { Channel } from "../base/database.js"

/**
 * What the application can store. A connector or an uploaded file gives rows of one of these kinds; everything after
 * that (checking, storing, counting, history) is the same for all sources.
 */
export type Field = { type: "text" | "number" | "whole" | "date" | "time" | "yesno" | "list"; needed?: boolean; about: string; /** Other names this column has in files. */ also?: string[] }
type Fields = Record<string, Field>
const text = (about: string, also: string[] = [], needed = false): Field => ({ type: "text", about, also, needed })
const num = (about: string, also: string[] = [], needed = false): Field => ({ type: "number", about, also, needed })
const whole = (about: string, also: string[] = [], needed = false): Field => ({ type: "whole", about, also, needed })
const time = (about: string, also: string[] = [], needed = false): Field => ({ type: "time", about, also, needed })
const date = (about: string, also: string[] = [], needed = false): Field => ({ type: "date", about, also, needed })

const searchDays: Fields = { first_day: date("The day, or the first day of the time the row speaks of", ["date", "day", "month", "date_utc"], true), last_day: date("The last day; empty for a single day or a month") }

export const RECORDS = {
  products: { name: "Products", key: ["number"], fields: {
    number: text("The product's number in the shop", ["product_id", "id", "shop_number", "item_code"], true), parent: text("The number of the product it is a choice of", ["parent_id", "parent"]),
    sku: text("SKU", ["item code", "barcode"]), name: text("Name", ["product_name", "item_name", "title"]), kind: text("Simple, variable, variation", ["type"]), state: text("Published, draft…", ["status", "published"]),
    categories: { type: "list", about: "Categories; a smaller one is written after its larger one with >", also: ["category", "cat", "item_group"] }, brand: text("Brand", ["brands"]), options: text("The choice: size, colour"),
    address: text("Web address", ["url", "permalink", "link"]), picture: text("Address of the picture", ["images", "image", "image_url"]),
    price: num("Price now", ["price"]), regular_price: num("Regular price", ["regular price"]), sale_price: num("Sale price", ["sale price"]), currency: text("Currency"), listed_at: time("When it was added", ["created_utc", "date_created_gmt", "created"]),
  } },
  stock: { name: "Stock", key: ["number", "place"], fields: {
    number: text("The product's number in the shop", ["product_id", "id", "item_code"], true), place: text("Shop or warehouse", ["warehouse", "location"]),
    quantity: num("How many there are", ["stock_quantity", "stock", "qty", "actual_qty"]), state: text("In stock, out of stock", ["stock_status", "in stock?"]), at: time("When it was counted"),
  } },
  costs: { name: "Cost prices", key: ["number", "since"], fields: {
    number: text("The product's number in the shop, or its SKU", ["product_id", "id", "sku", "item_code"], true), since: date("Valid from", ["date", "valid_from"]), cost: num("Cost price", ["cost_price", "cost of goods", "cogs_value", "valuation_rate", "buying_price"], true),
    currency: text("Currency"), supplier: text("Supplier"),
  } },
  orders: { name: "Orders", key: ["number"], fields: {
    number: text("Order number", ["order_number", "order_id", "id", "invoice"], true), placed_at: time("When it was placed", ["created_utc", "date_created_gmt", "date", "created", "order date"], true), status: text("Status", ["order_status"], true),
    channel: text("till or online", ["source", "sales_channel"]), currency: text("Currency"), total: num("Total before refunds", ["order_total", "grand_total", "amount"], true),
    discount: num("Discount", ["discount_total"]), shipping: num("Delivery", ["shipping_total"]), tax: num("Tax", ["total_tax"]), fees: num("Fees", ["fee_total"]),
    payment: text("Payment method", ["payment_method", "payment_method_title"]), place: text("Shop or branch", ["outlet", "branch", "store"]), buyer: text("A number for the buyer. Never a name, phone or email", ["buyer_number"]),
    buyer_known: { type: "yesno", about: "Is it one real customer, and not a shared entry for walk-in customers?" }, staff: text("A number for the member of staff", ["cashier"]),
  } },
  order_lines: { name: "Products in orders", key: ["order", "line"], fields: {
    order: text("Order number", ["order_number", "order_id"], true), line: text("Line in the order", ["line_number", "line_id"], true), product: text("Product number", ["product_id", "item_code"]), choice: text("Number of the size or colour", ["variation_id"]),
    sku: text("SKU"), name: text("Name at the time of sale", ["product_name", "item_name"], true), options: text("Size, colour", ["chosen_options"]), quantity: num("Units", ["qty"], true),
    subtotal: num("Before discount"), total: num("After discount", ["amount", "line_total"], true), tax: num("Tax"),
  } },
  refunds: { name: "Refunds", key: ["number"], fields: {
    number: text("Refund number", ["refund_id"], true), order: text("Order number", ["order_number", "order_id"], true), refunded_at: time("When", ["created_utc", "date", "date_created_gmt"], true), amount: num("Amount given back, as a positive number", ["total"], true), currency: text("Currency"),
  } },
  refund_lines: { name: "Products in refunds", key: ["refund", "line"], fields: {
    refund: text("Refund number", ["refund_id"], true), line: text("Line in the refund", ["line_number"], true), product: text("Product number", ["product_id"]), name: text("Name"), quantity: num("Units", ["qty"]), amount: num("Amount", ["total"]),
  } },
  search_pages: { name: "Google: pages", key: ["first_day", "last_day", "address"], fields: { ...searchDays,
    address: text("The page", ["page", "top pages", "url", "landing page"], true), clicks: whole("Clicks", [], true), impressions: whole("Times shown", ["appearances"], true), position: num("Average position", ["average_position"]) } },
  search_words: { name: "Google: searches", key: ["first_day", "last_day", "word", "address"], fields: { ...searchDays,
    word: text("What people typed", ["query", "top queries", "search word"], true), address: text("The page, if known", ["page"]), clicks: whole("Clicks", ["count"]), impressions: whole("Times shown", ["appearances"]), position: num("Average position", ["average_position"]) } },
  search_totals: { name: "Google: totals", key: ["first_day", "last_day", "part", "value"], fields: { ...searchDays,
    part: text("all, device or country"), value: text("Which device or country", ["device", "country"]), clicks: whole("Clicks", [], true), impressions: whole("Times shown", [], true), position: num("Average position", ["average_position"]) } },
  visits: { name: "Website visits", key: ["day", "country", "device", "came_from"], fields: {
    day: date("The day", ["date_utc", "date"], true), country: text("Country"), device: text("Device", ["device_type"]), came_from: text("Where they came from", ["referrer_kind", "referrer"]), visits: whole("Visits", ["sessions"], true), visitors: whole("Visitors"), views: whole("Page views", ["pageviews"]) } },
  measures: { name: "Other figures over time", key: ["name", "at", "about"], fields: {
    name: text("What is measured", ["metric"], true), at: time("When", ["date", "time", "timestamp"], true), about: text("Which server, site or part", ["label"]), value: num("Value", [], true), unit: text("Unit"), kind: text("business, money, system or security: decides who may see it. Without it: money") } },
  ranking: { name: "Product ranking", key: ["product"], fields: {
    product: text("Product number", ["product_id", "id"], true), place: whole("Place in the ranking", ["rank", "position"], true), part: text("Group", ["group", "classification"]), confidence: text("How sure: high, medium or low"),
    score: num("Overall score"), sales_score: num("Sales score"), commercial_score: num("Commercial score"), search_score: num("Search score", ["seo_score"]), growth_score: num("Growth score", ["seo_growth_score"]), search_part: text("Group by search alone", ["search_group"]),
    why_part: text("Reason for the group", ["group_why"]), why_sales: text("Reasons from sales"), why_search: text("Reasons from search. No sales in it: marketing staff see it"), action: text("What to do for search", ["recommended_action"]), shop_action: text("What to do in the shop") } },
  ads: { name: "Adverts", key: ["platform", "account", "campaign", "day"], fields: {
    platform: text("Google Ads, Meta Ads…", ["ad_platform"], true), account: text("The number of the account there", ["account_id", "customer_id", "account name"], true), campaign: text("The campaign's number, or its name if it has none", ["campaign_id"], true), day: date("The day", ["date", "date_start"], true),
    name: text("The campaign's name", ["campaign_name"]), clicks: whole("Clicks"), impressions: whole("Times shown", ["impr"]), conversions: num("Purchases or other goals, as the platform counts them", ["purchases", "conv"]),
    currency: text("Currency of the cost and the value", ["currency_code", "account_currency"]), cost: num("What it cost", ["spend", "amount spent"]), conversion_value: num("What the platform says these purchases were worth. Never added to sales", ["conv value", "purchase value"]) } },
  listings: { name: "Products on Google and other platforms", key: ["platform", "number"], fields: {
    platform: text("Google Merchant Center…", [], true), number: text("Our product number or SKU, as the platform has it", ["offer_id", "product_id", "item id", "id", "sku"], true), name: text("Name there", ["title"]),
    state: text("approved, limited, refused or pending", ["status"], true), reasons: { type: "list", about: "Why it is limited or refused", also: ["issues", "reason"] }, at: time("When this was so", ["date"]) } },
} as const satisfies Record<string, { name: string; key: readonly string[]; fields: Fields }>
export type RecordKind = keyof typeof RECORDS
export const isRecord = (x: string): x is RecordKind => Object.hasOwn(RECORDS, x)
export const fieldsOf = (record: RecordKind): Fields => RECORDS[record].fields

export type Row = Record<string, unknown>
/** `line` is where the row stood in the file or answer, so that a refused row can be found again. */
export type Given = { line: number; row: Row }
export type Clean = { line: number; row: Record<string, string | number | boolean | string[] | null> }

/** Settings of a source that decide how its rows are read. */
export type Reading = {
  currency: string; channel?: Channel | undefined; property?: string | undefined; /** Where the website begins, such as /shop, for addresses that leave it out. */ below?: string | undefined; span?: "day" | "month" | "period" | undefined; first_day?: string | undefined; last_day?: string | undefined
  /** How dates like 03/04/2026 are meant. Without it such a date is refused, not guessed. */
  dates?: "day first" | "month first" | undefined
  /** Order statuses that count as a sale. */
  counted: readonly string[]
}

const EMPTY = new Set(["", "-", "—", "n/a", "null", "none", "nan"])
/** Reads one value, or says in plain words why it can't. */
export function readValue(field: Field, given: unknown, reading: Pick<Reading, "dates">): string | number | boolean | string[] | null {
  if (given === null || given === undefined) return null
  if (given instanceof Date) { if (Number.isNaN(+given)) throw new Error("is no date"); given = field.type === "date" ? given.toISOString().slice(0, 10) : given.toISOString() }
  const x = String(given).trim()
  if (field.type === "text") return x === "" ? null : x.slice(0, 4000)
  if (EMPTY.has(x.toLowerCase())) return null
  if (field.type === "list") return x.split(/(?<!\\)[|,]/).map((s) => s.replace(/\\([|,])/g, "$1").trim()).filter(Boolean)
  if (field.type === "yesno") { if (/^(1|yes|true|y)$/i.test(x)) return true; if (/^(0|no|false|n)$/i.test(x)) return false; throw new Error("is neither yes nor no") }
  if (field.type === "number" || field.type === "whole") {
    const n = Number(x.replace(/%$/, "").replace(/^(GH[S₵]|US\$|[$€£₵])\s*/i, "").replace(/,(?=\d{3}(\D|$))/g, ""))
    if (!Number.isFinite(n) || Math.abs(n) > 1e12) throw new Error("is no number")
    if (field.type === "whole" && !Number.isInteger(n)) throw new Error("is no whole number")
    return n
  }
  return readTime(x, field.type, reading.dates)
}
function readTime(x: string, type: string, dates: Reading["dates"]) {
  let m = /^(\d{4})-(\d\d)(?:-(\d\d))?(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:\.\d+)?)?\s*(Z|[+-]\d\d:?\d\d)?)?$/.exec(x)
  if (!m) {
    const other = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})(?:[ T](\d\d):(\d\d)(?::(\d\d))?)?$/.exec(x)
    if (!other) throw new Error("is no date")
    if (!dates) throw new Error("could be day/month or month/day: choose which in the settings")
    const [d, mo] = dates === "day first" ? [other[1]!, other[2]!] : [other[2]!, other[1]!]
    m = ["", other[3]!, mo.padStart(2, "0"), d.padStart(2, "0"), other[4], other[5], other[6], undefined] as never
  }
  // A time without a zone is Ghana's, which is UTC.
  const zone = (m![7] ?? "Z").replace(/^([+-]\d\d)(\d\d)$/, "$1:$2"), day = `${m![1]}-${m![2]}-${m![3] ?? "01"}`, at = new Date(`${day}T${m![4] ?? "00"}:${m![5] ?? "00"}:${m![6] ?? "00"}${zone}`)
  const plain = new Date(`${day}T00:00:00Z`)
  if (Number.isNaN(+at) || Number.isNaN(+plain) || plain.toISOString().slice(0, 10) !== day) throw new Error("is no date")
  return type === "date" ? day : at.toISOString()
}

/** Fields that get a value here when the file has none. */
const FILLED: Partial<Record<RecordKind, string[]>> = { products: ["currency"], stock: ["place", "at"], costs: ["since", "currency"], orders: ["channel", "currency"], refunds: ["currency"], ads: ["currency"], listings: ["at"], measures: ["about", "kind"],
  visits: ["country", "device", "came_from"], search_pages: ["first_day", "last_day"], search_words: ["first_day", "last_day"], search_totals: ["first_day", "last_day", "part", "value"] }

/** Checks a batch: what can be stored, and what is refused and why. Nothing is dropped in silence. */
/** Needed fields without a column. A whole export has one first day for all its rows, given beside the file. */
export const lacking = (record: RecordKind, columns: Record<string, string>, reading: Partial<Reading>) => Object.entries(fieldsOf(record)).filter(([n, f]) => f.needed && !columns[n] && !(n === "first_day" && reading.first_day)).map(([n]) => n)
export function check(record: RecordKind, given: Given[], reading: Reading): { clean: Clean[]; refused: { line: number; reason: string; given: Row }[]; absent: Set<string> } {
  const fields = Object.entries(fieldsOf(record)), clean: Clean[] = [], refused: { line: number; reason: string; given: Row }[] = []
  for (const { line, row } of given) {
    const out: Clean["row"] = {}, wrong: string[] = []
    for (const [name, field] of fields) {
      try { out[name] = readValue(field, row[name], reading) } catch (error) { wrong.push(`${name} ${(error as Error).message}`) }
      if (name === "first_day" || name === "last_day") out[name] ??= reading[name] || null
      if (field.needed && out[name] === null) wrong.push(`${name} is missing`)
    }
    if (!wrong.length) wrong.push(...finish(record, out, reading))
    if (wrong.length) refused.push({ line, reason: wrong.join("; "), given: PRIVATE.test(String(row.buyer ?? "")) ? { ...row, buyer: "(left out)" } : row })
    else clean.push({ line, row: out })
  }
  // A list of prices says nothing about categories, so what a file has no column for stays as it was.
  const there = new Set(given.flatMap((g) => Object.keys(g.row)))
  const absent = new Set(fields.map(([n]) => n).filter((n) => !there.has(n) && !FILLED[record]?.includes(n)))
  // Clicks alone say nothing about the currency of a cost that came before.
  if (record === "ads" && absent.has("cost") && absent.has("conversion_value")) absent.add("currency")
  return { clean, refused, absent }
}
/** An email or a phone number. */
const PRIVATE = /@|^\+?\d[\d ]{8,}$/
const ONLINE = new Set(["online", "web", "website", "checkout", "store-api"]), TILL = new Set(["till", "pos", "physical", "shop", "vitepos"])
const STATES: Record<string, string> = { eligible: "approved", eligible_limited: "limited", disapproved: "refused", not_approved: "refused", not_eligible_or_disapproved: "refused", under_review: "pending" }
function finish(record: RecordKind, row: Clean["row"], reading: Reading): string[] {
  if (record === "orders") {
    const said = String(row.channel ?? "").toLowerCase()
    const channel = ONLINE.has(said) ? "online" : TILL.has(said) ? "till" : said ? null : reading.channel
    if (!channel) return [said ? "channel is neither till nor online" : "channel is missing: was it sold at the till or online?"]
    row.channel = channel
    row.status = String(row.status).toLowerCase().replace(/^wc-/, "")
    row.counted = reading.counted.includes(row.status)
    row.day = String(row.placed_at).slice(0, 10)
    if (row.buyer !== null && PRIVATE.test(String(row.buyer))) return ["buyer looks like an email or phone number, which must not be stored here"]
  }
  if (record === "refunds") { row.amount = Math.abs(row.amount as number); row.day = String(row.refunded_at).slice(0, 10) }
  if (["orders", "refunds", "products", "costs"].includes(record)) row.currency = String(row.currency ?? reading.currency).toUpperCase()
  // A product is never left out, even when nobody gave it a name.
  if (record === "products") row.name ??= `Product ${row.number} (no name)`
  if (record === "costs") { row.since ??= reading.first_day ?? new Date().toISOString().slice(0, 10); if ((row.cost as number) <= 0) return ["cost must be above zero"] }
  if (record === "stock") { row.place ??= "shop"; row.at ??= reading.first_day ?? new Date().toISOString(); if (/^(1|yes|instock|in stock)$/i.test(String(row.state))) row.state = "in"; else if (/^(0|no|outofstock|out of stock)$/i.test(String(row.state))) row.state = "out" }
  if (record === "measures") { row.about ??= ""; row.kind ??= "money"; if (!["business", "money", "system", "security"].includes(String(row.kind))) return ["kind must be business, money, system or security"] }
  // Where nothing was paid or claimed, there is no currency either.
  if (record === "ads") row.currency = row.cost === null && row.conversion_value === null ? null : String(row.currency ?? reading.currency).toUpperCase()
  if (record === "listings") {
    const said = String(row.state).toLowerCase().replace(/[\s-]+/g, "_")
    row.state = STATES[said] ?? said; row.at ??= new Date().toISOString()
    if (!["approved", "limited", "refused", "pending"].includes(row.state)) return ["state must be approved, limited, refused or pending"]
  }
  if (record === "visits") for (const f of ["country", "device", "came_from"]) row[f] ??= ""
  if (record.startsWith("search_")) {
    const span = reading.span ?? "day"
    row.last_day ??= span === "month" ? new Date(Date.UTC(Number(String(row.first_day).slice(0, 4)), Number(String(row.first_day).slice(5, 7)), 0)).toISOString().slice(0, 10) : row.first_day!
    row.span = span
    if (String(row.last_day) < String(row.first_day)) return ["last_day is before first_day"]
    if (record === "search_totals") { row.part ??= "all"; row.value ??= "" }
  }
  return []
}

/** The same page however its address is written: no host, no query, no last slash, small letters. */
export function pathOf(address: string): string {
  let path = address.trim().replace(/^[a-z]+:\/\/[^/]+/i, "").replace(/[?#].*$/, "")
  try { path = decodeURIComponent(path) } catch { /* keep it as it is */ }
  return path.toLowerCase().replace(/\/+$/, "").replace(/^(?!\/)/, "/")
}

/** Which column of a file is meant by which field. A person confirms it before anything is stored. */
export function guessColumns(record: RecordKind, columns: string[]): Record<string, string> {
  const plain = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(), found: Record<string, string> = {}, used = new Set<string>()
  const fields = Object.entries(fieldsOf(record))
  for (const pick of [(name: string, _: Field) => [name], (_: string, f: Field) => f.also ?? []]) for (const [name, field] of fields) {
    if (found[name]) continue
    for (const wanted of pick(name, field)) {
      const column = columns.find((c) => !used.has(c) && plain(c) === plain(wanted))
      if (column) { found[name] = column; used.add(column); break }
    }
  }
  return found
}
