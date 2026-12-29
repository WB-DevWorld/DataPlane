"use client"
import { ArrowLeftRight, Bookmark, ChartColumn, CircleCheckBig, ClipboardCheck, Database, Globe, HeartPulse, LayoutDashboard, LogOut, type LucideIcon, Megaphone, Menu, Monitor, Moon, Package, Receipt, Search, ShoppingBasket, Store, Sun, TableProperties, Trophy, Users, Warehouse, X } from "lucide-react"
import Link from "next/link"
import { usePathname, useSearchParams } from "next/navigation"
import { createContext, type ReactNode, useContext, useEffect, useState } from "react"
import { call, type Me, send, useGet } from "@/lib/api"
import { signedOut, signInAgain, wasIn } from "@/lib/again"
import { withLook } from "@/lib/look"
import { choose, now, type Theme, THEMES } from "@/lib/theme"
import { cx, Note, Ready } from "./basic"
import { Filters } from "./filters"

const Person = createContext<Me | null>(null)
export const useMe = () => useContext(Person)!
export const useMay = (right: string) => useMe().rights.includes(right)

/** `needs`: without it the screen isn't in the menu. The server refuses its figures in any case. `filters`: which filters mean something there. */
export type Screen = { href: string; name: string; icon: LucideIcon; needs?: string; channel?: "till" | "online"; group: string; filters?: "all" | "dates" | "products" }
export const SCREENS: Screen[] = [
  { href: "/", name: "Overview", icon: LayoutDashboard, group: "Sales", filters: "all" },
  { href: "/till", name: "Physical store", icon: Store, needs: "channel.till", channel: "till", group: "Sales", filters: "all" },
  { href: "/online", name: "Online store", icon: Globe, needs: "channel.online", channel: "online", group: "Sales", filters: "all" },
  { href: "/orders", name: "Orders", icon: Receipt, needs: "orders.see", group: "Sales", filters: "all" },
  { href: "/products", name: "Products", icon: Package, needs: "products.see", group: "Products", filters: "products" },
  { href: "/compare", name: "Shop against online", icon: ArrowLeftRight, needs: "sales.units", group: "Products", filters: "products" },
  { href: "/ranking", name: "Ranking", icon: Trophy, needs: "products.see", group: "Products", filters: "products" },
  { href: "/stock", name: "Stock and buying", icon: Warehouse, needs: "stock.see", group: "Products", filters: "products" },
  { href: "/together", name: "Bought together", icon: ShoppingBasket, needs: "sales.units", group: "Products", filters: "products" },
  { href: "/search", name: "Google and visits", icon: Search, needs: "search.see", group: "Marketing", filters: "dates" },
  { href: "/ads", name: "Adverts", icon: Megaphone, needs: "search.see", group: "Marketing", filters: "dates" },
  { href: "/todo", name: "To do", icon: CircleCheckBig, needs: "products.see", group: "Marketing", filters: "products" },
  { href: "/workbench", name: "Data Workbench", icon: TableProperties, needs: "workbench.use", group: "Workspace" },
  { href: "/sources", name: "Data sources", icon: Database, needs: "sources.see", group: "Administration" },
  { href: "/quality", name: "Data quality", icon: ClipboardCheck, needs: "sources.see", group: "Administration" },
  { href: "/systems", name: "Systems", icon: HeartPulse, needs: "systems.see", group: "Administration", filters: "dates" },
  { href: "/people", name: "People and rights", icon: Users, needs: "people.manage", group: "Administration" },
]
const GROUPS = [...new Set(SCREENS.map((s) => s.group))]

type Visitor = { state: "in" | "out" | "unknown" | "unavailable"; id?: string; name?: string | null; practice: { id: string; name: string }[] | null }
export function Shell({ children }: { children: ReactNode }) {
  const visitor = useGet<Visitor>("/visitor"), me = useGet<Me>(visitor.data?.state === "in" ? "/me" : null)
  useEffect(() => { if (visitor.data?.state === "in") wasIn() }, [visitor.data])
  if (!visitor.data || visitor.data.state !== "in" || !me.data) return <main className="mx-auto max-w-md px-4 pt-[18vh]"><h1 className="mb-1 flex items-center gap-2 text-xl font-semibold"><ChartColumn aria-hidden className="text-accent" /> Data platform</h1><Ready of={visitor}>{(v) => <Door v={v} fault={me.fault?.message} />}</Ready></main>
  return <Person value={me.data}><Frame me={me.data}>{children}</Frame></Person>
}
function Door({ v, fault }: { v: Visitor; fault?: string | undefined }) {
  const [going, go] = useState(v.state === "out" && !v.practice)
  useEffect(() => { if (v.state !== "out" || v.practice) return; const to = signInAgain(location.pathname + location.search); if (to) location.replace(to); else go(false) }, [v])
  if (going) return <p role="status" className="py-4 text-soft">Signing you in again</p>
  if (v.state === "in") return fault ? <Note tone="bad">{fault}</Note> : <p role="status" className="py-4 text-soft">Loading</p>
  if (v.practice) return <div className="card mt-4 p-4"><p className="mb-3">Practice on this computer: choose who you want to be.</p><div className="grid gap-2">{v.practice.map((r) => <a key={r.id} className="btn justify-start" href={`/auth/sign-in?as=${r.id}`}>{r.name}</a>)}</div></div>
  if (v.state === "unavailable") return <Note tone="warn">We can&apos;t check your sign-in at the moment. Please try again in a minute.</Note>
  if (v.state === "unknown") return <div className="card mt-4 space-y-3 p-4"><p>Hello{v.name ? ` ${v.name}` : ""}. You are signed in, but nobody has given you a role here yet.</p><p>Send this number to your administrator:</p><code className="block rounded bg-quiet p-2 break-all select-all">{v.id}</code><SignOut /></div>
  return <div className="mt-4"><p className="mb-4 text-soft">Sales, products and search in one place. For staff only.</p><a className="btn btn-main w-full" href={`/auth/sign-in?returnTo=${encodeURIComponent(location.pathname + location.search)}`}>Sign in with AccessLobby</a></div>
}
const SignOut = () => <form method="post" action="/auth/sign-out" onSubmit={() => signedOut()}><button className="btn w-full justify-start"><LogOut aria-hidden className="size-4" /> Sign out</button></form>
const LOOKS = { light: ["Light", Sun], dark: ["Dark", Moon], system: ["System", Monitor] } as const
function Colours() {
  const [theme, set] = useState<Theme>("system")
  useEffect(() => set(now()), [])
  return <fieldset className="mb-3 flex rounded-md border border-line p-0.5"><legend className="sr-only">Colours</legend>{THEMES.map((t) => { const [name, Icon] = LOOKS[t]; return <label key={t} className={cx("flex flex-1 cursor-pointer items-center justify-center gap-1 rounded px-1.5 py-1 text-xs has-focus-visible:outline-2 has-focus-visible:outline-accent", theme === t ? "bg-quiet font-medium" : "text-soft hover:text-ink")}><input type="radio" name="colours" className="sr-only" checked={theme === t} onChange={() => { choose(t); set(t) }} /><Icon aria-hidden className="size-3.5" />{name}</label> })}</fieldset>
}

function Frame({ me, children }: { me: Me; children: ReactNode }) {
  const path = usePathname(), params = useSearchParams(), [open, set] = useState(false), here = SCREENS.find((s) => (s.href === "/" ? path === "/" : path === s.href || path.startsWith(`${s.href}/`)))
  useEffect(() => { set(false); document.title = `${here?.name ?? "Data platform"} · Data platform` }, [path, here])
  const allowed = !here?.needs || me.rights.includes(here.needs)
  return <div className="lg:grid lg:grid-cols-[15rem_1fr]">
    <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-card focus:p-3">Go to the content</a>
    <div className="flex items-center justify-between border-b border-line bg-card px-4 py-2 lg:hidden"><span className="flex items-center gap-2 font-semibold"><ChartColumn aria-hidden className="size-5 text-accent" /> Data platform</span><button className="btn" aria-expanded={open} aria-controls="menu" onClick={() => set(!open)}>{open ? <X className="size-4" /> : <Menu className="size-4" />} Menu</button></div>
    <aside id="menu" className={cx("border-line bg-card p-3 lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:overflow-y-auto lg:border-r", open ? "border-b" : "max-lg:hidden")}>
      <p className="mb-3 hidden items-center gap-2 px-2 pt-1 font-semibold lg:flex"><ChartColumn aria-hidden className="size-5 text-accent" /> Data platform</p>
      <nav aria-label="Screens">{GROUPS.map((g) => { const mine = SCREENS.filter((s) => s.group === g && (!s.needs || me.rights.includes(s.needs)) && (s.href !== "/compare" || me.channels.length > 1)); return mine.length ? <div key={g} className="mb-3"><p className="px-2 pb-1 text-xs text-soft">{g}</p>{mine.map(({ href, name, icon: Icon }) => <Link key={href} href={withLook(href, params)} aria-current={here?.href === href ? "page" : undefined} className={cx("flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-quiet", here?.href === href && "bg-quiet font-medium")}><Icon aria-hidden className="size-4 text-soft" />{name}</Link>)}</div> : null })}</nav>
      <Views />
      <div className="mt-auto border-t border-line pt-3"><Colours /><p className="px-2 font-medium">{me.name}</p><p className="mb-2 px-2 text-xs text-soft">{me.roleName}</p><SignOut /></div>
    </aside>
    <main id="main" className="min-w-0 p-4 lg:p-6">{allowed ? <>{here?.filters && !/^\/orders\/./.test(path) && <Filters screen={here} />}{children}</> : <Note>Your role doesn&apos;t include this screen.</Note>}</main>
  </div>
}
function Views() {
  const views = useGet<{ id: number; name: string; address: string }[]>("/views"), path = usePathname(), params = useSearchParams(), [name, set] = useState<string | null>(null), [fault, fail] = useState("")
  const keep = async () => { try { await send("/views", { name, address: params.size ? `${path}?${params}` : path }); set(null); fail(""); views.again() } catch (e) { fail((e as Error).message) } }
  return <div className="mb-3"><p className="px-2 pb-1 text-xs text-soft">Saved views</p>
    {views.data?.map((v) => <div key={v.id} className="group flex items-center rounded-md hover:bg-quiet"><Link href={v.address} className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5"><Bookmark aria-hidden className="size-4 shrink-0 text-soft" /><span className="truncate">{v.name}</span></Link><button className="p-2 text-soft hover:text-ink" aria-label={`Remove the view ${v.name}`} onClick={() => call(`/views/${v.id}`, { method: "DELETE" }).then(views.again)}><X className="size-3.5" /></button></div>)}
    {name === null ? <button className="link px-2 py-1 text-xs" onClick={() => set("")}>Save this view</button> : <form className="space-y-2 px-2" onSubmit={(e) => { e.preventDefault(); void keep() }}><input autoFocus required maxLength={80} className="box w-full" aria-label="Name of the view" placeholder="Name of the view" value={name} onChange={(e) => set(e.target.value)} /><div className="flex gap-2"><button className="btn btn-main">Save</button><button type="button" className="btn" onClick={() => set(null)}>Cancel</button></div>{fault && <p className="text-bad">{fault}</p>}</form>}</div>
}
