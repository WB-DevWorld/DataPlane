import { createHash } from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import { pathToFileURL } from "node:url"
import pg from "pg"
import { settingsOf } from "./database.js"

const FOLDER = new URL("../../migrations/", import.meta.url), LOCK = 7_501_200

/** Brings the database up to date. A file that has run is never changed; write a new one. Safe to run again, and from two copies at once. */
export async function migrate(url = process.env.DATABASE_URL, say: (line: string) => void = console.log) {
  const client = new pg.Client(settingsOf(url))
  await client.connect()
  try {
    await client.query("select pg_advisory_lock($1)", [LOCK])
    await client.query("create table if not exists public.migrations (name text primary key, print text not null, ran_at timestamptz not null default now())")
    for (const name of readdirSync(FOLDER).filter((f) => f.endsWith(".sql")).sort()) {
      const sql = readFileSync(new URL(name, FOLDER), "utf8"), print = createHash("sha256").update(sql).digest("hex")
      const { rows: [ran] } = await client.query<{ print: string }>("select print from public.migrations where name = $1", [name])
      if (ran && ran.print !== print) throw new Error(`${name} has run already and was changed since. Write a new file instead`)
      if (ran) continue
      await client.query("begin")
      try {
        await client.query(sql)
        await client.query("insert into public.migrations (name, print) values ($1, $2)", [name, print])
        await client.query("commit")
      } catch (error) { await client.query("rollback"); throw error }
      say(`Ran ${name}`)
    }
  } finally { await client.end() }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await migrate()
