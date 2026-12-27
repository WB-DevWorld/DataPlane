import type { Runner } from "./intake/runner.js"

/** Fetches what is due, one run after another, until told to stop. */
export async function work(runner: Runner, going: () => boolean, pause = 5000) {
  while (going()) {
    let more = false
    try { await runner.plan(); more = await runner.next() } catch (error) { console.error(JSON.stringify({ event: "worker_fault", reason: (error as Error).name })) }
    if (!more) await new Promise((r) => setTimeout(r, pause))
  }
}
