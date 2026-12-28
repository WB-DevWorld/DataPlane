import { existsSync, readdirSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

// The dashboard's own code, read as text: what must not stand there.
const WEB = fileURLToPath(new URL("../../../web/", import.meta.url)), all = (at: string): string[] => readdirSync(at, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => `${f.parentPath}/${f.name}`)
const code = all(`${WEB}src`).filter((f) => /\.tsx?$/.test(f)).map((f) => [f.slice(WEB.length), readFileSync(f, "utf8")] as const)
describe("the dashboard", () => {
  it("puts no text in as HTML, and links to an address from the data only when it is a web address", () => {
    for (const [name, text] of code) { expect(text, name).not.toMatch(/dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|srcDoc/); for (const line of text.split("\n")) if (/(?:href|src)=\{\w+\.(?:picture|url|address)\b/.test(line) && !/href=\{(?:v|a|e)\.address\}/.test(line)) expect(line, name).toContain("/^https?:\\/\\//.test(") }
  })
  it("keeps settings of the server out of what the browser gets", () => {
    for (const [name, text] of code) if (/^["']use client["']/.test(text)) expect(text, name).not.toMatch(/process\.env/)
    for (const [name, text] of code) expect(text, name).not.toMatch(/NEXT_PUBLIC_/)
  })
  it.skipIf(!existsSync(`${WEB}.next/static`))("has no name of a secret in the built files", () => {
    for (const f of all(`${WEB}.next/static`)) expect(/SECRETS_KEY|COOKIE_SECRET|DATABASE_URL|ACCESSLOBBY_PRIVATE_KEY|DB_PASSWORD|BEGIN (RSA |EC )?PRIVATE KEY|FIRST_ADMIN_ID/.test(readFileSync(f, "utf8")), f).toBe(false)
  })
})
