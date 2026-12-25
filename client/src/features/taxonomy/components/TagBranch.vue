<script setup lang="ts">
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronRight } from '@lucide/vue'
import type { TaxonomyIndexSort, TaxonomyName } from '@bookorbit/types'
import { formatNumber } from '@/i18n/formatters'
import type { SortDirection } from '../api/taxonomy'
import { useTagBranch } from '../composables/useTagBranch'
import { taxonomyLocation } from '../lib/taxonomy-text'

const props = defineProps<{
  kind?: 'genre' | 'tag'
  item: TaxonomyName
  libraryId?: number | null
  sort?: TaxonomyIndexSort
  order?: SortDirection
  row?: boolean
  cloud?: boolean
  depth?: number
}>()
const { t } = useI18n()
const id = useId()
const { expanded, children, pending, more, failed, toggle, load } = useTagBranch(props)
const label = computed(() => {
  if (!props.depth) return props.item.name
  const leaf = props.item.name.split('.').at(-1) || props.item.name
  return props.kind === 'genre' ? leaf.replaceAll('-', ' ').replace(/^./u, (first) => first.toLocaleUpperCase()) : leaf
})
const toggleLabel = computed(() =>
  t(
    props.kind === 'genre'
      ? expanded.value
        ? 'taxonomy.index.collapseGenre'
        : 'taxonomy.index.expandGenre'
      : expanded.value
        ? 'taxonomy.index.collapseBranch'
        : 'taxonomy.index.expandBranch',
    { name: props.item.name },
  ),
)
</script>

<template>
  <div class="min-w-0 max-w-full" :class="{ 'w-full': cloud && expanded, 'border-b border-border last:border-b-0': row }">
    <div class="relative flex min-w-0 items-center" :class="{ 'rounded-full bg-surface-3 w-fit max-w-full': cloud }">
      <button
        v-if="item.id < 0"
        type="button"
        class="inline-flex size-10 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        :class="{ 'absolute start-3 z-10': row }"
        :aria-label="toggleLabel"
        :aria-expanded="expanded"
        :aria-controls="id"
        @click="toggle"
      >
        <ChevronRight :size="17" :class="expanded ? 'rotate-90' : 'rtl:rotate-180'" aria-hidden="true" />
      </button>
      <span v-else class="size-10 shrink-0" aria-hidden="true" />
      <div v-if="row" class="min-w-0 flex-1"><slot /></div>
      <RouterLink
        v-else
        :to="taxonomyLocation(kind ?? 'tag', item, libraryId)"
        :title="item.name"
        :aria-label="t('taxonomy.index.rowLabel', { name: item.name, count: item.bookCount })"
        class="flex min-h-10 min-w-0 flex-1 items-center justify-between gap-3 rounded-md ps-2 pe-3 text-sm font-medium hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span class="truncate">{{ label }}</span>
        <span class="text-xs text-muted-foreground tabular-nums">{{ formatNumber(item.bookCount) }}</span>
      </RouterLink>
    </div>
    <div
      v-if="item.id < 0"
      v-show="expanded"
      :id="id"
      class="border-s border-border"
      :class="row ? 'table-children' : (depth ?? 0) < 5 ? 'ms-5' : ''"
      :aria-busy="pending"
    >
      <TagBranch
        v-for="child in children"
        :key="child.name"
        :kind="kind"
        :item="child"
        :depth="(depth ?? 0) + 1"
        :library-id="libraryId"
        :sort="sort"
        :order="order"
      />
      <div v-if="pending" role="status" class="px-4 py-2 text-sm text-muted-foreground">{{ t('common.loading') }}</div>
      <button v-else-if="failed || more" type="button" class="min-h-10 px-4 text-sm text-primary hover:underline" @click="load">
        {{ failed ? t('common.retry') : t(kind === 'genre' ? 'taxonomy.index.moreGenres' : 'taxonomy.index.moreTags') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
/* Align child labels and counts with the responsive name and books columns. */
.table-children {
  margin-inline: 48px 0;
  padding-bottom: 6px;
}
@media (min-width: 850px) {
  .table-children {
    margin-inline: 80px 206px;
  }
}
@media (min-width: 1200px) {
  .table-children {
    margin-inline: 92px 328px;
  }
}
</style>
