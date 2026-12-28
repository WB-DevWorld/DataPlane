/**
 * AccessLobby lets a sign-in last about 15 minutes. After that this browser goes there and comes back to the same screen,
 * normally without a password. Only where somebody was signed in before and did not sign out.
 */
const WAS = "was-in", LAST = "sent-again", REST = 60_000
const keep = <T>(work: () => T) => { try { return work() } catch { return null } }

export const wasIn = () => keep(() => localStorage.setItem(WAS, "1"))
export const signedOut = () => keep(() => localStorage.removeItem(WAS))
/** Where to go, or null for the start page with its button. Once a minute at most, so that a sign-in that fails can't go round and round. */
export function signInAgain(at: string, time = Date.now()): string | null {
  return keep(() => {
    if (!localStorage.getItem(WAS) || time - Number(sessionStorage.getItem(LAST) ?? -REST) < REST) return null
    sessionStorage.setItem(LAST, String(time))
    return `/auth/sign-in?returnTo=${encodeURIComponent(at)}`
  })
}
