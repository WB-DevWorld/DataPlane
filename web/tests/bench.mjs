// Walks through the Data Workbench like a person, in a real browser, on a practice installation; what it makes, it also deletes:
//   BASE=http://localhost:3000 node web/tests/bench.mjs     (needs Playwright; see README; SHOTS=/some/folder keeps pictures)
import { createRequire } from "node:module"
import { readFile } from "node:fs/promises"
import assert from "node:assert/strict"
const need = createRequire(import.meta.url), { chromium } = need("playwright"), BASE = process.env.BASE ?? "http://localhost:3000", mine = `Walk ${Date.now()}`
const browser = await chromium.launch(), context = await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 }), page = await context.newPage(), faults = []
await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE })
page.setDefaultTimeout(10_000); page.on("pageerror", (e) => faults.push(e.message))
const see = (text) => page.getByText(text).first().waitFor(), step = (words) => console.log(`✓ ${words}`), shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) }
const button = (name, exact = true) => page.getByRole("button", { name, exact }), dialog = page.getByRole("dialog"), grid = page.getByRole("grid"), saved = async () => { await page.waitForTimeout(150); await page.getByRole("status").getByText("Saved", { exact: true }).waitFor() }
const cell = (row, column) => grid.locator(`[role=row][aria-rowindex="${row + 1}"] [role=gridcell][aria-colindex="${column + 1}"]`)
const column = async (n) => { const out = []; for (const r of await grid.locator(`[role=row] [role=gridcell][aria-colindex="${n + 1}"]`).all()) out.push((await r.innerText()).trim()); return out }
const names = () => column(1), undo = () => page.getByRole("button", { name: /^Undo/ }).first().click()

await page.goto(`${BASE}/auth/sign-in?as=owner`); await page.getByRole("heading", { name: "Overview" }).waitFor()
await page.getByRole("link", { name: "Data Workbench" }).click(); await see("Data only comes in here and never goes back"); await shot("home"); step("the workspace is in the menu and says that nothing goes back")

await button("Bring data in").click(); await page.getByRole("tab", { name: "From a file" }).click()
const csv = ["Code,Product name,Type,Price", "0012,Cordless drill 18V,,350", "0100,Hand saw 20in,,40", "0013,Corded drill 750W,,220", "0012,Cordless drill 18V,,350", "0101,Angle grinder 115mm,,180", "0013,Corded Drill 750W ,,225", "0014,Cordless drill 12V,,300", "0102,\"Saw blade, 7in\",,25"].join("\n")
await dialog.locator("input[type=file]").setInputFiles({ name: "tools.csv", mimeType: "text/csv", buffer: Buffer.from(csv) })
await see("holds the names of the columns"); await dialog.getByLabel("Name of the new list").fill(mine); await shot("file"); await button("Bring in 8 rows").click(); await page.waitForURL(/workbench\/\d+/)
await cell(1, 1).waitFor(); assert.deepEqual(await names(), ["0012", "0100", "0013", "0012", "0101", "0013", "0014", "0102"]); step("a file comes in, and codes keep their zeros")

await cell(2, 4).dblclick(); await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.type("45"); await page.keyboard.press("Enter"); assert.equal(await cell(2, 4).innerText(), "45")
await page.keyboard.type("99"); await page.keyboard.press("Tab"); assert.equal(await cell(3, 4).innerText(), "99"); await undo(); assert.equal(await cell(3, 4).innerText(), "220"); await saved(); step("cells are typed over, undone and saved by themselves")
await page.reload(); await cell(1, 1).waitFor(); assert.equal(await cell(2, 4).innerText(), "45"); step("the work is still there after loading the page again")

await cell(1, 2).click(); await page.keyboard.press("Shift+ArrowDown"); await page.keyboard.press("ControlOrMeta+c"); await see("2 cells copied"); await cell(8, 2).click(); await page.keyboard.press("ControlOrMeta+v"); await see("2 rows pasted")
assert.equal(await cell(9, 2).innerText(), "Hand saw 20in"); await undo(); await undo(); assert.equal((await names()).length, 8); assert.equal(await cell(8, 2).innerText(), "Saw blade, 7in"); step("copy and paste, also past the last row")

const handle = (n) => grid.locator(`[role=row][aria-rowindex="${n + 1}"] [title="Pull to move"]`), pull = async (from, to, dy = 0, dx = 0) => { const a = await from.boundingBox(), b = await to.boundingBox(); await page.mouse.move(a.x + a.width / 3, a.y + a.height / 2); await page.mouse.down(); await page.mouse.move(b.x + dx, b.y + dy, { steps: 8 }); await page.mouse.up() }
await pull(handle(5), handle(1), 1, 5); assert.deepEqual((await names()).slice(0, 3), ["0101", "0012", "0100"]); await undo()
const head = (name) => page.getByRole("columnheader", { name: new RegExp(`^${name}`) }); await pull(head("Price"), head("Code"), 10, 10); assert.equal(await cell(1, 1).innerText(), "350"); await undo(); assert.equal(await cell(1, 1).innerText(), "0012"); step("rows and columns are pulled to another place")

await button("Sort").click(); await dialog.getByLabel("Column").selectOption({ label: "Price" }); await dialog.getByLabel("Order").selectOption("down"); await dialog.getByRole("button", { name: "Sort", exact: true }).click(); assert.equal(await cell(1, 4).innerText(), "350"); assert.equal(await cell(8, 4).innerText(), "25"); await undo(); step("sorting, and back")
await page.getByLabel("Search this list").fill("drill"); await see("5 of 8 rows shown"); await page.getByLabel("Search this list").fill(""); await button("Filter").click(); await page.getByLabel("Value").fill("saw"); await see("2 of 8 rows shown"); await button("Show all rows").click(); await see(/^8 rows/); step("search and filter")

await button("Duplicates").click(); await dialog.getByRole("button", { name: "Find", exact: true }).click(); await see("1 group of rows that match"); assert.equal(await dialog.getByRole("checkbox", { name: "Keep this row", checked: false }).count(), 1)
await dialog.getByRole("button", { name: "Only the code" }).click(); await dialog.getByRole("button", { name: "Find", exact: true }).click(); await see("2 groups of rows that match"); await see("Differ where coloured"); assert.equal(await dialog.getByRole("checkbox", { name: "Keep this row", checked: false }).count(), 1); await shot("duplicates"); step("only rows that are exactly the same are marked, similar ones are shown")
await dialog.getByRole("button", { name: "Delete 1 row" }).click(); await page.getByRole("button", { name: "Delete", exact: true }).last().click(); await see("1 row deleted"); assert.equal((await names()).length, 7)


await button("Group").click(); for (const w of [/^drill \d/, /^cordless drill \d/, /^corded drill \d/, /^saw \d/]) await dialog.getByRole("button", { name: w }).click(); await shot("group"); await dialog.getByRole("button", { name: "Put into groups" }).click(); await see("6 rows put into groups")
const headings = async () => (await grid.locator("button[aria-expanded][role=gridcell]").allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim())
assert.deepEqual(await headings(), ["Cordless drills 2", "Corded drills 2", "Saws 2", "No Group 1"]); await shot("grouped"); step("similar products stand together under headings")
await undo(); assert.equal((await headings()).length, 0); await page.getByRole("button", { name: /^Do again/ }).click(); assert.equal((await headings()).length, 4); step("grouping is one step, back and forth")

const group = (name) => grid.locator("[role=row]").filter({ has: page.getByRole("gridcell", { name: new RegExp(`^${name}`), expanded: true }) }).getByTitle("Pull to move the group")
await pull(group("Saws"), cell(2, 1), 4); assert.deepEqual(await headings(), ["Saws 2", "Cordless drills 2", "Corded drills 2", "No Group 1"]); await undo()
await pull(handle(11), cell(9, 1), 4); assert.deepEqual(await headings(), ["Cordless drills 2", "Corded drills 2", "Saws 3"]); await undo(); step("whole groups are pulled, and a row joins the group it is put into")
await grid.getByLabel("Choose the group Cordless drills").check(); await see("2 chosen"); await button("Move to a list").click(); await dialog.getByLabel("Name of the new list").fill(`${mine} drills`); await shot("move"); await dialog.getByRole("button", { name: /^Move/ }).last().click(); await see("2 rows moved to"); await saved()
assert.equal((await headings())[0], "Corded drills 2"); await page.getByRole("navigation", { name: "Lists" }).getByRole("link", { name: `${mine} drills` }).click(); await cell(1, 3).waitFor(); assert.match(await grid.innerText(), /Cordless drill 18V/); step("chosen rows move to a list of their own")
await page.goBack(); await see("5 rows, 5 columns")

await button("Versions").click(); await dialog.getByRole("textbox").first().fill("Before the clean up"); await dialog.getByRole("button", { name: "Keep this version" }).click(); await dialog.getByText("Before the clean up").waitFor(); await shot("versions"); await dialog.getByRole("button", { name: "Close" }).click()
await grid.getByLabel("Choose all rows that are shown").check(); await button("Delete").click(); await see("This is every row of the list"); await dialog.getByRole("button", { name: "Delete 5 rows" }).click(); await see("There are no rows yet"); await saved()
await button("Versions").click(); await dialog.getByRole("listitem").filter({ hasText: "Before the clean up" }).getByRole("button", { name: "Go back to this" }).click(); await shot("restore"); await button("Go back").click(); await see("5 rows, 5 columns"); step("an earlier version comes back, and deleting everything is asked first")

await button("Export").click(); await shot("export"); const [csvOut] = await Promise.all([page.waitForEvent("download"), (async () => { await dialog.getByLabel("CSV (.csv)").check(); await dialog.getByRole("button", { name: "Download" }).click() })()])
const got = await readFile(await csvOut.path(), "utf8"); assert.match(csvOut.suggestedFilename(), /\.csv$/); assert.match(got, /0013/); console.log(got); step("the export holds the list as it stands")

await page.goto(`${BASE}/workbench`); await see(mine); await shot("home-full")
for (const n of [`${mine} drills`, mine]) { await page.getByRole("row").filter({ has: page.getByRole("link", { name: n, exact: true }) }).getByRole("button", { name: "Delete" }).click(); await button("Delete the list").click(); await page.getByRole("link", { name: n, exact: true }).waitFor({ state: "detached" }) }
for (const n of [`${mine} drills`, mine]) { await page.getByRole("listitem").filter({ hasText: `${n} ` }).first().getByRole("button", { name: "Delete for good" }).click(); await dialog.getByRole("button", { name: "Delete for good" }).click(); await dialog.waitFor({ state: "detached" }) } step("lists are deleted, and for good only when asked twice")
assert.deepEqual(faults, []); await browser.close(); console.log("The whole walk went well.")
