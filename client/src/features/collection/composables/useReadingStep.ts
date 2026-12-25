import { ref, onBeforeUnmount } from 'vue'
import { useRoute } from 'vue-router'
import type { ReadingEntry } from '@bookorbit/types'
import { entryUrl, orderRequest } from './useReadingOrder'
export function useReadingStep() {
  const route = useRoute(),
    id = Number(route.query.order),
    offset = Number(route.query.offset)
  const active = !!route.query.step,
    step = ref<ReadingEntry>(),
    next = ref<ReadingEntry>(),
    prompt = ref(false),
    error = ref('')
  let resume = '',
    ended = false,
    timer: ReturnType<typeof setTimeout> | undefined,
    chain = Promise.resolve()
  async function load() {
    if (!active) return
    const [row, following] = await orderRequest<ReadingEntry[]>(id, '?offset=' + offset)
    if (
      !row ||
      row.id !== route.query.step ||
      row.fileId !== Number(route.params.fileId) ||
      row.bookId !== Number(route.params.bookId) ||
      row.missing
    )
      throw new Error('Reading order changed. Open the selection again.')
    step.value = row
    next.value = following
    resume = row.resume
  }
  function persist(done: boolean) {
    const row = step.value
    if (!row) return Promise.resolve()
    clearTimeout(timer)
    const data = { bookId: row.bookId, id: row.id, resume: done ? '' : resume, done }
    const request = chain.then(() => orderRequest<void>(id, '/progress', data))
    chain = request.catch(() => {
      error.value = 'Progress could not be saved.'
    })
    return request
  }
  function moved(position: string, href: string, last: boolean) {
    const row = step.value
    if (!row || ended) return
    const beyond = row.until && (row.format === 'pdf' ? Number(href) >= Number(row.until) : href === row.until)
    if (!beyond && position) resume = position
    if (beyond || last) {
      ended = true
      prompt.value = true
    }
    clearTimeout(timer)
    timer = setTimeout(() => {
      void persist(row.done).catch(() => undefined)
    }, 800)
  }
  async function finish(advance: boolean) {
    if (!step.value) return
    try {
      await persist(true)
    } catch {
      return
    }
    const current = step.value
    step.value = undefined
    const target = next.value
    location.assign(
      !advance
        ? '/read/' +
            current.bookId +
            '/' +
            current.fileId +
            '?format=' +
            current.format +
            (current.format === 'pdf'
              ? '&page=' + encodeURIComponent(current.until || resume || '1')
              : '&chapter=' + encodeURIComponent(current.until || current.end))
        : target && !target.missing && ['epub', 'pdf'].includes(target.format)
          ? entryUrl(id, target, offset + 1)
          : '/collection/' + id + '?reading=1',
    )
  }
  function dismiss() {
    prompt.value = false
  }
  onBeforeUnmount(() => {
    if (step.value && timer) void persist(step.value.done).catch(() => undefined)
  })
  return { active, step, next, prompt, error, load, moved, dismiss, finish }
}
