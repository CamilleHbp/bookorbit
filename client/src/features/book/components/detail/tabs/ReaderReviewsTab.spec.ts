import { flushPromises, mount } from '@vue/test-utils'
import { describe, it, expect, vi } from 'vitest'
import type { BookDetail } from '@bookorbit/types'
import { i18n } from '@/i18n'
import { api } from '@/lib/api'
import ReaderReviewsTab from './ReaderReviewsTab.vue'

vi.mock('@/features/library/composables/useLibraryPermissions', () => ({ useLibraryPermissions: () => ({ hasLibraryPermission: () => false }) }))
vi.mock('@/lib/api', () => ({ api: vi.fn<typeof api>() }))

describe('ReaderReviewsTab', () => {
  it('loads the selected book, renders text safely and reveals more opinions', async () => {
    const items = Array.from({ length: 10 }, (_, i) => ({
      id: String(i),
      source: 'Example',
      author: 'Reader ' + i,
      url: 'https://example.org/review/' + i,
      kind: 'summary',
      text: 'Readable text <img src=x>',
      rating: 4,
    }))
    vi.mocked(api).mockResolvedValueOnce(Response.json(items))
    const wrapper = mount(ReaderReviewsTab, { props: { book: { id: 42, providerIds: {} } as BookDetail }, global: { plugins: [i18n] } })
    await flushPromises()
    expect(api).toHaveBeenCalledWith('/api/v1/books/42/reader-reviews', expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(wrapper.findAll('li')).toHaveLength(8)
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.get('a').attributes('href')).toBe(items[0].url)
    expect(wrapper.get('a').text()).toBe('Full review on Example')
    await wrapper.get('button').trigger('click')
    expect(wrapper.findAll('li')).toHaveLength(10)
  })

  it('allows retry and distinguishes unsuccessful requests from an empty collection', async () => {
    vi.mocked(api).mockRejectedValueOnce(new Error()).mockResolvedValueOnce(Response.json([]))
    const wrapper = mount(ReaderReviewsTab, {
      props: { book: { id: 9, providerIds: { goodreads: '123' } } as BookDetail },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('No reader reviews yet.')
    expect(wrapper.get('a').attributes('href')).toContain('goodreads.com/book/show/123')
  })
})
