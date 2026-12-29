"use client"
import { useCallback, useEffect, useRef, useState } from "react"

export class Fault extends Error { constructor(readonly status: number, words: string) { super(words) } }
export async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const answer = await fetch(`/api${path}`, { ...init, cache: "no-store" }).catch(() => { throw new Fault(0, "There is no connection. Check your internet and try again.") })
  const body = answer.headers.get("content-type")?.includes("json") ? await answer.json() : null
  if (!answer.ok) throw new Fault(answer.status, body?.error ?? body?.message ?? "Something went wrong. Please try again.")
  return body as T
}
export const send = <T = { ok: true }>(path: string, body?: unknown, method = "POST") => call<T>(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) })

let leaving = false
/** Several questions are refused at once when a sign-in ends; one new start is enough. */
const reload = () => { if (!leaving) { leaving = true; location.reload() } }

/** Asks the server. While filters change, the old figures stay, marked as being renewed, so the page doesn't jump. A late answer to an old question is thrown away. */
export function useGet<T>(path: string | null) {
  const [state, set] = useState<{ data: T | null; fault: Fault | null; busy: boolean; path: string | null }>({ data: null, fault: null, busy: Boolean(path), path: null }), [turn, again] = useState(0), last = useRef(path)
  useEffect(() => {
    if (!path) return set({ data: null, fault: null, busy: false, path: null })
    const stop = new AbortController()
    set((s) => ({ ...s, busy: true }))
    call<T>(path, { signal: stop.signal }).then((data) => { if (!stop.signal.aborted) set({ data, fault: null, busy: false, path }) },
      (fault: Fault) => { if (stop.signal.aborted) return; if (fault.status === 401) reload(); set((s) => ({ ...s, data: last.current === path && fault.status === 0 ? s.data : null, fault, busy: false, path })) })
    last.current = path
    return () => stop.abort()
  }, [path, turn])
  return { ...state, again: useCallback(() => again((n) => n + 1), []) }
}
/** The shape of every answer about figures. */
export type Look = { channel: "all" | "till" | "online"; channels: ("till" | "online")[]; from: string; to: string; days: number; before: { from: string; to: string } | null; compare: string; currency: string; usual: boolean; newest: string | null; last: string | number | null; category: string | null; brand: string | null; payment: string | null; place: string | null }
export type Answer<T> = { look: Look; data: T }
export type Me = { id: string; name: string; email: string | null; role: string; roleName: string; rights: string[]; channels: ("till" | "online")[] }
