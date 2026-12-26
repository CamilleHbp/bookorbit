import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import type { TaxonomyPage } from '@bookorbit/types'
import { fetchTaxonomyPage, saveTagDescription } from '../api/taxonomy'
import TagPickerNode from './TagPickerNode.vue'

vi.mock('../api/taxonomy', () => ({ saveTagDescription: vi.fn<typeof saveTagDescription>(), fetchTaxonomyPage: vi.fn<typeof fetchTaxonomyPage>() }))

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
  const boxes = wrapper.findAll('input').map((input) => input.element)
  expect(boxes.map((box) => box.indeterminate)).toEqual([true, true, false])
  expect(wrapper.text()).not.toContain('selected below')
  await wrapper.setProps({ selected: ['web-serial'] })
  expect(boxes.map((box) => box.checked)).toEqual([true, true, true])
  expect(boxes.map((box) => box.indeterminate)).toEqual([false, false, false])
  expect(boxes[2].disabled).toBe(false)
  await wrapper.setProps({ excluded: ['web-serial.sf.space'] })
  expect(boxes.map((box) => box.indeterminate)).toEqual([true, true, false])
  expect(boxes.map((box) => box.checked)).toEqual([false, false, false])
  await wrapper.setProps({ selected: [], excluded: [] })
  expect(boxes.some((box) => box.checked)).toBe(false)
  await wrapper.setProps({ selected: ['web-serial', 'web-serial.sf.space'] })
  expect(boxes[0].checked).toBe(true)
  expect(boxes[0].indeterminate).toBe(false)
  await wrapper.setProps({ selected: ['web-serials.sf'] })
  expect(boxes.some((box) => box.indeterminate)).toBe(false)
  expect(wrapper.get('button').attributes('aria-expanded')).toBe('false')
})

it('gives the checkbox the description for its full path without a competing native title', () => {
  const wrapper = mount(TagPickerNode, {
    props: { item: { id: 3, name: 'fiction.game', bookCount: 1, description: 'Game mechanics drive the plot.' }, selected: [], depth: 1 },
  })
  const target = wrapper.get('input').attributes('aria-describedby')
  expect(wrapper.get('label').attributes('title')).toBeUndefined()
  expect(wrapper.get(`[id="${target}"]`).text()).toBe('Game mechanics drive the plot.')
})

it('places the disclosure after the parent label and leaves no icon column on a leaf', () => {
  const mountItem = (id: number) => mount(TagPickerNode, { props: { item: { id, name: 'fantasy', bookCount: 4 }, selected: [] } })
  const parent = mountItem(-1)
  expect(parent.get('label + button').attributes('aria-expanded')).toBe('false')
  const leaf = mountItem(1)
  expect(leaf.find('button').exists()).toBe(false)
  expect(leaf.get('li > div').element.firstElementChild?.tagName).toBe('LABEL')
})

vi.mock('@/features/auth/composables/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => canEdit, isDemoRestrictedAccount: { value: false } }),
}))
let canEdit = false
it('adds and clears a description without selecting the tag', async () => {
  canEdit = true
  try {
    const wrapper = mount(TagPickerNode, { props: { item: { id: 3, name: 'fiction.game', bookCount: 5 }, selected: [] } })
    await wrapper.get('button').trigger('click')
    await wrapper.get('textarea').setValue(' Rules ')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(saveTagDescription).toHaveBeenCalledWith({ name: 'fiction.game', previous: '', description: 'Rules' })
    expect(wrapper.get('.sr-only').text()).toBe('Rules')
    await wrapper.get('button').trigger('click')
    expect(wrapper.get('textarea').element.value).toBe('Rules')
    await wrapper.get('textarea').setValue('')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('.sr-only').exists()).toBe(false)
    expect(wrapper.emitted('select')).toBeUndefined()
  } finally {
    canEdit = false
  }
})
