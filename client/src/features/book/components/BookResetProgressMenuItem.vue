<script setup lang="ts">
import { RotateCcw } from '@lucide/vue'
import type { BookCard } from '@bookorbit/types'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { api } from '@/lib/api'

const props = defineProps<{
  book: BookCard
  onReset: (bookId: number) => void
}>()
const { t } = useI18n()

async function resetProgress() {
  // The dropdown unmounts while the request is in flight.
  const { book, onReset } = props
  if (!window.confirm(t('book.actions.resetReadingProgressConfirm', { title: book.title || t('book.detail.details.untitled') }))) return
  try {
    const response = await api(`/api/v1/books/${book.id}/progress`, { method: 'DELETE' })
    if (!response.ok) throw new Error('Reset failed')
  } catch {
    toast.error(t('book.actions.resetReadingProgressError'))
    return
  }
  onReset(book.id)
  toast.success(t('book.actions.resetReadingProgressSuccess'))
}
</script>

<template>
  <DropdownMenuItem v-if="!book.collapsedSeries && book.status !== 'missing' && book.readingProgress != null" @select="resetProgress">
    <RotateCcw class="mr-2 size-4" />
    {{ t('book.actions.resetReadingProgress') }}
  </DropdownMenuItem>
</template>
