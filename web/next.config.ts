import type { NextConfig } from "next"

const headers = [
  ["X-Content-Type-Options", "nosniff"], ["X-Frame-Options", "DENY"], ["Referrer-Policy", "same-origin"], ["X-Robots-Tag", "noindex, nofollow"], ["Permissions-Policy", "camera=(), microphone=(), geolocation=()"],
  ["Content-Security-Policy", "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'" + (process.env.NODE_ENV === "production" ? "" : " 'unsafe-eval'") + "; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self' https:"],
  ...(process.env.NODE_ENV === "production" ? [["Strict-Transport-Security", "max-age=31536000"]] : []),
].map(([key, value]) => ({ key: key!, value: value! }))
export default {
  output: "standalone", poweredByHeader: false, reactStrictMode: true, outputFileTracingRoot: new URL("..", import.meta.url).pathname,
  images: { unoptimized: true },
  headers: async () => [{ source: "/:path*", headers }],
} satisfies NextConfig
