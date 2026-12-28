import { randomUUID } from "node:crypto"
import type { AddressInfo } from "node:net"
import { createServer } from "node:net"
import mysql from "mysql2"
import pg from "pg"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import type { Work } from "../../src/intake/connector.js"
import { database } from "../../src/intake/kinds/database.js"
import { fetchAll, pretend, troubleOf } from "./pretend.js"

const was = process.env.INNER_HOSTS
afterAll(() => { if (was === undefined) delete process.env.INNER_HOSTS; else process.env.INNER_HOSTS = was })
const workFor = (settings: Record<string, string>, password = "x"): Work => pretend(settings, { password }, () => { throw new Error("no web here") }).work

/** A real PostgreSQL, with a database of this test's own. Without one it is left out. */
const SERVER = new URL(process.env.TEST_POSTGRES ?? "postgres://postgres@127.0.0.1:5432"), NAME = `source_test_${process.pid}_${randomUUID().slice(0, 8)}`
const run = async (db: string, sql: string) => { const url = new URL(SERVER); url.pathname = `/${db}`; const c = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 2000 }); await c.connect(); try { return (await c.query(sql)).rows } finally { await c.end() } }
const there = await run("postgres", "select 1").then(() => true, () => false)
describe.skipIf(!there)("a PostgreSQL database", () => {
  const at = `${SERVER.hostname}:${SERVER.port || 5432}`
  const SET = { engine: "postgresql", host: SERVER.hostname, port: SERVER.port || "5432", database: NAME, user: decodeURIComponent(SERVER.username), tls: "no" }, password = decodeURIComponent(SERVER.password) || "x"
  const ask = (query: string, more = {}) => fetchAll(database, workFor({ ...SET, query, ...more }, password), "orders")
  const wrong = async (query: string, more = {}) => ((await ask(query, more)).error as Error).message
  beforeAll(async () => {
    process.env.INNER_HOSTS = at
    await run("postgres", `create database ${NAME}`)
    await run(NAME, "create table sales (nr bigint, at timestamptz, state text, total numeric(12,2), client text); insert into sales select i, timestamptz '2026-01-01 00:30+00' + i * interval '1 minute', 'completed', i + 0.25, 'Ama Mensah' from generate_series(1, 2500) i")
  })
  afterAll(() => run("postgres", `drop database if exists ${NAME} with (force)`))

  it("reads in parts, with named columns, and keeps moments and amounts exact", async () => {
    const { rows, batches, error } = await ask("select nr, at, state, total, 'pos' as sort, client from sales order by nr; ", { columns: "number = nr\nplaced_at = at\nstatus = state\ntotal = total\nchannel = sort" })
    expect(error).toBeUndefined(); expect(batches.map((b) => b.rows.length)).toEqual([1000, 1000, 500])
    expect(rows.orders![0]).toMatchObject({ number: "1", placed_at: "2026-01-01T00:31:00.000Z", total: 1.25, channel: "till" }); expect(JSON.stringify(batches)).not.toContain("Ama")
  })
  it("tells what it found without showing data", async () => {
    const words = await database.test(workFor({ ...SET, query: "select nr as number, client as name from sales" }, password))
    expect(words).toMatch(/number, name\. They fit: Products.*not protected/); expect(words).not.toContain("Ama")
    expect(await database.test(workFor({ ...SET, query: "select nr from sales where false" }, password))).toMatch(/no rows/)
  })
  it("only reads, and only one statement", async () => {
    for (const query of ["delete from sales", "select 1; delete from sales", "select 1; commit; delete from sales", "with x as (delete from sales returning *) select * from x", "select * into taken from sales", "select setval('pg_catalog.x', 1)", "select lo_create(0)"]) expect(await wrong(query), query).toMatch(/Only reading|can't read the statement|names a table/)
    expect(await run(NAME, "select count(*)::int as n from sales")).toEqual([{ n: 2500 }])
  })
  it("says what is wrong without a value from the tables", async () => {
    const words = await wrong("select client::int as number from sales"); expect(words).toMatch(/fault 22P02/); expect(words).not.toContain("Ama")
    expect(await wrong("select x from sales")).toMatch(/names a column/); expect(await wrong("select 1 from nothing")).toMatch(/names a table/)
    expect(await wrong("select 1", { database: "no_such_thing" })).toMatch(/no database with this name/)
    expect(await wrong("select 1", { tls: "yes" })).toMatch(/no protected connection|certificate/)
  })
  it("leaves no connection open, also when somebody stops halfway", async () => {
    for await (const _ of database.pull(workFor({ ...SET, query: "select nr as number from sales" }, password), database.offers.find((o) => o.name === "products")!, null)) break
    await expect.poll(() => run("postgres", `select count(*)::int as n from pg_stat_activity where datname = '${NAME}'`)).toEqual([{ n: 0 }])
  })
  it("refuses our own network unless the server allows this host and port", async () => {
    process.env.INNER_HOSTS = `${SERVER.hostname}:1`
    try { for (const host of [SERVER.hostname, "localhost", "127.0.0.1", "::1", "169.254.169.254", "::ffff:7f00:1"]) expect(await wrong("select 1", { host }), host).toMatch(/inside our own network/) } finally { process.env.INNER_HOSTS = at }
  })
})

/** No real MySQL here: a stand-in that speaks its protocol, made with the server side of mysql2. */
describe("a MySQL database (stand-in)", () => {
  const server = (answer: (sql: string) => { columns: string[]; rows: unknown[][] } | { code: number; message: string } | null, version = "8.4.0") => {
    const asked: string[] = [], open = new Set<unknown>(), s = (mysql as unknown as { createServer(): any }).createServer()
    s.on("connection", (c: any) => {
      // Without values of its own it would send whatever stood in memory.
      const eof = c.writeEof.bind(c); c.writeEof = () => eof(0, 2)
      // Each answer counts its parts from 1 again.
      open.add(c); c.on("error", () => {}); c.stream.on("close", () => open.delete(c))
      c.serverHandshake({ protocolVersion: 10, serverVersion: version, connectionId: 1, statusFlags: 2, characterSet: 45, capabilityFlags: 0xffffff & ~0x800 & ~0x20, authCallback: (_: unknown, cb: (e: null) => void) => cb(null) })
      // The stand-in gives SET another name than other statements.
      for (const name of ["query", "stmt_prepare"]) c.on(name, (sql: string) => {
        asked.push(sql); c.sequenceId = 1
        const a = sql.includes("version()") ? { columns: ["version"], rows: [[version]] } : /^(set|start)/.test(sql) ? null : answer(sql)
        if (!a) return c.writeOk()
        if ("code" in a) return c.writeError(a)
        c.writeColumns(a.columns.map((name) => ({ catalog: "def", schema: "x", table: "t", orgTable: "t", name, orgName: name, characterSet: 45, columnLength: 400, columnType: 253, flags: 0, decimals: 0 })))
        for (const r of a.rows) c.writeTextRow(r); c.writeEof()
      })
    })
    return new Promise<{ asked: string[]; open: Set<unknown>; port: string }>((done) => s.listen(0, "127.0.0.1", () => { const { port } = s._server.address() as AddressInfo; process.env.INNER_HOSTS = `127.0.0.1:${port}`; stop = () => new Promise((r) => { for (const c of open) (c as { stream: { destroy(): void } }).stream.destroy(); s.close(r) }); done({ asked, open, port: String(port) }) }))
  }
  let stop: () => Promise<unknown> = async () => {}
  afterEach(() => stop())
  const SET = { engine: "mysql", host: "127.0.0.1", database: "shop", user: "reader", tls: "no", query: "select id as number, name from products" }

  it("reads in parts, in a transaction that only reads, with a limit of time", async () => {
    const s = await server(() => ({ columns: ["number", "name"], rows: Array.from({ length: 2300 }, (_, i) => [String(i + 1), `Café ${i}`]) }))
    const { rows, batches, error } = await fetchAll(database, workFor({ ...SET, port: s.port }), "products")
    expect(error).toBeUndefined(); expect(batches.map((b) => b.rows.length)).toEqual([1000, 1000, 300]); expect(rows.products![2299]).toMatchObject({ number: "2300", name: "Café 2299" })
    expect(s.asked.slice(1)).toEqual(["set session max_execution_time = 300000", "set session time_zone = '+00:00'", "start transaction read only", SET.query])
    await expect.poll(() => s.open.size).toBe(0)
  })
  it("knows MariaDB's own limit of time", async () => {
    const s = await server(() => ({ columns: ["number"], rows: [["1"]] }), "11.4.2-MariaDB")
    expect(await database.test(workFor({ ...SET, port: s.port }))).toMatch(/first 1 rows/); expect(s.asked).toContain("set session max_statement_time = 300")
  })
  it("passes on no words of the database, and sends no password without the protection that was asked for", async () => {
    const s = await server(() => ({ code: 1366, message: "Incorrect value: 'Ama Mensah'" })), words = await troubleOf(database.test(workFor({ ...SET, port: s.port })))
    expect(words).toMatch(/fault ER_/); expect(words).not.toContain("Ama")
    expect(await troubleOf(database.test(workFor({ ...SET, port: s.port, tls: "yes" })))).toMatch(/no protected connection/)
  })
  it("refuses what isn't one question, before it goes anywhere", async () => {
    for (const query of ["update x set y = 1", "drop table x", "", "select * from x into outfile '/tmp/x'", "select 1 into/**/DUMPFILE '/tmp/x'"]) expect(await troubleOf(database.test(workFor({ ...SET, query })))).toMatch(/begins with SELECT|may not write/)
  })
})
it("says that nobody answers, and that trying again may help", async () => {
  const s = createServer(); const port = await new Promise<number>((r) => s.listen(0, "127.0.0.1", () => r((s.address() as AddressInfo).port))); await new Promise((r) => s.close(r)); process.env.INNER_HOSTS = `127.0.0.1:${port}`
  for (const engine of ["postgresql", "mysql"]) expect((await fetchAll(database, workFor({ engine, host: "127.0.0.1", port: String(port), database: "d", user: "u", tls: "no", query: "select 1" }), "stock")).error).toMatchObject({ again: true, message: expect.stringMatching(/doesn't answer/) })
})
