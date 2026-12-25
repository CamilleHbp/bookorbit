import { nextTick, reactive } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import type { TaxonomyPage } from '@bookorbit/types'
import { fetchTaxonomyPage } from '../api/taxonomy'
import { useTagBranch } from './useTagBranch'

vi.mock('../api/taxonomy', () => ({ fetchTaxonomyPage: vi.fn<typeof fetchTaxonomyPage>() }))

it('loads one branch at a time, retries and ignores stale pages after a library change', async () => {
  const request = vi.mocked(fetchTaxonomyPage)
  const props = reactive({ item: { id: -1, name: 'web-serial.sf', bookCount: 5 }, libraryId: 4 })
  const branch = useTagBranch(props)
  expect(request).not.toHaveBeenCalled()
  request.mockRejectedValueOnce(new Error('offline'))
  branch.toggle()
  await flushPromises()
  expect(branch.failed.value).toBe(true)
  expect(request).toHaveBeenCalledWith('tag', expect.objectContaining({ tagParent: 'web-serial.sf', libraryId: 4, page: 0 }))
  const result = { items: [{ name: 'web-serial.sf.space' }], total: 2 } as TaxonomyPage
  request.mockResolvedValueOnce(result)
  await branch.load()
  expect(branch.children.value).toHaveLength(1)
  branch.toggle()
  branch.toggle()
  expect(request).toHaveBeenCalledTimes(2)
  let finish!: (data: TaxonomyPage) => void
  request.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve
    }),
  )
  const pending = branch.load()
  expect(request).toHaveBeenLastCalledWith('tag', expect.objectContaining({ page: 1 }))
  props.libraryId = 5
  await nextTick()
  finish(result)
  await pending
  expect(branch.children.value).toEqual([])
})

it('loads subgenres from the genre endpoint within the chosen library', async () => {
  vi.mocked(fetchTaxonomyPage).mockResolvedValueOnce({ items: [], total: 0, page: 0, size: 20, totals: { genre: 1, tag: 0 } })
  const branch = useTagBranch({ kind: 'genre', item: { id: -2, name: 'Science Fiction', bookCount: 4 }, libraryId: 3 })
  branch.toggle()
  await flushPromises()
  expect(fetchTaxonomyPage).toHaveBeenLastCalledWith('genre', expect.objectContaining({ tagParent: 'Science Fiction', libraryId: 3 }))
})
