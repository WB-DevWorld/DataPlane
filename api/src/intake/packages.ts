import { gunzipSync } from "node:zlib"
import { z } from "zod"
import { Trouble } from "./connector.js"
import { fieldsOf, isRecord, lacking, type RecordKind } from "./records.js"
import { ReadingShape } from "./reading.js"

const MOST = 200 * 1024 * 1024
const Plan = z.strictObject({
  source: z.string().trim().min(1).max(100), shop: z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/), reading: ReadingShape.default({}),
  steps: z.array(z.strictObject({ record: z.string().refine(isRecord), files: z.string().min(1).max(200), columns: z.record(z.string(), z.string()), reading: ReadingShape.default({}) })).min(1).max(50),
})
export type Plan = z.output<typeof Plan>
export type Step = { record: RecordKind; columns: Record<string, string>; reading: z.output<typeof ReadingShape>; name: string; bytes: Buffer }

/** The files in a .tgz. They are only read into memory: no path in it can lead to a place on the server. */
export function unpackAll(bytes: Buffer): Map<string, Buffer> {
  let tar: Buffer
  try { tar = gunzipSync(bytes, { maxOutputLength: MOST }) } catch (e) { throw new Trouble((e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" ? "The package is too large when it is unpacked." : "This isn't a package (.tgz).") }
  const files = new Map<string, Buffer>(), text = (from: number, to: number) => tar.toString("utf8", from, to).replace(/\0.*$/s, "")
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0;) {
    const size = parseInt(text(at + 124, at + 136).trim(), 8), kind = text(at + 156, at + 157), before = text(at + 257, at + 262) === "ustar" ? text(at + 345, at + 500) : ""
    if (!Number.isSafeInteger(size) || size < 0 || at + 512 + size > tar.length) throw new Trouble("The package is broken.")
    if (kind === "" || kind === "0") files.set(`${before && `${before}/`}${text(at, at + 100)}`.replace(/^\.\//, ""), tar.subarray(at + 512, at + 512 + size))
    at += 512 + Math.ceil(size / 512) * 512
  }
  return files
}

/** Every plan*.json of the package in the order of their names, each with its steps, one for each file. */
export function plansOf(files: Map<string, Buffer>): { plan: Plan; steps: Step[] }[] {
  const names = [...files.keys()].sort(), plans = names.filter((n) => /^plan[^/]*\.json$/.test(n))
  if (!plans.length) throw new Trouble("The package has no plan.json.")
  return plans.map((name) => {
    let read: unknown
    try { read = JSON.parse(files.get(name)!.toString("utf8")) } catch { throw new Trouble(`${name} can't be read.`) }
    const { data: plan, error } = Plan.safeParse(read)
    if (!plan) throw new Trouble(`${name} is wrong at ${error.issues[0]!.path.join(".") || "its beginning"}.`)
    return { plan, steps: plan.steps.flatMap((step) => {
      const record = step.record as RecordKind, fields = fieldsOf(record), wrong = Object.keys(step.columns).find((f) => !Object.hasOwn(fields, f)), none = lacking(record, step.columns, Object.fromEntries(Object.entries({ ...plan.reading, ...step.reading }).filter(([, v]) => v !== undefined)))[0]
      if (wrong || none) throw new Trouble(`${name}: ${step.files} ${wrong ? `has no field ${wrong}` : `needs a column for ${none}`}.`)
      // With a slash at the end: everything in that folder. Otherwise: all that begins so, without going into folders.
      const found = names.filter((n) => n.startsWith(step.files) && !n.slice(step.files.length).includes("/") && /\.(csv|xlsx|json)$/.test(n))
      if (!found.length) throw new Trouble(`${name}: no file begins with ${step.files}.`)
      return found.map((n) => ({ record, columns: step.columns, reading: step.reading, name: n.split("/").at(-1)!, bytes: files.get(n)! }))
    }) }
  })
}
