import type { Asked } from "./pretend.js"

type Json = Record<string, any>
export const PERSONAL = ["Ama Mensah", "ama@example.com", "+233241234567", "12 Ring Road"]
export const order = (id: number, modified: string, more: Json = {}): Json => ({
  id, number: String(id), status: "completed", currency: "GHS", date_created_gmt: "2026-12-01T10:00:00", date_modified_gmt: modified, created_via: "checkout", customer_id: 0, total: "120.00", discount_total: "5.00", shipping_total: "10.00", total_tax: "0.00",
  payment_method: "cod", payment_method_title: "Cash &amp; carry", customer_note: PERSONAL[0], billing: { first_name: PERSONAL[0], email: PERSONAL[1], phone: PERSONAL[2], address_1: PERSONAL[3] }, meta_data: [{ id: 1, key: "_other", value: PERSONAL[2] }],
  line_items: [{ id: id * 10, name: "Cable", product_id: 5, variation_id: 51, sku: "CB", quantity: 2, subtotal: "115.00", total: "110.00", total_tax: "0.00", meta_data: [{ key: "pa_colour", value: "red", display_key: "Colour", display_value: "Red" }, { key: "Engraving", value: PERSONAL[0], display_key: "Engraving", display_value: PERSONAL[0] }] }],
  fee_lines: [], refunds: [], ...more,
})
/** A small WooCommerce that sorts, filters, cuts into pages and gives only the fields that were asked for. */
export class Shop {
  orders: Json[] = []; products: Json[] = []; variations: Record<number, Json[]> = {}; categories: Json[] = []; refunds: Record<number, Json[]> = {}; old = false
  answer = ({ url, headers }: Asked): unknown => {
    if (headers.authorization !== `Basic ${Buffer.from("ck_1:cs_1").toString("base64")}`) return 401
    const path = url.pathname.split("/wp-json/wc/v3/")[1]!, q = url.searchParams, of = (x: RegExp) => Number(x.exec(path)?.[1])
    let rows: Json[]
    if (path === "orders") rows = this.orders
    else if (path === "products") rows = q.get("type") ? this.products.filter((p) => p.type === q.get("type")) : this.products
    else if (path === "products/categories") rows = this.categories
    else if (path === "variations") { if (this.old) return 404; rows = Object.values(this.variations).flat() }
    else if (/variations$/.test(path)) rows = this.variations[of(/^products\/(\d+)/)] ?? []
    else if (/refunds$/.test(path)) rows = this.refunds[of(/^orders\/(\d+)/)] ?? []
    else return 404
    if (q.get("status") === "any") rows = rows.filter((r) => r.status !== "trash")
    if (q.get("status") === "trash") rows = rows.filter((r) => r.status === "trash")
    if (q.get("modified_after")) { if (q.get("dates_are_gmt") !== "true" || q.get("modified_after")!.endsWith("Z")) return 400; rows = rows.filter((r) => r.date_modified_gmt > q.get("modified_after")!) }
    const by = q.get("orderby") === "modified" ? (r: Json) => r.date_modified_gmt : () => ""
    rows = [...rows].sort((a, b) => String(by(a)).localeCompare(String(by(b))) || a.id - b.id)
    if (q.get("order") !== "asc") rows.reverse()
    const size = Number(q.get("per_page") ?? 10), page = Number(q.get("page") ?? 1), fields = q.get("_fields")?.split(",")
    if (size > 100) return 400
    return new Response(JSON.stringify(rows.slice((page - 1) * size, page * size).map((r) => (fields ? Object.fromEntries(fields.filter((f) => f in r).map((f) => [f, r[f]])) : r))), { headers: { "x-wp-total": String(rows.length), "x-wp-totalpages": String(Math.ceil(rows.length / size)) } })
  }
}
export const HOME = { address: "https://shop.example/" }, KEYS = { key: "ck_1", secret: "cs_1" }
export const at = (n: number) => new Date(Date.UTC(2026, 11, 2) + n * 60_000).toISOString().slice(0, 19)
