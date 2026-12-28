import { NextRequest } from "next/server"
import { expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { changed, lookOf, pieceDays, stepFor, takes, unused, withLook } from "../src/lib/look"
import { pass, safePath } from "../src/lib/pass"
import { count, money, moved, percent } from "../src/lib/words"

it("never shows an unknown figure as zero", () => { for (const say of [count, money, percent]) { expect(say(null)).toBe("–"); expect(say(0)).not.toBe("–") } })
it("writes amounts and changes", () => { expect(money(-1234.5, "GHS", true)).toBe("−GHS 1,234.50"); expect(moved(0.125)).toBe("+13%"); expect(moved(-0.03)).toBe("−3.0%"); expect(moved(null)).toBeNull(); expect(moved(60)).toBe("+over 1,000%") })
it("keeps the filters from screen to screen, and only the filters", () => expect(withLook("/products?sort=growth", new URLSearchParams("channel=till&last=30&q=lamp&page=3"))).toBe("/products?channel=till&last=30&sort=growth"))
it("takes a filter only to screens that can use it, and names it where it can't", () => {
  const all = new URLSearchParams("channel=till&last=30&supplier=A&status=pending&shop=b&payment=Cash")
  expect(withLook("/orders", all)).toBe("/orders?channel=till&last=30&supplier=A&payment=Cash&status=pending&shop=b"); expect(withLook("/products/5", all)).toBe("/products/5?channel=till&last=30&supplier=A")
  expect(withLook("/compare", all)).toBe("/compare?last=30&supplier=A"); expect(withLook("/search?tab=pages", all)).toBe("/search?last=30&tab=pages"); expect(withLook("/till", all)).not.toContain("channel")
  expect(withLook("/orders?product=5&supplier=", all)).not.toContain("supplier")
  expect(lookOf(all, "/stock").toString()).toBe("channel=till&last=30&supplier=A"); expect(unused(all, "/stock")).toEqual(["payment", "status", "shop"]); expect(unused(all, "/")).toEqual([])
})
it("agrees with the menu about the filters of each screen", () => {
  const screens = [...readFileSync(new URL("../src/parts/shell.tsx", import.meta.url), "utf8").matchAll(/href: "(\/[a-z]*)".*?filters: "(all|dates|products)"/g)]; expect(screens.length).toBeGreaterThan(8)
  for (const [, href, filters] of screens) expect([href, takes(href!).includes("status"), takes(href!).includes("category")]).toEqual([href, filters === "all", filters !== "dates"])
})
it("opens the days of one column, and none outside the chosen dates", () => {
  const march = { from: "2026-03-04", to: "2026-03-30" }
  expect(pieceDays("2026-03-10", "day", march)).toEqual({ from: "2026-03-10", to: "2026-03-10" }); expect(pieceDays("2026-03-09", "week", march)).toEqual({ from: "2026-03-09", to: "2026-03-15" })
  expect(pieceDays("2026-03-02", "week", march)).toEqual({ from: "2026-03-04", to: "2026-03-08" }); expect(pieceDays("2026-03-01", "month", march)).toEqual(march); expect(pieceDays("2024-02-01", "month", { from: "2024-01-01", to: "2024-12-31" })).toEqual({ from: "2024-02-01", to: "2024-02-29" })
})
it("goes back to the first page when a filter changes", () => { expect(changed(new URLSearchParams("page=4&channel=till"), { channel: null, brand: "A & B" })).toBe("brand=A+%26+B"); expect(changed(new URLSearchParams("page=4"), { page: 5 })).toBe("page=5") })
it("cuts long times more coarsely", () => expect([7, 90, 365].map(stepFor)).toEqual(["day", "week", "month"]))
it("hands on no path that climbs out", () => { expect(safePath(["sales", "time"])).toBe("/sales/time"); expect(safePath(["..", "x"])).toBeNull(); expect(safePath(["a/../b"])).toBe("/a%2F..%2Fb") })
it("hands on the signature of a call and its very bytes, and no other header", async () => {
  const bytes = new Uint8Array([0, 255, 13, 10]); let came: { headers: Headers; body: Uint8Array } | null = null
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => { came = { headers: init.headers as Headers, body: new Uint8Array(await new Response(init.body).arrayBuffer()) }; return Response.json({ ok: true }) })
  try { await pass(new NextRequest("http://x.example/api/hooks/1", { method: "POST", body: bytes, headers: { "x-wc-webhook-signature": "s1", "x-signature-256": "s2", "x-forwarded-for": "1.2.3.4" } }), "/hooks/1") } finally { vi.unstubAllGlobals() }
  expect(Object.fromEntries(came!.headers)).toEqual({ "x-wc-webhook-signature": "s1", "x-signature-256": "s2" }); expect(came!.body).toEqual(bytes)
})
