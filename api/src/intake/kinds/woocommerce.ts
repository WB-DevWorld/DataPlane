import { type Batch, type Connector, Trouble, type Work } from "../connector.js"
import { ask, given, isFault, type Json, onward, parts, plainName, type Step, wayTo } from "./ask.js"

const PAGE = 100, OVERLAP = 10 * 60, WHOLE_EVERY = 7
/** Only these are asked for, so names, phones, emails and addresses of customers never leave the shop. */
const ORDER = "id,status,currency,date_created_gmt,date_modified_gmt,created_via,customer_id,total,discount_total,shipping_total,total_tax,payment_method,payment_method_title,meta_data,line_items,fee_lines,refunds"
const PRODUCT = "id,name,type,status,permalink,sku,price,regular_price,sale_price,date_created_gmt,date_modified_gmt,categories,brands,images"
const CHOICE = "id,status,permalink,sku,price,regular_price,sale_price,date_created_gmt,attributes,image", STOCK = "id,parent_id,manage_stock,stock_quantity,stock_status"

type Page<T> = { rows: T[]; last: boolean; whole: string | null }
async function page<T = Json>(work: Work, path: string, query: Record<string, string | number | undefined>): Promise<Page<T>> {
  const address = work.settings.address!.trim().replace(/\/+$/, "").replace(/\/wp-json$/, ""), key = `${work.secrets.key?.trim()}:${work.secrets.secret?.trim()}`
  const asked = new URLSearchParams(Object.entries({ per_page: PAGE, ...query }).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]))
  const { data, headers } = await ask<T[]>(work, `${address}/wp-json/wc/v3/${path}?${asked}`, { headers: { authorization: `Basic ${Buffer.from(key).toString("base64")}`, accept: "application/json" } })
  if (!Array.isArray(data)) throw new Trouble("The shop answered, but not with a list. Is this the address of a WooCommerce shop?")
  // Some hosts give fewer rows than asked, so the shop's own count of pages goes first.
  const pages = Number(headers.get("x-wp-totalpages"))
  return { rows: data, last: !data.length || (pages > 0 ? Number(query.page ?? 1) >= pages : data.length < Number(query.per_page ?? PAGE)), whole: headers.get("x-wp-total") }
}
/** The moment some seconds earlier. Without a zone, as WordPress wants it together with dates_are_gmt. */
const back = (at: string, seconds = 1) => new Date(Date.parse(`${at}Z`) - seconds * 1000).toISOString().slice(0, 19)

/** Everything changed since `from`, oldest change first. */
async function* changed(work: Work, path: string, fields: string, status: string, from: Step): AsyncGenerator<{ rows: Json[]; next: Step; until: string | undefined }> {
  let step = from, before = new Set<string>()
  for (;;) {
    const { rows, last } = await page(work, path, { page: step.page, modified_after: step.after, dates_are_gmt: "true", orderby: "modified", order: "asc", status, _fields: fields })
    const markOf = (r: Json) => `${r.id} ${r.date_modified_gmt}`, until: string | undefined = rows.at(-1)?.date_modified_gmt ?? undefined
    // The next fetch looks a little further back: a change may be written later than the moment it carries.
    const end = until ? back(until, OVERLAP) : step.after
    const next = last ? { ...(end && { after: step.after && step.after > end ? step.after : end }), page: 1 } : onward(step, until, back)
    yield { rows: rows.filter((r) => !before.has(markOf(r))), next, until: until && `${until}Z` }
    if (last) return
    before = new Set(rows.map(markOf)); step = next
  }
}

const text = (x: unknown) => String(x ?? "").replace(/&#0?39;|&#8217;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#8211;|&ndash;/g, "–").replace(/&amp;/g, "&")
const positive = (x: unknown) => (x === null || x === undefined || x === "" ? null : Math.abs(Number(x)))
const metaOf = (o: Json, name: string | undefined): string | null => { const v = name?.trim() ? (o.meta_data as Json[] | undefined)?.find((m) => m.key === name.trim())?.value : null; return typeof v === "string" || typeof v === "number" ? String(v) : null }

export function madeAt(order: Json, marks: string[]): "till" | "online" {
  const said = [order.created_via, ...((order.meta_data ?? []) as Json[]).map((m) => m.key)].map((x) => String(x ?? "").toLowerCase())
  return marks.some((m) => said.some((s) => s.includes(m))) ? "till" : "online"
}
const marksOf = (work: Work) => { const typed = parts(work.settings.till_marks).map((m) => m.toLowerCase()); return typed.length ? typed : ["vitepos", "_vtp_"] }

async function* orders(work: Work, cursor: unknown): AsyncGenerator<Batch> {
  const marks = marksOf(work), walkIns = new Set(parts(work.settings.walk_ins)), began = work.now().toISOString()
  const at = { ...(cursor ?? {}) as { any?: Step; trash?: Step } }
  // "any" leaves out what is in the bin. An order thrown away must stop counting, so the bin is read too.
  for (const status of ["any", "trash"] as const) for await (const { rows, next, until } of changed(work, "orders", ORDER, status, at[status] ?? { page: 1 })) {
    const refunds: Json[] = []
    for (const o of rows) if (o.refunds?.length) for (let p = 1; ; p++) {
      const { rows: some, last } = await page(work, `orders/${o.id}/refunds`, { page: p, orderby: "id", order: "asc", _fields: "id,date_created_gmt,amount,line_items" })
      refunds.push(...some.map((r) => ({ ...r, order: o })))
      if (last) break
    }
    yield { record: "orders", rows: given(rows.map((o) => { const staff = metaOf(o, work.settings.staff_field), who = Number(o.customer_id) > 0 ? String(o.customer_id) : null; return {
      number: String(o.id), placed_at: o.date_created_gmt, status: o.status, channel: madeAt(o, marks), currency: o.currency, total: o.total, discount: o.discount_total, shipping: o.shipping_total, tax: o.total_tax,
      fees: Array.isArray(o.fee_lines) ? Math.round((o.fee_lines as Json[]).reduce((sum, f) => sum + Number(f.total || 0), 0) * 10_000) / 10_000 : null,
      payment: text(o.payment_method_title || o.payment_method), buyer: who, buyer_known: who !== null && !walkIns.has(who),
      // Not given at all when nobody named the field, so that what an earlier file said about it stays.
      ...(work.settings.place_field?.trim() && { place: metaOf(o, work.settings.place_field) }),
      // A name could stand there instead of a number, and names are not for us.
      ...(work.settings.staff_field?.trim() && { staff: staff && /^\d{1,8}$/.test(staff) ? staff : null }),
    } })) }
    yield { record: "order_lines", whole: true, rows: given(rows.flatMap((o) => ((o.line_items ?? []) as Json[]).map((l) => ({
      order: String(o.id), line: String(l.id), product: l.product_id ? String(l.product_id) : null, choice: l.variation_id ? String(l.variation_id) : null, sku: l.sku, name: text(l.name) || "(no name)",
      // Only the shop's own size and colour lists: other notes on a line may be what a customer typed.
      options: ((l.meta_data ?? []) as Json[]).filter((m) => String(m.key).startsWith("pa_")).map((m) => `${text(m.display_key ?? m.key)}: ${text(m.display_value ?? m.value)}`).join(", "),
      quantity: l.quantity, subtotal: l.subtotal, total: l.total, tax: l.total_tax,
    })))) }
    yield { record: "refunds", allOf: rows.map((o) => String(o.id)), rows: given(refunds.map((r) => ({ number: String(r.id), order: String(r.order.id), refunded_at: r.date_created_gmt, amount: positive(r.amount), currency: r.order.currency }))) }
    at[status] = next
    // The place to go on from comes last: after a break before this, the whole page is read again.
    yield { record: "refund_lines", whole: true, cursor: { ...at }, ...(until && { until }), rows: given(refunds.flatMap((r) => ((r.line_items ?? []) as Json[]).map((l) => ({
      refund: String(r.id), line: String(l.id), product: l.variation_id || l.product_id ? String(l.variation_id || l.product_id) : null, name: text(l.name), quantity: positive(l.quantity), amount: positive(l.total) })))) }
  }
  yield { rows: [], until: began }
}

async function* products(work: Work, cursor: unknown): AsyncGenerator<Batch> {
  type Place = { any?: Step; trash?: Step; whole?: string }
  const began = work.now().toISOString(), was = (cursor ?? {}) as Place
  // A new price of a size or colour, or one that begins on a set day, doesn't always mark the product as changed. So once a week everything is read.
  const whole = !was.whole || Date.parse(began) - Date.parse(was.whole) > WHOLE_EVERY * 86_400_000, at: Place = whole ? { whole: began } : { ...was }
  const categories = new Map<number, { name: string; above: number | null }>()
  for (let p = 1; ; p++) {
    const { rows, last } = await page(work, "products/categories", { page: p, orderby: "id", order: "asc", _fields: "id,name,parent" })
    for (const c of rows) categories.set(c.id, { name: text(c.name), above: c.parent || null })
    if (last) break
  }
  const common = (p: Json) => ({ number: String(p.id), sku: p.sku, state: p.status, address: p.permalink, price: p.price, regular_price: p.regular_price, sale_price: p.sale_price, listed_at: p.date_created_gmt })
  for (const status of ["any", "trash"] as const) for await (const { rows, next, until } of changed(work, "products", PRODUCT, status, at[status] ?? { page: 1 })) {
    const out: Json[] = []
    for (const p of rows) {
      const ways = ((p.categories ?? []) as Json[]).map((c) => wayTo(c.id as number, categories) || plainName(text(c.name)))
      const shared = { categories: ways.filter((w) => !ways.some((x) => x.startsWith(`${w} > `))), brand: ((p.brands ?? []) as Json[]).map((b) => text(b.name)).join(", ") }
      out.push({ ...common(p), ...shared, parent: null, options: null, name: text(p.name), kind: p.type, picture: p.images?.[0]?.src })
      if (p.type === "variable" && status === "any") for (let n = 1; ; n++) {
        const { rows: choices, last } = await page(work, `products/${p.id}/variations`, { page: n, orderby: "id", order: "asc", _fields: CHOICE })
        for (const c of choices) {
          const options = ((c.attributes ?? []) as Json[]).map((a) => `${text(a.name)}: ${text(a.option)}`).join(", ")
          out.push({ ...common(c), ...shared, parent: String(p.id), options, name: [text(p.name), ((c.attributes ?? []) as Json[]).map((a) => text(a.option)).join(", ")].filter(Boolean).join(" – "), kind: "variation", picture: c.image?.src ?? p.images?.[0]?.src })
        }
        if (last) break
      }
    }
    at[status] = next
    yield { rows: given(out), cursor: { ...at }, ...(until && { until }) }
  }
  yield { rows: [], until: began }
}

/** Stock changes without marking the product as changed, so all of it is read each time. */
async function* stock(work: Work, cursor: unknown): AsyncGenerator<Batch> {
  type Place = { part: "products" | "choices" | "by product"; page: number }
  const began = work.now().toISOString(); let at = (cursor as Place | null) ?? { part: "products", page: 1 }
  const row = (p: Json) => ({ number: String(p.id), quantity: p.manage_stock === true ? p.stock_quantity : null, state: p.stock_status, at: began })
  for (;;) {
    const about = { page: at.page, orderby: "id", order: "asc" }, rows: Json[] = []; let last = true
    if (at.part === "products") { const got = await page(work, "products", { ...about, _fields: STOCK }); rows.push(...got.rows.map(row)); last = got.last }
    else if (at.part === "choices") try { const got = await page(work, "variations", { ...about, _fields: STOCK }); rows.push(...got.rows.map(row)); last = got.last }
      // Older shops can't list all sizes and colours at once.
      catch (error) { if (!isFault(error, 404)) throw error; at = { part: "by product", page: 1 }; continue }
    else {
      const got = await page(work, "products", { ...about, type: "variable", _fields: "id" }); last = got.last
      for (const p of got.rows) for (let n = 1; ; n++) { const some = await page(work, `products/${p.id}/variations`, { page: n, orderby: "id", order: "asc", _fields: STOCK }); rows.push(...some.rows.map(row)); if (some.last) break }
    }
    const done = last && at.part !== "products"
    at = !last ? { ...at, page: at.page + 1 } : { part: at.part === "products" ? "choices" : "products", page: 1 }
    yield { rows: given(rows), cursor: at, ...(done && { until: began }) }
    if (done) return
  }
}

export const woocommerce: Connector = {
  kind: "woocommerce", name: "WooCommerce shop", about: "Products, stock, orders and refunds of a WooCommerce shop, sold at the till or online. Names, phones, emails and addresses of customers are never fetched.", group: "Shops and tills", shop: true,
  settings: [
    { name: "address", label: "Address of the shop", type: "address", needed: true, help: "As it opens in the browser, such as https://www.example.com" },
    { name: "key", label: "Consumer key", type: "secret", needed: true, help: "In WordPress: WooCommerce > Settings > Advanced > REST API > Add key. Choose the right Read." },
    { name: "secret", label: "Consumer secret", type: "secret", needed: true, help: "It is shown once, together with the key." },
    { name: "till_marks", label: "How to know a sale at the till", type: "text", usual: "vitepos, _vtp_", help: "An order is a till sale when the way it was made, or the name of one of its hidden fields, holds one of these words. All others are online." },
    { name: "walk_ins", label: "Customer numbers used for walk-in customers", type: "text", help: "If the till puts unknown customers on one shared account, give its number. Several: with commas between." },
    { name: "place_field", label: "Hidden order field with the branch", type: "text", help: "Only if your till writes one. Leave empty if you don't know." },
    { name: "staff_field", label: "Hidden order field with the number of the cashier", type: "text", help: "Only numbers are kept, never a name." },
  ],
  offers: [
    { name: "products", label: "Products, sizes and colours", record: "products", everyMinutes: 1440, delay: "Up to a day. A new price of a size or colour can take a week." },
    { name: "stock", label: "Stock", record: "stock", everyMinutes: 360, delay: "Up to 6 hours", after: ["products"] },
    { name: "orders", label: "Orders with their products and refunds", record: "orders", everyMinutes: 60, delay: "Up to an hour", after: ["products"] },
  ],
  async test(work) {
    const all = await page(work, "orders", { per_page: PAGE, orderby: "date", order: "desc", _fields: "id,created_via,meta_data" }), wares = await page(work, "products", { per_page: 1, _fields: "id" })
    const till = all.rows.filter((o) => madeAt(o, marksOf(work)) === "till").length, ways = [...new Set(all.rows.map((o) => String(o.created_via || "not said")))].slice(0, 8)
    return `The shop answers: ${wares.whole ?? "some"} products and ${all.whole ?? "some"} orders.${all.rows.length ? ` Of the newest ${all.rows.length} orders, ${till} count as till and ${all.rows.length - till} as online. They were made by: ${ways.join(", ")}. If that is wrong, change how a till sale is known before the first fetch.` : ""}`
  },
  pull: (work, offer, cursor) => (offer.name === "orders" ? orders : offer.name === "products" ? products : stock)(work, cursor),
}
