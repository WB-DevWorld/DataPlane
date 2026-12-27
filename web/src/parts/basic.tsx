"use client"
import { ArrowDown, ArrowUp, CircleAlert, Info, LoaderCircle } from "lucide-react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import type { ReactNode } from "react"
import type { Fault } from "@/lib/api"
import { withLook } from "@/lib/look"
import { moved } from "@/lib/words"

export const cx = (...x: (string | false | null | undefined)[]) => x.filter(Boolean).join(" ")
/** A link that keeps the filters. */
export function Go({ href, className = "link", children }: { href: string; className?: string; children: ReactNode }) { return <Link href={withLook(href, useSearchParams())} className={className}>{children}</Link> }

export function Head({ title, about, right }: { title: string; about?: ReactNode; right?: ReactNode }) {
  return <div className="mb-4 flex flex-wrap items-end justify-between gap-3"><div><h1 className="text-xl font-semibold">{title}</h1>{about && <p className="mt-0.5 max-w-3xl text-soft">{about}</p>}</div>{right && <div className="flex flex-wrap gap-2">{right}</div>}</div>
}
export function Card({ title, about, right, children, busy, className }: { title?: string; about?: ReactNode; right?: ReactNode; children: ReactNode; busy?: boolean; className?: string }) {
  return <section className={cx("card min-w-0 p-4", className)} aria-busy={busy}>
    {(title || right) && <header className="mb-3 flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-semibold">{title}</h2>{about && <p className="mt-0.5 text-xs text-soft">{about}</p>}</div>{right}</header>}
    <div className={cx("transition-opacity", busy && "opacity-60")}>{children}</div>
  </section>
}
export function Note({ children, tone = "plain" }: { children: ReactNode; tone?: "plain" | "warn" | "bad" | "good" }) {
  const look = { plain: "bg-quiet text-ink", warn: "bg-warn-soft text-ink", bad: "bg-bad-soft text-ink", good: "bg-good-soft text-ink" }[tone], Sign = tone === "plain" || tone === "good" ? Info : CircleAlert
  return <div role={tone === "bad" ? "alert" : undefined} className={cx("flex items-start gap-2 rounded-md px-3 py-2", look)}><Sign aria-hidden className={cx("mt-0.5 size-4 shrink-0", tone === "warn" && "text-warn", tone === "bad" && "text-bad", tone === "good" && "text-good")} /><div className="min-w-0">{children}</div></div>
}
export const Empty = ({ children }: { children: ReactNode }) => <p className="py-8 text-center text-soft">{children}</p>

/** Waiting, broken, or here: the same on every screen. */
export function Ready<T>({ of, children, tall }: { of: { data: T | null; fault: Fault | null; busy: boolean; again(): void }; children: (data: T) => ReactNode; tall?: boolean }) {
  if (of.fault) return <Note tone={of.fault.status === 403 ? "plain" : "bad"}>{of.fault.message} {of.fault.status !== 403 && <button className="link ml-1" onClick={of.again}>Try again</button>}</Note>
  if (!of.data) return <div role="status" className={cx("flex items-center justify-center gap-2 text-soft", tall ? "h-72" : "h-24")}><LoaderCircle aria-hidden className="size-4 animate-spin" /> Loading</div>
  return <>{children(of.data)}</>
}
/** One figure. `good`: is more good news? Null: it is neither, so it gets no colour. */
export function Tile({ name, value, change, before, good = true, help }: { name: string; value: string; change?: number | null; before?: string | undefined; good?: boolean | null; help?: string }) {
  const words = moved(change), tone = !change || good === null ? "text-soft" : change > 0 === good ? "text-good" : "text-bad", Sign = (change ?? 0) >= 0 ? ArrowUp : ArrowDown
  return <div className="card p-4"><dt className="flex items-center gap-1 text-soft">{name}{help && <span title={help} className="cursor-help"><Info aria-label={help} className="size-3.5" /></span>}</dt>
    <dd className="mt-1 text-xl font-semibold tracking-tight whitespace-nowrap">{value}</dd>
    {before !== undefined && <dd className="mt-1 flex flex-wrap items-center gap-x-1.5 text-xs text-soft">{words ? <span className={cx("inline-flex items-center font-medium", tone)}>{change !== 0 && <Sign aria-hidden className="size-3" />}{words}</span> : null}<span>{words ? `from ${before}` : `before: ${before}`}</span></dd>}</div>
}
export const Tiles = ({ children, busy }: { children: ReactNode; busy?: boolean }) => <dl className={cx("grid grid-cols-2 gap-3 transition-opacity md:grid-cols-3 xl:grid-cols-6", busy && "opacity-60")}>{children}</dl>
const TONES = { good: "bg-good-soft text-good", bad: "bg-bad-soft text-bad", warn: "bg-warn-soft text-warn", plain: "bg-quiet text-soft" }
export const Mark = ({ tone = "plain", children }: { tone?: keyof typeof TONES; children: ReactNode }) => <span className={cx("inline-block rounded px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", TONES[tone])}>{children}</span>
