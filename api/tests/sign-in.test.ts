import { exportJWK, generateKeyPair, SignJWT } from "jose"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Sessions } from "../src/access/session.js"
import { ORIGIN, start, type Started } from "./start.js"

/** A pretend AccessLobby with the same addresses and answers, so that the whole way in is walked: page, code, token, entry, session. */
const ADMIN = "11111111-1111-4111-8111-111111111111", STAFF = "22222222-2222-4222-8222-222222222222"
let s: Started, lobby: Server, admitted = true, sessionActive = true, who = ADMIN, nonce = "", asked: string[] = [], receipts = 0
const jar = new Map<string, string>()

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256"), jwk = { ...await exportJWK(publicKey), kid: "k", alg: "RS256" }
  lobby = createServer(async (q, a) => {
    const at = `http://localhost:${(lobby.address() as AddressInfo).port}`, path = new URL(q.url!, at).pathname, now = Math.floor(Date.now() / 1000)
    const give = (body: object, status = 200) => a.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body))
    const token = (aud: string, more: object) => new SignJWT({ sid: "s", azp: "data-test", ...more }).setProtectedHeader({ alg: "RS256", kid: "k" }).setIssuer(at).setAudience(aud).setSubject(who).setIssuedAt(now).setExpirationTime(now + 600).sign(privateKey)
    asked.push(path)
    if (path === "/.well-known/openid-configuration") return give({ issuer: at, authorization_endpoint: `${at}/authorize`, token_endpoint: `${at}/token`, jwks_uri: `${at}/keys`, end_session_endpoint: `${at}/end` })
    if (path === "/keys") return give({ keys: [jwk] })
    if (path === "/token") return give({ id_token: await token("data-test", { nonce, name: who === ADMIN ? "First Person" : "Second Person", email: "someone@example.com" }), access_token: await token("accesslobby-api", {}) })
    if (path === "/v1/application-entry") return admitted ? give({ contract: "accesslobby.app-entry.v0.1", clientId: "data-test", admitted: true }) : give({ error: "application_entry_denied" }, 403)
    if (path === "/v1/me") return give({ contract: "accesslobby.identity.v0.1", person: { id: who, status: "active" }, peerSession: { contract: "accesslobby.peer-session.v0.1", receipt: String(++receipts).padStart(43, "r"), expiresAt: now + 500, checkAfterSeconds: 1, offlineGraceSeconds: 60 } })
    if (path === "/v1/peer-sessions/status") return give({ contract: "accesslobby.peer-session.v0.1", active: sessionActive })
    give({}, 404)
  })
  await new Promise<void>((r) => lobby.listen(0, r))
  s = await start()
  const at = `http://localhost:${(lobby.address() as AddressInfo).port}`
  delete process.env.PRACTICE_SIGN_IN
  Object.assign(process.env, { COOKIE_SECRET: "x".repeat(40), ACCESSLOBBY_ISSUER: at, ACCESSLOBBY_API: at, ACCESSLOBBY_CLIENT_ID: "data-test", FIRST_ADMIN_ID: ADMIN })
}, 60_000)
afterAll(async () => { await s.stop(); lobby.close() })

const go = async (path: string, init: RequestInit = {}) => {
  const answer = await s.ask(null, path, { ...init, headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), ...init.headers } })
  for (const c of answer.headers.getSetCookie()) { const [, name, value] = /^([^=]+)=([^;]*)/.exec(c)!; if (/Max-Age=0/.test(c)) jar.delete(name!); else jar.set(name!, value!) }
  return answer
}
async function signIn(id: string) {
  jar.clear(); who = id
  const out = await go("/auth/sign-in?returnTo=/products"), to = new URL(out.headers.get("location")!)
  nonce = to.searchParams.get("nonce")!
  expect(to.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/auth/callback`)
  return go(`/auth/callback?code=c&state=${to.searchParams.get("state")}`)
}

describe("signing in through AccessLobby", () => {
  it("without a session gives nothing, and a practice cookie is worth nothing", async () => {
    expect((await go("/me")).status).toBe(401)
    expect((await s.ask("super-admin", "/people")).status).toBe(401)
  })
  it("lets the first administrator in, back to the page they wanted", async () => {
    const back = await signIn(ADMIN)
    expect([back.status, back.headers.get("location")]).toEqual([303, `${ORIGIN}/products`])
    expect((await go("/me")).json).toMatchObject({ id: ADMIN, role: "super-admin", name: "First Person" })
  })
  it("shows nothing to someone AccessLobby knows but nobody gave a role, until they get one", async () => {
    await signIn(STAFF)
    expect((await go("/visitor")).json).toMatchObject({ state: "unknown", id: STAFF })
    expect((await go("/sales")).status).toBeGreaterThanOrEqual(401)
    await s.db.query("insert into app.people (id, name, role) values ($1, 'Second', 'marketing')", [STAFF])
    expect((await go("/me")).json).toMatchObject({ role: "marketing" })
    expect((await go("/sales")).status).toBe(403)
  })
  it("takes the role away at once", async () => {
    await s.db.query("update app.people set active = false where id = $1", [STAFF])
    expect((await go("/me")).status).toBeGreaterThanOrEqual(401)
    expect((await go("/visitor")).json.state).toBe("unknown")
  })
  it("refuses whoever AccessLobby doesn't admit, and a callback that this browser didn't start", async () => {
    admitted = false
    const no = await signIn(ADMIN); admitted = true
    expect(no.status).toBe(403); expect(no.text).toContain("not approved")
    expect((await go("/me")).status).toBe(401)
    expect((await go("/auth/callback?code=c&state=stolen")).status).toBeGreaterThanOrEqual(400)
    expect((await go("/me")).status).toBe(401)
  })
  it("signs out from its own page only, and an old cookie is then worth nothing", async () => {
    await signIn(ADMIN)
    const old = new Map(jar)
    expect((await go("/auth/sign-out", { method: "POST", headers: { origin: "https://other.example" } })).status).toBe(403)
    expect((await go("/me")).status).toBe(200)
    expect((await go("/auth/sign-out", { method: "POST" })).status).toBe(303)
    for (const [k, v] of old) jar.set(k, v)
    expect((await go("/me")).status).toBe(401)
    // A server that has just started, and the same cookie written with other last letters.
    const [name, value] = [...old].find(([k]) => k === s.app.get(Sessions).kit.sessionCookie)!, parts = value.split("."), tag = parts.pop()!, letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_", twin = [...parts, tag.slice(0, -1) + letters[letters.indexOf(tag.at(-1)!) + 1]].join(".")
    for (const c of [`${name}=${value}`, `other=1; ${name}=${twin}`, ` ${name} = ${value} `]) expect((await new Sessions(s.db).visitor(c)).state, c.slice(0, 30)).toBe("out")
    await signIn(ADMIN); expect((await go("/me")).status).toBe(200)
  })
  it("ends here when AccessLobby ends the session", async () => {
    who = STAFF; await s.db.query("update app.people set active = true where id = $1", [STAFF]); await signIn(STAFF)
    expect((await go("/me")).status).toBe(200)
    sessionActive = false
    await new Promise((r) => setTimeout(r, 1200))
    expect((await go("/me")).status).toBe(401)
  })
})
