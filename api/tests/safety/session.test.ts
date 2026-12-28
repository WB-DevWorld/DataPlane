import { EncryptJWT } from "jose"
import { createHash } from "node:crypto"
import { expect, it } from "vitest"
import { createAccessLobby, localPath } from "../../src/access/kit/index.mjs"

const cookieSecret = "s".repeat(40), at = "https://lobby.example"
let active = true, asked = 0
const answer = (body: object, status = 200) => new Response(JSON.stringify(body), { status })
const fetcher = async (to: RequestInfo | URL) => { const url = String(to); asked++
  if (url.endsWith("openid-configuration")) return answer({ issuer: at, authorization_endpoint: `${at}/a`, token_endpoint: `${at}/t`, jwks_uri: `${at}/k`, end_session_endpoint: `${at}/e` })
  return answer({ contract: "accesslobby.peer-session.v0.1", active }) }
const kit = (secret = cookieSecret) => createAccessLobby({ issuer: at, api: at, clientId: "data-test", origin: "https://data.example", cookieSecret: secret, cookieName: "data", fetch: fetcher as typeof fetch })
const NAME = "__Host-data-session"
/** A cookie as the kit seals it. */
const sealed = (o: { audience?: string; secret?: string; receipt?: string; exp?: number } = {}) => new EncryptJWT({ person: { id: "11111111-1111-4111-8111-111111111111", name: "x", email: null }, data: null, receipt: o.receipt ?? "r".repeat(43), checkedAt: Date.now(), check: 30, grace: 90 }).setProtectedHeader({ alg: "dir", enc: "A256GCM" }).setIssuer("data-test").setAudience(o.audience ?? "session").setExpirationTime(o.exp ?? Math.floor(Date.now() / 1000) + 600)
  .encrypt(new Uint8Array(createHash("sha256").update(`accesslobby-node-kit:${o.secret ?? cookieSecret}`).digest()))
const request = (cookie: string, init: RequestInit = {}) => new Request("https://data.example/auth/sign-out", { ...init, headers: { cookie: `${NAME}=${cookie}`, ...init.headers } })
const out = (cookie: string) => request(cookie, { method: "POST", headers: { origin: "https://data.example" } })

it("takes only a cookie that this server sealed for a session, and only in its time", async () => {
  const k = kit()
  expect((await k.session(request(await sealed()))).state).toBe("active")
  for (const bad of [await sealed({ secret: "t".repeat(40) }), await sealed({ audience: "flow" }), await sealed({ exp: 1 }), "", "x.y.z", `${(await sealed()).slice(0, -3)}AAA`]) expect((await k.session(request(bad))).state).toBe("signed-out")
})
it("sets cookies that only this host gets, over https, and no script reads", async () => {
  const [c] = (await kit().signIn(new Request("https://data.example/auth/sign-in?returnTo=//other.example"))).headers.getSetCookie()
  expect(c).toMatch(/^__Host-data-flow=.*; Path=\/; HttpOnly; SameSite=Lax; Max-Age=1800; Secure$/)
})
it("sends people back to this application only", () => { for (const x of ["//other.example", "/\\other.example", "https://other.example", "/..//other.example", "/\t/other.example", "javascript:x", "/%0d%0ax: y\r\n", "/./%2e%2e//other.example"]) expect(new URL(localPath(x), "https://data.example").origin, x).toBe("https://data.example") })
it("keeps a signed-out cookie worthless", async () => {
  const k = kit(), c = await sealed({ receipt: "a".repeat(43) })
  await k.session(request(c)); expect((await k.signOut(out(c))).status).toBe(303); expect((await k.session(request(c))).state).toBe("signed-out")
})
