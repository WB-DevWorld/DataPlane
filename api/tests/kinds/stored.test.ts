import "reflect-metadata"
import pg from "pg"
import { afterAll, beforeAll, expect, it } from "vitest"
import type { Database } from "../../src/base/database.js"
import type { Runner } from "../../src/intake/runner.js"
import { pretend } from "./pretend.js"
import { at, HOME, KEYS, order, Shop } from "./shop.js"

/** The whole way into a real database. Needs a Postgres that we may add a database to; without one it is left out. */
const SERVER = process.env.TEST_POSTGRES ?? "postgres://postgres@127.0.0.1:5432", NAME = `connectors_test_${process.pid}`
const admin = async (sql: string) => { const c = new pg.Client({ connectionString: `${SERVER}/postgres`, connectionTimeoutMillis: 2000 }); await c.connect(); try { await c.query(sql) } finally { await c.end() } }
const there = await admin("select 1").then(() => true, () => false)
let db: Database, runner: Runner
beforeAll(async () => {
  if (!there) return
  await admin(`create database ${NAME}`)
  process.env.DATABASE_URL = `${SERVER}/${NAME}`; process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64")
  await (await import("../../src/base/migrate.js")).migrate(process.env.DATABASE_URL, () => {})
  db = new (await import("../../src/base/database.js")).Database(); runner = new (await import("../../src/intake/runner.js")).Runner(db)
})
afterAll(async () => { if (!there) return; await db?.pool.end(); await admin(`drop database if exists ${NAME} with (force)`) })

it.skipIf(!there)("stores orders, lines and refunds, goes on after a break and follows changes", async () => {
  const shop = new Shop(); let broken = 4
  shop.orders = Array.from({ length: 150 }, (_, i) => order(i + 1, at(i), i % 2 ? { created_via: "vitepos" } : {}))
  shop.orders[0]!.refunds = [{ id: 900 }]; shop.refunds[1] = [{ id: 900, date_created_gmt: "2026-12-03T00:00:00", amount: "20.00", line_items: [{ id: 901, name: "Cable", product_id: 5, quantity: -1, total: "-20.00" }] }]
  runner.fetch = (a, i) => pretend(HOME, KEYS, (x) => (--broken === 0 ? "broken" : shop.answer(x))).work.fetch(a, i)
  const { seal } = await import("../../src/intake/secrets.js"), [s] = await db.query<{ id: number }>("insert into intake.sources (kind, name, shop, settings) values ('woocommerce', 'Shop', 'shop', $1) returning id", [HOME])
  await db.query("update intake.sources set secret = $2 where id = $1", [s!.id, seal(KEYS, s!.id)])
  await db.query("insert into intake.datasets (source_id, name, record) values ($1, 'orders', 'orders')", [s!.id])
  const fetchNow = () => db.query("insert into intake.runs (source_id, dataset, record, why) values ($1, 'orders', 'orders', 'hand')", [s!.id]), sums = async () => (await db.query("select (select count(*)::int from facts.orders) as orders, (select count(*)::int from facts.orders where channel = 'till') as till, (select count(*)::int from facts.orders where counted) as counted, (select count(*)::int from facts.order_lines) as lines, (select sum(amount) from facts.refund_lines) as back"))[0]
  await fetchNow(); await runner.next()
  expect((await db.query("select state from intake.runs"))[0]).toEqual({ state: "waiting" })
  await db.query("update intake.runs set not_before = now()"); await runner.next()
  expect((await db.query("select state, refused, words from intake.runs"))[0]).toEqual({ state: "done", refused: 0, words: null })
  expect(await sums()).toEqual({ orders: 150, till: 75, counted: 150, lines: 150, back: 20 })
  Object.assign(shop.orders[9]!, { status: "trash", date_modified_gmt: at(9999) })
  await fetchNow(); await runner.next()
  expect((await db.query("select state, fresh, changed, refused from intake.runs order by id desc limit 1"))[0]).toEqual({ state: "done", fresh: 0, changed: 1, refused: 0 })
  expect(await sums()).toMatchObject({ orders: 150, counted: 149 })
  // A line is taken out of an order, another comes in, and the product arrives after its sales.
  shop.orders[4]!.line_items = [{ ...shop.orders[4]!.line_items[0], id: 7777, product_id: 6, variation_id: 0 }]; shop.orders[4]!.date_modified_gmt = at(10_000)
  await fetchNow(); await runner.next()
  expect(await db.query("select line, product_id from facts.order_lines l join facts.orders o on o.id = l.order_id where o.number = '5'")).toEqual([{ line: "7777", product_id: null }])
  expect((await db.query("select count(*)::int as n from intake.before where record = 'order_lines'"))[0]).toEqual({ n: 1 })
  const { store } = await import("../../src/intake/store.js"), run = (await db.query<{ id: number }>("select max(id) as id from intake.runs"))[0]!.id
  await db.whole((c) => store(c, "products", [{ line: 1, row: { number: "6", name: "Late" } }], { sourceId: s!.id, runId: run, shop: "shop", reading: { currency: "GHS", counted: [] } }))
  expect((await db.query("select name from facts.products where id = (select product_id from facts.order_lines where line = '7777')"))[0]).toEqual({ name: "Late" })
})
