const CHECK_INTERVAL = 60_000
const FOCUS_COOLDOWN = 5_000

/** Pake and other long-lived windows may never navigate or register a service worker. */
export function watchDeployment(current: string, notify: (available: boolean) => void) {
  let lastCheck = -Infinity
  let pending = false
  let stopped = false
  let announced: string | null = null

  async function check() {
    if (pending || document.hidden || Date.now() - lastCheck < FOCUS_COOLDOWN) return
    lastCheck = Date.now()
    pending = true
    try {
      const response = await fetch('/build-id.json', { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000) })
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return
      const { buildId } = await response.json()
      if (stopped || typeof buildId !== 'string' || !buildId.trim()) return
      const next = buildId === current ? null : buildId
      if (next !== announced) {
        announced = next
        notify(next !== null)
      }
    } catch {
      // Offline, a proxy sign-in, or a rolling restart. Try again on the next check.
    } finally {
      pending = false
    }
  }

  function reconnect() {
    lastCheck = -Infinity
    void check()
  }

  const timer = window.setInterval(check, CHECK_INTERVAL)
  window.addEventListener('focus', check)
  window.addEventListener('pageshow', check)
  window.addEventListener('online', reconnect)
  document.addEventListener('visibilitychange', check)
  void check()
  return () => {
    stopped = true
    window.clearInterval(timer)
    window.removeEventListener('focus', check)
    window.removeEventListener('pageshow', check)
    window.removeEventListener('online', reconnect)
    document.removeEventListener('visibilitychange', check)
  }
}
