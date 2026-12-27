import { Controller, Get, Inject, Param, Post, Query, Req, Res } from "@nestjs/common"
import type { Request as Asked, Response as Answer } from "express"
import { Database } from "../base/database.js"
import { refuse } from "../base/refuse.js"
import { AnyPerson, Everybody, Me } from "./guard.js"
import { channelsOf, isRole, type Person, ROLES } from "./rights.js"
import { practice, Sessions } from "./session.js"

const webRequest = (r: Asked) => new Request(new URL(r.originalUrl, process.env.ORIGIN), { method: r.method, headers: Object.entries(r.headers).flatMap(([k, v]) => v === undefined ? [] : [[k, String(v)] as [string, string]]) })
async function pass(from: Response, to: Answer) {
  to.status(from.status)
  from.headers.forEach((value, name) => { if (name !== "set-cookie") to.setHeader(name, value) })
  for (const cookie of from.headers.getSetCookie()) to.append("set-cookie", cookie)
  to.end(Buffer.from(await from.arrayBuffer()))
}

@Controller()
export class SignInController {
  constructor(@Inject(Sessions) private readonly sessions: Sessions, @Inject(Database) private readonly db: Database) {}

  @Everybody() @Get("healthz")
  async health() { await this.db.query("select 1"); return { ok: true, release: process.env.RELEASE ?? "unknown" } }

  @Everybody() @Get("auth/:step")
  async get(@Param("step") step: string, @Query("as") as: string | undefined, @Req() request: Asked, @Res() answer: Answer) {
    if (practice()) {
      if (step === "sign-in" && as && isRole(as)) return answer.cookie("practice", as, { httpOnly: true, sameSite: "lax", path: "/" }).redirect("/")
      refuse("Not found", 404)
    }
    if (step === "sign-in") return pass(await this.sessions.kit.signIn(webRequest(request)), answer)
    if (step === "callback") return pass(await this.sessions.kit.callback(webRequest(request)), answer)
    refuse("Not found", 404)
  }
  @Everybody() @Post("auth/sign-out")
  async out(@Req() request: Asked, @Res() answer: Answer) {
    if (request.headers.origin !== process.env.ORIGIN) refuse("Open this from the application itself.", 403)
    if (practice()) return answer.clearCookie("practice", { path: "/" }).redirect(303, "/")
    return pass(await this.sessions.kit.signOut(webRequest(request)), answer)
  }

  /** For the start page: is somebody signed in, and if not, why not? */
  @Everybody() @Get("visitor")
  async visitor(@Req() request: Asked) {
    const v = await this.sessions.visitor(request.headers.cookie)
    return { state: v.state, ...(v.state === "unknown" ? { id: v.id, name: v.name } : {}), practice: practice() ? Object.entries(ROLES).map(([id, { name }]) => ({ id, name })) : null }
  }
  @AnyPerson() @Get("me")
  me(@Me() person: Person) { return { id: person.id, name: person.name, email: person.email, role: person.role, roleName: ROLES[person.role].name, rights: [...person.rights], channels: channelsOf(person) } }
}
