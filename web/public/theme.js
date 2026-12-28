// Runs in the page's head, before anything is drawn, so that the wrong colours never flash up. The rest is in src/lib/theme.ts.
try { const t = localStorage.getItem("theme"); if (t === "light" || t === "dark") document.documentElement.dataset.theme = t } catch { /* nothing kept */ }
