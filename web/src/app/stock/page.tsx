"use client"
import { useSearchParams } from "next/navigation"
import { Head, Note } from "@/parts/basic"
import { columns, StockSum } from "@/parts/products"
import { useMay } from "@/parts/shell"
import { Choices, Table } from "@/parts/table"

const SHOW = [["reorder", "Reorder soon"], ["wanted", "Out, but wanted"], ["resting", "In stock, not selling"], ["zero", "In the shop, but none counted"], ["all", "All stock"]] as const
const ABOUT: Record<string, string> = { reorder: "In stock, but at the pace of the chosen dates they last less than three weeks.", wanted: "Out of stock now, and sold in the chosen dates.", resting: "In stock, and nobody bought one in the chosen dates.", zero: "Shown as in stock, though the count is zero. Count these, or customers order what isn't there.", all: "Every product with its stock." }
const COLUMNS = columns("name categories stock state left units turns last worth cost rule_cost price clicks", "clicks rule_cost")
export default function Stock() {
  const units = useMay("sales.units"), show = useSearchParams().get("show") ?? (units ? "reorder" : "all"), sorted = ({ reorder: "left", wanted: "units", resting: "stock", zero: "units", all: "stock" } as Record<string, string>)[show]!, chosen = useSearchParams().get("sort")
  return <><Head title="Stock and buying" about={ABOUT[show]} />
    {units && <Choices name="show" options={SHOW} usual="reorder" />}
    <div className="mb-3"><Note>Stock is as it was last fetched, and delivery times are not known here. Check the shelf before you order.{units && <> &quot;Sells out a year&quot; is how often this stock would sell out in a year at the pace of the chosen dates.</>}</Note></div>
    <Table key={show} name="products" find="Name, SKU or number" columns={COLUMNS} sorted={sorted} extra={{ show, sort: chosen ?? sorted }} above={(d, currency) => <StockSum sums={d.sums} currency={currency} />} /></>
}
