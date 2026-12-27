import { expect } from "vitest"
import { type Batch, type Connector, Trouble, type Work } from "../../src/intake/connector.js"
import { check, type RecordKind, type Row } from "../../src/intake/records.js"

export type Asked = { url: URL; method: string; headers: Record<string, string>; body: string }
/** An answer: data with status 200, a Response, or a status for a fault. */
export type Server = (asked: Asked) => unknown

/** A network without a network. Faults come in the words of network.ts. */
export function pretend(settings: Record<string, string>, secrets: Record<string, string>, server: Server, now = "2026-12-20T12:00:00Z") {
  const asked: Asked[] = []
  const work: Work = { settings, secrets, now: () => new Date(now), fetch: async (address, init = {}) => {
    const url = new URL(address), one = { url, method: init.method ?? "GET", headers: init.headers ?? {}, body: init.body ?? "" }
    expect(url.protocol).toBe("https:")
    for (const secret of Object.values(secrets)) expect(address).not.toContain(encodeURIComponent(secret))
    asked.push(one)
    const answer = await server(one)
    if (answer === "broken") throw new Trouble(`${url.host} doesn't answer.`, true)
    if (typeof answer === "number") throw new Trouble(answer === 401 || answer === 403 ? `${url.host} refuses our key. Check the key and its rights.` : `${url.host} answered with fault ${answer}.`)
    return answer instanceof Response ? answer : Response.json(answer)
  } }
  return { work, asked }
}

/** Fetches like the runner does: keeps the cursor of each batch, and checks each row. */
export async function fetchAll(connector: Connector, work: Work, name: string, cursor: unknown = null) {
  const offer = connector.offers.find((o) => o.name === name)!, rows: Partial<Record<RecordKind, Row[]>> = {}, batches: Batch[] = []
  let error: unknown
  try {
    for await (const batch of connector.pull(work, offer, cursor)) {
      const record = batch.record ?? offer.record, { clean, refused } = check(record, batch.rows, { currency: "GHS", counted: ["completed", "refunded", "processing"], ...connector.reading?.(work.settings) })
      expect(refused).toEqual([])
      // jsonb and back, as in the database.
      if (batch.cursor !== undefined) cursor = JSON.parse(JSON.stringify(batch.cursor))
      ;(rows[record] ??= []).push(...clean.map((c) => c.row)); batches.push(batch)
    }
  } catch (e) { error = e }
  return { rows, batches, cursor, error }
}
export const troubleOf = async (work: Promise<unknown>) => { const e = await work.then(() => null, (x: unknown) => x); expect(e).toBeInstanceOf(Trouble); return (e as Trouble).message }
