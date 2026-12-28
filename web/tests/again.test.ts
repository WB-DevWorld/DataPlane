import { beforeEach, expect, it, vi } from "vitest"
import { signedOut, signInAgain, wasIn } from "../src/lib/again"

const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } }
beforeEach(() => { vi.stubGlobal("localStorage", store()); vi.stubGlobal("sessionStorage", store()) })

it("comes back to the same screen with its filters", () => { wasIn(); expect(signInAgain("/till?last=all&brand=A B", 1)).toBe("/auth/sign-in?returnTo=%2Ftill%3Flast%3Dall%26brand%3DA%20B") })
it("stays on the start page for whoever was never in or signed out", () => { expect(signInAgain("/", 1)).toBeNull(); wasIn(); signedOut(); expect(signInAgain("/", 1)).toBeNull() })
it("doesn't go round and round when a sign-in fails", () => { wasIn(); expect(signInAgain("/", 1_000)).not.toBeNull(); expect(signInAgain("/", 5_000)).toBeNull(); expect(signInAgain("/", 61_001)).not.toBeNull() })
it("shows the button where the browser keeps nothing", () => { vi.stubGlobal("localStorage", undefined); wasIn(); expect(signInAgain("/", 1)).toBeNull() })
