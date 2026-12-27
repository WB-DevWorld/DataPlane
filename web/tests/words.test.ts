import { expect, it } from "vitest"
import { changed, stepFor, withLook } from "../src/lib/look"
import { safePath } from "../src/lib/pass"
import { count, money, moved, percent } from "../src/lib/words"

it("never shows an unknown figure as zero", () => { for (const say of [count, money, percent]) { expect(say(null)).toBe("–"); expect(say(0)).not.toBe("–") } })
it("writes amounts and changes", () => { expect(money(-1234.5, "GHS", true)).toBe("−GHS 1,234.50"); expect(moved(0.125)).toBe("+13%"); expect(moved(-0.03)).toBe("−3.0%"); expect(moved(null)).toBeNull(); expect(moved(60)).toBe("+over 1,000%") })
it("keeps the filters from screen to screen, and only the filters", () => expect(withLook("/products?sort=growth", new URLSearchParams("channel=till&last=30&q=lamp&page=3"))).toBe("/products?channel=till&last=30&sort=growth"))
it("goes back to the first page when a filter changes", () => { expect(changed(new URLSearchParams("page=4&channel=till"), { channel: null, brand: "A & B" })).toBe("brand=A+%26+B"); expect(changed(new URLSearchParams("page=4"), { page: 5 })).toBe("page=5") })
it("cuts long times more coarsely", () => expect([7, 90, 365].map(stepFor)).toEqual(["day", "week", "month"]))
it("hands on no path that climbs out", () => { expect(safePath(["sales", "time"])).toBe("/sales/time"); expect(safePath(["..", "x"])).toBeNull(); expect(safePath(["a/../b"])).toBe("/a%2F..%2Fb") })
