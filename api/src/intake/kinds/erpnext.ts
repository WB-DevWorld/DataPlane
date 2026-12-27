import { createHmac } from "node:crypto"
import { type Batch, type Connector, type Offer, Trouble, type Work } from "../connector.js"
import { addDays, ask, given, isFault, type Json, onward, parts, slices, type Step, wayTo } from "./ask.js"

const PAGE = 100, MANY = 500, OVERLAP = 10 * 60
type Filter = [string, string, unknown]

async function list(work: Work, what: string, fields: string[], o: { filters?: Filter[]; order?: string; page?: number; size?: number; parent?: string } = {}): Promise<Json[]> {
  const base = work.settings.address!.trim().replace(/\/+$/, "").replace(/\/(app|desk)$/, ""), size = o.size ?? PAGE
  const asked = new URLSearchParams({ fields: JSON.stringify(fields), filters: JSON.stringify(o.filters ?? []), order_by: o.order ?? "name asc", limit_start: String(((o.page ?? 1) - 1) * size), limit_page_length: String(size), ...(o.parent && { parent: o.parent }) })
  const answer = ask(work, `${base}/api/resource/${encodeURIComponent(what)}?${asked}`, { headers: { authorization: `token ${work.secrets.key?.trim()}:${work.secrets.secret?.trim()}`, accept: "application/json" } })
  const { data } = await answer.catch((error: unknown) => {
    if (error instanceof Trouble && !error.again && error.message.includes("refuses our key")) throw new Trouble(`ERPNext refuses our key for the list "${what}". Check the key, and give its user the right to read that list.`)
    if (isFault(error, 404) || isFault(error, 417)) throw new Trouble(`This ERPNext can't give the list "${what}". Is the address right, and does this version have it?`)
    throw error
  })
  if (!Array.isArray(data?.data)) throw new Trouble("The answer holds no list. Is this the address of an ERPNext?")
  return data.data
}
async function all(work: Work, what: string, fields: string[], o: Parameters<typeof list>[3] = {}) {
  const rows: Json[] = []
  for (let page = 1; ; page++) { const some = await list(work, what, fields, { ...o, page, size: MANY }); rows.push(...some); if (some.length < MANY) return rows }
}

/** Frappe writes moments as 2026-01-02 03:04:05.678901, by its own clock. They are only compared with each other. */
const back = (at: string, seconds = 1) => new Date(Date.parse(`${at.slice(0, 19).replace(" ", "T")}Z`) - seconds * 1000).toISOString().slice(0, 19).replace("T", " ")
const markOf = (r: Json) => `${r.name} ${r.modified}`
/** Everything changed since `from`, oldest change first. */
async function* changed(work: Work, what: string, fields: string[], filters: Filter[], from: Step): AsyncGenerator<{ rows: Json[]; next: Step }> {
  let step = from, before = new Set<string>()
  for (;;) {
    const rows = await list(work, what, ["name", "modified", ...fields], { filters: [...filters, ...(step.after ? [["modified", ">", step.after] as Filter] : [])], order: "modified asc, name asc", page: step.page }), last = rows.length < PAGE
    const until: string | undefined = rows.at(-1)?.modified, end = until ? back(until, OVERLAP) : step.after
    const next = last ? { ...(end && { after: step.after && step.after > end ? step.after : end }), page: 1 } : onward(step, until, back)
    yield { rows: rows.filter((r) => !before.has(markOf(r))), next }
    if (last) return
    before = new Set(rows.map(markOf)); step = next
  }
}
const placeIn = (cursor: unknown) => ({ ...(cursor ?? {}) as Record<string, Step> }), START: Step = { page: 1 }

async function* items(work: Work, cursor: unknown): AsyncGenerator<Batch> {
  const at = placeIn(cursor), began = work.now().toISOString(), base = work.settings.address!.trim().replace(/\/+$/, "").replace(/\/(app|desk)$/, "")
  const groups = new Map((await all(work, "Item Group", ["name", "parent_item_group"])).map((g) => [g.name as string, { name: g.name as string, above: (g.parent_item_group as string) || null }]))
  // The top group holds everything, so it says nothing.
  for (const [name, g] of groups) if (g.above === null) groups.delete(name)
  for await (const { rows, next } of changed(work, "Item", ["item_name", "item_group", "brand", "variant_of", "has_variants", "disabled", "image", "creation"], [], at.items ?? START)) {
    at.items = next
    yield { cursor: { ...at }, rows: given(rows.map((i) => ({ number: i.name, sku: i.name, name: i.item_name, parent: i.variant_of, kind: i.has_variants ? "variable" : i.variant_of ? "variation" : "simple", state: i.disabled ? "disabled" : "publish",
      categories: i.item_group && groups.has(i.item_group) ? [wayTo(i.item_group as string, groups)] : [], brand: i.brand, picture: i.image ? (String(i.image).startsWith("/") ? `${base}${i.image}` : i.image) : null, listed_at: moment(work, i.creation) }))) }
  }
  yield { rows: [], until: began }
}

/** All of it each time: a bin has no trustworthy mark of its last change. */
async function* stock(work: Work): AsyncGenerator<Batch> {
  const began = work.now().toISOString()
  for (let page = 1; ; page++) {
    const rows = await list(work, "Bin", ["item_code", "warehouse", "actual_qty"], { page, size: MANY }), last = rows.length < MANY
    yield { rows: given(rows.map((b) => ({ number: b.item_code, place: b.warehouse, quantity: b.actual_qty, state: Number(b.actual_qty) > 0 ? "in" : "out", at: began }))), ...(last && { until: began }) }
    if (last) return
  }
}

async function* costs(work: Work, cursor: unknown): AsyncGenerator<Batch> {
  const began = work.now().toISOString(), priceList = work.settings.price_list?.trim()
  if (priceList) {
    const at = placeIn(cursor), units = new Map((await all(work, "Item", ["name", "stock_uom"])).map((i) => [i.name, i.stock_uom]))
    for await (const { rows, next } of changed(work, "Item Price", ["item_code", "uom", "price_list_rate", "currency", "valid_from", "supplier", "creation"], [["buying", "=", 1], ["price_list", "=", priceList]], at.prices ?? START)) {
      at.prices = next
      // The price of a whole box is not the cost of one piece.
      yield { cursor: { ...at }, rows: given(rows.filter((p) => !p.uom || p.uom === units.get(p.item_code)).map((p) => ({ number: p.item_code, since: p.valid_from ?? String(p.creation).slice(0, 10), cost: p.price_list_rate, currency: p.currency, supplier: p.supplier }))) }
    }
    yield { rows: [], until: began }
    return
  }
  // The value of what lies in all warehouses, divided by how many there are.
  const sums = new Map<string, { value: number; units: number }>()
  for (const b of await all(work, "Bin", ["item_code", "actual_qty", "stock_value"], { filters: [["actual_qty", ">", 0]] })) { const s = sums.get(b.item_code) ?? { value: 0, units: 0 }; s.value += Number(b.stock_value); s.units += Number(b.actual_qty); sums.set(b.item_code, s) }
  const today = began.slice(0, 10), values = { ...(cursor as { values?: Record<string, { cost: number; since: string }> } | null)?.values }
  // Only a changed cost gets a new date, or each day would add a line with the same cost.
  for (const [item, s] of sums) { const cost = Math.round((s.value / s.units) * 10_000) / 10_000; if (cost > 0 && values[item]?.cost !== cost) values[item] = { cost, since: today } }
  // Given again for a week: the item itself may have been fetched later than its cost.
  for (const s of slices(Object.entries(values).filter(([, v]) => v.since >= addDays(today, -7)).map(([number, v]) => ({ number, ...v })), 1000)) yield { rows: given(s) }
  yield { rows: [], cursor: { values }, until: began }
}

/** Frappe tells the time by its own clock and doesn't say which. */
function moment(work: Work, at: unknown): string | null {
  const m = /^(\d{4}-\d\d-\d\d) (\d{1,2}):(\d\d)(?::(\d\d))?/.exec(String(at ?? "")), hours = Number(work.settings.hours || 0)
  if (!Number.isFinite(hours) || Math.abs(hours) > 14) throw new Trouble("The hours between ERPNext's clock and Ghana's must be a number from -14 to 14.")
  return m ? new Date(Date.parse(`${m[1]}T${m[2]!.padStart(2, "0")}:${m[3]}:${m[4] ?? "00"}Z`) - hours * 3_600_000).toISOString() : at ? String(at) : null
}

async function* invoices(work: Work, cursor: unknown): AsyncGenerator<Batch> {
  const at = placeIn(cursor), began = work.now().toISOString(), word = work.secrets.buyer_word?.trim(), walkIns = new Set(parts(work.settings.walk_ins).map((x) => x.toLowerCase())), tills = work.settings.pos_invoices !== "no"
  // Drafts are no sales yet. Cancelled ones do come, so that a sale that was taken back stops counting.
  const real: Filter = ["docstatus", "in", [1, 2]], common = ["docstatus", "status", "posting_date", "posting_time", "currency", "grand_total", "return_against", "pos_profile", "set_warehouse"]
  const kinds = [{ what: "Sales Invoice", more: ["is_pos"], only: tills ? [["is_consolidated", "=", 0] as Filter] : [] }, ...(tills ? [{ what: "POS Invoice", more: [], only: [] as Filter[] }] : [])]
  const linesOf = async (what: string, rows: Json[]) => (rows.length ? all(work, `${what} Item`, ["parent", "idx", "item_code", "item_name", "qty", "amount", "net_amount"], { filters: [["parent", "in", rows.map((r) => r.name)]], order: "parent asc, idx asc", parent: what }) : [])
  // All sales before all returns: a return can be older in the list than the sale it belongs to.
  for (const { what, more, only } of kinds) for await (const { rows, next } of changed(work, what, [...common, "discount_amount", "total_taxes_and_charges", ...more, ...(word ? ["customer"] : [])], [real, ["is_return", "=", 0], ...only], at[what] ?? START)) {
    const lines = await linesOf(what, rows)
    yield { record: "orders", rows: given(rows.map((i) => ({
      number: i.name, placed_at: moment(work, `${i.posting_date} ${i.posting_time ?? "00:00"}`), status: i.docstatus === 2 ? "cancelled" : i.status, channel: what === "POS Invoice" || i.is_pos ? "till" : work.settings.others || null, currency: i.currency,
      total: i.grand_total, discount: i.discount_amount, tax: i.total_taxes_and_charges, place: i.pos_profile || i.set_warehouse,
      // A customer's number in ERPNext is mostly their name, so only a print of it leaves this place.
      ...(word && { buyer: i.customer ? `c${createHmac("sha256", word).update(String(i.customer)).digest("hex").slice(0, 24)}` : null, buyer_known: Boolean(i.customer) && !walkIns.has(String(i.customer).toLowerCase()) }),
    }))) }
    at[what] = next
    yield { record: "order_lines", whole: true, cursor: { ...at }, rows: given(lines.map((l) => ({ order: l.parent, line: String(l.idx), product: l.item_code, sku: l.item_code, name: l.item_name || l.item_code || "(no name)", quantity: l.qty, subtotal: l.amount, total: l.net_amount ?? l.amount }))) }
  }
  for (const { what, only } of kinds) for await (const { rows, next } of changed(work, what, common, [real, ["is_return", "=", 1], ...only], at[`${what} returns`] ?? START)) {
    // A cancelled return gave nothing back in the end.
    const none = new Set(rows.filter((r) => r.docstatus === 2).map((r) => r.name)), plus = (name: string, x: unknown) => (none.has(name) ? 0 : x === null || x === undefined ? null : Math.abs(Number(x))), lines = await linesOf(what, rows)
    yield { record: "refunds", rows: given(rows.map((r) => ({ number: r.name, order: r.return_against, refunded_at: moment(work, `${r.posting_date} ${r.posting_time ?? "00:00"}`), amount: plus(r.name, r.grand_total), currency: r.currency }))) }
    at[`${what} returns`] = next
    yield { record: "refund_lines", whole: true, cursor: { ...at }, rows: given(lines.map((l) => ({ refund: l.parent, line: String(l.idx), product: l.item_code, name: l.item_name, quantity: plus(l.parent, l.qty), amount: plus(l.parent, l.net_amount ?? l.amount) }))) }
  }
  yield { rows: [], until: began }
}

export const erpnext: Connector = {
  kind: "erpnext", name: "ERPNext", about: "Items, stock for each warehouse, cost prices and sales invoices. Names of customers are never kept.", group: "Business systems", shop: true,
  settings: [
    { name: "address", label: "Address of ERPNext", type: "address", needed: true, help: "Such as https://erp.example.com" },
    { name: "key", label: "API key", type: "secret", needed: true, help: "In ERPNext: open a user who may only read > Settings > API Access > Generate Keys." },
    { name: "secret", label: "API secret", type: "secret", needed: true, help: "It is shown once, when the keys are made." },
    { name: "others", label: "Invoices that were not made at the till count as", type: "choice", needed: true, choices: [{ value: "till", label: "Sold in the shop" }, { value: "online", label: "Sold online" }] },
    { name: "pos_invoices", label: "Read the tills' own receipts (POS Invoice)?", type: "choice", usual: "yes", choices: [{ value: "yes", label: "Yes, and leave out the invoices that add them up" }, { value: "no", label: "No, read only sales invoices" }] },
    { name: "price_list", label: "Price list with cost prices", type: "text", help: "The name of a buying price list. Leave empty to use what the stock is worth in ERPNext." },
    { name: "hours", label: "Hours that ERPNext's clock is ahead of Ghana's", type: "number", usual: "0", help: "0 when ERPNext runs on Ghana's time." },
    { name: "buyer_word", label: "Secret word for counting returning customers", type: "secret", help: "Any long random text. With it, customers are told apart without their names. Leave empty to know nothing about customers, and never change it later." },
    { name: "walk_ins", label: "Customers used for walk-in sales", type: "text", help: "As written in ERPNext. Several: with commas between." },
  ],
  offers: [
    { name: "items", label: "Items", record: "products", everyMinutes: 1440, delay: "Up to a day" },
    { name: "stock", label: "Stock for each warehouse", record: "stock", everyMinutes: 360, delay: "Up to 6 hours", after: ["items"] },
    { name: "costs", label: "Cost prices", record: "costs", everyMinutes: 1440, delay: "Up to a day", after: ["items"] },
    { name: "invoices", label: "Sales and returns with their products", record: "orders", everyMinutes: 60, delay: "Up to an hour", after: ["items"] },
  ],
  async test(work) {
    const [item] = await list(work, "Item", ["name", "item_name"], { size: 1 }), can: string[] = [], not: string[] = []
    for (const what of ["Item Group", "Bin", "Sales Invoice", ...(work.settings.pos_invoices !== "no" ? ["POS Invoice"] : []), ...(work.settings.price_list?.trim() ? ["Item Price"] : [])]) try { await list(work, what, ["name"], { size: 1 }); can.push(what) } catch (error) { if (!(error instanceof Trouble) || error.again) throw error; not.push(what) }
    return `ERPNext answers.${item ? ` The first item is ${item.item_name}.` : " It has no items yet."} We may read: ${["Item", ...can].join(", ")}.${not.length ? ` We may not read: ${not.join(", ")}. Give the user the right to read them.` : ""}`
  },
  pull: (work: Work, offer: Offer, cursor: unknown) => (offer.name === "items" ? items(work, cursor) : offer.name === "stock" ? stock(work) : offer.name === "costs" ? costs(work, cursor) : invoices(work, cursor)),
  // Every invoice that was handed in is a sale, paid or not. "return" and "cancelled" are not.
  reading: () => ({ counted: ["submitted", "paid", "partly paid", "unpaid", "overdue", "unpaid and discounted", "partly paid and discounted", "overdue and discounted", "credit note issued", "consolidated"] }),
}
