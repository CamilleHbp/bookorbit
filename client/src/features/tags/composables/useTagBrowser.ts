import { computed, onActivated, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { TaxonomyName, GroupRule, SortSpec } from '@bookorbit/types'
import { fetchTaxonomyPage } from '@/features/taxonomy/api/taxonomy'
import { useNestedTags } from '@/features/taxonomy/composables/useNestedTags'
import { useBookWindow } from '@/features/book/composables/useBookWindow'
import { useViewSearch } from '@/features/book/composables/useViewSearch'

export function useTagBrowser() {
  const route = useRoute()
  const router = useRouter()
  const selected = computed(() => {
    const value = route.query.tag
    return [
      ...new Set(
        (Array.isArray(value) ? value : [value]).filter((tag): tag is string => typeof tag === 'string' && tag.length > 0 && tag.length <= 200),
      ),
    ].slice(0, 50)
  })
  const match = computed(() => (route.query.match === 'any' ? 'any' : 'all'))
  function toggleTag(name: string) {
    // One parent filter covers the entire branch, including descendants that haven't loaded.
    const next = selected.value.filter((tag) => tag !== name && !tag.startsWith(name + '.'))
    if (!selected.value.includes(name)) {
      if (next.length >= 50) return
      next.push(name)
    }
    void router.push({ query: { ...route.query, tag: next.length ? next : undefined } })
  }
  function clearTags() {
    void router.push({ query: { ...route.query, tag: undefined } })
  }
  function setMatch(event: Event) {
    const value = (event.target as HTMLSelectElement).value
    void router.push({ query: { ...route.query, match: value === 'any' ? 'any' : undefined } })
  }
  const tagSearch = ref('')
  const tagSort = ref<'bookCount' | 'name'>('bookCount')
  const tagOrder = computed(() => (tagSort.value === 'name' ? 'asc' : 'desc'))
  const { showNestedTags } = useNestedTags()
  const libraryId = computed(() => {
    const id = Number(route.query.libraryId)
    return Number.isSafeInteger(id) && id > 0 ? id : null
  })
  const appliedSearch = ref('')
  const page = ref(1)
  const tags = ref<TaxonomyName[]>([])
  const tagTotal = ref(0)
  const rowTotal = ref(0)
  const tagsLoading = ref(false)
  const tagsError = ref(false)
  const totalPages = computed(() => Math.max(1, Math.ceil(rowTotal.value / 30)))
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  async function loadTags() {
    const request = ++generation
    tagsLoading.value = true
    tagsError.value = false
    try {
      const result = await fetchTaxonomyPage('tag', {
        tagGrouping: showNestedTags.value || appliedSearch.value ? undefined : 'root',
        q: appliedSearch.value || undefined,
        sort: tagSort.value,
        order: tagOrder.value,
        libraryId: libraryId.value,
        page: page.value - 1,
        size: 30,
      })
      if (request !== generation) return
      tags.value = result.items
      rowTotal.value = result.total
      tagTotal.value = appliedSearch.value ? result.total : result.totals.tag
      if (page.value > totalPages.value) page.value = totalPages.value
    } catch {
      if (request === generation) tagsError.value = true
    } finally {
      if (request === generation) tagsLoading.value = false
    }
  }
  function previousPage() {
    page.value = Math.max(1, page.value - 1)
  }
  function nextPage() {
    page.value = Math.min(totalPages.value, page.value + 1)
  }
  watch(page, loadTags, { immediate: true })
  watch([libraryId, showNestedTags, appliedSearch, tagSort], () => {
    if (page.value === 1) void loadTags()
    else page.value = 1
  })
  watch(tagSearch, () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      appliedSearch.value = tagSearch.value.trim()
    }, 250)
  })
  let activated = false
  onActivated(() => {
    if (activated) void loadTags()
    activated = true
  })
  onUnmounted(() => {
    generation++
    clearTimeout(timer)
  })

  const { searchQuery, debouncedQuery } = useViewSearch()
  const sortKey = ref('title')
  const filter = computed<GroupRule | undefined>(() =>
    selected.value.length
      ? {
          type: 'group',
          join: 'AND',
          rules: [{ type: 'rule', field: 'tag', operator: match.value === 'any' ? 'includesAny' : 'includesAll', value: selected.value }],
        }
      : undefined,
  )
  const query = computed(() => ({
    filter: filter.value,
    q: debouncedQuery.value || undefined,
    sort: [{ field: sortKey.value, dir: sortKey.value === 'title' ? 'asc' : 'desc' }] as SortSpec[],
  }))
  const endpoint = computed(() => (libraryId.value ? `/api/v1/libraries/${libraryId.value}/books` : '/api/v1/books/query'))
  const books = useBookWindow({ endpoint, query })
  function loadMore() {
    return books.ensureRange(books.contiguousPrefix.value.length, books.contiguousPrefix.value.length + 99)
  }
  return {
    selected,
    match,
    toggleTag,
    clearTags,
    setMatch,
    tagSearch,
    tagSort,
    tagOrder,
    tags,
    tagTotal,
    tagsLoading,
    tagsError,
    libraryId,
    showNestedTags,
    page,
    totalPages,
    loadTags,
    previousPage,
    nextPage,
    searchQuery,
    sortKey,
    books,
    loadMore,
  }
}
