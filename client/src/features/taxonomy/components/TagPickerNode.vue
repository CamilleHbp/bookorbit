<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { breakpointsTailwind, useBreakpoints } from '@vueuse/core'
import { SquareMinus, SquarePlus } from '@lucide/vue'
import type { TaxonomyName } from '@bookorbit/types'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatNumber } from '@/i18n/formatters'
import { useTagBranch } from '../composables/useTagBranch'

const props = defineProps<{
  item: TaxonomyName
  selected: string[]
  libraryId?: number | null
  depth?: number
}>()
const emit = defineEmits<{ select: [name: string] }>()
const { t } = useI18n()
const id = useId()
const open = ref(false)
function handleFocus(event: FocusEvent) {
  if ((event.target as HTMLInputElement).matches(':focus-visible')) open.value = true
}
function handleBlur() {
  open.value = false
}
const { lg } = useBreakpoints(breakpointsTailwind)
const { expanded, children, pending, more, failed, toggle, load } = useTagBranch(props)
const checked = computed(() => props.selected.includes(props.item.name))
const partial = computed(() => !checked.value && props.selected.some((name) => name.startsWith(props.item.name + '.')))
const label = computed(() => (props.depth ? props.item.name.split('.').at(-1) || props.item.name : props.item.name))
const toggleLabel = computed(() => t(expanded.value ? 'taxonomy.index.collapseBranch' : 'taxonomy.index.expandBranch', { name: props.item.name }))
function select(name: string) {
  emit('select', name)
}
function handleChange() {
  select(props.item.name)
}
</script>

<template>
  <li>
    <Tooltip v-model:open="open" :delay-duration="250">
      <TooltipTrigger as-child>
        <div
          class="flex min-h-10 items-center rounded-md hover:bg-accent focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring"
          :class="checked ? 'bg-accent text-accent-foreground' : ''"
        >
          <label class="flex min-h-10 min-w-0 cursor-pointer items-center gap-2 py-1.5 ps-1 text-sm">
            <input
              :id="`check-${id}`"
              type="checkbox"
              class="size-4 shrink-0 accent-primary"
              :aria-label="item.name"
              :aria-describedby="item.description ? `description-${id}` : undefined"
              :checked="checked"
              :indeterminate="partial"
              :disabled="selected.length >= 50 && !checked"
              @focus="handleFocus"
              @blur="handleBlur"
              @change="handleChange"
            />
            <span class="min-w-0 flex-1 wrap-anywhere">{{ label }}</span>
          </label>
          <button
            v-if="item.id < 0"
            type="button"
            class="grid size-9 shrink-0 place-items-center rounded-md text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            :title="toggleLabel"
            :aria-label="toggleLabel"
            :aria-expanded="expanded"
            :aria-controls="id"
            @click="toggle"
          >
            <component :is="expanded ? SquareMinus : SquarePlus" :size="16" aria-hidden="true" />
          </button>
          <label
            :for="`check-${id}`"
            class="flex min-h-10 shrink-0 grow cursor-pointer items-center justify-end ps-2 pe-2 text-xs text-muted-foreground tabular-nums"
            >{{ formatNumber(item.bookCount) }}</label
          >
        </div>
      </TooltipTrigger>
      <TooltipContent
        :side="lg ? 'right' : 'bottom'"
        :collision-padding="12"
        class="max-w-[min(20rem,80vw)] wrap-anywhere px-3 py-2 text-start text-pretty leading-relaxed"
      >
        <span class="block font-semibold">{{ item.name }}</span>
        <span v-if="item.description" class="mt-1 block">{{ item.description }}</span>
      </TooltipContent>
    </Tooltip>
    <span v-if="item.description" :id="`description-${id}`" class="sr-only">{{ item.description }}</span>
    <ul v-if="item.id < 0" v-show="expanded" :id="id" class="border-s border-border" :class="(depth ?? 0) < 5 ? 'ms-5' : ''" :aria-busy="pending">
      <TagPickerNode
        v-for="child in children"
        :key="child.name"
        :item="child"
        :depth="(depth ?? 0) + 1"
        :selected="selected"
        :library-id="libraryId"
        @select="select"
      />
      <li v-if="pending" role="status" class="px-4 py-2 text-sm text-muted-foreground">{{ t('common.loading') }}</li>
      <li v-else-if="failed || more">
        <button type="button" class="min-h-10 px-4 text-sm text-primary hover:underline" @click="load">
          {{ failed ? t('common.retry') : t('taxonomy.index.moreTags') }}
        </button>
      </li>
    </ul>
  </li>
</template>
