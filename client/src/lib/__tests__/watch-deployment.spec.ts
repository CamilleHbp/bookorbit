import { afterEach, describe, expect, it, vi } from 'vitest'
import { watchDeployment } from '../watch-deployment'

const request = vi.fn<typeof fetch>()
let stop: (() => void) | undefined
const notify = vi.fn<(available: boolean) => void>()

async function start() {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', request)
  stop = watchDeployment('a', notify)
  await vi.advanceTimersByTimeAsync(0)
}

afterEach(() => {
  stop?.()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  request.mockReset()
  notify.mockClear()
})

describe('deployment checks', () => {
  it('detects a new build once without a service worker and dismisses on rollback', async () => {
    request.mockResolvedValueOnce(Response.json({ buildId: 'a' }))
    await start()
    expect(request).toHaveBeenCalledWith('/build-id.json', expect.objectContaining({ cache: 'no-store', redirect: 'error' }))
    expect(notify).not.toHaveBeenCalled()
    request.mockImplementation(async () => Response.json({ buildId: 'b' }))
    await vi.advanceTimersByTimeAsync(120000)
    expect(notify.mock.calls).toEqual([[true]])
    request.mockResolvedValueOnce(Response.json({ buildId: 'a' }))
    await vi.advanceTimersByTimeAsync(60000)
    expect(notify.mock.calls).toEqual([[true], [false]])
  })
  it('ignores outages, proxy pages, and malformed markers and retries online', async () => {
    request
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(new Response('login'))
      .mockResolvedValueOnce(Response.json({ buildId: 'b' }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({ buildId: 'c' }))
    await start()
    await vi.advanceTimersByTimeAsync(180000)
    expect(notify).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(0)
    expect(notify).toHaveBeenCalledWith(true)
  })
  it('skips background polls, coalesces resume events and cleans up', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    request.mockResolvedValueOnce(Response.json({ buildId: 'b' }))
    await start()
    await vi.advanceTimersByTimeAsync(60000)
    expect(request).not.toHaveBeenCalled()
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(notify).toHaveBeenCalledWith(true)
    stop?.()
    await vi.advanceTimersByTimeAsync(60000)
    window.dispatchEvent(new Event('pageshow'))
    expect(request).toHaveBeenCalledTimes(1)
  })
})
