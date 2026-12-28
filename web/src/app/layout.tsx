import type { Metadata, Viewport } from "next"
import { type ReactNode, Suspense } from "react"
import { FIRST } from "@/lib/theme"
import { Shell } from "@/parts/shell"
import "./globals.css"

export const metadata: Metadata = { title: { default: "Data platform", template: "%s · Data platform" }, robots: { index: false, follow: false } }
export const viewport: Viewport = { width: "device-width", initialScale: 1 }
export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: FIRST }} /></head><body><Suspense><Shell>{children}</Shell></Suspense></body></html>
}
