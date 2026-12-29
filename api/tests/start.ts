import "reflect-metadata"
import type { NestExpressApplication } from "@nestjs/platform-express"
import { randomUUID } from "node:crypto"
import pg from "pg"
import type { Role } from "../src/access/rights.js"

const SERVER = process.env.TEST_POSTGRES ?? "postgres://postgres@127.0.0.1:5432"
export const ORIGIN = "http://localhost:3000"

/** An empty database of this test file's own, and the whole server on it. The login is no superuser, as on a real server: a superuser would pass by every rule on rows. */
export async function start() {
  const name = `data_test_${process.pid}_${randomUUID().slice(0, 8)}`, root = new pg.Client({ connectionString: `${SERVER}/postgres` })
  await root.connect()
  await root.query(`create role ${name} login createrole password 'test-only'`)
  await root.query(`create database ${name} owner ${name}`)
  await root.query("select pg_advisory_lock(7403302)")
  const url = new URL(`${SERVER}/${name}`); url.username = name; url.password = "test-only"
  try {
    // These roles belong to the whole Postgres server, so a second test finds them made by the first.
    for (const { rolname } of (await root.query<{ rolname: string }>("select rolname from pg_roles where rolname = any($1)", [["data_open", "data_units", "data_money", "data_bench"]])).rows) await root.query(`grant ${rolname} to ${name} with admin option`)
    await (await import("../src/base/migrate.js")).migrate(url.href, () => {})
  } finally { await root.query("select pg_advisory_unlock(7403302)") }
  Object.assign(process.env, { DATABASE_URL: url.href, PRACTICE_SIGN_IN: "on-my-own-computer", ORIGIN, SECRETS_KEY: Buffer.alloc(32, 7).toString("base64") })
  const { makeApp } = await import("../src/app.js"), { Database } = await import("../src/base/database.js"), { Runner } = await import("../src/intake/runner.js")
  const app: NestExpressApplication = await makeApp(false)
  await app.listen(0, "127.0.0.1")
  const at = await app.getUrl(), db = app.get(Database), runner = app.get(Runner)
  const ask = async (role: Role | null, path: string, init: RequestInit = {}) => {
    const answer = await fetch(at + path, { redirect: "manual", ...init, headers: { ...(role ? { cookie: `practice=${role}` } : {}), ...(init.method && init.method !== "GET" ? { origin: ORIGIN } : {}), ...init.headers } }), bytes = Buffer.from(await answer.arrayBuffer()), text = bytes.toString()
    return { status: answer.status, headers: answer.headers, bytes, text, json: answer.headers.get("content-type")?.includes("json") ? JSON.parse(text) : null }
  }
  const send = (role: Role | null, path: string, body: unknown, method = "POST") => ask(role, path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  /** A file on the way that a person takes: upload, check, store. */
  const upload = async (source: number, name: string, content: string, record?: string, reading: object = {}, columns?: Record<string, string>) => {
    const up = await ask("super-admin", `/uploads?source=${source}&name=${encodeURIComponent(name)}`, { method: "POST", body: content })
    if (up.status !== 201) return { up, look: null, run: null }
    const choice = { record: record ?? up.json.guess.record, columns: columns ?? (record && record !== up.json.guess.record ? (await ask("super-admin", `/uploads/${up.json.id}/columns?record=${record}`)).json : up.json.guess.columns), reading }
    const look = await send("super-admin", `/uploads/${up.json.id}/check`, choice), stored = await send("super-admin", `/uploads/${up.json.id}/store`, choice)
    if (stored.status !== 201) return { up, look, run: null, stored }
    while (await runner.next());
    return { up, look, run: (await db.query<Record<string, unknown>>("select * from intake.runs where id = $1", [stored.json.run]))[0]! }
  }
  const stop = async () => { await app.close(); await root.query(`drop database ${name} with (force)`); await root.query(`drop role ${name}`).catch(() => {}); await root.end() }
  return { app, db, runner, ask, send, upload, stop }
}
export type Started = Awaited<ReturnType<typeof start>>

/** A made-up shop, small enough to count by hand. The numbers in the tests come from this list and not from the code. */
export async function fill(s: Started) {
  const { json: { id } } = await s.send("super-admin", "/sources", { kind: "files", name: "Test shop", shop: "test" }), put = async (name: string, content: string, record: string, reading: object = {}) => { const { run, look } = await s.upload(id, name, content, record, reading); if (run?.state !== "done") throw new Error(`${name}: ${JSON.stringify(run ?? look?.json)}`) }
  await put("products.csv", `number,parent,sku,name,kind,state,categories,brand,price,address
1,,LAMP,Lamp,variable,publish,Home > Lights,Bright,50,https://shop.example/product/lamp/
11,1,LAMP-R,Lamp red,variation,publish,,,50,
12,1,LAMP-B,Lamp blue,variation,publish,,,55,
2,,ROPE,Rope,simple,publish,"Tools, Home",Strong,10,https://shop.example/product/rope/
3,,PAN,Pan,simple,publish,Kitchen,Bright,80,https://shop.example/product/pan/
4,,GLUE,Glue,simple,draft,Tools,,5,
`, "products")
  await put("stock.csv", "number,quantity,state\n11,4,instock\n12,0,outofstock\n2,100,instock\n3,7,instock\n", "stock", { first_day: "2026-03-31" })
  await put("costs.csv", "number,cost,supplier,since\n1,30,SECRET-SUPPLIER,2026-01-01\n", "costs")
  // March: till 100+20+10 = 130 in 3 orders, online 80 in 1. February: till 50, online 160. Cancelled 999 counts nowhere. One order in dollars.
  await put("orders.csv", `number,placed_at,status,channel,total,payment,place,staff,currency
100,2026-03-02 09:15:00,completed,pos,100,Cash,Accra,77,GHS
101,2026-03-10 23:59:59,completed,pos,20,Cash,Accra,77,GHS
102,2026-03-31 12:00:00,refunded,pos,10,Card,Kumasi,78,GHS
103,2026-03-15 12:00:00,processing,online,80,Card,,,GHS
104,2026-03-16 12:00:00,cancelled,online,999,Card,,,GHS
105,2026-02-20 12:00:00,completed,pos,50,Cash,Accra,77,GHS
106,2026-02-21 12:00:00,completed,online,160,Card,,,GHS
107,2026-03-20 12:00:00,completed,pos,500,Cash,Accra,77,USD
`, "orders")
  await put("lines.csv", `order,line,product,choice,name,quantity,total
100,1,1,11,Lamp,2,100
101,1,2,,Rope,2,20
102,1,2,,Rope,1,10
103,1,3,,Pan,1,80
104,1,3,,Pan,12,999
105,1,1,12,Lamp,1,50
106,1,3,,Pan,2,160
107,1,2,,Rope,50,500
`, "order_lines")
  await put("refunds.csv", "number,order,refunded_at,amount\n900,102,2026-03-31 13:00:00,10\n901,105,2026-03-05 10:00:00,15\n", "refunds")
  await put("refund-lines.csv", "refund,line,product,quantity,amount\n900,1,2,1,10\n901,1,1,1,15\n", "refund_lines")
  await put("ranking.csv", "product,place,part,score,sales_score,search_score,why_sales,why_search,action,shop_action\n1,1,Best,90,95,20,SECRET-SALES 100,Seen,Write,SECRET-RESTOCK\n2,2,Good,80,70,60,SECRET-SALES 30,Seen,Link,\n3,3,Weak,10,5,99,SECRET-SALES 80,Seen,Link,\n", "ranking")
  await put("google.csv", "date,page,clicks,impressions,position\n2026-03-03,https://shop.example/product/rope/,30,300,4\n2026-03-04,https://shop.example/product/rope?x=1,10,100,2\n2026-02-03,https://shop.example/product/rope/,5,50,9\n2026-03-04,https://shop.example/about,1,1000,6\n", "search_pages", { property: "shop.example", span: "day" })
  await put("words.csv", "date,query,clicks,impressions,position\n2026-03-03,=cmd|rope,3,30,4\n2026-03-04,rope,1,100,2\n", "search_words", { property: "shop.example", span: "day" })
  await put("totals.csv", "date,clicks,impressions,position\n2026-03-03,40,400,4\n2026-03-04,20,200,1\n", "search_totals", { property: "shop.example", span: "day" })
  return id as number
}
