import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import type { TaxonomyPage } from '@bookorbit/types'
import { fetchTaxonomyPage } from '../api/taxonomy'
import TagPickerNode from './TagPickerNode.vue'

vi.mock('../api/taxonomy', () => ({ fetchTaxonomyPage: vi.fn<typeof fetchTaxonomyPage>() }))

it('expands without selecting and emits full paths independently at every depth', async () => {
  const request = vi.mocked(fetchTaxonomyPage)
  const page = (name: string, id: number) => ({ items: [{ name, id, bookCount: 1 }], total: 1 }) as TaxonomyPage
  request.mockResolvedValueOnce(page('web-serial.sf', -2)).mockResolvedValueOnce(page('web-serial.sf.space', 3))
  const wrapper = mount(TagPickerNode, { props: { item: { id: -1, name: 'web-serial', bookCount: 2 }, selected: [], libraryId: 4 } })
  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(request).toHaveBeenCalledWith('tag', expect.objectContaining({ tagParent: 'web-serial', libraryId: 4 }))
  await wrapper.findAll('button')[1].trigger('click')
  await flushPromises()
  expect(wrapper.emitted('select')).toBeUndefined()
  for (const box of wrapper.findAll('input')) await box.setValue(true)
  expect(wrapper.emitted('select')).toEqual([['web-serial'], ['web-serial.sf'], ['web-serial.sf.space']])
  await wrapper.setProps({ selected: ['web-serial.sf.space'] })
  await wrapper.get('button').trigger('click')
  expect(wrapper.text()).toContain('1 selected below')
  expect(wrapper.get('button').attributes('aria-expanded')).toBe('false')
})
