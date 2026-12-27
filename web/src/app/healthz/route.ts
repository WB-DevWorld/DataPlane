import type { NextRequest } from "next/server"
import { pass } from "@/lib/pass"

/** Healthy only when the server and its database answer too. */
export const GET = (request: NextRequest) => pass(request, "/healthz")
