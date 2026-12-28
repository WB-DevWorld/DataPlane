"use client"
import { Head } from "@/parts/basic"
import { ByList, Counted, Sales, TopProducts } from "@/parts/sales"
import { useMay } from "@/parts/shell"

export default function Till() {
  const money = useMay("sales.money"), staff = useMay("staff.see")
  return <><Head title="Physical store" about="Sales at the till only. Nothing from the online store is in here." />
    <Counted channel="till"><div className="space-y-4"><Sales channel="till" /><div className="grid gap-4 xl:grid-cols-2">{money && <><ByList what="hour" channel="till" /><ByList what="weekday" channel="till" /><ByList what="payment" channel="till" /></>}<TopProducts channel="till" sort={money ? "gross" : "units"} title="Best sellers at the till" /><ByList what="category" channel="till" />{staff && money && <ByList what="staff" channel="till" />}{money && <ByList what="place" channel="till" />}</div></div></Counted></>
}
