import { Body, Controller, Delete, Get, Inject, Param, ParseIntPipe, Patch, Post, Query } from "@nestjs/common"
import { randomBytes } from "node:crypto"
import { z } from "zod"
import { Actions } from "../access/actions.js"
import { Me, Needs } from "../access/guard.js"
import type { Person, Right } from "../access/rights.js"
import { Database } from "../base/database.js"
import { refuse, Shape } from "../base/refuse.js"
import { type Connector, Trouble } from "./connector.js"
import { KINDS, kindOf } from "./kinds/index.js"
import { Runner, type SourceRow } from "./runner.js"
import { seal, open } from "./secrets.js"
import { ReadingShape } from "./uploads.controller.js"

const words = z.record(z.string().max(60), z.string().max(20_000))
const NewSource = z.strictObject({ kind: z.string().refine((k) => kindOf(k)), name: z.string().trim().min(1).max(100), shop: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,40}$/).nullish(), settings: words.default({}), secrets: words.default({}), reading: ReadingShape.default({}) })
const Change = z.strictObject({ name: z.string().trim().min(1).max(100).optional(), active: z.boolean().optional(), settings: words.optional(), secrets: words.optional(), reading: ReadingShape.optional() })
const SetChange = z.strictObject({ active: z.boolean().optional(), everyMinutes: z.number().int().min(5).max(60 * 24 * 31).nullable().optional() })

/** What somebody must be allowed to see before a raw row of a record is shown. Whatever isn't named here counts as sales. */
const SALES: Right[] = ["sales.money", "orders.see", "staff.see", "channel.till", "channel.online"], SEARCH: Right[] = ["search.see"]
const RAW: Record<string, Right[]> = { products: ["products.see"], stock: ["stock.see"], costs: ["costs.see"], search_pages: SEARCH, search_words: SEARCH, search_totals: SEARCH, visits: SEARCH, ads: [...SEARCH, "ads.money"], listings: SEARCH }

@Controller("sources")
export class SourcesController {
  constructor(@Inject(Database) private readonly db: Database, @Inject(Runner) private readonly runner: Runner, @Inject(Actions) private readonly actions: Actions) {}

  @Needs("sources.see") @Get("kinds") kinds() { return KINDS.map(({ kind, name, about, group, settings, offers, shop }) => ({ kind, name, about, group, settings, offers, shop })) }

  @Needs("sources.see") @Get() async list() {
    const sources = await this.db.query<{ id: number; kind: string }>("select id, kind, name, shop, active, created_at, secret is not null as has_key from intake.sources order by name")
    const sets = await this.db.query<Record<string, unknown> & { source_id: number; every_minutes: number | null; last_good_at: Date | null; state: string | null }>(`select d.source_id, d.name, d.record, d.active, d.every_minutes, d.next_at, d.last_try_at, d.last_good_at, d.data_until,
        r.id as run, r.state, r.words, r.received, r.fresh, r.changed, r.same, r.refused, r.ended_at from intake.datasets d
      left join lateral (select * from intake.runs r where r.source_id = d.source_id and r.dataset = d.name order by id desc limit 1) r on true order by d.name`)
    return sources.map((s) => ({ ...s, kindName: kindOf(s.kind)?.name ?? s.kind, datasets: sets.filter((d) => d.source_id === s.id).map((d) => ({ ...d, freshness: freshness(d) })) }))
  }
  @Needs("sources.see") @Get("runs") runs(@Query("source") source?: string, @Query("before") before?: string) {
    const n = (x?: string) => (x && /^\d{1,15}$/.test(x) ? Number(x) : null)
    return this.db.query(`select r.id, r.source_id, s.name as source, r.dataset, r.record, r.why, r.state, r.attempt, r.created_at, r.started_at, r.ended_at, r.received, r.fresh, r.changed, r.same, r.refused, r.words, p.name as person, f.name as file
      from intake.runs r join intake.sources s on s.id = r.source_id left join app.people p on p.id = r.person left join lateral (select name from intake.files where run_id = r.id limit 1) f on true
      where ($1::bigint is null or r.source_id = $1) and ($2::bigint is null or r.id < $2) order by r.id desc limit 50`, [n(source), n(before)])
  }
  // A refused row is raw business data. Its reason is for everyone who looks after sources, the row itself only for whoever may see such data anyway.
  @Needs("sources.manage") @Get("runs/:id/refused") async refusedRows(@Me() me: Person, @Param("id", ParseIntPipe) id: number) {
    const [run] = await this.db.query<{ record: string }>("select record from intake.runs where id = $1", [id])
    if (!run) refuse("There is no such run.", 404)
    const open = (RAW[run.record] ?? SALES).every((r) => me.rights.has(r))
    return this.db.query(`select line, reason, ${open ? "given" : "null::jsonb as given"} from intake.refused where run_id = $1 order by line limit 1000`, [id])
  }

  @Needs("sources.manage") @Get(":id") async one(@Param("id", ParseIntPipe) id: number) {
    const s = await this.need(id), { reading, ...settings } = s.settings as Record<string, unknown>
    const [hook] = await this.db.query<{ is: boolean; at: Date | null }>("select hook is not null as is, hook_at as at from intake.sources where id = $1", [id])
    return { webhook: hook!.is, webhookAt: hook!.at, id: s.id, kind: s.kind, name: s.name, shop: s.shop, active: s.active, settings, reading: reading ?? {}, secretsSet: s.secret ? Object.keys(open(s.secret, s.id)) : [] }
  }
  @Needs("sources.manage") @Post() async add(@Me() me: Person, @Body(new Shape(NewSource)) given: z.output<typeof NewSource>) {
    const kind = kindOf(given.kind)!
    if (kind.shop && !given.shop) refuse("Give the shop a short name, such as main-shop. Its order numbers belong to that name.")
    fits(kind, given.settings, given.secrets, true)
    const id = await this.db.whole(async (c) => {
      const { rows: [s] } = await c.query("insert into intake.sources (kind, name, shop, settings, created_by) values ($1, $2, $3, $4, $5) on conflict (name) do nothing returning id", [given.kind, given.name, given.shop ?? null, { ...given.settings, reading: given.reading }, me.id])
      if (!s) refuse("There is already a source with this name.")
      if (Object.keys(given.secrets).length) await c.query("update intake.sources set secret = $2 where id = $1", [s.id, seal(given.secrets, s.id)])
      // Nothing is fetched yet: a person tests the connection first, then switches on what they want.
      for (const o of kind.offers) await c.query("insert into intake.datasets (source_id, name, record, active, every_minutes) values ($1, $2, $3, false, $4)", [s.id, o.name, o.record, o.everyMinutes])
      return s.id as number
    })
    await this.actions.note(me, "source added", { id, kind: given.kind, name: given.name })
    return { id }
  }
  @Needs("sources.manage") @Patch(":id") async change(@Me() me: Person, @Param("id", ParseIntPipe) id: number, @Body(new Shape(Change)) given: z.output<typeof Change>) {
    const s = await this.need(id), kind = kindOf(s.kind)
    if (!kind) refuse("This version of the application doesn't know this kind of source.")
    // Only the secrets that were typed again are replaced.
    const secrets = given.secrets ? { ...open(s.secret, id), ...given.secrets } : null, { reading, ...old } = s.settings as Record<string, unknown>
    if (given.settings || secrets) fits(kind, (given.settings ?? old) as Record<string, string>, secrets ?? {}, false)
    // A key works only for the address and the question it was typed for. Another choice of columns could bring totals in as names.
    const moved = given.settings && kind.settings.some((f) => (f.type === "address" || f.leads) && given.settings![f.name] !== old[f.name] && (given.settings![f.name] || old[f.name]))
    if (moved && Object.keys(open(s.secret, id)).some((name) => !given.secrets?.[name])) refuse("This changes where the data comes from or which data it is, so type the key again.")
    await this.db.query("update intake.sources set name = coalesce($2, name), active = coalesce($3, active), settings = $4, secret = coalesce($5, secret) where id = $1",
      [id, given.name ?? null, given.active ?? null, { ...(given.settings ?? old), reading: given.reading ?? reading ?? {} }, secrets ? seal(secrets, id) : null])
    await this.actions.note(me, "source changed", { id, name: s.name, changed: Object.keys(given), ...(given.active === undefined ? {} : { active: given.active }) })
    return { ok: true }
  }
  /** Forgets the key and stops fetching. What was brought stays. */
  @Needs("sources.manage") @Post(":id/disconnect") async disconnect(@Me() me: Person, @Param("id", ParseIntPipe) id: number) {
    const s = await this.need(id)
    await this.db.query("update intake.sources set secret = null, hook = null, active = false where id = $1", [id])
    await this.actions.note(me, "source disconnected", { id, name: s.name })
    return { ok: true }
  }
  /** A new secret for calls from another system. It is shown this once; an earlier one stops working. */
  @Needs("sources.manage") @Post(":id/webhook") async newHook(@Me() me: Person, @Param("id", ParseIntPipe) id: number) {
    const s = await this.need(id), secret = randomBytes(32).toString("base64url")
    if (!kindOf(s.kind)?.offers.length) refuse("Nothing is fetched from this source, so nobody needs to call.")
    await this.db.query("update intake.sources set hook = $2, hook_at = null where id = $1", [id, seal({ hook: secret }, id)])
    await this.actions.note(me, "webhook secret made", { id, name: s.name })
    return { secret, path: `/api/hooks/${id}` }
  }
  @Needs("sources.manage") @Delete(":id/webhook") async noHook(@Me() me: Person, @Param("id", ParseIntPipe) id: number) {
    const s = await this.need(id)
    await this.db.query("update intake.sources set hook = null where id = $1", [id])
    await this.actions.note(me, "webhook switched off", { id, name: s.name })
    return { ok: true }
  }
  @Needs("sources.manage") @Post(":id/test") async test(@Param("id", ParseIntPipe) id: number) {
    const s = await this.need(id), kind = kindOf(s.kind)
    try { return { ok: true, words: await kind!.test(this.runner.workFor(s)) } }
    catch (error) { return { ok: false, words: error instanceof Trouble ? error.message : "The answer was not what we expected. Is this the right kind of source?" } }
  }
  @Needs("sources.manage") @Patch(":id/:set") async schedule(@Me() me: Person, @Param("id", ParseIntPipe) id: number, @Param("set") set: string, @Body(new Shape(SetChange)) given: z.output<typeof SetChange>) {
    const [d] = await this.db.query(`update intake.datasets set active = coalesce($3, active), every_minutes = case when $4 then $5 else every_minutes end,
      next_at = case when coalesce($3, active) and (case when $4 then $5 else every_minutes end) is not null then now() end where source_id = $1 and name = $2 returning name`, [id, set, given.active ?? null, given.everyMinutes !== undefined, given.everyMinutes ?? null])
    if (!d) refuse("There is no such data set.", 404)
    await this.actions.note(me, "schedule changed", { id, set, ...given })
    return { ok: true }
  }
  @Needs("sources.manage") @Post(":id/:set/fetch") async fetchNow(@Me() me: Person, @Param("id", ParseIntPipe) id: number, @Param("set") set: string) {
    const s = await this.need(id)
    if (!s.active) refuse("This source is switched off.")
    if (!kindOf(s.kind)?.offers.some((o) => o.name === set)) refuse("Upload a file instead.")
    const [run] = await this.db.query<{ id: number }>(`insert into intake.runs (source_id, dataset, record, why, person) select source_id, name, record, 'hand', $3 from intake.datasets d where source_id = $1 and name = $2
      and not exists (select from intake.runs r where r.source_id = $1 and r.dataset = $2 and r.state in ('waiting', 'running')) returning id`, [id, set, me.id])
    if (!run) refuse("It is already being fetched.")
    return { run: run.id }
  }
  private async need(id: number): Promise<SourceRow> { const s = await this.runner.source(id); if (!s) refuse("There is no such source.", 404); return s }
}
function fits(kind: Connector, settings: Record<string, string>, secrets: Record<string, string>, all: boolean) {
  for (const f of kind.settings) {
    const value = (f.type === "secret" ? secrets : settings)[f.name]?.trim()
    if (f.needed && !value && (all || f.type !== "secret")) refuse(`Fill in: ${f.label}`)
    if (value && f.type === "address" && !/^https?:\/\/[^\s@]+$/.test(value)) refuse(`${f.label} must be a web address.`)
    if (value && f.choices && !f.choices.some((c) => c.value === value)) refuse(`Choose one of the answers for: ${f.label}`)
  }
  const odd = [...Object.keys(settings).filter((n) => !kind.settings.some((f) => f.name === n && f.type !== "secret")), ...Object.keys(secrets).filter((n) => !kind.settings.some((f) => f.name === n && f.type === "secret"))]
  if (odd.length) refuse("The form has an unknown box.")
}
/** fresh: fetched on time. late: should have come by now. snapshot: as it was on one day, and nobody renews it. never: nothing yet. */
function freshness(d: { every_minutes: number | null; last_good_at: Date | null; active?: unknown }) {
  if (!d.last_good_at) return "never"
  if (d.every_minutes === null || !d.active) return "snapshot"
  return Date.now() - +d.last_good_at > (d.every_minutes * 2 + 15) * 60_000 ? "late" : "fresh"
}
