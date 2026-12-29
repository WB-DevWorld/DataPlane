import { Controller, Get, Inject, Param, ParseIntPipe, Query, Res } from "@nestjs/common"
import type { Response } from "express"
import { z } from "zod"
import { Actions } from "../access/actions.js"
import { AnyPerson, Me, Needs } from "../access/guard.js"
import type { Person, Right } from "../access/rights.js"
import { Database } from "../base/database.js"
import { refuse, Shape } from "../base/refuse.js"
import { AD_SORTS, campaigns, LISTING_SHOW, listings, summary as adsSummary } from "./ads.js"
import { csv, excel } from "./download.js"
import { findings } from "./findings.js"
import { INTENTS } from "./intent.js"
import { addDays, type Asked, type Look, look, LookShape, told } from "./look.js"
import { product, PRODUCT_SHOW, PRODUCT_SORTS, products, ranking, together } from "./products.js"
import { quality } from "./quality.js"
import { BY, by, order, orders, overTime, summary } from "./sales.js"
import { CHANCES, pages, SEARCH_SORTS, summary as searchSummary, visits, wordKinds, words } from "./search.js"
import type { Tx } from "../base/database.js"

const paged = { q: z.string().max(200).optional(), page: z.coerce.number().int().min(1).max(10_000).default(1), size: z.coerce.number().int().min(1).max(200).default(50) }
const id = z.coerce.number().int().positive()
const Time = LookShape.extend({ step: z.enum(["day", "week", "month"]).default("day") }), By = LookShape.extend({ by: z.enum(BY) })
const Products = LookShape.extend({ ...paged, sort: z.enum(PRODUCT_SORTS as [string, ...string[]]).optional(), show: z.enum(PRODUCT_SHOW).optional() })
const Orders = LookShape.extend({ ...paged, sort: z.enum(["newest", "oldest", "largest", "smallest"]).optional(), product: id.optional(), all: z.enum(["yes"]).optional() })
const Search = LookShape.extend({ ...paged, sort: z.enum(SEARCH_SORTS as [string, ...string[]]).optional(), chance: z.enum(Object.keys(CHANCES) as [string, ...string[]]).optional(), product: id.optional(), property: z.string().max(200).optional() })
const Words = Search.extend({ intent: z.enum(INTENTS).optional(), branded: z.enum(["yes", "no"]).optional() })
const Pairs = LookShape.extend({ ...paged, product: id.optional() }), Ranked = LookShape.extend({ ...paged, part: z.string().max(100).optional(), top: z.coerce.number().int().min(1).max(1000).optional() })

const Ads = LookShape.extend({ ...paged, sort: z.enum(AD_SORTS as [string, ...string[]]).optional(), platform: z.string().max(100).optional() }), Listings = LookShape.extend({ ...paged, show: z.enum(LISTING_SHOW).optional() })

/** Every table a person can page through or download: one function for both, so a download can't show more than the screen. */
export const TABLES: Record<string, { needs: Right[]; shape: z.ZodType<Asked & { page: number; size: number }>; rows(tx: Tx, l: Look, a: never, me: Person): Promise<{ whole: number; rows: Record<string, unknown>[] }> }> = {
  products: { needs: ["products.see"], shape: Products as never, rows: (tx, l, a, me) => products(tx, l, a, me) },
  orders: { needs: ["orders.see"], shape: Orders as never, rows: (tx, l, a: z.output<typeof Orders>, me) => orders(tx, l, { ...a, all: a.all === "yes" }, me.rights.has("staff.see")) },
  "search-pages": { needs: ["search.see"], shape: Search as never, rows: (tx, l, a) => pages(tx, l, a) },
  "search-words": { needs: ["search.see"], shape: Words as never, rows: (tx, l, a) => words(tx, l, a) },
  together: { needs: ["sales.units"], shape: Pairs as never, rows: (tx, l, a) => together(tx, l, a) },
  ads: { needs: ["search.see"], shape: Ads as never, rows: (tx, l, a) => campaigns(tx, l, a) },
  listings: { needs: ["search.see"], shape: Listings as never, rows: (tx, _, a) => listings(tx, a) },
  ranking: { needs: ["products.see"], shape: Ranked as never, rows: (tx, l, a) => ranking(tx, l, a) },
}
export const MOST_ROWS = 50_000

@Controller()
export class InsightController {
  constructor(@Inject(Database) private readonly db: Database, @Inject(Actions) private readonly actions: Actions) {}
  private async answer<T extends object | null>(me: Person, asked: Asked, work: (tx: Tx, l: Look) => Promise<T>) { return look(this.db, me, asked, async (tx, l) => ({ look: told(l), data: await work(tx, l) })) }

  /** What can be chosen in the bar of filters, for this person. */
  @AnyPerson() @Get("filters") filters(@Me() me: Person, @Query(new Shape(LookShape)) a: Asked) {
    return this.answer(me, a, async (tx, l) => ({
      categories: await tx.query("select category as name, count(*)::int as products from facts.product_categories group by 1 order by 1"), brands: (await tx.query("select brand as name, count(*)::int as products from facts.products where brand is not null and parent_id is null group by 1 order by 1")),
      ...(l.reach.sales === "money" ? { payments: (await tx.query("select distinct payment as name from facts.orders where payment is not null order by 1")).map((r) => r.name), places: (await tx.query("select distinct place as name from facts.orders where place is not null order by 1")).map((r) => r.name), currencies: (await tx.query("select currency as name from facts.orders where counted group by 1 order by count(*) desc, 1")).map((r) => r.name), statuses: await tx.query("select status as name, bool_or(counted) as counted from facts.orders group by 1 order by count(*) desc, 1"), shops: (await tx.query("select distinct shop as name from facts.orders order by 1")).map((r) => r.name) } : { payments: [], places: [], currencies: [], statuses: [], shops: [] }),
      suppliers: l.reach.costs ? (await tx.query("select distinct supplier as name from facts.costs where supplier is not null order by 1")).map((r) => r.name) : [],
      covers: l.reach.sales === "none" ? [] : await tx.query(`select channel, min(day) as first, max(day) as last, count(distinct ${l.reach.sales === "money" ? "id" : "order_id"})::int as orders from ${l.reach.sales === "money" ? "facts.orders where counted" : "facts.units"} group by 1 order by 1`),
    }))
  }
  @Needs("sales.units") @Get("sales") sales(@Me() me: Person, @Query(new Shape(LookShape)) a: Asked) { return this.answer(me, a, summary) }
  @Needs("sales.units") @Get("sales/time") time(@Me() me: Person, @Query(new Shape(Time)) a: z.output<typeof Time>) { return this.answer(me, a, (tx, l) => overTime(tx, l, a.step)) }
  @Needs("sales.units") @Get("sales/by") by(@Me() me: Person, @Query(new Shape(By)) a: z.output<typeof By>) {
    if (a.by === "staff" && !me.rights.has("staff.see")) refuse("Your role doesn't include this.", 403)
    return this.answer(me, a, (tx, l) => by(tx, l, a.by))
  }
  @Needs("orders.see") @Get("orders/:id") order(@Me() me: Person, @Param("id", ParseIntPipe) id: number) { return this.answer(me, LookShape.parse({}), (tx) => order(tx, id, me.rights.has("staff.see"))) }
  @Needs("products.see") @Get("products/:id") product(@Me() me: Person, @Param("id", ParseIntPipe) id: number, @Query(new Shape(LookShape)) a: Asked) { return this.answer(me, a, (tx, l) => product(tx, l, id, me)) }
  @Needs("search.see") @Get("search") search(@Me() me: Person, @Query(new Shape(LookShape)) a: Asked) { return this.answer(me, a, searchSummary) }
  @Needs("search.see") @Get("search/words") wordKinds(@Me() me: Person, @Query(new Shape(LookShape)) a: Asked) { return this.answer(me, a, async (tx, l) => (await wordKinds(tx, l)) ?? { set: null }) }
  @Needs("search.see") @Get("visits") visits(@Me() me: Person, @Query(new Shape(LookShape)) a: Asked) { return this.answer(me, a, visits) }
  @Needs("search.see") @Get("ads") ads(@Me() me: Person, @Query(new Shape(Time)) a: z.output<typeof Time>) { return this.answer(me, a, (tx, l) => adsSummary(tx, l, a.step)) }
  @Needs("products.see") @Get("findings") findings(@Me() me: Person, @Query(new Shape(LookShape)) a: Asked) { return this.answer(me, a, (tx, l) => findings(tx, l, me)) }
  /** What is missing or doesn't fit in everything we hold. No dates: a fault of last year still counts. */
  @Needs("sources.see") @Get("quality") quality(@Me() me: Person) { return quality(this.db, me) }
  /** Uptime, load, threats and other figures over time. Which kinds a person sees is decided by Postgres. */
  @AnyPerson() @Get("measures") measures(@Me() me: Person, @Query(new Shape(LookShape)) a: Asked) {
    return this.answer(me, a, async (tx) => {
      // These run up to today, not to the newest sale.
      const to = a.to ?? new Date().toISOString().slice(0, 10), from = a.from ?? addDays(to, 1 - (typeof a.last === "number" ? a.last : 30))
      return { from, to, lines: await tx.query(`select name, about, kind, max(unit) as unit, (array_agg(value order by at desc))[1] as newest, max(at) as at, min(value) as least, max(value) as most, jsonb_agg(jsonb_build_object('at', at, 'value', value) order by at) as points
        from (select *, row_number() over (partition by name, about order by at desc) as nth from facts.measures where at >= $1::date and at < $2::date + 1) x where nth <= 750 group by 1, 2, 3 order by 3, 1, 2 limit 200`, [from, to]) }
    })
  }
  /** How old the figures are, for everybody. Names of sources and their faults are only for those who look after them. */
  @AnyPerson() @Get("freshness") freshness(@Me() me: Person) {
    return this.db.query(`select d.record, max(d.last_good_at) as fetched, max(d.data_until) as until, bool_or(d.every_minutes is not null and d.active) as renews from intake.datasets d where ($1 or d.record not in ('orders', 'order_lines', 'refunds', 'refund_lines', 'costs')) group by 1 order by 1`, [me.rights.has("sales.units")])
  }

  @AnyPerson() @Get("tables/:table") async table(@Me() me: Person, @Param("table") name: string, @Query() query: unknown) {
    const { t, asked } = this.known(me, name, query)
    return this.answer(me, asked, (tx, l) => t.rows(tx, l, asked as never, me))
  }
  @Needs("download") @Get("download/:table") async download(@Me() me: Person, @Param("table") name: string, @Query() { as, ...query }: Record<string, unknown>, @Res() answer: Response) {
    const { t, asked } = this.known(me, name, query)
    if (as !== "csv" && as !== "xlsx") refuse("Choose CSV or Excel.")
    const all = { ...asked, page: 1, size: MOST_ROWS }
    const { look: l, data } = await this.answer(me, all, (tx, l) => t.rows(tx, l, all as never, me)), columns = [...new Set(data.rows.flatMap((r) => Object.keys(r)))]
    await this.actions.note(me, "downloaded", { table: name, as, rows: data.rows.length, channel: l.channel, from: l.from, to: l.to })
    const about: [string, string][] = [["Table", name], ["Channel", l.channel === "all" ? "All channels" : l.channel === "till" ? "Physical store" : "Online store"], ["From", l.from], ["To", l.to], ...(["category", "brand", "supplier", "payment", "place", "status", "shop", "currency"] as const).flatMap((k): [string, string][] => (l[k] ? [[k, l[k]!]] : [])), ["Rows", `${data.rows.length} of ${data.whole}`], ["Made", new Date().toISOString()], ["By", me.name]]
    answer.setHeader("content-type", as === "csv" ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    answer.setHeader("content-disposition", `attachment; filename="${name}-${l.channel}-${l.from}-${l.to}.${as}"`)
    answer.end(as === "csv" ? csv(data.rows, columns) : await excel(data.rows, columns, about))
  }
  private known(me: Person, name: string, query: unknown) {
    const t = Object.hasOwn(TABLES, name) ? TABLES[name]! : refuse("There is no such table.", 404)
    if (!t.needs.every((r) => me.rights.has(r))) refuse("Your role doesn't include this.", 403)
    return { t, asked: new Shape(t.shape).transform(query) }
  }
}
