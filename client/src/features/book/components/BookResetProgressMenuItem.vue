<script setup lang="ts">
import { RotateCcw } from '@lucide/vue'
import type { BookCard } from '@bookorbit/types'
import { useI18n } from 'vue-i18n'
import { computed } from 'vue'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { requestProgressReset, type ResetRequest } from '../composables/useProgressReset'

const props = defineProps<{
  book: BookCard
  onReset: ResetRequest['onReset']
}>()
const { t } = useI18n()

const canReset = computed(() => {
  const { book } = props
  return (
    !book.collapsedSeries &&
    book.status !== 'missing' &&
    (book.readingProgress != null || (book.readStatus != null && book.readStatus.status !== 'unread'))
  )
})

function resetProgress() {
  requestProgressReset({ bookId: props.book.id, title: props.book.title || t('book.detail.details.untitled'), onReset: props.onReset })
}
</script>

<template>
  <DropdownMenuItem v-if="canReset" @select="resetProgress">
    <RotateCcw class="mr-2 size-4" />
    {{ t('book.actions.resetReadingProgress') }}
  </DropdownMenuItem>
</template>
