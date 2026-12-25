import { ref, computed } from 'vue'
import { api } from '@/lib/api'
import type { ReadingEdition, ReadingEntry } from '@bookorbit/types'
export async function orderRequest<T>(id: number, path: string, body?: unknown): Promise<T> {
  const res = await api(
    '/api/v1/collections/' + id + '/order' + path,
    body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined,
  )
  if (!res.ok) throw new Error('Could not load or save this reading order. Reload the collection and try again.')
  return res.headers.get('content-type')?.includes('json') ? res.json() : (undefined as T)
}
export function entryUrl(id: number, row: ReadingEntry, offset: number) {
  const query = new URLSearchParams({ format: row.format, order: String(id), step: row.id, offset: String(offset) })
  if (row.format === 'pdf') query.set('page', row.resume || row.start || '1')
  else if (row.resume) query.set('cfi', row.resume)
  else if (row.start) query.set('chapter', row.start)
  return '/read/' + row.bookId + '/' + row.fileId + '?' + query
}
export function useReadingOrder(id: number) {
  const rows = ref<ReadingEntry[]>([]),
    offset = ref(0),
    editing = ref<ReadingEntry>(),
    editions = ref<ReadingEdition[]>([]),
    edition = ref<ReadingEdition>(),
    adding = ref(false),
    error = ref(''),
    busy = ref(false)
  const visible = computed(() => rows.value.slice(0, 100))
  async function run(task: () => Promise<void>) {
    if (busy.value) return
    busy.value = true
    error.value = ''
    try {
      await task()
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'Try again.'
    } finally {
      busy.value = false
    }
  }
  async function load(n: number) {
    const result = await orderRequest<ReadingEntry[]>(id, '?offset=' + n)
    rows.value = result
    offset.value = n
    editing.value = undefined
  }
  function page(n: number) {
    return run(() => load(n))
  }
  async function select(file: number) {
    const draft = editing.value
    if (!draft) return
    edition.value = undefined
    const [ed] = await orderRequest<ReadingEdition[]>(id, '/editions/' + draft.bookId + '?file=' + file)
    if (!ed) throw new Error('This edition is unavailable.')
    if (draft.fileId !== file || draft.missing) {
      draft.start = ''
      draft.end = ''
    }
    draft.fileId = file
    draft.version = ed.version
    edition.value = ed
  }
  function edit(row: ReadingEntry, add = false) {
    return run(async () => {
      editions.value = await orderRequest<ReadingEdition[]>(id, '/editions/' + row.bookId)
      const file = editions.value.find((e) => e.fileId === row.fileId) ?? editions.value[0]
      if (!file) throw new Error('Choose a book with an EPUB or PDF edition.')
      adding.value = add
      editing.value = add ? { ...row, label: '', instructions: '', start: '', end: '', position: row.position + 0.1 } : { ...row }
      await select(file.fileId)
    })
  }
  function change() {
    if (editing.value) {
      editing.value.start = ''
      editing.value.end = ''
    }
    return run(() => select(Number(editing.value?.fileId)))
  }
  function save(remove = false) {
    return run(async () => {
      if (!editing.value) return
      const { bookId, fileId, id: step, version, label, instructions, start, end, position } = editing.value
      await orderRequest(id, '', {
        bookId,
        fileId,
        id: step,
        version,
        label,
        instructions,
        start,
        end: start ? end || start : '',
        position,
        remove,
        add: adding.value,
      })
      await load(offset.value)
    })
  }
  return { rows, offset, visible, editing, edition, editions, adding, error, busy, page, edit, change, save }
}
