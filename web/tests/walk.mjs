// Walks through the application like a person, in a real browser, on an EMPTY practice installation:
//   BASE=http://localhost:3000 node web/tests/walk.mjs     (needs Playwright; see README)
import { createRequire } from "node:module"
import assert from "node:assert/strict"
const { chromium } = createRequire(import.meta.url)("playwright"), BASE = process.env.BASE ?? "http://localhost:3000"
const browser = await chromium.launch(), context = await browser.newContext({ viewport: { width: 1300, height: 900 } }), page = await context.newPage(), faults = []
page.setDefaultTimeout(10_000); page.on("pageerror", (e) => faults.push(e.message))
const as = async (role) => { await context.clearCookies(); await page.goto(`${BASE}/auth/sign-in?as=${role}`); await page.getByRole("heading", { name: "Overview" }).waitFor() }, see = (text) => page.getByText(text).first().waitFor(), step = (words) => console.log(`✓ ${words}`)
const file = (name, text) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text) })

await page.goto(BASE); await see("choose who you want to be"); step("nobody gets in without signing in")
await as("super-admin"); await page.goto(`${BASE}/sources`); await page.getByRole("button", { name: "Add a source" }).click()
await page.getByRole("button", { name: /Uploaded files/ }).click(); await page.getByLabel("Name for this source").fill("Walk"); await page.getByLabel(/Short name of the shop/).fill("walk"); await page.getByRole("button", { name: "Save", exact: true }).click(); await see("Choose a file"); step("a source is added")
async function put(f, record, then) { await page.locator("input[type=file]").setInputFiles(f); await see("1. What does it hold?"); if (record) { await page.getByLabel("What the file holds").selectOption(record); await page.waitForTimeout(400) } await then?.(); await page.getByRole("button", { name: "Check the file" }).click(); await see(/rows are fine/); await page.getByRole("button", { name: /^Store/ }).click(); await see(`${f.name} is on its way`); await page.getByRole("row").filter({ hasText: f.name }).getByText(/Done|Some rows refused/).first().waitFor({ timeout: 20_000 }) }
await put(file("products.csv", "product_id,name,categories,price\n1,Lamp,Lights,50\n2,Rope,Tools,10\n"), "products")
await put(file("orders.csv", "order_id,date,status,source,total\n10,03/12/2026,completed,pos,70\n11,04/12/2026,completed,online,20\n12,oops,completed,pos,5\n"), "orders", () => page.getByLabel("Dates like").selectOption("day first"))
await put(file("lines.csv", "order_id,line_number,product_id,product_name,qty,line_total\n10,1,1,Lamp,1,50\n10,2,2,Rope,2,20\n11,1,2,Rope,2,20\n"), "order_lines"); step("files are checked, stored and seen in the history")
await page.getByRole("row").filter({ hasText: "orders.csv" }).getByRole("button", { name: "1" }).click(); await see(/placed_at is no date/); step("a refused row says why")
await as("owner"); await see("GHS 90"); await page.getByRole("button", { name: "Physical store" }).click(); await page.waitForURL(/channel=till/); await see("GHS 70")
await page.getByRole("link", { name: "Products", exact: true }).first().click(); await page.waitForURL(/products\?.*channel=till/); await see("Lamp"); step("the channel stays when the screen changes")
await page.getByPlaceholder("Name, SKU or number").fill("rope"); await see("1 row"); await page.getByRole("link", { name: "Rope" }).click(); await page.getByRole("heading", { name: "Rope" }).waitFor(); await page.goBack(); await see("1 row"); step("search, a product's page and the back button")
const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "CSV" }).click()]); assert.match(download.suggestedFilename(), /^products-till-.*\.csv$/); step("a download carries the filters")
await page.getByRole("button", { name: "Save this view" }).click(); await page.getByLabel("Name of the view").fill("Till ropes"); await page.getByRole("button", { name: "Save", exact: true }).click(); await page.getByRole("link", { name: "Till ropes" }).waitFor()
await page.getByRole("button", { name: "Reset" }).click(); await see("2 rows"); await page.getByRole("link", { name: "Till ropes" }).click(); await see("1 row"); step("a saved view comes back, and reset takes all filters away")
await page.goto(`${BASE}/people`); await page.getByRole("button", { name: "Add a person" }).click(); await page.getByLabel("Their number").fill("11111111-1111-4111-8111-111111111111"); await page.getByLabel("Name", { exact: true }).fill("Walker"); await page.locator("form").getByRole("combobox").selectOption("marketing"); await page.getByRole("button", { name: "Save", exact: true }).click(); await page.getByRole("cell", { name: "Walker" }).waitFor(); step("a person gets a role")
await as("marketing"); assert.equal(await page.getByText(/GHS|Net sales|Orders/).count(), 0); assert.equal(await page.getByRole("link", { name: /Orders|Physical store|Data sources|People/ }).count(), 0)
await page.goto(`${BASE}/orders`); await see("Your role doesn't include this screen"); assert.equal((await context.request.get(`${BASE}/api/sales`)).status(), 403); step("marketing sees no sales, neither on screen nor by asking the server")
await page.getByRole("button", { name: "Sign out" }).click(); await see("choose who you want to be"); step("signing out")
assert.deepEqual(faults, []); await browser.close(); console.log("The whole walk went well.")
