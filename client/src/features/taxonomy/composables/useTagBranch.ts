import { ref, watch } from 'vue'
import type { TaxonomyIndexSort, TaxonomyName } from '@bookorbit/types'
import { fetchTaxonomyPage, type SortDirection } from '../api/taxonomy'

export function useTagBranch(props: {
  kind?: 'genre' | 'tag'
  item: TaxonomyName
  libraryId?: number | null
  sort?: TaxonomyIndexSort
  order?: SortDirection
}) {
  const expanded = ref(false)
  const children = ref<TaxonomyName[]>([])
  const pending = ref(false)
  const failed = ref(false)
  const more = ref(true)
  let page = 0
  let generation = 0

  async function load() {
    if (pending.value || !more.value) return
    const token = ++generation
    pending.value = true
    failed.value = false
    try {
      const result = await fetchTaxonomyPage(props.kind ?? 'tag', {
        tagGrouping: 'root',
        tagParent: props.item.name,
        libraryId: props.libraryId,
        sort: props.sort ?? 'name',
        order: props.order ?? 'asc',
        page,
        size: 50,
      })
      if (token !== generation) return
      children.value.push(...result.items)
      page++
      more.value = result.items.length > 0 && children.value.length < result.total
    } catch {
      if (token === generation) failed.value = true
    } finally {
      if (token === generation) pending.value = false
    }
  }

  function toggle() {
    expanded.value = !expanded.value
    if (expanded.value && !page) void load()
  }

  watch(
    () => [props.item.name, props.libraryId, props.sort, props.order] as const,
    () => {
      generation++
      page = 0
      children.value = []
      pending.value = failed.value = expanded.value = false
      more.value = true
    },
  )

  return { expanded, children, pending, more, failed, toggle, load }
}
