import { Inject, Injectable } from "@nestjs/common"
import { createHash } from "node:crypto"
import type pg from "pg"
import { Database } from "../base/database.js"
import { type Batch, Trouble, type Work } from "./connector.js"
import { pack, readTable, rename, unpack } from "./files.js"
import { kindOf } from "./kinds/index.js"
import { network } from "./network.js"
import { check, type Given, isRecord, type Reading, type RecordKind } from "./records.js"
import { open } from "./secrets.js"
import { dropAds, dropGone, dropListings, dropRefunds, dropVisits, store } from "./store.js"

export const COUNTED = ["completed", "refunded", "processing"]
export type SourceRow = { id: number; kind: string; name: string; shop: string | null; settings: Record<string, string>; secret: Buffer | null; active: boolean; reading: Partial<Reading> }
export type Run = { id: number; source_id: number; dataset: string; record: string; attempt: number; settings: { file?: number; columns?: Record<string, string>; reading?: Partial<Reading> } }
const KEPT_REFUSALS = 1000, AT_ONCE = 1000, TRIES = 4

@Injectable()
export class Runner {
  /** Tests put a pretend network here. */
  fetch: Work["fetch"] = network()
  constructor(@Inject(Database) private readonly db: Database) {}

  /** Settings beginning with "reading." belong to how rows are read; the others are the connector's own. */
  async source(id: number): Promise<SourceRow | undefined> {
    const [s] = await this.db.query<Omit<SourceRow, "reading">>("select id, kind, name, shop, settings, secret, active from intake.sources where id = $1", [id])
    return s && { ...s, reading: { ...kindOf(s.kind)?.reading?.(s.settings), ...(s.settings.reading as unknown as Partial<Reading> | undefined) } }
  }
  readingOf = (s: SourceRow, more?: Partial<Reading>): Reading => ({ currency: "GHS", counted: COUNTED, ...s.reading, ...more })
  workFor = (s: SourceRow): Work => ({ settings: s.settings, secrets: open(s.secret, s.id), fetch: this.fetch, now: () => new Date() })

  /** Puts what is due on the list. Two workers may ask at once: only one gets each. */
  async plan() {
    await this.db.query(`with due as (select d.source_id, d.name from intake.datasets d join intake.sources s on s.id = d.source_id
        where d.active and s.active and d.every_minutes is not null and d.next_at <= now()
          and not exists (select from intake.runs r where r.source_id = d.source_id and r.dataset = d.name and r.state in ('waiting', 'running')) for update of d skip locked),
      moved as (update intake.datasets d set next_at = now() + make_interval(mins => d.every_minutes) from due where d.source_id = due.source_id and d.name = due.name returning d.source_id, d.name, d.record)
      insert into intake.runs (source_id, dataset, record, why) select source_id, name, record, 'schedule' from moved`)
    // A worker that died in the middle: the batches it stored stay, and the next try goes on from the cursor.
    await this.db.query(`update intake.runs set state = case when attempt >= $1 then 'failed' else 'waiting' end, words = 'The server stopped in the middle.', ended_at = case when attempt >= $1 then now() end where state = 'running' and beat_at < now() - interval '10 minutes'`, [TRIES])
  }

  /** Does one waiting run. False when there was none. */
  async next(): Promise<boolean> {
    let run: Run | undefined
    try {
      [run] = await this.db.query<Run>(`update intake.runs set state = 'running', attempt = attempt + 1, started_at = coalesce(started_at, now()), beat_at = now() where id = (
        select id from intake.runs r where state = 'waiting' and not_before <= now() and not exists (select from intake.runs x where x.source_id = r.source_id and x.dataset = r.dataset and x.state = 'running')
        order by id for update skip locked limit 1) returning id, source_id, dataset, record, attempt, settings`)
    } catch (error) { if ((error as pg.DatabaseError).code === "23505") return true; throw error }
    if (!run) return false
    await this.db.query("update intake.datasets set last_try_at = now() where source_id = $1 and name = $2", [run.source_id, run.dataset])
    try {
      await this.work(run)
      await this.db.whole(async (c) => {
        const { rows: [r] } = await c.query(`update intake.runs set ended_at = now(), words = null, state = case when refused = 0 then 'done' when received > refused then 'partly' else 'failed' end where id = $1 returning state`, [run.id])
        if (r.state !== "failed") await c.query("update intake.datasets set last_good_at = now() where source_id = $1 and name = $2", [run.source_id, run.dataset])
      })
    } catch (error) {
      const known = error instanceof Trouble, again = (!known || error.again) && run.attempt < TRIES
      // What an unexpected fault says may hold business data, so it goes neither to the screen nor to the log.
      const words = known ? error.message : "Something went wrong on our side. The technical administrator can find it by the number of this run."
      if (!known) console.error(JSON.stringify({ event: "run_failed", run: run.id, name: (error as Error).name, code: (error as pg.DatabaseError).code, at: (error as Error).stack?.split("\n").find((l) => l.includes("/intake/"))?.trim() }))
      await this.db.query(`update intake.runs set state = $2, words = $3, ended_at = case when $2 = 'failed' then now() end, not_before = now() + make_interval(mins => $4) where id = $1`, [run.id, again ? "waiting" : "failed", words, 5 * 3 ** (run.attempt - 1)])
    }
    return true
  }

  private async work(run: Run) {
    const source = await this.source(run.source_id)
    if (!source || !isRecord(run.record)) throw new Trouble("This source is gone.")
    const connector = kindOf(source.kind)
    if (!connector) throw new Trouble("This version of the application doesn't know this kind of source.")
    if (run.settings.file) {
      const [file] = await this.db.query<{ name: string; packed: Buffer }>("select name, packed from intake.files where id = $1 and source_id = $2", [run.settings.file, source.id])
      if (!file) throw new Trouble("The file is gone.")
      const { rows } = await readTable(file.name, unpack(file.packed)), named = rename(rows, run.settings.columns ?? {})
      // From the beginning again after a break: storing the same row twice changes nothing.
      await this.db.query("update intake.runs set received = 0, fresh = 0, changed = 0, same = 0, refused = 0 where id = $1", [run.id])
      await this.db.query("delete from intake.refused where run_id = $1", [run.id])
      for (let i = 0; i < named.length; i += AT_ONCE) await this.keep(run, source, { rows: named.slice(i, i + AT_ONCE), reading: run.settings.reading ?? {} }, true)
      return
    }
    const offer = connector.offers.find((o) => o.name === run.dataset)
    if (!offer) throw new Trouble("This source no longer offers this.")
    const [{ cursor } = { cursor: null }] = await this.db.query<{ cursor: unknown }>("select cursor from intake.datasets where source_id = $1 and name = $2", [source.id, run.dataset])
    for await (const batch of connector.pull(this.workFor(source), offer, cursor)) await this.keep(run, source, batch, false)
  }

  /** The original, the records, the counts and the place to go on from: all of it or nothing. */
  private async keep(run: Run, source: SourceRow, batch: Batch, linesAreReal: boolean) {
    const record = (batch.record ?? run.record) as RecordKind, reading = this.readingOf(source, batch.reading)
    await this.db.whole(async (c) => {
      const { rows: [{ received }] } = await c.query("select received from intake.runs where id = $1 for update", [run.id]) as unknown as { rows: [{ received: number }] }
      const rows: Given[] = linesAreReal ? batch.rows : batch.rows.map((r, i) => ({ line: received + i + 1, row: r.row }))
      if (source.shop) await c.query("insert into facts.shops (id, name) values ($1, $1) on conflict do nothing", [source.shop])
      if (batch.original) await c.query("insert into intake.files (source_id, run_id, name, print, size, packed, taken_at) values ($1, $2, $3, $4, $5, $6, now())",
        [source.id, run.id, batch.original.name, createHash("sha256").update(batch.original.bytes).digest("hex"), batch.original.bytes.length, pack(batch.original.bytes)])
      const { clean, refused, absent } = check(record, rows, reading), stored = await store(c, record, clean, { sourceId: source.id, runId: run.id, shop: source.shop, reading }, absent), all = [...refused, ...stored.refused]
      if (batch.whole && (record === "order_lines" || record === "refund_lines")) await dropGone(c, record, [...clean, ...refused.map((r) => ({ line: r.line, row: r.given as (typeof clean)[number]["row"] }))], { sourceId: source.id, runId: run.id, shop: source.shop, reading })
      if (batch.allOf?.length && record === "refunds") await dropRefunds(c, batch.allOf, rows.map((r) => String(r.row.number)), { sourceId: source.id, runId: run.id, shop: source.shop, reading })
      // With a refused row we don't know the whole day, so nothing is taken out.
      if (batch.days?.length && record === "visits" && !all.length) await dropVisits(c, batch.days, clean, { sourceId: source.id, runId: run.id, shop: source.shop, reading })
      if (batch.days?.length && record === "ads" && clean.length && !all.length) await dropAds(c, batch.days, clean, { sourceId: source.id, runId: run.id, shop: source.shop, reading })
      if (batch.since && record === "listings") await dropListings(c, batch.since, { sourceId: source.id, runId: run.id, shop: source.shop, reading })
      const { rows: [{ kept }] } = await c.query("select count(*)::int as kept from intake.refused where run_id = $1", [run.id]) as unknown as { rows: [{ kept: number }] }
      await c.query("insert into intake.refused (run_id, line, reason, given) select $1, line, reason, given from jsonb_to_recordset($2) as x(line int, reason text, given jsonb) on conflict do nothing", [run.id, JSON.stringify(all.slice(0, Math.max(0, KEPT_REFUSALS - kept)))])
      await c.query("update intake.runs set received = received + $2, fresh = fresh + $3, changed = changed + $4, same = same + $5, refused = refused + $6, beat_at = now() where id = $1", [run.id, rows.length, stored.fresh, stored.changed, stored.same, all.length])
      if (batch.cursor !== undefined) await c.query("update intake.datasets set cursor = $3 where source_id = $1 and name = $2", [source.id, run.dataset, JSON.stringify(batch.cursor)])
      if (batch.until) await c.query("update intake.datasets set data_until = greatest(data_until, $3) where source_id = $1 and name = $2", [source.id, run.dataset, batch.until])
    })
  }
}
