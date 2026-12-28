import { Controller, HttpCode, Inject, Param, Post, Req } from "@nestjs/common"
import type { Request } from "express"
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { Everybody } from "../access/guard.js"
import { Database } from "../base/database.js"
import { refuse } from "../base/refuse.js"
import { kindOf } from "./kinds/index.js"
import { open } from "./secrets.js"

/** Used when there is no secret, so that an unknown source takes the same way, and nearly the same time, as a wrong signature. */
const NONE = randomBytes(32).toString("base64url")
/** WooCommerce signs in base64; many others in hex, some with "sha256=" before it. */
function signatureOf(headers: Request["headers"]): Buffer | null {
  const woo = headers["x-wc-webhook-signature"], other = headers["x-signature-256"]
  if (typeof woo === "string") return /^[A-Za-z0-9+/]{43}=$/.test(woo) ? Buffer.from(woo, "base64") : null
  const hex = typeof other === "string" ? /^(?:sha256=)?([0-9a-f]{64})$/i.exec(other)?.[1] : undefined
  return hex ? Buffer.from(hex, "hex") : null
}
function secretOf(sealed: Buffer | null | undefined, id: number): string | undefined { try { return open(sealed ?? null, id).hook } catch { return undefined } }

@Controller("hooks")
export class HooksController {
  constructor(@Inject(Database) private readonly db: Database) {}

  /** Another system says that something is new. We believe only that, and fetch it ourselves: nothing of what was sent is read or kept. */
  @Everybody() @Post(":source") @HttpCode(200) async call(@Param("source") source: string, @Req() request: Request) {
    const id = /^\d{1,15}$/.test(source) ? Number(source) : 0, body = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0)
    const [s] = await this.db.query<{ kind: string; hook: Buffer | null }>("select kind, hook from intake.sources where id = $1", [id])
    const secret = secretOf(s?.hook, id), given = signatureOf(request.headers), right = createHmac("sha256", secret ?? NONE).update(body).digest()
    if (!timingSafeEqual(given ?? Buffer.alloc(32), right) || !given || !secret) refuse("This call is not signed as it should be.", 401)
    const names = kindOf(s!.kind)?.offers.map((o) => o.name) ?? []
    await this.db.whole(async (c) => {
      const { rowCount } = await c.query("update intake.sources set hook_at = now() where id = $1 and active and (hook_at is null or hook_at <= now() - interval '1 minute')", [id])
      // In the order of the offers: products before their orders.
      if (rowCount) await c.query(`insert into intake.runs (source_id, dataset, record, why) select source_id, name, record, 'call' from intake.datasets d where source_id = $1 and active and name = any($2)
        and not exists (select from intake.runs r where r.source_id = d.source_id and r.dataset = d.name and r.state in ('waiting', 'running')) order by array_position($2::text[], name)`, [id, names])
    })
    return { ok: true }
  }
}
