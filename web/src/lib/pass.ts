import type { NextRequest } from "next/server"

/**
 * Hands a request on to the server (api/), so that the browser sees one address only: sign-in cookies stay on it, and
 * the server alone decides who may see what. Read when it is asked, so one build runs on staging and in production.
 */
const KEEP = ["cookie", "origin", "content-type", "accept", "sec-fetch-site", "sec-fetch-mode", "sec-fetch-dest", "x-wc-webhook-signature", "x-signature-256"], DROP = new Set(["connection", "keep-alive", "transfer-encoding", "content-encoding", "content-length", "set-cookie"])
export async function pass(request: NextRequest, path: string): Promise<Response> {
  const headers = new Headers(), body = request.method === "GET" || request.method === "HEAD" ? undefined : request.body
  for (const name of KEEP) { const value = request.headers.get(name); if (value) headers.set(name, value) }
  try {
    const answer = await fetch(`${process.env.API_URL ?? "http://127.0.0.1:4100"}${path}${request.nextUrl.search}`, { method: request.method, headers, body, redirect: "manual", cache: "no-store", ...(body ? { duplex: "half" } : {}) } as RequestInit)
    const back = new Headers([...answer.headers].filter(([name]) => !DROP.has(name)))
    for (const cookie of answer.headers.getSetCookie()) back.append("set-cookie", cookie)
    return new Response(answer.body, { status: answer.status, headers: back })
  } catch { return Response.json({ error: "The server doesn't answer at the moment. Please try again in a minute." }, { status: 503, headers: { "cache-control": "no-store" } }) }
}
/** Each step stays one step: no "..", and no slash that was hidden in it. */
export const safePath = (steps: string[]) => (steps.some((s) => s === ".." || s === "." || s === "") ? null : `/${steps.map(encodeURIComponent).join("/")}`)
