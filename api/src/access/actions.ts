import { Inject, Injectable } from "@nestjs/common"
import { Database } from "../base/database.js"
import type { Person } from "./rights.js"

/** The log of important actions: who changed rights, sources or files, and who downloaded what. Never a secret in `about`. */
@Injectable()
export class Actions {
  constructor(@Inject(Database) private readonly db: Database) {}
  async note(person: Person, action: string, about: Record<string, unknown> = {}) {
    await this.db.query("insert into app.actions (person, name, action, about) values ($1, $2, $3, $4)", [person.id, person.name, action, about])
  }
}
