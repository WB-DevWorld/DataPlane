import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"

/** SECRETS_KEY: 32 random bytes, base64. An older one may follow after a comma, so that keys can be changed without typing every source again. */
function keys() {
  const all = (process.env.SECRETS_KEY ?? "").split(",").filter(Boolean).map((k) => Buffer.from(k.trim(), "base64"))
  if (!all.length || all.some((k) => k.length !== 32)) throw new Error("SECRETS_KEY must be 32 random bytes, in base64")
  return all
}
/** Bound to its source: copied to another row, it can't be opened. */
export function seal(secrets: Record<string, string>, sourceId: number): Buffer {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", keys()[0]!, iv).setAAD(Buffer.from(`source ${sourceId}`))
  return Buffer.concat([iv, c.update(JSON.stringify(secrets), "utf8"), c.final(), c.getAuthTag()])
}
export function open(sealed: Buffer | null, sourceId: number): Record<string, string> {
  if (!sealed) return {}
  for (const key of keys()) try {
    const d = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, 12)).setAAD(Buffer.from(`source ${sourceId}`)).setAuthTag(sealed.subarray(-16))
    return JSON.parse(Buffer.concat([d.update(sealed.subarray(12, -16)), d.final()]).toString("utf8"))
  } catch { /* the next key */ }
  throw new Error("The stored key of this source can't be opened. Type it again.")
}
