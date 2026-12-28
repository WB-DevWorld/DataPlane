"use client"
import { Head } from "@/parts/basic"
import { Findings } from "@/parts/findings"
import { ByList, Counted, Sales, TopProducts } from "@/parts/sales"
import { Google } from "@/parts/search"
import { useMay, useMe } from "@/parts/shell"

export default function Overview() {
  const me = useMe(), sales = useMay("sales.units") && me.channels.length > 0, money = useMay("sales.money")
  return <><Head title="Overview" />
    <div className="space-y-4">{sales ? <Counted><div className="space-y-4"><Sales /><div className="grid gap-4 xl:grid-cols-2"><Findings most={4} /><TopProducts sort={money ? "gross" : "units"} title="Best sellers" about={money ? "Before refunds." : "By units."} /><ByList what="category" most={8} />{useMay("search.see") && <TopProducts sort="clicks" title="Most looked for on Google" />}</div></div></Counted>
      : <><Google /><div className="grid gap-4 xl:grid-cols-2"><Findings most={4} /><TopProducts sort="clicks" title="Most looked for on Google" /></div></>}</div></>
}
