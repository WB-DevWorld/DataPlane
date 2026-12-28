"use client"
import { useSearchParams } from "next/navigation"
import { Head } from "@/parts/basic"
import { columns, EARNED, ProfitSum, useAll } from "@/parts/products"
import { useMay } from "@/parts/shell"
import { Choices, Table } from "@/parts/table"

const COLUMNS = columns("name categories brand gross units growth profit margin last clicks impressions position state stock left price cost rule_cost place", "brand impressions position left cost rule_cost")
export default function Products() {
  const units = useMay("sales.units"), money = useMay("sales.money"), costs = useMay("costs.see"), earned = useAll(EARNED), params = useSearchParams(), show = params.get("show") ?? undefined, sorted = show === "thin" ? "thin" : money ? "gross" : units ? "units" : "clicks"
  return <><Head title="Products" about={show === "thin" ? "Products that sold in this time and earn less than a tenth of their sales, the thinnest first. Margins are estimates." : "Every product of the shop, also those that never sold. Sizes and colours are counted with their product."} />
    {units && <Choices name="show" options={[["", "All"], ["sold", "Sold in this time"], ["unsold", "Not sold in this time"], ["sought", "Looked for, not sold"], ...(earned ? [["thin", "Thin margin"] as const] : []), ...(costs ? [["nocost", "Without a cost price"] as const] : [])]} />}
    <Table name="products" find="Name, SKU or number" columns={COLUMNS} sorted={sorted} extra={{ show, sort: params.get("sort") ?? sorted }} above={(d, currency) => <ProfitSum sums={d.sums} currency={currency} />} /></>
}
