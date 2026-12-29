"use client"
import { useCallback, useEffect, useRef, useState } from "react"
import { call, Fault, send } from "./api"
import { type Change, type Loaded, Sheet } from "./sheet"

/**
 * Opens a working list and saves it by itself, a moment after each change. A change that didn't arrive is sent again
 * under the same number, so it can't count twice. What is unsaved when the page goes away is kept in this browser and
 * sent when the list is opened the next time.
 */
export type Saving = "saved" | "saving" | "offline" | "out" | "elsewhere" | "refused"
const PAUSE = 700
/** Not refused, only not now: no connection, a fault at the server, or its turn hasn't come. */
const later = (status: number) => status === 0 || status === 429 || status >= 500
const number = () => crypto.randomUUID()
export function useList(id: number, person: string) {
  const [sheet, set] = useState<Sheet | null>(null), [name, setName] = useState(""), [fault, fail] = useState<Fault | null>(null), [saving, say] = useState<Saving>("saved"), [why, because] = useState(""), [lost, lose] = useState(false)
  const now = useRef<Sheet | null>(null), waiting = useRef<Change | null>(null), running = useRef<Promise<void> | null>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined), stuck = useRef(false), place = `workbench.${person}.${id}`

  const load = useCallback(async () => {
    try {
      const kept = localStorage.getItem(place)
      if (kept) {
        for (const c of JSON.parse(kept) as Change[]) await send(`/workbench/lists/${id}/save`, c).catch((e: Fault) => { if (e.status === 401 || later(e.status)) throw e; lose(true) })
        localStorage.removeItem(place)
      }
      const l = await call<Loaded>(`/workbench/lists/${id}`)
      waiting.current = null; stuck.current = false; now.current = new Sheet(l); set(now.current); setName(l.name); say("saved"); fail(null)
    } catch (e) { const f = e as Fault; fail(f); if (f.status === 401) location.reload() }
  }, [id, place])

  /** Sends what is new, one change after another, until there is nothing left. */
  const save = useCallback((): Promise<void> => {
    clearTimeout(timer.current)
    return running.current ??= (async () => {
      const s = now.current
      try {
        while (s && s === now.current && (waiting.current ??= s.take(number()))) { say("saving"); await send(`/workbench/lists/${id}/save`, waiting.current); waiting.current = null }
        stuck.current = false; say("saved")
      } catch (e) {
        const { status, message } = e as Fault; stuck.current = true; because(message)
        say(status === 401 ? "out" : status === 409 ? "elsewhere" : later(status) ? "offline" : "refused")
        if (later(status)) timer.current = setTimeout(() => void save(), 5000)
      }
    })().finally(() => { running.current = null })
  }, [id])

  useEffect(() => { set(null); now.current = null; void load(); return () => { clearTimeout(timer.current) } }, [load])
  useEffect(() => sheet?.hear(() => { if (stuck.current || !sheet.unsaved) return; say("saving"); clearTimeout(timer.current); timer.current = setTimeout(() => void save(), PAUSE) }), [sheet, save])
  useEffect(() => {
    const open = () => Boolean(waiting.current || now.current?.unsaved)
    const stay = () => { if (!open() || !now.current) return; const next = now.current.take(number()); try { localStorage.setItem(place, JSON.stringify([waiting.current, next].filter(Boolean))) } catch { /* too much for this browser; the question before leaving has warned */ } }
    const ask = (e: BeforeUnloadEvent) => { if (!open()) return; void save(); e.preventDefault() }
    // Somebody signed in again in the small window: go on where it stopped.
    const again = (e: StorageEvent) => { if (e.key === "signed-in-again") void save() }
    addEventListener("beforeunload", ask); addEventListener("pagehide", stay); addEventListener("storage", again)
    // Going to another screen of the platform.
    return () => { removeEventListener("beforeunload", ask); removeEventListener("pagehide", stay); removeEventListener("storage", again); if (open()) void save() }
  }, [place, save])
  /** Everything saved? Needed before the server works with the list itself. */
  const settled = useCallback(async () => { await save(); if (now.current?.unsaved) await save(); if (waiting.current || now.current?.unsaved) throw new Fault(0, "Your last changes aren't saved yet. Try again in a moment.") }, [save])
  return { sheet, name, setName, fault, load, saving, why, save, settled, lost, seen: () => lose(false) }
}
/** Takes an answer that is a file and hands it to the person. */
export async function download(path: string, body: unknown) {
  const answer = await fetch(`/api${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store" }).catch(() => { throw new Fault(0, "There is no connection. Check your internet and try again.") })
  if (!answer.ok) throw new Fault(answer.status, (await answer.json().catch(() => null))?.error ?? "Something went wrong. Please try again.")
  const name = /filename="([^"]+)"/.exec(answer.headers.get("content-disposition") ?? "")?.[1] ?? "list", a = document.createElement("a"), at = URL.createObjectURL(await answer.blob())
  a.href = at; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(at), 60_000)
  return name
}
