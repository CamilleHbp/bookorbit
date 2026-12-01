import { ref, watch, type Ref } from 'vue'
import type { ReaderReview } from '@bookorbit/types'
import { api } from '@/lib/api'

export function useReaderReviews(bookId: Ref<number>) {
  const reviews = ref<ReaderReview[]>([])
  const state = ref<'loading' | 'ready' | 'error'>('loading')
  const attempt = ref(0)
  watch(
    [bookId, attempt],
    async ([id], _, onCleanup) => {
      const controller = new AbortController()
      onCleanup(() => controller.abort())
      reviews.value = []
      state.value = 'loading'
      try {
        const response = await api('/api/v1/books/' + id + '/reader-reviews', { signal: controller.signal })
        if (!response.ok) throw new Error('Review request failed')
        const result: ReaderReview[] = await response.json()
        if (!controller.signal.aborted) {
          reviews.value = result
          state.value = 'ready'
        }
      } catch {
        if (!controller.signal.aborted) state.value = 'error'
      }
    },
    { immediate: true },
  )
  function retry() {
    attempt.value++
  }
  return { reviews, state, retry }
}
