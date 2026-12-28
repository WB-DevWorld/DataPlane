import { describe, expect, it } from "vitest"
import { xmlFeed } from "../../src/intake/kinds/xml-feed.js"
import { fetchAll, pretend, troubleOf } from "./pretend.js"

const SET = { address: "https://feed.example/list.xml", element: "item" }
const get = (xml: string | Uint8Array, settings = {}, record = "products") => fetchAll(xmlFeed, pretend({ ...SET, ...settings }, {}, () => new Response(xml as BodyInit)).work, record)

describe("other web address in XML", () => {
  it("finds the repeated element, its parts, attributes and named columns", async () => {
    const xml = `<?xml version="1.0"?><rss xmlns:g="http://x.example"><channel><title>Shop</title><item code="007"><g:title>Lamp &amp; rope &#38;lt; &#x20AC;</g:title><g:price>12.50</g:price><owner>Ama Mensah</owner></item><item code="008"><g:title><![CDATA[Pan <big> &amp; round]]></g:title><g:price>1e3</g:price></item></channel></rss>`
    const { rows, batches, error } = await get(xml, { columns: "number = @code\nname = g:title\nprice = g:price" })
    expect(error).toBeUndefined()
    expect(rows.products).toEqual([expect.objectContaining({ number: "007", name: "Lamp & rope &lt; €", price: 12.5 }), expect.objectContaining({ number: "008", name: "Pan <big> &amp; round", price: 1000 })])
    expect(JSON.stringify(batches)).not.toContain("Ama")
  })
  it("reads a list of one, sends the key, and knows usual names and old letters", async () => {
    const p = pretend({ ...SET, header: "X-Api-Key" }, { key: "k1" }, ({ headers }) => (headers["X-Api-Key"] === "k1" ? new Response(Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><a><item><product_id>5</product_id><title>Café</title></item></a>', "latin1")) : 401))
    expect((await fetchAll(xmlFeed, p.work, "products")).rows.products).toEqual([expect.objectContaining({ number: "5", name: "Café" })])
    expect(await xmlFeed.test(p.work)).toMatch(/Found 1 rows.*Products/)
  })
  it("is not blown up by names that stand for ever more text, and reads no file", async () => {
    const bomb = `<?xml version="1.0"?><!DOCTYPE a [<!ENTITY l0 "lol">${Array.from({ length: 12 }, (_, i) => `<!ENTITY l${i + 1} "${`&l${i};`.repeat(10)}">`).join("")}]><a><item><id>1</id><name>&l12;</name></item></a>`, began = Date.now()
    const { rows, error } = await get(bomb)
    expect(Date.now() - began).toBeLessThan(2000)
    // Either refused or left as it is written, never made longer.
    if (!error) expect(rows.products![0]!.name).toBe("&l12;")
    const file = await get(`<!DOCTYPE a [<!ENTITY f SYSTEM "file:///etc/passwd">]><a><item><id>1</id><name>&f;</name></item></a>`)
    expect(JSON.stringify(file.rows)).not.toContain("root:"); expect(file.error === undefined || (file.error as Error).message.includes("don't accept")).toBe(true)
  })
  it("takes an empty list, and explains what is wrong", async () => {
    for (const empty of ["", "<items/>", "<?xml version='1.0'?><items></items>"]) expect(await get(empty)).toMatchObject({ batches: [], error: undefined })
    const wrong = async (xml: string, settings = {}) => ((await get(xml, settings)).error as Error).message
    expect(await wrong("<!DOCTYPE html><html><body/></html>")).toMatch(/web page/)
    expect(await wrong("<a><item><secret>S3CRET</item></a>")).toMatch(/mistake/); expect(await wrong("<a><item><secret>S3CRET</item></a>")).not.toMatch(/S3CRET/)
    expect(await wrong("<a><product><id>1</id></product></a>")).toMatch(/no element named item. It has: a, product, id/)
    expect(await wrong("<a><item><x>1</x></item></a>")).toMatch(/needs a column for: number/)
    expect(await wrong("[1]")).toMatch(/something else than XML/)
    expect(await troubleOf(xmlFeed.test(pretend(SET, {}, () => 401).work))).toMatch(/refuses our key/)
  })
})
