"use client"
import { X } from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { Note } from "../basic"

/** A window over the page. Escape and the cross close it; the browser keeps the keyboard inside. */
export function Dialog({ title, about, wide, close, children }: { title: string; about?: ReactNode; wide?: boolean; close(): void; children: ReactNode }) {
  const at = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = at.current; if (d && !d.open) d.showModal(); return () => d?.close() }, [])
  return <dialog ref={at} aria-label={title} onCancel={(e) => { e.preventDefault(); close() }} onKeyDown={(e) => e.stopPropagation()} onCopy={(e) => e.stopPropagation()} onPaste={(e) => e.stopPropagation()} onCut={(e) => e.stopPropagation()} className={`m-auto max-h-[92dvh] w-[calc(100vw-1.5rem)] overflow-auto rounded-lg border border-line bg-card p-0 text-ink shadow-xl backdrop:bg-black/40 ${wide ? "max-w-5xl" : "max-w-xl"}`}>
    <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-line bg-card px-4 py-3"><div><h2 className="font-semibold">{title}</h2>{about && <p className="mt-0.5 text-xs text-soft">{about}</p>}</div><button className="p-1 text-soft hover:text-ink" aria-label="Close" onClick={close}><X className="size-4" /></button></header>
    <div className="space-y-4 p-4">{children}</div>
  </dialog>
}
export const Foot = ({ children }: { children: ReactNode }) => <div className="sticky bottom-0 z-10 -mx-4 -mb-4 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-card px-4 py-3">{children}</div>
/** Does something at the server, once at a time, and says what went wrong. */
export function useWork() {
  const [busy, set] = useState(false), [fault, fail] = useState("")
  return { busy, words: fault ? <Note tone="bad">{fault}</Note> : null, clear: () => fail(""), go: async (what: () => Promise<unknown>) => { set(true); fail(""); try { await what() } catch (e) { fail((e as Error).message) } set(false) } }
}
export function Ask({ title, children, yes, close, go }: { title: string; children: ReactNode; yes: string; close(): void; go(): unknown }) {
  const work = useWork()
  return <Dialog title={title} close={close}><div>{children}</div>{work.words}<Foot><button className="btn" onClick={close}>Cancel</button><button className="btn border-bad text-bad" disabled={work.busy} onClick={() => work.go(async () => { await go(); close() })}>{yes}</button></Foot></Dialog>
}
/** One name, for a list or a version. */
export function AskName({ title, about, value = "", yes = "Save", close, go }: { title: string; about?: ReactNode; value?: string; yes?: string; close(): void; go(name: string): unknown }) {
  const work = useWork(), [name, set] = useState(value)
  return <Dialog title={title} about={about} close={close}><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void work.go(async () => { await go(name.trim()); close() }) }}><label className="grid gap-1">Name<input autoFocus required maxLength={120} pattern=".*\S.*" className="box" value={name} onChange={(e) => set(e.target.value)} onFocus={(e) => e.target.select()} /></label>{work.words}<Foot><button type="button" className="btn" onClick={close}>Cancel</button><button className="btn btn-main" disabled={work.busy}>{yes}</button></Foot></form></Dialog>
}
