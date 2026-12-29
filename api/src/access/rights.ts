import type { Channel, Reach } from "../base/database.js"

/** Everything a person can be allowed to do. The words are for the People screen. */
export const RIGHTS = {
  "products.see": "See products, prices, categories and the ranking",
  "search.see": "See Google searches, website visits, clicks on adverts, and which products Google refuses",
  "stock.see": "See stock quantities",
  "sales.units": "See how many units were sold, without money",
  "sales.money": "See sales, refunds and other money",
  "orders.see": "Open single orders",
  "costs.see": "See cost prices, suppliers and margins",
  "ads.money": "See what adverts cost and the value their platforms claim",
  "staff.see": "See which member of staff made a sale",
  "channel.till": "See the physical store",
  "channel.online": "See the online store",
  "systems.see": "See uptime, speed and errors of our systems",
  "security.see": "See security events",
  "download": "Download tables",
  "workbench.use": "Use the Data Workbench: copy data they may see into lists of their own, and change those",
  "sources.see": "See data sources and their history",
  "sources.manage": "Add, change, start and stop data sources, and upload files",
  "people.manage": "Give and take rights, and read the log of actions",
} as const
export type Right = keyof typeof RIGHTS
export const ALL_RIGHTS = Object.keys(RIGHTS) as Right[]

const both = ["channel.till", "channel.online"] as const, open = ["products.see", "search.see"] as const, money = ["sales.units", "sales.money", "orders.see"] as const
export const ROLES = {
  "super-admin": { name: "Super administrator", rights: ALL_RIGHTS },
  "owner": { name: "Business owner", rights: ALL_RIGHTS.filter((r) => !["sources.manage", "security.see"].includes(r)) },
  "management": { name: "Management", rights: [...open, ...both, ...money, "stock.see", "costs.see", "ads.money", "staff.see", "download", "workbench.use", "sources.see"] },
  "store-manager": { name: "Store manager", rights: [...open, ...money, "channel.till", "stock.see", "staff.see", "download", "workbench.use"] },
  "sales-analyst": { name: "Sales analyst", rights: [...open, ...both, ...money, "stock.see", "download", "workbench.use"] },
  "online-manager": { name: "Online shop manager", rights: [...open, ...money, "channel.online", "stock.see", "download", "workbench.use"] },
  "marketing": { name: "Marketing and search", rights: [...open, "ads.money", "download", "workbench.use"] },
  "stock-manager": { name: "Stock manager", rights: [...open, ...both, "sales.units", "stock.see", "costs.see", "download", "workbench.use"] },
  "data-admin": { name: "Data administrator", rights: [...open, "stock.see", "systems.see", "security.see", "sources.see", "sources.manage"] },
  "viewer": { name: "Viewer", rights: [...open] },
} as const satisfies Record<string, { name: string; rights: readonly Right[] }>
export type Role = keyof typeof ROLES
export const isRole = (x: string): x is Role => Object.hasOwn(ROLES, x)

export type Person = { id: string; name: string; email: string | null; role: Role; rights: ReadonlySet<Right> }

/** The role's rights, plus and minus what was set for this person. Money without units makes no sense, so it brings them. */
export function rightsOf(role: Role, also: readonly string[] = [], without: readonly string[] = []): Set<Right> {
  const all = new Set<Right>([...ROLES[role].rights, ...also.filter((r): r is Right => Object.hasOwn(RIGHTS, r))])
  for (const r of without) all.delete(r as Right)
  // Sales of no channel are no sales.
  if (!all.has("channel.till") && !all.has("channel.online")) all.delete("sales.units")
  if (!all.has("sales.units")) all.delete("sales.money")
  if (!all.has("sales.money")) all.delete("orders.see")
  return all
}
export const channelsOf = ({ rights }: Person): Channel[] => (["till", "online"] as const).filter((c) => rights.has(`channel.${c}`))

/** What Postgres lets this person's questions reach, for the channels they chose. */
export function reachOf(person: Person, chosen: readonly Channel[] = ["till", "online"]): Reach {
  const { rights } = person, channels = channelsOf(person).filter((c) => chosen.includes(c))
  return {
    sales: !channelsOf(person).length ? "none" : rights.has("sales.money") ? "money" : rights.has("sales.units") ? "units" : "none", channels,
    costs: rights.has("costs.see"), ads: rights.has("ads.money"), ranking: rights.has("sales.units") && channelsOf(person).length === 2,
    measures: ["business", ...(rights.has("sales.money") ? ["money"] : []), ...(rights.has("systems.see") ? ["system"] : []), ...(rights.has("security.see") ? ["security"] : [])],
  }
}
