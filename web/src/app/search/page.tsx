"use client"
import { useSearchParams } from "next/navigation"
import { count, few, percent } from "@/lib/words"
import { Go, Head, Note } from "@/parts/basic"
import { Google, Visits } from "@/parts/search"
import { Choices, type Column, Table } from "@/parts/table"

const figures: Column[] = [
  { id: "clicks", name: "Clicks", sort: "clicks", number: true, cell: (r) => count(r.clicks) }, { id: "impressions", name: "Times shown", sort: "impressions", number: true, cell: (r) => count(r.impressions) },
  { id: "rate", name: "Clicked when shown", sort: "rate", number: true, cell: (r) => percent(r.rate) }, { id: "position", name: "Average place", up: "position", sort: "position", number: true, cell: (r) => few(r.position) },
  { id: "extra", name: "Clicks missing", sort: "extra", number: true, cell: (r) => count(r.extra) },
]
const PAGES: Column[] = [{ id: "path", name: "Page", cell: (r) => <>{r.product_id ? <Go href={`/products/${r.product_id}`} className="link font-medium">{r.product}</Go> : null}<span className="block max-w-96 text-xs break-all text-soft">{r.path}</span></> }, ...figures]
const WORDS: Column[] = [{ id: "word", name: "Search", cell: (r) => r.word }, ...figures]
const SHOW = [["", "All"], ["unclicked", "Shown, but rarely clicked"], ["near", "Almost at the top"], ["seen", "Good place, few people"]] as const
export default function Search() {
  const params = useSearchParams(), tab = params.get("tab") ?? "", chance = params.get("chance") ?? undefined
  return <><Head title="Google and visits" about="How people find the website. Channel, category and brand don't apply here." />
    <Choices name="tab" options={[["", "Overview"], ["pages", "Pages"], ["words", "What people type"], ["visits", "Website visits"]]} />
    {tab === "" ? <Google /> : tab === "visits" ? <Visits /> : <><Choices name="chance" options={SHOW} />
      <Table key={tab + chance} name={tab === "pages" ? "search-pages" : "search-words"} columns={tab === "pages" ? PAGES : WORDS} find={tab === "pages" ? "Part of the address" : "Word"} sorted={chance ? "extra" : "clicks"} extra={{ chance }} empty="Google has nothing for these dates, or nothing fits."
        above={(d) => d.set && <div className="border-b border-line p-3"><Note>{d.set.words} Google leaves out rare searches and pages with few clicks, so these add up to less than the total. &quot;Clicks missing&quot; compares each row with what this website usually gets at the same place.</Note></div>} /></>}</>
}
