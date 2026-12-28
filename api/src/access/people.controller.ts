import { Body, Controller, Get, Inject, Param, Put, Query } from "@nestjs/common"
import { z } from "zod"
import { Database } from "../base/database.js"
import { refuse, Shape } from "../base/refuse.js"
import { Actions } from "./actions.js"
import { Me, Needs } from "./guard.js"
import { ALL_RIGHTS, isRole, type Person, RIGHTS, type Right, ROLES, rightsOf } from "./rights.js"

const right = z.enum(ALL_RIGHTS as [Right, ...Right[]])
const PersonShape = z.strictObject({ name: z.string().trim().min(1).max(200), role: z.string().refine(isRole), also: z.array(right).max(50).default([]), without: z.array(right).max(50).default([]), active: z.boolean().default(true) })

@Controller("people") @Needs("people.manage")
export class PeopleController {
  constructor(@Inject(Database) private readonly db: Database, @Inject(Actions) private readonly actions: Actions) {}

  @Get() async list() {
    const people = await this.db.query("select id, name, email, role, also, without, active, created_at, seen_at from app.people order by active desc, name")
    return { people, roles: Object.entries(ROLES).map(([id, r]) => ({ id, name: r.name, rights: r.rights })), rights: Object.entries(RIGHTS).map(([id, words]) => ({ id, words })) }
  }
  @Put(":id") async set(@Me() me: Person, @Param("id", new Shape(z.uuid().toLowerCase())) id: string, @Body(new Shape(PersonShape)) given: z.output<typeof PersonShape>) {
    if (id === me.id) refuse("Ask another administrator to change your own rights.")
    // Nobody hands out more than they hold themselves, and nobody changes a person who holds more.
    const [was] = await this.db.query<{ role: string; also: string[]; without: string[] }>("select role, also, without from app.people where id = $1", [id])
    const held = [...rightsOf(given.role, given.also, given.without), ...(was && isRole(was.role) ? rightsOf(was.role, was.also, was.without) : [])]
    if (!held.every((r) => me.rights.has(r))) refuse("This goes beyond your own rights. Ask a super administrator.", 403)
    await this.db.whole(async (c) => {
      // One change at a time, so that two administrators can't take each other's place away in the same moment.
      await c.query("lock table app.people in share row exclusive mode")
      await c.query(`insert into app.people (id, name, role, also, without, active) values ($1, $2, $3, $4, $5, $6)
      on conflict (id) do update set name = $2, role = $3, also = $4, without = $5, active = $6`, [id, given.name, given.role, given.also, given.without, given.active])
      const { rowCount } = await c.query("select from app.people where active and role = 'super-admin' and not 'people.manage' = any (without)")
      if (!rowCount) refuse("Somebody must stay who can give rights. Name another super administrator first.")
    })
    await this.actions.note(me, was ? "person changed" : "person added", { id, role: given.role, also: given.also, without: given.without, active: given.active, was: was ?? null })
    return { ok: true }
  }
  @Get("actions") async log(@Query("before") before?: string) {
    return this.db.query("select id, at, name, action, about from app.actions where ($1::bigint is null or id < $1) order by id desc limit 100", [before && /^\d{1,18}$/.test(before) ? before : null])
  }
}
