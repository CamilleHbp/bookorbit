<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription, DialogTrigger, DialogClose } from 'reka-ui'
import { ArrowUpRight, Star } from '@lucide/vue'
import type { BookDetail, ReaderReview } from '@bookorbit/types'
import { useReaderReviews } from '@/features/book/composables/useReaderReviews'

import ReaderReviewEditor from './ReaderReviewEditor.vue'
import { MAX_READER_REVIEWS } from '@bookorbit/types'
import { useLibraryPermissions } from '@/features/library/composables/useLibraryPermissions'
const { hasLibraryPermission } = useLibraryPermissions()
const editable = computed(() => hasLibraryPermission('library_edit_metadata', props.book.libraryId, 'editor'))
const props = defineProps<{ book: BookDetail }>()
const { t } = useI18n()
const { reviews, state, retry } = useReaderReviews(computed(() => props.book.id))
const limit = ref(8)
const visible = computed(() => reviews.value.slice(0, limit.value))
const goodreadsUrl = computed(() => {
  const id = props.book.providerIds?.goodreads
  return id && /^\d+$/.test(id) ? 'https://www.goodreads.com/book/show/' + id + '#CommunityReviews' : null
})
const kindLabels: Record<ReaderReview['kind'], string> = {
  review: 'book.detail.reviews.full',
  summary: 'book.detail.reviews.summary',
  excerpt: 'book.detail.reviews.excerpt',
}
function showMore() {
  limit.value += 8
}
</script>

<template>
  <section class="mx-auto w-full max-w-3xl px-1 pb-12 sm:px-5" aria-labelledby="reader-reviews-heading">
    <header class="space-y-1 border-b border-border pb-4">
      <h2 id="reader-reviews-heading" class="break-words text-2xl font-semibold tracking-tight text-foreground">
        {{ book.title || t('book.detail.reviews.heading') }}
      </h2>
      <p v-if="state === 'ready' && reviews.length" class="text-sm tabular-nums text-muted-foreground">
        {{ t('book.detail.reviews.count', { count: reviews.length }) }}
      </p>
      <ReaderReviewEditor
        v-if="editable && state === 'ready' && reviews.length < MAX_READER_REVIEWS"
        :key="book.id"
        :book-id="book.id"
        @saved="retry"
      />
    </header>
    <p v-if="state === 'loading'" role="status" class="py-6 text-sm text-muted-foreground">{{ t('book.detail.reviews.loading') }}</p>
    <div v-else-if="state === 'error'" class="space-y-3 py-6">
      <p role="alert" class="text-sm">{{ t('book.detail.reviews.error') }}</p>
      <button
        type="button"
        class="rounded-md border border-input px-3 py-2 text-sm font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        @click="retry"
      >
        {{ t('book.detail.reviews.retry') }}
      </button>
    </div>
    <div v-else-if="!reviews.length" class="space-y-3 py-6">
      <p class="text-sm text-muted-foreground">{{ t('book.detail.reviews.empty') }}</p>
      <a
        v-if="goodreadsUrl"
        :href="goodreadsUrl"
        target="_blank"
        rel="noopener noreferrer"
        class="inline-flex items-center gap-1 text-sm font-medium underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
        >{{ t('book.detail.reviews.goodreads') }}<ArrowUpRight aria-hidden="true" class="size-4"
      /></a>
    </div>
    <template v-else>
      <ol class="divide-y divide-border">
        <li v-for="review in visible" :key="review.source + ':' + review.id" class="py-5 sm:py-6">
          <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h3 dir="auto" class="min-w-0 break-words text-base font-semibold text-foreground">{{ review.author }}</h3>
            <span
              v-if="review.rating"
              class="inline-flex shrink-0 items-center gap-1 text-sm tabular-nums"
              :aria-label="t('book.detail.reviews.rating', { rating: review.rating })"
              ><Star aria-hidden="true" class="size-3.5 text-muted-foreground" />{{ review.rating }} / 5</span
            >
          </div>
          <DialogRoot v-if="review.kind === 'review'">
            <DialogTrigger class="mt-2 block w-full rounded-sm text-start focus-visible:ring-2 focus-visible:ring-ring">
              <span dir="auto" class="line-clamp-3 max-w-[68ch] whitespace-pre-line break-words leading-7">{{
                review.text.length > 360 ? review.text.slice(0, 360).trimEnd() + '…' : review.text
              }}</span>
              <span class="text-sm underline underline-offset-4">{{ t('book.detail.reviews.readOriginal') }}</span>
            </DialogTrigger>
            <DialogPortal>
              <DialogOverlay class="fixed inset-0 z-50 bg-scrim" />
              <DialogContent
                class="fixed left-1/2 top-1/2 z-50 flex max-h-[85dvh] w-[min(42rem,92vw)] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-xl border bg-background p-5 shadow-lg sm:p-7"
              >
                <DialogTitle class="text-xl font-semibold">{{ review.author }}</DialogTitle>
                <DialogDescription class="text-sm text-muted-foreground">{{ book.title }} · {{ review.source }}</DialogDescription>
                <p tabindex="0" dir="auto" class="overflow-auto whitespace-pre-line break-words leading-7">{{ review.text }}</p>
                <details v-if="review.spoilerText" class="overflow-auto">
                  <summary>{{ t('book.detail.reviews.spoilers') }}</summary>
                  <p dir="auto" class="whitespace-pre-line break-words leading-7">{{ review.spoilerText }}</p>
                </details>
                <footer class="flex items-center justify-between border-t pt-3">
                  <a :href="review.url" target="_blank" rel="noopener noreferrer" class="underline">{{ review.source }}</a><DialogClose
                    class="rounded-md border px-3 py-1"
                    >{{ t('common.close') }}</DialogClose
                  >
                </footer>
              </DialogContent>
            </DialogPortal>
          </DialogRoot>
          <p v-else-if="review.kind === 'excerpt'" dir="auto" class="mt-2 line-clamp-3 max-w-[68ch] leading-7">{{ review.text }}</p>
          <div class="mt-2 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
            <span v-if="review.kind === 'review'">{{ t(kindLabels[review.kind]) }}</span>
            <span v-if="review.kind === 'review'" aria-hidden="true">·</span>
            <a
              :href="review.url"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-0.5 rounded-xs py-1 font-medium underline decoration-border underline-offset-4 hover:text-foreground hover:decoration-current focus-visible:ring-2 focus-visible:ring-ring"
              >{{ review.kind === 'review' ? review.source : t('book.detail.reviews.fullLink', { source: review.source })
              }}<ArrowUpRight aria-hidden="true" class="size-3.5"
            /></a>
            <ReaderReviewEditor v-if="editable" :book-id="book.id" :review="review" @saved="retry" />
          </div>
        </li>
      </ol>
      <button
        v-if="visible.length < reviews.length"
        type="button"
        class="rounded-md border border-input px-4 py-2 text-sm font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        @click="showMore"
      >
        {{ t('book.detail.reviews.more') }}
      </button>
    </template>
  </section>
</template>
