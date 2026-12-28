import { lookup as lookUp } from "node:dns/promises"
import { BlockList, isIP, type LookupFunction } from "node:net"
import { Agent } from "undici"
import { Trouble, type Work } from "./connector.js"

// An administrator types addresses here, so they must not lead to the server itself or its neighbours.
const inner = new BlockList()
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) inner.addSubnet(net, bits, "ipv4")
for (const [net, bits] of [["::", 96], ["fc00::", 7], ["fe80::", 9], ["ff00::", 8], ["64:ff9b::", 32], ["2002::", 16], ["2001::", 32]] as const) inner.addSubnet(net, bits, "ipv6")
export const isInner = (ip: string) => { const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1]; return inner.check(v4 ?? ip, isIP(v4 ?? ip) === 6 ? "ipv6" : "ipv4") }

/** Hosts inside our own network that a source may use, named on the server and never on a web page: "grafana:3000,prometheus:9090". */
const allowed = () => new Set((process.env.INNER_HOSTS ?? "").split(",").map((x) => x.trim()).filter(Boolean))

/** Finds a host once and gives the addresses to go to. Refuses our own network, unless the server names host:port. */
async function find(host: string, known: boolean) {
  const name = host.trim().toLowerCase().replace(/^\[|\]$/g, "")
  const found = await lookUp(name, { all: true }).catch(() => { throw new Trouble(`${name} can't be found. Is the address right?`, true) })
  if (!found.length) throw new Trouble(`${name} can't be found. Is the address right?`, true)
  if (!known && found.some((f) => isInner(f.address))) throw new Trouble(`${name} is an address inside our own network. It must be allowed on the server first.`)
  return found
}
export const resolve = async (host: string, port: number): Promise<string> => (await find(host, allowed().has(`${host.trim().toLowerCase()}:${port}`)))[0]!.address

const MOST = 50 * 1024 * 1024
export function network(give: typeof fetch = fetch, rest = (ms: number) => new Promise((r) => setTimeout(r, ms))): Work["fetch"] {
  return async (address, init = {}) => {
    const url = URL.canParse(address) ? new URL(address) : null, known = url !== null && allowed().has(url.host)
    if (!url || url.username || !(url.protocol === "https:" || known && url.protocol === "http:")) throw new Trouble("The address must start with https:// and hold no password.")
    // The connection goes to the very addresses that were checked. Asking for the name again could give another answer.
    const found = known ? null : await find(url.hostname, false), lookup: LookupFunction = (_, how, tell) => (how.all ? tell(null, found!) : tell(null, found![0]!.address, found![0]!.family))
    const pinned = found ? { dispatcher: new Agent({ connect: { lookup } }) } : {}
    for (let attempt = 0; ; attempt++) {
      const answer = await give(url, { ...init, ...pinned, redirect: "manual", signal: AbortSignal.timeout(60_000) } as RequestInit).catch(() => null)
      if (answer?.ok) { if (Number(answer.headers.get("content-length") ?? 0) > MOST) throw new Trouble("The answer is too large."); return counted(answer) }
      const status = answer?.status ?? 0, busy = status === 0 || status === 429 || status >= 500
      if (status >= 300 && status < 400) throw new Trouble(`${url.host} sends us on to another address. Use that address instead.`)
      if (!busy) throw new Trouble(status === 401 || status === 403 ? `${url.host} refuses our key. Check the key and its rights.` : `${url.host} answered with fault ${status}.`)
      if (attempt >= 3) throw new Trouble(status ? `${url.host} is too busy or has a fault (${status}).` : `${url.host} doesn't answer.`, true)
      const asked = Number(answer?.headers.get("retry-after"))
      await answer?.body?.cancel().catch(() => {})
      await rest(Math.min(asked > 0 ? asked * 1000 : 1000 * 4 ** attempt, 60_000))
    }
  }
}
/** The size an answer names can be missing or wrong, so the bytes themselves are counted. */
function counted(answer: Response): Response {
  if (!answer.body) return answer
  let size = 0
  return new Response(answer.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(part, on) { size += part.length; if (size > MOST) on.error(new Trouble("The answer is too large.")); else on.enqueue(part) } })), { status: answer.status, headers: answer.headers })
}
