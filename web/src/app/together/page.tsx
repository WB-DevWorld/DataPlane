"use client"
import { count, few, percent } from "@/lib/words"
import { Go, Head } from "@/parts/basic"
import { type Column, Table } from "@/parts/table"

const COLUMNS: Column[] = [
  { id: "a", name: "Product", cell: (r) => <Go href={`/products/${r.a}`}>{r.a_name}</Go> }, { id: "b", name: "Bought with", cell: (r) => <Go href={`/products/${r.b}`}>{r.b_name}</Go> },
  { id: "orders", name: "Orders together", number: true, cell: (r) => count(r.orders) },
  { id: "of_a", name: "Of the first one's orders", number: true, cell: (r) => percent(r.share_of_a, 0) }, { id: "of_b", name: "Of the second one's orders", number: true, cell: (r) => percent(r.share_of_b, 0) },
  { id: "more", name: "More often than chance", number: true, cell: (r) => `${few(r.more)} times` },
]
export default function Together() {
  return <><Head title="Bought together" about="Products in the same basket, at least 5 times in this time and more often than chance. Use it to place products side by side or offer them as a set. It doesn't prove that one sells the other." /><Table name="together" columns={COLUMNS} find={null} empty="No two products were bought together often enough in this time. Choose a longer time." /></>
}
