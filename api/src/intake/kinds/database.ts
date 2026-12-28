import mysql from "mysql2"
import { connect as connectTo, isIP } from "node:net"
import pg from "pg"
import { type Connector, Trouble, type Work } from "../connector.js"
import { rename } from "../files.js"
import { resolve } from "../network.js"
import { isRecord, type Row } from "../records.js"
import { given } from "./ask.js"
import { COLUMNS, columnsFor, fitting, offersOf } from "./json-feed.js"

const AT_ONCE = 1000, CONNECT = 10_000
/** How long the database may work: PostgreSQL for each part of the rows, MySQL for all of them. Shorter than the 10 minutes after which the runner takes a fetch for dead. */
const PART = 120_000, ALL = 300_000
type Part = { columns: string[]; rows: Row[] }
type Way = { host: string; address: string; port: number; database: string; user: string; password: string; tls: boolean; ca: string | undefined; query: string }

/** One statement that only reads. The database itself holds to that too; this says it sooner and in better words. */
function queryOf(typed: string | undefined): string {
  const query = (typed ?? "").trim().replace(/[;\s]+$/, "")
  if (!/^(select|with)\b/i.test(query)) throw new Trouble("Write one statement that begins with SELECT (or WITH). Only reading is allowed.")
  // MySQL writes a file even in a transaction that may only read.
  if (/\b(outfile|dumpfile)\b/i.test(query)) throw new Trouble("The statement may not write files.")
  return query
}
async function wayOf({ settings: s, secrets }: Work): Promise<Way> {
  const host = s.host!.trim().replace(/^\[|\]$/g, ""), port = s.port?.trim() ? Number(s.port) : s.engine === "mysql" ? 3306 : 5432, query = queryOf(s.query)
  if (/[\s/@]/.test(host)) throw new Trouble("Write only the name of the server, such as db.example.com, without a slash or a user name.")
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Trouble("The port is a number from 1 to 65535.")
  // Found once, and we connect to that very address: a name that leads elsewhere a moment later changes nothing.
  return { host, address: await resolve(host, port), port, database: s.database!.trim(), user: s.user!.trim(), password: secrets.password ?? "", tls: s.tls !== "no", ca: s.ca?.trim() || undefined, query }
}

/** Dates stay as they are written and long numbers whole, as in a file. */
const AS_TEXT = new Set([20, 114, 1082, 1114, 1700, 3802]), MOMENT = 1184
const types = { getTypeParser: (oid: number, format?: "text" | "binary") => AS_TEXT.has(oid) ? (x: string) => x : oid === MOMENT ? (x: string) => x.replace(/([+-]\d\d)$/, "$1:00") : pg.types.getTypeParser(oid, format as "text") } as pg.CustomTypesConfig
const simple = (row: Row): Row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, Buffer.isBuffer(v) ? v.toString("utf8") : typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Date) ? JSON.stringify(v) : v]))

async function* postgres(way: Way): AsyncGenerator<Part> {
  const client = new pg.Client({ host: way.address, port: way.port, database: way.database, user: way.user, password: way.password, connectionTimeoutMillis: CONNECT, query_timeout: PART + 15_000, keepAlive: true, application_name: "data-platform", types,
    // The certificate must be the one of the name that was typed, although we go to the address.
    ssl: way.tls ? { ...(!isIP(way.host) && { servername: way.host }), ...(way.ca && { ca: way.ca }) } : false })
  // A connection that breaks between two questions must not take the whole server down. The next question tells of it.
  client.on("error", () => {})
  try {
    await client.connect()
    await client.query("begin transaction read only")
    await client.query("select set_config('statement_timeout', $1, true), set_config('TimeZone', 'UTC', true), set_config('DateStyle', 'ISO', true)", [String(PART)])
    // A cursor takes only a statement that reads. "extended" makes the server refuse a second statement behind it.
    await client.query({ text: `declare fetched no scroll cursor for ${way.query}`, queryMode: "extended" } as pg.QueryConfig)
    for (;;) {
      const { rows, fields } = await client.query<Row>(`fetch ${AT_ONCE} from fetched`)
      if (rows.length) yield { columns: fields.map((f) => f.name), rows: rows.map(simple) }
      if (rows.length < AT_ONCE) return
    }
  } finally { await client.end().catch(() => {}) }
}

async function* mariaOrMysql(way: Way): AsyncGenerator<Part> {
  const socket = connectTo({ host: way.address, port: way.port, keepAlive: true, noDelay: true })
  // `host` is only for the certificate: the way there is the socket, to the address that was checked.
  const db = mysql.createConnection({ host: way.host, port: way.port, stream: socket, database: way.database, user: way.user, password: way.password, connectTimeout: CONNECT, multipleStatements: false, flags: ["-LOCAL_FILES"], dateStrings: true, supportBigNumbers: true, bigNumberStrings: true,
    ...(way.tls && { ssl: { rejectUnauthorized: true, verifyIdentity: true, ...(way.ca && { ca: way.ca }) } }) })
  db.on("error", () => {})
  // If the database itself doesn't stop in time.
  const late = setTimeout(() => socket.destroy(new Error("late")), ALL + 15_000)
  try {
    const say = async (sql: string) => (await db.promise().query(sql))[0]
    const [about] = await say("select version() as version") as { version: string }[]
    await say(/mariadb/i.test(about?.version ?? "") ? `set session max_statement_time = ${ALL / 1000}` : `set session max_execution_time = ${ALL}`)
    await say("set session time_zone = '+00:00'")
    await say("start transaction read only")
    let rows: Row[] = [], columns: string[] = []
    // The stream holds the server back while we store.
    const stream = db.query(way.query).stream({ highWaterMark: AT_ONCE })
    for await (const row of stream) {
      if (!columns.length) columns = Object.keys(row as Row)
      if (rows.push(simple(row as Row)) >= AT_ONCE) { yield { columns, rows }; rows = [] }
    }
    if (rows.length) yield { columns, rows }
  } finally { clearTimeout(late); db.destroy() }
}

const WORDS: [RegExp, string, again?: boolean][] = [
  [/^(28P01|28000|ER_ACCESS_DENIED_ERROR|ER_ACCESS_DENIED_NO_PASSWORD_ERROR)$/, "The database refuses this user name and password."],
  [/^(3D000|ER_BAD_DB_ERROR)$/, "The server has no database with this name."],
  [/^(42501|ER_DBACCESS_DENIED_ERROR|ER_TABLEACCESS_DENIED_ERROR|ER_COLUMNACCESS_DENIED_ERROR|ER_SPECIFIC_ACCESS_DENIED_ERROR)$/, "This user may not read what the statement asks for."],
  [/^(42P01|3F000|ER_NO_SUCH_TABLE)$/, "The statement names a table that the database doesn't have."],
  [/^(42703|ER_BAD_FIELD_ERROR)$/, "The statement names a column that the table doesn't have."],
  [/^(42601|0A000|42P11|ER_PARSE_ERROR)$/, "The database can't read the statement. Write one SELECT statement only, without a second one behind it."],
  [/^(25006|ER_CANT_EXECUTE_IN_READ_ONLY_TRANSACTION)$/, "The statement wants to change something. Only reading is allowed."],
  [/^(57014|ER_QUERY_TIMEOUT|1969)$/, "The statement takes too long. Ask for fewer rows or columns, or for a shorter time."],
  [/^(53300|ER_CON_COUNT_ERROR|ER_TOO_MANY_USER_CONNECTIONS)$/, "The database has too many connections at the moment.", true],
  [/^(HANDSHAKE_NO_SSL_SUPPORT)$/, "The database offers no protected connection (TLS). Switch it on there."],
  [/^(ERR_TLS_|ERR_SSL_|CERT_|UNABLE_TO_|DEPTH_ZERO_|SELF_SIGNED_|HANDSHAKE_SSL_ERROR)/, "The certificate of the database can't be trusted or belongs to another name. If its provider gives a CA certificate, paste that into the settings."],
]
/** What a database says can hold values from its tables, so only its code is read. */
function inWords(error: unknown): Trouble {
  if (error instanceof Trouble) return error
  // MariaDB has faults of its own, known here by number only. The system's own numbers are below zero.
  const { code: named, errno } = (error ?? {}) as { code?: unknown; errno?: unknown }, code = String(named ?? (Number(errno) > 0 ? errno : "")), known = WORDS.find(([like]) => like.test(code))
  if (known) return new Trouble(known[1], known[2])
  if (error instanceof Error && error.message === "The server does not support SSL connections") return new Trouble("The database offers no protected connection (TLS). Switch it on there.")
  if (/^(\d{4}|[0-9A-Z]{5}|ER_[A-Z0-9_]+)$/.test(code) && !/^(08|53|57P|40)/.test(code) && !/^E[A-Z]{4}$/.test(code)) return new Trouble(`The database refused the statement (fault ${code}).`)
  return new Trouble("The database doesn't answer, or the connection broke off. Check the server name, the port and the firewall.", true)
}
async function* read(work: Work): AsyncGenerator<Part> {
  let parts: AsyncGenerator<Part> | undefined
  try { const way = await wayOf(work); parts = work.settings.engine === "mysql" ? mariaOrMysql(way) : postgres(way); yield* parts } catch (error) { throw inWords(error) }
}

export const database: Connector = {
  kind: "database", name: "Database (PostgreSQL, MySQL, MariaDB)", about: "Asks another database one question and stores the rows. It only reads. Never ask for names, phones or emails of customers.", group: "Business systems", shop: true,
  settings: [
    { name: "engine", label: "Kind of database", type: "choice", needed: true, usual: "postgresql", choices: [{ value: "postgresql", label: "PostgreSQL" }, { value: "mysql", label: "MySQL or MariaDB" }] },
    { name: "host", label: "Server", type: "text", needed: true, leads: true, help: "Such as db.example.com. A server inside our own network must first be allowed on our server." },
    { name: "port", label: "Port", type: "number", leads: true, help: "Leave empty for the usual one: 5432 for PostgreSQL, 3306 for MySQL and MariaDB." },
    { name: "database", label: "Name of the database", type: "text", needed: true },
    { name: "user", label: "User name", type: "text", needed: true, help: "Best a user who may only read, and only the tables that are needed." },
    { name: "password", label: "Password", type: "secret", needed: true },
    { name: "tls", label: "Protected connection (TLS)", type: "choice", needed: true, leads: true, usual: "yes", choices: [{ value: "yes", label: "Yes" }, { value: "no", label: "No. Warning: others on the way can read the password and the data" }], help: "Choose No only for a database inside our own network." },
    { name: "ca", label: "CA certificate, if the provider gives one", type: "long text", leads: true, help: "The text from -----BEGIN CERTIFICATE----- to the end. It is no secret." },
    { name: "query", label: "The question (one SELECT statement)", type: "long text", needed: true, leads: true, help: "Name the columns you need, and give them our names if you can: select id as number, created as placed_at from sales. All of it is fetched each time." },
    COLUMNS,
  ],
  offers: offersOf("As new as the database when it is asked"),
  async test(work) {
    const warning = work.settings.tls === "no" ? " Warning: this connection is not protected." : ""
    for await (const { columns, rows } of read(work)) return `The database answers. The first ${rows.length} rows have ${fitting(work, columns)}${warning}`
    return `The database answers, but the statement gives no rows.${warning}`
  },
  async *pull(work, offer) {
    if (!isRecord(offer.record)) return
    let map: Record<string, string> | undefined
    for await (const { columns, rows } of read(work)) { map ??= columnsFor(work, offer.record, columns); yield { rows: rename(given(rows), map) } }
  },
}
