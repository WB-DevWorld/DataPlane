import { Inject, Injectable } from "@nestjs/common"
import { createHash, timingSafeEqual } from "node:crypto"
import { Database } from "../base/database.js"
import { type AccessLobby, createAccessLobby, type SignInError } from "./kit/index.mjs"
import { isRole, type Person, rightsOf, type Role, ROLES } from "./rights.js"

const { env } = process
const NEEDED = ["ORIGIN", "COOKIE_SECRET", "ACCESSLOBBY_ISSUER", "ACCESSLOBBY_API", "ACCESSLOBBY_CLIENT_ID"] as const
export const missing = () => NEEDED.filter((n) => !env[n])

/**
 * For trying the application on one's own computer without AccessLobby: choose any role on the sign-in page.
 * It needs a word nobody sets by accident, and a server in production refuses to start with it.
 */
export const practice = () => env.PRACTICE_SIGN_IN === "on-my-own-computer"
export function checkSettings() {
  if (practice() && (env.NODE_ENV === "production" || !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(env.ORIGIN ?? ""))) throw new Error("PRACTICE_SIGN_IN is only for http://localhost, never for a server")
  if (!practice() && missing().length) throw new Error(`Settings are missing: ${missing().join(", ")}`)
}

const safe = (x: string) => x.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
const page = (title: string, words: string, status: number) => new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${safe(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem}</style><main><h1>${safe(title)}</h1><p>${safe(words)}</p><p><a href="/">Back to the start</a></p></main></html>`,
  { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" } })
const failed = ({ kind, title, detail, status, requestId }: SignInError) => page(title, `${kind === "denied"
  ? "AccessLobby knows you, but you are not approved for this application. Ask your administrator. If you have more than one AccessLobby account, check that you used the right one."
  : detail}${requestId ? ` Request number: ${requestId}` : ""}`, status)

export type Visitor = { state: "in"; person: Person } | { state: "unknown"; id: string; name: string | null } | { state: "out" } | { state: "unavailable" }

@Injectable()
export class Sessions {
  private made?: AccessLobby
  constructor(@Inject(Database) private readonly db: Database) {}
  get kit() {
    return this.made ??= createAccessLobby({
      issuer: env.ACCESSLOBBY_ISSUER!, api: env.ACCESSLOBBY_API!, clientId: env.ACCESSLOBBY_CLIENT_ID!, privateKey: env.ACCESSLOBBY_PRIVATE_KEY || undefined,
      origin: env.ORIGIN!, cookieSecret: env.COOKIE_SECRET!, cookieName: "data", errorPage: failed,
      // `cause` can hold private data, so it stays out of the log.
      onError: ({ kind, code, requestId }) => console.error(JSON.stringify({ event: "sign_in_failed", kind, code, requestId })),
    })
  }

  async visitor(cookie: string | undefined): Promise<Visitor> {
    if (practice()) {
      const role = /(?:^|;\s*)practice=([\w-]+)/.exec(cookie ?? "")?.[1]
      // Saved views belong to a row in app.people, here too.
      if (role && isRole(role)) await this.db.query("insert into app.people (id, name, role) values ($1, $2, $3) on conflict do nothing", [practiceId(role), `Practice: ${ROLES[role].name}`, role])
      return role && isRole(role) ? { state: "in", person: { id: practiceId(role), name: `Practice: ${ROLES[role].name}`, email: null, role, rights: rightsOf(role) } } : { state: "out" }
    }
    const session = await this.kit.session(new Request("http://data.invalid", { headers: { cookie: cookie ?? "" } }))
    if (session.state === "signed-out") return { state: "out" }
    if (session.state !== "active") return { state: "unavailable" }
    if ((await this.db.query("select from app.ended where print = $1", [this.print(cookie)])).length) return { state: "out" }
    return this.known(session.person)
  }

  /** Ends this session for good. The kit itself remembers that only until the server restarts. */
  async end(request: Request): Promise<Response> {
    const cookie = request.headers.get("cookie") ?? undefined, session = await this.kit.session(new Request(request.url, { headers: { cookie: cookie ?? "" } }))
    // A cookie that was never ours is not worth a row. If AccessLobby doesn't answer, we don't learn how long this one lasts.
    if (session.state !== "signed-out") {
      await this.db.query("delete from app.ended where until < now()")
      await this.db.query("insert into app.ended (print, until) values ($1, $2) on conflict do nothing", [this.print(cookie), session.state === "active" ? session.expiresAt : new Date(Date.now() + 30 * 86_400_000)])
    }
    return this.kit.signOut(request)
  }
  /** Of the bytes and not the letters: the same cookie can be written in more than one way. */
  private print(cookie = "") {
    const value = cookie.split(";").map((c) => c.split(/=(.*)/s)).find(([name]) => name!.trim() === this.kit.sessionCookie)?.[1]?.trim() ?? ""
    return createHash("sha256").update(Buffer.concat(value.split(".").map((part) => Buffer.from(part, "base64url")))).digest()
  }

  /** Signing in says who somebody is. Only a row in app.people lets them see anything. */
  async known({ id, name, email }: { id: string; name: string | null; email: string | null }): Promise<Visitor> {
    let [row] = await this.db.query<{ name: string; email: string | null; role: Role; also: string[]; without: string[]; active: boolean }>(
      `update app.people set seen_at = now(), name = coalesce($2, name), email = coalesce($3, email) where id = $1 returning name, email, role, also, without, active`, [id, name, email])
    // The first person in is named on the server, so nobody can become the owner from a web page.
    if (!row && sameId(id, env.FIRST_ADMIN_ID)) [row] = await this.db.query<typeof row & object>(
      `insert into app.people (id, name, email, role, seen_at) values ($1, $2, $3, 'super-admin', now()) returning name, email, role, also, without, active`, [id, name ?? "Administrator", email])
    if (!row?.active || !isRole(row.role)) return { state: "unknown", id, name }
    return { state: "in", person: { id, name: row.name, email: row.email, role: row.role, rights: rightsOf(row.role, row.also, row.without) } }
  }
}
const sameId = (a: string, b = "") => a.length === b.length && timingSafeEqual(Buffer.from(a.toLowerCase()), Buffer.from(b.toLowerCase()))
const practiceId = (role: Role) => `00000000-0000-4000-8000-${String(Object.keys(ROLES).indexOf(role) + 1).padStart(12, "0")}`
