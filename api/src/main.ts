import { makeApp } from "./app.js"
import { practice } from "./access/session.js"
import { Runner } from "./intake/runner.js"
import { work } from "./work.js"

// Answers requests, and with WORKER=inside also fetches from the sources. A process of its own for that: worker.ts.
// Practice mode asks for no password, so nobody but this computer reaches it.
const app = await makeApp()
let going = true, working: Promise<unknown> | undefined
for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, async () => { going = false; await working; await app.close() })
await app.listen(Number(process.env.PORT ?? 4100), practice() ? "127.0.0.1" : "0.0.0.0")
if (process.env.WORKER === "inside") working = work(app.get(Runner), () => going)
