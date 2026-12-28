"use client"
import { Head } from "@/parts/basic"
import { ByList, Counted, Sales, TopProducts } from "@/parts/sales"
import { Google } from "@/parts/search"
import { useMay } from "@/parts/shell"

export default function Online() {
  const money = useMay("sales.money")
  return <><Head title="Online store" about="Orders made on the website only. Nothing from the till is in here." />
    <div className="space-y-4"><Counted channel="online"><div className="space-y-4"><Sales channel="online" /><div className="grid gap-4 xl:grid-cols-2"><TopProducts channel="online" sort={money ? "gross" : "units"} title="Best sellers online" /><ByList what="category" channel="online" />{money && <ByList what="payment" channel="online" />}</div></div></Counted>{useMay("search.see") && <><h2 className="pt-2 text-base font-semibold">People who come from Google</h2><Google brief /></>}</div></>
}
