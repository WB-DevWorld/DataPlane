import { Body, Controller, Delete, Get, Inject, Param, ParseIntPipe, Post } from "@nestjs/common"
import { z } from "zod"
import { AnyPerson, Me } from "../access/guard.js"
import type { Person } from "../access/rights.js"
import { Database } from "../base/database.js"
import { refuse, Shape } from "../base/refuse.js"

const View = z.strictObject({ name: z.string().trim().min(1).max(80), address: z.string().max(2000).regex(/^\/(?![/\\])[^\s\\]*$/) })
/** A screen with its filters, kept under a name. It holds an address, no figures, so it shows what the person may see today. */
@Controller("views") @AnyPerson()
export class ViewsController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Get() list(@Me() me: Person) { return this.db.query("select id, name, address from app.views where person = $1 order by name", [me.id]) }
  @Post() async add(@Me() me: Person, @Body(new Shape(View)) v: z.output<typeof View>) {
    const [r] = await this.db.query("insert into app.views (person, name, address) select $1, $2, $3 where (select count(*) from app.views where person = $1) < 100 on conflict (person, name) do update set address = $3 returning id", [me.id, v.name, v.address])
    return r ?? refuse("You have 100 saved views. Remove one first.")
  }
  @Delete(":id") async drop(@Me() me: Person, @Param("id", ParseIntPipe) id: number) { await this.db.query("delete from app.views where id = $1 and person = $2", [id, me.id]); return { ok: true } }
}
