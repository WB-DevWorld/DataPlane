"use client"
import { useSearchParams } from "next/navigation"
import { Head, Note } from "@/parts/basic"
import { BOTH, columns, useAll } from "@/parts/products"
import { Choices, Table } from "@/parts/table"

const COLUMNS = columns("name units_till units_online gross_till gross_online clicks growth")
const ABOUT: Record<string, string> = {
  sold: "What each product sells in the physical store and in the online store, side by side.",
  offline: "At least 20 units sold in the shop in this time, none online, and fewer than 10 clicks from Google. Their pages may be missing, hard to find or out of stock.",
  both: "Products that sold in the shop and online in this time.",
}
export default function Compare() {
  const may = useAll(BOTH), show = useSearchParams().get("show") ?? "sold"
  if (!may) return <><Head title="Shop against online" /><Note>This screen compares both stores. Your role doesn&apos;t include the sales of both.</Note></>
  return <><Head title="Shop against online" about={ABOUT[show]} />
    <Choices name="show" options={[["sold", "All that sold"], ["offline", "Strong in the shop, weak online"], ["both", "Sells in both"]]} usual="sold" />
    <Table key={show} name="products" keep="compare" find="Name, SKU or number" columns={COLUMNS} sorted="till" extra={{ show, sort: useSearchParams().get("sort") ?? "till" }}
      above={(d) => <p className="border-b border-line p-3 text-soft">{d.search ? `Google clicks: ${d.search.words}` : "There are no Google figures for these dates, so the clicks are not known and the choice goes by sales alone."} A dash means that nothing is recorded there. The change is that of both stores together.</p>} /></>
}
