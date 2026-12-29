import { Injectable, type OnApplicationShutdown } from "@nestjs/common"
import pg from "pg"

/** What a person's questions may reach. Postgres keeps to it by itself: see "Rights" in migrations/001-start.sql. */
export type Reach = { sales: "none" | "units" | "money"; channels: readonly Channel[]; costs: boolean; /** Money of adverts: cost, currency and claimed value. */ ads?: boolean; /** The ranking counts both channels together, so its sales side is for people who may see both. */ ranking: boolean; measures: readonly string[] }
export type Channel = "till" | "online"
export type Tx = { query<T extends pg.QueryResultRow = pg.QueryResultRow>(sql: string, values?: unknown[]): Promise<T[]> }

// Dates stay as they were written, and amounts and counts become numbers: all are far below 2^53.
pg.types.setTypeParser(pg.types.builtins.DATE, (x) => x)
pg.types.setTypeParser(pg.types.builtins.NUMERIC, Number)
pg.types.setTypeParser(pg.types.builtins.INT8, Number)

export function settingsOf(url = process.env.DATABASE_URL): pg.PoolConfig {
  if (!url) throw new Error("DATABASE_URL is missing")
  return { connectionString: url, max: 10, connectionTimeoutMillis: 5000, idle_in_transaction_session_timeout: 120_000 }
}
const LOGIN = { none: "data_open", units: "data_units", money: "data_money" } as const

@Injectable()
export class Database implements OnApplicationShutdown {
  /** The application's own login. Never use it to answer a person's question about the business: use `read`. */
  readonly pool = new pg.Pool(settingsOf())
  constructor() { this.pool.on("error", (error) => console.error(JSON.stringify({ event: "database_lost", reason: error.message }))) }

  async query<T extends pg.QueryResultRow = pg.QueryResultRow>(sql: string, values?: unknown[]): Promise<T[]> { return (await this.pool.query<T>(sql, values)).rows }

  /** For a person's question: reading only, and nothing beyond their reach. */
  read<T>(reach: Reach, work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.whole(async (client) => {
      await client.query("set transaction read only")
      await client.query(`set local role ${LOGIN[reach.sales]}`)
      await client.query("select set_config('data.channels', $1, true), set_config('data.costs', $2, true), set_config('data.measures', $3, true), set_config('data.ranking', $4, true), set_config('data.ads', $5, true), set_config('statement_timeout', '20000', true)",
        [reach.channels.join(","), reach.costs ? "yes" : "no", reach.measures.join(","), reach.ranking ? "yes" : "no", reach.ads ? "yes" : "no"])
      return work({ query: async (sql, values) => (await client.query(sql, values)).rows as never })
    })
  }

  /** For the Data Workbench: reads and writes this person's working copies, and nothing else in the whole database. See migrations/005-workbench.sql. */
  bench<T>(person: { id: string; rights: ReadonlySet<string> }, work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.whole(async (client) => {
      await client.query("set local role data_bench")
      await client.query("select set_config('data.person', $1, true), set_config('data.rights', $2, true), set_config('statement_timeout', '60000', true)", [person.id, [...person.rights].join(",")])
      return work({ query: async (sql, values) => (await client.query(sql, values)).rows as never })
    })
  }

  /** All of `work` or nothing. */
  async whole<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect()
    let broken: Error | undefined
    try {
      await client.query("begin")
      const result = await work(client)
      await client.query("commit")
      return result
    } catch (error) {
      await client.query("rollback").catch((e: Error) => { broken = e })
      throw error
    } finally { client.release(broken) }
  }
  onApplicationShutdown() { return this.pool.end() }
}
