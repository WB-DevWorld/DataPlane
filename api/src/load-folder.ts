import "reflect-metadata"
import { NestFactory } from "@nestjs/core"
import { createHash } from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { AppModule } from "./app.module.js"
import { Database } from "./base/database.js"
import { pack } from "./intake/files.js"
import type { Reading, RecordKind } from "./intake/records.js"
import { Runner } from "./intake/runner.js"

/**
 * Loads many files at once, on the way that uploads take. For the first filling of the database.
 *   node dist/load-folder.js PLAN.json FOLDER
 * The plan names the source and, in order, which files hold what: see docs/FIRST-FILLING.md.
 */
type Plan = { source: string; shop: string; reading?: Partial<Reading>; steps: { record: RecordKind; /** Path from FOLDER; everything that begins with it and ends in .csv, .xlsx or .json is taken. */ files: string; columns: Record<string, string>; reading?: Partial<Reading> }[] }
const [planFile, folder] = process.argv.slice(2)
if (!planFile || !folder) throw new Error("Usage: load-folder PLAN.json FOLDER")
const plan = JSON.parse(readFileSync(planFile, "utf8")) as Plan
const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error"] }), db = app.get(Database), runner = app.get(Runner)
await db.query("insert into intake.sources (kind, name, shop, settings) values ('files', $1, $2, $3) on conflict (name) do nothing", [plan.source, plan.shop, { reading: plan.reading ?? {} }])
const [source] = await db.query<{ id: number }>("select id from intake.sources where name = $1", [plan.source])
let fine = true
for (const step of plan.steps) {
  const at = join(folder, step.files), all = at.endsWith("/"), inside = all ? at : dirname(at), found = readdirSync(inside).filter((f) => (all || f.startsWith(basename(at))) && /\.(csv|xlsx|json)$/.test(f)).sort()
  if (!found.length) throw new Error(`No files begin with ${step.files}`)
  await db.query("insert into intake.datasets (source_id, name, record) values ($1, $2, $2) on conflict do nothing", [source!.id, step.record])
  const total = { received: 0, fresh: 0, changed: 0, same: 0, refused: 0 }
  for (const name of found) {
    const bytes = readFileSync(join(inside, name))
    const [file] = await db.query<{ id: number }>("insert into intake.files (source_id, name, print, size, packed) values ($1, $2, $3, $4, $5) returning id", [source!.id, name, createHash("sha256").update(bytes).digest("hex"), bytes.length, pack(bytes)])
    const [run] = await db.query<{ id: number }>("insert into intake.runs (source_id, dataset, record, why, settings) values ($1, $2, $2, 'upload', $3) returning id", [source!.id, step.record, { file: file!.id, columns: step.columns, reading: step.reading ?? {} }])
    await db.query("update intake.files set run_id = $2 where id = $1", [file!.id, run!.id])
    while (await runner.next());
    const [r] = await db.query<typeof total & { state: string; words: string | null }>("select state, words, received, fresh, changed, same, refused from intake.runs where id = $1", [run!.id])
    if (r!.state !== "done") { fine = false; console.log(`${name}: ${r!.state} ${r!.words ?? ""}`) }
    for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += r![k]
  }
  console.log(`${step.record}, ${found.length} files: ${Object.entries(total).map(([k, v]) => `${v} ${k}`).join(", ")}`)
}
console.log(fine ? "All rows were stored." : "Some rows were refused: see Data sources.")
await app.close()
