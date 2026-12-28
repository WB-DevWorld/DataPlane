import { applyDecorators, type CanActivate, createParamDecorator, type ExecutionContext, Inject, Injectable, SetMetadata } from "@nestjs/common"
import { Reflector } from "@nestjs/core"
import type { Request } from "express"
import { refuse } from "../base/refuse.js"
import type { Person, Right } from "./rights.js"
import { Sessions } from "./session.js"

const NEEDS = "needs"
/** Who may call this address: a person with every one of these rights. An address that says nothing answers nobody. */
export const Needs = (...rights: Right[]) => applyDecorators(SetMetadata(NEEDS, rights))
/** For every person with a role, whatever it is. */
export const AnyPerson = () => SetMetadata(NEEDS, [])
/** For everybody, signed in or not: only sign-in itself, the health check, and calls of other systems, which are signed instead. */
export const Everybody = () => SetMetadata(NEEDS, "everybody")
export const Me = createParamDecorator((_: unknown, context: ExecutionContext) => context.switchToHttp().getRequest<Request & { person: Person }>().person)

@Injectable()
export class Guard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector, @Inject(Sessions) private readonly sessions: Sessions) {}
  async canActivate(context: ExecutionContext) {
    const needs = this.reflector.getAllAndOverride<Right[] | "everybody" | undefined>(NEEDS, [context.getHandler(), context.getClass()])
    if (needs === "everybody") return true
    if (!needs) refuse("This address has no rule yet about who may use it.", 403)
    const request = context.switchToHttp().getRequest<Request & { person: Person }>()
    // Another website, even one on the same domain, can't make a signed-in person's browser ask or change something here.
    const site = request.headers["sec-fetch-site"], from = request.headers.origin
    if (site && site !== "same-origin" && site !== "none" && request.headers["sec-fetch-mode"] !== "navigate") refuse("Open this from the application itself.", 403)
    if (request.method !== "GET" && request.method !== "HEAD" && from !== process.env.ORIGIN) refuse("Open this from the application itself.", 403)
    const visitor = await this.sessions.visitor(request.headers.cookie)
    if (visitor.state === "out") refuse("Please sign in.", 401)
    if (visitor.state === "unavailable") refuse("We can't check your sign-in at the moment. Please try again.", 503)
    if (visitor.state === "unknown") refuse("You are signed in, but nobody has given you a role here yet.", 403)
    if (!needs.every((right) => visitor.person.rights.has(right))) refuse("Your role doesn't include this.", 403)
    request.person = visitor.person
    return true
  }
}
