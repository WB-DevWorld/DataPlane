"use client"
import Link from "next/link"
import { useGet } from "@/lib/api"
import { ago, count, day, percent } from "@/lib/words"
import { Card, Empty, Head, Mark, Note, Ready } from "@/parts/basic"

type Check = { id: string; group: string; name: string; about: string; affected: number; of: number; unit: string; why: string; action: string; note?: string; examples: { name: string; detail?: string; address?: string }[] }
type Quality = { checks: Check[]; newest: { source: string; record: string; day: string | null; fetched: string | null }[]; hidden: string[] }
export default function QualityPage() {
  const got = useGet<Quality>("/quality")
  return <><Head title="Data quality" about="What is missing or doesn't fit in the data, and what to do about it. It looks at everything we hold, whatever dates are chosen elsewhere." />
    <Ready of={got} tall>{({ checks, newest, hidden }) => <div className="space-y-6">
      {hidden.length > 0 && <Note>Your role doesn&apos;t show everything, so these checks are left out: {hidden.join(", ")}.</Note>}
      {[...new Set(checks.map((c) => c.group))].map((g) => <section key={g}><h2 className="mb-2 text-base font-semibold">{g}</h2><div className="grid items-start gap-4 xl:grid-cols-2">{checks.filter((c) => c.group === g).map((c) => <One key={c.id} c={c} />)}</div></section>)}
      <Card title="Newest day of each kind of data" about="By source. Products and the ranking have no day of their own.">{newest.length ? <div className="overflow-x-auto"><table className="w-full"><thead><tr className="text-left text-xs text-soft">{["Source", "What", "Newest day", "Last fetched or loaded"].map((h) => <th key={h} className="py-1 pr-3 font-medium">{h}</th>)}</tr></thead>
        <tbody>{newest.map((r) => <tr key={r.source + r.record} className="border-t border-line"><td className="py-1.5 pr-3">{r.source}</td><td className="py-1.5 pr-3">{r.record}</td><td className="py-1.5 pr-3 whitespace-nowrap">{day(r.day)}</td><td className="py-1.5 pr-3 whitespace-nowrap">{ago(r.fetched)}</td></tr>)}</tbody></table></div> : <Empty>Nothing was loaded yet.</Empty>}</Card>
    </div>}</Ready></>
}
function One({ c }: { c: Check }) {
  // Rows that came again do no harm, so they get no warning.
  const harmless = !c.affected || c.id === "again"
  return <Card title={c.name} about={c.about} right={<Mark tone={!c.of ? "plain" : harmless ? "good" : "warn"}>{!c.of ? "Nothing to check" : c.affected ? percent(c.affected / c.of) : "All fine"}</Mark>}>
    <p>{c.of ? <><b className="font-medium">{count(c.affected)}</b> of {count(c.of)} {c.unit}</> : "There is no such data yet."}</p>
    {c.affected > 0 && <><dl className="mt-2 grid gap-x-4 gap-y-1 md:grid-cols-[5rem_1fr]"><dt className="text-soft">Why</dt><dd>{c.why}</dd><dt className="text-soft">To do</dt><dd>{c.action}</dd></dl>{c.note && <p className="mt-2 text-xs text-soft">{c.note}</p>}
      {c.examples.length > 0 && <details className="mt-3"><summary className="link cursor-pointer">Show {c.examples.length === c.affected ? "them" : `${c.examples.length} examples`}</summary><ul className="mt-2 max-h-72 space-y-1 overflow-auto">{c.examples.map((e, i) => <li key={i} className="break-words">{e.address ? <Link className="link" href={e.address}>{e.name}</Link> : e.name}{e.detail && <span className="text-xs text-soft"> {e.detail}</span>}</li>)}</ul></details>}</>}</Card>
}
