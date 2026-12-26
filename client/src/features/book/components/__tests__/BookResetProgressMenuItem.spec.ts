import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BookCard } from '@bookorbit/types'
import { toast } from 'vue-sonner'
import { api } from '@/lib/api'
import BookResetProgressMenuItem from '../BookResetProgressMenuItem.vue'

vi.mock('@/lib/api', () => ({ api: vi.fn<typeof api>() }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn<(message: string) => void>(), error: vi.fn<(message: string) => void>() } }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

import BookResetProgressDialog from '../BookResetProgressDialog.vue'
import { useProgressReset, type ResetRequest } from '../../composables/useProgressReset'

const unread = { status: 'unread', source: 'manual', startedAt: null, finishedAt: null, updatedAt: '2026-01-01T00:00:00Z' }

function setup(progress: number | null = 45, status = 'reading') {
  const onReset = vi.fn<ResetRequest['onReset']>()
  const wrapper = mount(BookResetProgressMenuItem, {
    props: { book: { id: 42, title: 'Book', readingProgress: progress, readStatus: { ...unread, status } } as BookCard, onReset },
    global: { stubs: { DropdownMenuItem: { template: '<button @click="$emit(\'select\')"><slot /></button>' } } },
  })
  return { wrapper, onReset }
}

afterEach(() => {
  useProgressReset().cancel()
  vi.clearAllMocks()
})

describe('Reset reading progress', () => {
  it('can repair a status even after the position was cleared', () => {
    expect(setup(null, 'read').wrapper.find('button').exists()).toBe(true)
    expect(setup(null, 'unread').wrapper.find('button').exists()).toBe(false)
  })
  it('leaves progress alone on cancel', async () => {
    await setup().wrapper.get('button').trigger('click')
    useProgressReset().cancel()
    expect(api).not.toHaveBeenCalled()
  })
  it.each([true, false])('confirms after the dropdown closes (ok=%s)', async (ok) => {
    vi.mocked(api).mockResolvedValue(Response.json(unread, { status: ok ? 200 : 403 }))
    const dialog = mount(BookResetProgressDialog)
    const { wrapper, onReset } = setup()
    await wrapper.get('button').trigger('click')
    wrapper.unmount()
    await flushPromises()
    expect(api).not.toHaveBeenCalled()
    const buttons = document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')
    buttons[buttons.length - 1]!.click()
    await flushPromises()
    expect(api).toHaveBeenCalledWith('/api/v1/books/42/progress', { method: 'DELETE' })
    expect(onReset.mock.calls).toEqual(ok ? [[42, unread]] : [])
    expect(toast.error).toHaveBeenCalledTimes(ok ? 0 : 1)
    dialog.unmount()
  })
})
