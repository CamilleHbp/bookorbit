import { ref, shallowRef } from 'vue'
import type { UserBookStatus } from '@bookorbit/types'
import { api } from '@/lib/api'

export type ResetRequest = {
  bookId: number
  title: string
  onReset: (bookId: number, status: UserBookStatus) => void
}

// The menu unmounts as soon as the reader chooses an action.
const request = shallowRef<ResetRequest | null>(null)
const busy = ref(false)

export function requestProgressReset(next: ResetRequest) {
  if (!request.value) request.value = next
}

export function useProgressReset() {
  function cancel() {
    if (!busy.value) request.value = null
  }

  async function confirm() {
    const current = request.value
    if (!current || busy.value) return
    busy.value = true
    try {
      const response = await api(`/api/v1/books/${current.bookId}/progress`, { method: 'DELETE' })
      if (!response.ok) return false
      const status: UserBookStatus = await response.json()
      if (status.status !== 'unread') return false
      current.onReset(current.bookId, status)
      request.value = null
      return true
    } catch {
      return false
    } finally {
      busy.value = false
    }
  }

  return { request, busy, confirm, cancel }
}
