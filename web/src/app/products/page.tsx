"use client"
import { useSearchParams } from "next/navigation"
import { Head } from "@/parts/basic"
import { PRODUCT_COLUMNS } from "@/parts/products"
import { useMay } from "@/parts/shell"
import { Choices, Table } from "@/parts/table"

export default function Products() {
  const units = useMay("sales.units"), money = useMay("sales.money"), costs = useMay("costs.see"), show = useSearchParams().get("show") ?? undefined
  return <><Head title="Products" about="Every product of the shop, also those that never sold. Sizes and colours are counted with their product." />
    {units && <Choices name="show" options={[["", "All"], ["sold", "Sold in this time"], ["unsold", "Not sold in this time"], ["sought", "Looked for, not sold"], ...(costs ? [["nocost", "Without a cost price"] as const] : [])]} />}
    <Table name="products" find="Name, SKU or number" columns={PRODUCT_COLUMNS} sorted={money ? "gross" : units ? "units" : "clicks"} extra={{ show }} /></>
}
