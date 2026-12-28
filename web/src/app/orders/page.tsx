"use client"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { changed } from "@/lib/look"
import { CHANNEL, count, money, time } from "@/lib/words"
import { Go, Head, Mark } from "@/parts/basic"
import { type Column, Table } from "@/parts/table"

const COLUMNS: Column[] = [
  { id: "number", name: "Order", cell: (r) => <Go href={`/orders/${r.id}`} className="link font-medium">{r.number}</Go> },
  { id: "placed", name: "When", sort: "newest", up: "oldest", cell: (r) => <span className="whitespace-nowrap">{time(r.placed_at)}</span> },
  { id: "channel", name: "Channel", cell: (r) => CHANNEL[r.channel as "till"] },
  { id: "status", name: "Status", cell: (r) => <Mark tone={r.counted ? "good" : "plain"}>{r.status}{r.counted ? "" : ", not counted"}</Mark> },
  { id: "units", name: "Units", number: true, cell: (r) => count(r.units) },
  { id: "total", name: "Total", sort: "largest", up: "smallest", number: true, cell: (r) => money(r.total, r.currency, true) },
  { id: "refunded", name: "Refunded", number: true, cell: (r) => (r.refunded ? money(r.refunded, r.currency, true) : "–") },
  { id: "payment", name: "Payment", cell: (r) => r.payment ?? "–" }, { id: "place", name: "Branch", hidden: true, cell: (r) => r.place ?? "–" }, { id: "staff", name: "Staff", hidden: true, needs: "staff.see", cell: (r) => r.staff ?? "–" },
]
export default function Orders() {
  const params = useSearchParams(), router = useRouter(), path = usePathname(), all = params.get("all") === "yes", product = params.get("product"), status = params.get("status")
  const set = (change: Record<string, string | null>) => router.replace(`${path}?${changed(params, change)}`, { scroll: false })
  return <><Head title="Orders" about="Customers' names and contacts are never stored here. Look those up in the shop itself." right={!status && <label className="flex items-center gap-2"><input type="checkbox" checked={all} onChange={() => set({ all: all ? null : "yes" })} /> Also orders that don&apos;t count as sales</label>} />
    {product && <p className="mb-3">Only orders with one product. <button className="link" onClick={() => set({ product: null })}>Show all</button></p>}
    <Table name="orders" columns={COLUMNS} sorted="newest" find="Order number" extra={{ all: all ? "yes" : undefined, product: product ?? undefined }} /></>
}
