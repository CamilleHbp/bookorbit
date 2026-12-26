import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BookCard } from '@bookorbit/types'
import { toast } from 'vue-sonner'
import { api } from '@/lib/api'
import BookResetProgressMenuItem from '../BookResetProgressMenuItem.vue'

vi.mock('@/lib/api', () => ({ api: vi.fn<typeof api>() }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn<(message: string) => void>(), error: vi.fn<(message: string) => void>() } }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

function setup(progress: number | null = 45) {
  const onReset = vi.fn<(id: number) => void>()
  const wrapper = mount(BookResetProgressMenuItem, {
    props: { book: { id: 42, title: 'Book', readingProgress: progress } as BookCard, onReset },
    global: { stubs: { DropdownMenuItem: { template: '<button @click="$emit(\'select\')"><slot /></button>' } } },
  })
  return { wrapper, onReset }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe('Reset reading progress', () => {
  it('hides the action without progress', () => {
    expect(setup(null).wrapper.find('button').exists()).toBe(false)
  })
  it('leaves progress alone on cancel', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    await setup().wrapper.get('button').trigger('click')
    expect(api).not.toHaveBeenCalled()
  })
  it.each([true, false])('updates the card only after success (ok=%s)', async (ok) => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    vi.mocked(api).mockResolvedValue(new Response(null, { status: ok ? 204 : 403 }))
    const { wrapper, onReset } = setup()
    await wrapper.get('button').trigger('click')
    wrapper.unmount()
    await flushPromises()
    expect(api).toHaveBeenCalledWith('/api/v1/books/42/progress', { method: 'DELETE' })
    expect(onReset.mock.calls).toEqual(ok ? [[42]] : [])
    expect(toast.error).toHaveBeenCalledTimes(ok ? 0 : 1)
  })
})
