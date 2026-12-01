<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ArrowUpRight, Star } from '@lucide/vue'
import type { BookDetail, ReaderReview } from '@bookorbit/types'
import { useReaderReviews } from '@/features/book/composables/useReaderReviews'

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
          <p dir="auto" class="mt-2 max-w-[68ch] whitespace-pre-line break-words text-base leading-7 text-foreground">{{ review.text }}</p>
          <div class="mt-2 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
            <span>{{ t(kindLabels[review.kind]) }}</span>
            <span aria-hidden="true">·</span>
            <a
              :href="review.url"
              target="_blank"
              rel="noopener noreferrer"
              :aria-label="t('book.detail.reviews.open', { author: review.author, source: review.source })"
              class="inline-flex items-center gap-0.5 rounded-xs py-1 font-medium underline decoration-border underline-offset-4 hover:text-foreground hover:decoration-current focus-visible:ring-2 focus-visible:ring-ring"
              >{{ review.kind === 'review' ? review.source : t('book.detail.reviews.fullLink', { source: review.source })
              }}<ArrowUpRight aria-hidden="true" class="size-3.5"
            /></a>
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
