"use client"
import { useState } from "react"
import { send } from "@/lib/api"
import { ago } from "@/lib/words"
import { Card, Mark, Note } from "./basic"

/** Lets another system say that something is new. The secret is shown once, right after it was made. */
export function Webhook({ source, on, at, again }: { source: number; on: boolean; at: string | null; again(): void }) {
  const [secret, show] = useState(""), [fault, fail] = useState(""), [busy, work] = useState(false)
  const go = async (what: () => Promise<void>) => { work(true); fail(""); try { await what(); again() } catch (e) { fail((e as Error).message) } work(false) }
  const make = () => { if (!on || confirm("Make a new secret? The old one stops working at once.")) void go(async () => show((await send<{ secret: string }>(`/sources/${source}/webhook`)).secret)) }
  const box = (name: string, value: string) => <label className="grid gap-1">{name}<input readOnly className="box font-mono text-xs" value={value} onFocus={(e) => e.target.select()} /></label>
  return <Card title="Webhook" about="The other system can call here when something is new. Then everything that is switched on above is fetched, at most once a minute." right={<Mark tone={on ? "good" : "plain"}>{on ? "On" : "Off"}</Mark>}><div className="space-y-3">
    {fault && <Note tone="bad">{fault}</Note>}
    {on && box("Address to call", `${location.origin}/api/hooks/${source}`)}
    {on && secret && <>{box("Secret", secret)}<Note tone="warn">Copy the secret now. It is not shown again.</Note></>}
    {on && at && <p className="text-xs text-soft">Last call that led to a fetch: {ago(at)}</p>}
    <div className="flex flex-wrap gap-2"><button className="btn" disabled={busy} onClick={make}>{on ? "Make a new secret" : "Switch on"}</button>
      {on && <button className="btn text-bad" disabled={busy} onClick={() => { if (confirm("Switch the webhook off? Its secret is forgotten.")) void go(async () => { await send(`/sources/${source}/webhook`, undefined, "DELETE"); show("") }) }}>Switch off</button>}</div>
  </div></Card>
}
