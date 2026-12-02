<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { DialogRoot, DialogTrigger, DialogPortal, DialogContent, DialogTitle, DialogOverlay, DialogClose } from 'reka-ui'
import { Pencil, Plus } from '@lucide/vue'
import type { ReaderReview, ReaderReviewInput } from '@bookorbit/types'
import { api } from '@/lib/api'
const props = defineProps<{ bookId: number; review?: ReaderReview }>()
const emit = defineEmits<{ saved: [] }>()
const { t } = useI18n()
const open = ref(false)
const draft = ref<ReaderReviewInput>({ author: '', url: '', text: '' })
const busy = ref(false)
const failed = ref(false)
function toggle(value: boolean) {
  if (busy.value) return
  if (value) {
    const r = props.review
    draft.value = { author: r?.author ?? '', url: r?.url ?? '', text: r?.text ?? '' }
    failed.value = false
  }
  open.value = value
}
async function save() {
  if (busy.value) return
  busy.value = true
  failed.value = false
  try {
    const id = props.review?.id
    const res = await api('/api/v1/books/' + props.bookId + '/reader-reviews' + (id ? '/' + encodeURIComponent(id) : ''), {
      method: id ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(draft.value),
    })
    if (!res.ok) throw new Error('Review save failed')
    open.value = false
    emit('saved')
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <DialogRoot :open="open" @update:open="toggle">
    <DialogTrigger
      class="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
    >
      <component :is="review ? Pencil : Plus" class="size-4" aria-hidden="true" />{{
        t(review ? 'book.detail.reviews.edit' : 'book.detail.reviews.add')
      }}
    </DialogTrigger>
    <DialogPortal
      ><DialogOverlay class="fixed inset-0 z-50 bg-scrim" />
      <DialogContent
        class="fixed left-1/2 top-1/2 z-50 max-h-[90dvh] w-[min(36rem,94vw)] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-xl border bg-background p-5 sm:p-7"
        :aria-describedby="undefined"
      >
        <DialogTitle class="mb-5 text-xl font-semibold">{{ t(review ? 'book.detail.reviews.edit' : 'book.detail.reviews.add') }}</DialogTitle>
        <form class="space-y-4" @submit.prevent="save">
          <label class="block text-sm font-medium"
            >{{ t('book.detail.reviews.author')
            }}<input v-model="draft.author" required maxlength="200" class="mt-1 block w-full rounded-md border bg-background px-3 py-2"
          /></label>
          <label class="block text-sm font-medium"
            >{{ t('book.detail.reviews.body')
            }}<textarea
              v-model="draft.text"
              required
              maxlength="100000"
              rows="7"
              class="mt-1 block w-full rounded-md border bg-background px-3 py-2 leading-6"
            />
          </label>
          <label class="block text-sm font-medium"
            >{{ t('book.detail.reviews.link')
            }}<input
              v-model="draft.url"
              type="url"
              required
              pattern="https://.+"
              placeholder="https://"
              class="mt-1 block w-full rounded-md border bg-background px-3 py-2"
          /></label>
          <p v-if="failed" role="alert" class="text-sm text-destructive">{{ t('book.detail.reviews.saveFailed') }}</p>
          <footer class="flex justify-end gap-2 border-t pt-4">
            <DialogClose type="button" :disabled="busy" class="rounded-md px-3 py-2 text-sm hover:bg-muted">{{
              t('common.cancel')
            }}</DialogClose><button :disabled="busy" class="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
              {{ t('common.save') }}
            </button>
          </footer>
        </form></DialogContent
      ></DialogPortal
    ></DialogRoot
  >
</template>
