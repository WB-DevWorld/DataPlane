import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { Role } from "../src/access/rights.js"
import { start, type Started } from "./start.js"

// A made-up shop in which each piece of advice is due once. The numbers below are counted by hand from these lists.
let s: Started
const MARCH = "from=2026-03-01&to=2026-03-31&compare=before", NEW = ["category", "offline", "both", "thin", "tied", "buying"]
beforeAll(async () => {
  s = await start(); process.env.OWN_NAMES = "Zed Shop, other name"
  const { json: { id } } = await s.send("super-admin", "/sources", { kind: "files", name: "Advice shop", shop: "advice" }), put = async (name: string, content: string, record: string, reading: object = {}) => { const { run, look } = await s.upload(id, name, content, record, reading); if (run?.state !== "done") throw new Error(`${name}: ${JSON.stringify(run ?? look?.json)}`) }
  await put("products.csv", `number,sku,name,state,categories,brand,price,address
1,K,Kettle,publish,Kitchen,Bright,100,https://zed.example/product/kettle/
2,R,Rope,publish,"Tools & more",T-Rope,10,https://zed.example/product/rope/
3,P,Pan,publish,Kitchen,,20,https://zed.example/product/pan/
4,D,Drill,publish,"Tools & more",Bright Star,60,https://zed.example/product/drill/
5,F,Fan,publish,,X,30,https://zed.example/product/fan/
`, "products")
  await put("stock.csv", "number,quantity,state\n1,20,instock\n2,500,instock\n3,40,instock\n4,10,instock\n5,3,instock\n", "stock", { first_day: "2026-03-31" })
  await put("costs.csv", "number,cost,supplier,since\n1,95,Maker,2026-01-01\n2,2,Maker,2026-01-01\n4,40,Maker,2026-01-01\n", "costs")
  await put("orders.csv", "number,placed_at,status,channel,total\n1,2026-02-10,completed,pos,600\n2,2026-03-10,completed,pos,1400\n3,2026-03-11,completed,online,80\n", "orders")
  await put("lines.csv", "order,line,product,name,quantity,total\n1,1,2,Rope,60,600\n2,1,1,Kettle,10,1000\n2,2,2,Rope,30,300\n2,3,3,Pan,5,100\n3,1,3,Pan,4,80\n", "order_lines")
  await put("google.csv", "date,page,clicks,impressions,position\n2026-03-03,https://zed.example/product/kettle/,50,300,4\n", "search_pages", { property: "zed.example", span: "day" })
  await put("words.csv", `date,query,clicks,impressions,position
2026-03-03,kettle price,9,500,8
2026-03-03,how much is a pan,8,400,3
2026-03-03,how to tie a rope,7,900,10
2026-03-03,zed shop price,6,300,9
2026-03-03,bright star drill,5,200,2
2026-03-03,t rope near me,4,150,2
2026-03-03,brighton kettle,3,120,2
2026-03-03,x pricelist,2,110,2
`, "search_words", { property: "zed.example", span: "day" })
}, 60_000)
afterAll(() => { delete process.env.OWN_NAMES; return s?.stop() })
type Finding = { kind: string; what: string; evidence: string; limits: string; sure: string; about: { name: string; address: string }[] }
const findings = async (role: Role, more = "") => { const a = await s.ask(role, `/findings?${MARCH}${more}`); expect(a.status, a.text.slice(0, 300)).toBe(200); return new Map((a.json.data as Finding[]).map((f) => [f.kind, f])) }

describe("advice", () => {
  it("names categories that fall, with what was sold", async () => {
    const f = (await findings("management")).get("category")!
    expect(f.evidence).toBe("Tools & more: GHS 300 after 600, 30 units after 60"); expect(f.about).toEqual([{ name: "Tools & more", address: "/products?category=Tools%20%26%20more" }])
    expect((await findings("management", "&category=Kitchen")).has("category")).toBe(false)
  })
  it("finds what the shop sells and the website doesn't, and says whose dates may differ", async () => {
    const f = (await findings("management")).get("offline")!
    expect(f.about.map((a) => a.name)).toEqual(["Rope"]); expect(f.evidence).toContain("30 units in the shop, none online, 0 clicks"); expect(f.limits).toContain("other dates")
  })
  it("tells thin margins, and how many products can't be judged", async () => {
    const f = (await findings("management")).get("thin")!
    expect(f.evidence).toBe("Kettle: GHS 1,000 sold, 5.0% left after the cost price"); expect(f.limits).toContain("1 of 3 sold products have no known cost price")
  })
  it("adds up the money in stock that did not sell", async () => {
    const f = (await findings("management")).get("tied")!
    expect(f.what).toContain("GHS 400 lie in stock"); expect(f.about.map((a) => a.name)).toEqual(["Drill"]); expect(f.limits).toContain("1 more products did not sell")
    expect((await findings("management", "&channel=online")).get("tied")!.limits).toContain("other channel")
  })
  it("proposes what both channels want", async () => expect((await findings("management")).get("both")).toMatchObject({ evidence: "Pan: 5 units in the shop, 4 online", sure: "low" }))
  it("finds searches of buyers in the middle, without those for our own name", async () => {
    const f = (await findings("marketing")).get("buying")!
    expect(f.evidence).toBe('"kettle price": place 8.0, shown 500 times'); expect(f.limits).toContain("a rule, not a measurement")
    expect((await findings("marketing", "&brand=Bright")).has("buying")).toBe(false)
  })
  it.each<[Role, string[]]>([
    ["super-admin", NEW], ["owner", NEW], ["management", NEW],
    ["sales-analyst", ["category", "offline", "both", "buying"]], ["stock-manager", ["category", "offline", "both", "tied", "buying"]],
    // One channel only: nothing that compares the two. Online sold nothing in February, so nothing fell.
    ["store-manager", ["category", "buying"]], ["online-manager", ["buying"]],
    ["marketing", ["buying"]], ["viewer", ["buying"]], ["data-admin", ["buying"]],
  ])("%s gets only what rests on figures they may see", async (role, kinds) => expect([...(await findings(role)).keys()].filter((k) => NEW.includes(k)).sort()).toEqual([...kinds].sort()))
  it("compares no channels when one was chosen, and tells units without money", async () => {
    for (const c of ["till", "online"]) { const f = await findings("management", `&channel=${c}`); expect(f.has("offline")).toBe(false); expect(f.has("both")).toBe(false) }
    expect((await findings("stock-manager")).get("category")!.evidence).toBe("Tools & more: 30 units after 60")
  })
})

describe("what people type", () => {
  const words = async (more = "", role: Role = "marketing") => { const a = await s.ask(role, `/tables/search-words?${MARCH}${more}`); expect(a.status, a.text.slice(0, 300)).toBe(200); return a.json.data as { whole: number; rows: { word: string; intent: string; brand: string | null }[] } }
  it("is sorted by its words, whole words only, the longest brand first", async () => {
    expect((await words()).rows.map((r) => [r.word, r.intent, r.brand])).toEqual([
      ["kettle price", "buy", null], ["how much is a pan", "buy", null], ["how to tie a rope", "learn", null], ["zed shop price", "name", null],
      ["bright star drill", "other", "Bright Star"], ["t rope near me", "find", "T-Rope"], ["brighton kettle", "other", null], ["x pricelist", "other", null]])
    expect(Object.keys((await words()).rows[0]!).sort()).toEqual(["brand", "clicks", "extra", "impressions", "intent", "position", "product", "rate", "word"])
  })
  it("filters before it counts and cuts into pages", async () => {
    expect(await words("&intent=buy&size=1&page=2")).toMatchObject({ whole: 2, rows: [{ word: "how much is a pan" }] })
    expect((await words("&intent=buy&sort=position")).rows[0]!.word).toBe("how much is a pan")
    expect((await words("&branded=yes")).whole).toBe(2); expect((await words("&branded=no")).whole).toBe(6); expect((await words("&branded=no&intent=other&q=price")).whole).toBe(1)
    expect((await s.ask("marketing", `/tables/search-words?${MARCH}&intent=x`)).status).toBe(400)
  })
  it("brings the same columns and filters into the download", async () => {
    const { text } = await s.ask("marketing", `/download/search-words?${MARCH}&branded=yes&as=csv`), [head, ...rows] = text.trim().split("\r\n")
    expect(head).toContain("intent"); expect(head).toContain("brand"); expect(rows).toHaveLength(2)
  })
  it("adds up by intent and by brand, and says it is a rule", async () => {
    const d = (await s.ask("marketing", `/search/words?${MARCH}`)).json.data
    expect(d.intents).toEqual([{ intent: "buy", words: 2, clicks: 17, impressions: 900 }, { intent: "other", words: 3, clicks: 10, impressions: 430 }, { intent: "learn", words: 1, clicks: 7, impressions: 900 }, { intent: "name", words: 1, clicks: 6, impressions: 300 }, { intent: "find", words: 1, clicks: 4, impressions: 150 }])
    expect(d.brands).toEqual([{ branded: false, words: 6, clicks: 35, impressions: 2330 }, { branded: true, words: 2, clicks: 9, impressions: 350 }]); expect(d.rule).toContain("not a measurement")
  })
  it("is for everyone who may see searches, and for nobody else", async () => {
    for (const role of ["super-admin", "management", "online-manager", "marketing", "data-admin"] as const) { expect((await words("", role)).whole, role).toBe(8); expect((await s.ask(role, `/search/words?${MARCH}`)).status, role).toBe(200) }
    expect((await s.ask(null, `/search/words?${MARCH}`)).status).toBe(401)
  })
})
