import { importPKCS8, SignJWT } from "jose"
import { Trouble, type Work } from "../connector.js"
import { ask, orSay } from "./ask.js"

const TOKENS = "https://oauth2.googleapis.com/token"
/** What all sources from Google share: signs in with the key file of a service account, and again when the pass is nearly over, because a first fetch can last longer than its hour. */
export function serviceAccount(work: Work, scope: string): { email: string; signIn(): Promise<string> } {
  let key: { client_email?: string; private_key?: string }
  try { key = JSON.parse(work.secrets.key ?? "") } catch { throw new Trouble("The key must be the whole JSON file that Google gave, from { to }.") }
  if (!key?.client_email || !key.private_key) throw new Trouble("This JSON is no key of a service account: client_email or private_key is missing.")
  const email = key.client_email
  let pass = "", until = 0
  return { email, signIn: async () => {
    if (+work.now() < until) return pass
    const now = Math.floor(+work.now() / 1000), rsa = await importPKCS8(key.private_key!, "RS256").catch(() => { throw new Trouble("The private key in the JSON file can't be read. Copy the whole file again.") })
    const assertion = await new SignJWT({ scope: `https://www.googleapis.com/auth/${scope}` }).setProtectedHeader({ alg: "RS256", typ: "JWT" }).setIssuer(email).setAudience(TOKENS).setIssuedAt(now).setExpirationTime(now + 3600).sign(rsa)
    const { data } = await orSay(ask(work, TOKENS, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString() }), "Google refuses this key. It may have been deleted or switched off: make a new one for the service account.")
    if (!data?.access_token) throw new Trouble("Google gave no pass for this key.")
    pass = data.access_token; until = +work.now() + 50 * 60_000
    return pass
  } }
}
