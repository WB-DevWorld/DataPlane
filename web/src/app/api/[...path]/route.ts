import type { NextRequest } from "next/server"
import { pass, safePath } from "@/lib/pass"

async function go(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const path = safePath((await params).path)
  return path && !path.startsWith("/auth/") ? pass(request, path) : new Response(null, { status: 404 })
}
export { go as GET, go as POST, go as PUT, go as PATCH, go as DELETE }
