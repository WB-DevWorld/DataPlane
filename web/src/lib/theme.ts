export const THEMES = ["light", "dark", "system"] as const
export type Theme = (typeof THEMES)[number]
/** Also in public/theme.js, which sets the colours before the page is drawn. */
const KEY = "theme"

export const now = (): Theme => { const t = document.documentElement.dataset.theme; return t === "light" || t === "dark" ? t : "system" }
/** Kept in this browser only. Where a browser keeps nothing, the choice lasts until the page is loaded again. */
export function choose(theme: Theme) {
  if (theme === "system") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme
  try { if (theme === "system") localStorage.removeItem(KEY); else localStorage.setItem(KEY, theme) } catch { /* nothing to keep it in */ }
}
