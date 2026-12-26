import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTagBrowser } from './useTagBrowser'
import { api } from '@/lib/api'
vi.mock('@/lib/api', () => ({ api: vi.fn<typeof api>() }))
const request = vi.mocked(api)
async function setup(query = '') {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/tags', component: { render: () => null } }] })
  await router.push('/tags' + query)
  let state!: ReturnType<typeof useTagBrowser>
  const wrapper = mount(
    defineComponent({
      setup() {
        state = useTagBrowser()
        return () => h('div')
      },
    }),
    { global: { plugins: [router] } },
  )
  await flushPromises()
  return { state, wrapper, router }
}
function latestBookQuery() {
  const call = request.mock.calls.filter(([url]) => url === '/api/v1/books/query').at(-1)!
  return JSON.parse(String(call[1]?.body))
}
describe('tag book browser', () => {
  beforeEach(() => {
    request.mockReset()
    request.mockImplementation(async () => new Response(JSON.stringify({ items: [], totals: { genre: 0, tag: 0 }, total: 0, page: 1, pageSize: 30 })))
  })
  it('displays the total number of tags but paginates only the groups', async () => {
    request.mockImplementation(async () => new Response(JSON.stringify({ items: [], total: 31, totals: { genre: 0, tag: 243 } })))
    const { state, wrapper } = await setup()
    expect(state.tagTotal.value).toBe(243)
    expect(state.totalPages.value).toBe(2)
    wrapper.unmount()
  })

  it('keeps grouped tag results in the selected library', async () => {
    const { wrapper } = await setup('?tag=web-serial&libraryId=4')
    const call = request.mock.calls.find(([url]) => url === '/api/v1/libraries/4/books')
    expect(JSON.parse(String(call?.[1]?.body)).filter.rules[0].value).toEqual(['web-serial'])
    wrapper.unmount()
  })

  it('restores bookmarked tags with all matching by default and bounded book pages', async () => {
    const { state, wrapper } = await setup('?tag=fandom.Earthsea&tag=tone.Cozy')
    expect(state.selected.value).toEqual(['fandom.Earthsea', 'tone.Cozy'])
    expect(latestBookQuery()).toMatchObject({
      pagination: { page: 0, size: 100 },
      filter: { rules: [{ field: 'tag', operator: 'includesAll', value: ['fandom.Earthsea', 'tone.Cozy'] }] },
    })
    wrapper.unmount()
  })
  it('sorts groups by size and can switch to names without losing selections', async () => {
    const { state, wrapper } = await setup('?tag=tone.Cozy')
    const query = () =>
      request.mock.calls
        .map(([url]) => String(url))
        .filter((url) => url.includes('/tags?'))
        .at(-1)
    expect(query()).toContain('sort=bookCount')
    expect(query()).toContain('order=desc')
    state.tagSort.value = 'name'
    await flushPromises()
    expect(query()).toContain('sort=name')
    expect(query()).toContain('order=asc')
    expect(state.selected.value).toEqual(['tone.Cozy'])
    wrapper.unmount()
  })
  it('selects a partial branch then clears it without changing unrelated filters', async () => {
    const { state, wrapper } = await setup('?tag=fantasy.dark&tag=fantasy.epic.high&tag=fantasyland.dark')
    state.toggleTag('fantasy')
    await flushPromises()
    expect(state.selected.value).toEqual(['fantasyland.dark', 'fantasy'])
    expect(latestBookQuery().filter.rules[0].value).toEqual(['fantasyland.dark', 'fantasy'])
    state.toggleTag('fantasy')
    await flushPromises()
    expect(state.selected.value).toEqual(['fantasyland.dark'])
    wrapper.unmount()
  })
  it('remembers child exceptions, restores a partial parent and clears its entire branch', async () => {
    const { state, wrapper, router } = await setup('?tag=fantasy&tag=tone.Cozy&match=any')
    state.toggleTag('fantasy.game.lit')
    await flushPromises()
    expect(state.excluded.value).toEqual(['fantasy.game.lit'])
    expect(latestBookQuery().filter.rules).toMatchObject([
      { operator: 'includesAny', value: ['fantasy', 'tone.Cozy'] },
      { operator: 'excludesAll', value: ['fantasy.game.lit'] },
    ])
    state.toggleTag('fantasy.dark')
    await flushPromises()
    state.toggleTag('fantasy.game.lit')
    await flushPromises()
    expect(state.excluded.value).toEqual(['fantasy.dark'])
    state.toggleTag('fantasy')
    await flushPromises()
    expect(state.excluded.value).toEqual([])
    expect(state.selected.value).toEqual(['fantasy', 'tone.Cozy'])
    state.toggleTag('fantasy')
    await flushPromises()
    expect(state.selected.value).toEqual(['tone.Cozy'])
    expect(router.currentRoute.value.query.exceptTag).toBeUndefined()
    wrapper.unmount()
  })
  it('changes matching mode and removes a selection without losing the other tag', async () => {
    const { state, wrapper, router } = await setup('?tag=genre.Fantasy&tag=tone.Cozy')
    await router.push({ query: { ...router.currentRoute.value.query, match: 'any' } })
    await flushPromises()
    expect(latestBookQuery().filter.rules[0].operator).toBe('includesAny')
    state.toggleTag('tone.Cozy')
    await flushPromises()
    expect(state.selected.value).toEqual(['genre.Fantasy'])
    state.clearTags()
    await flushPromises()
    expect(latestBookQuery().filter).toBeUndefined()
    wrapper.unmount()
  })
  it('keeps selections when switching between grouped and flat tags in a library', async () => {
    const { state, wrapper } = await setup('?tag=tone.Cozy&libraryId=4')
    const lastUrl = () =>
      new URL(String(request.mock.calls.filter(([url]) => String(url).startsWith('/api/v1/tags?')).at(-1)?.[0]), 'https://example.test')
    expect(lastUrl().searchParams.get('tagGrouping')).toBe('root')
    expect(lastUrl().searchParams.get('libraryId')).toBe('4')
    state.showNestedTags.value = true
    await flushPromises()
    expect(lastUrl().searchParams.has('tagGrouping')).toBe(false)
    expect(state.selected.value).toEqual(['tone.Cozy'])
    state.showNestedTags.value = false
    wrapper.unmount()
  })
  it('reports catalog failures instead of showing an empty successful result', async () => {
    request.mockImplementation(
      async (url) =>
        new Response(JSON.stringify({ items: [], totals: { genre: 0, tag: 0 }, total: 0 }), {
          status: String(url).startsWith('/api/v1/tags?') ? 403 : 200,
        }),
    )
    const { state, wrapper } = await setup()
    expect(state.tagsError.value).toBe(true)
    request.mockResolvedValue(new Response(JSON.stringify({ items: [], totals: { genre: 0, tag: 0 }, total: 0 })))
    await state.loadTags()
    expect(state.tagsError.value).toBe(false)
    wrapper.unmount()
  })
  it('deduplicates bookmarked tags and bounds selection size', async () => {
    const { state, wrapper } = await setup('?tag=one&tag=one&tag=')
    expect(state.selected.value).toEqual(['one'])
    wrapper.unmount()
  })
})
