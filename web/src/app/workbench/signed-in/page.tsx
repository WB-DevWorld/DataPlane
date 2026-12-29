"use client"
import { useEffect } from "react"

/** The small window in which somebody signed in again while working on a list. It tells the other one, and closes. */
export default function SignedIn() {
  useEffect(() => { try { localStorage.setItem("signed-in-again", String(Date.now())) } catch { /* then the other window saves with the next change */ } window.close() }, [])
  return <p role="status" className="py-20 text-center">You are signed in again. You can close this window and go on working.</p>
}
