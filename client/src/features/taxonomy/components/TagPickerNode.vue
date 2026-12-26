<script setup lang="ts">
import { computed, nextTick, ref, watch, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { breakpointsTailwind, useBreakpoints } from '@vueuse/core'
import { Pencil, SquareMinus, SquarePlus } from '@lucide/vue'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { saveTagDescription, TaxonomyRequestError } from '../api/taxonomy'
import { Permission, type TaxonomyName } from '@bookorbit/types'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatNumber } from '@/i18n/formatters'
import { useTagBranch } from '../composables/useTagBranch'

const props = defineProps<{
  item: TaxonomyName
  selected: string[]
  excluded?: string[]
  libraryId?: number | null
  depth?: number
  sort?: 'name' | 'bookCount'
  order?: 'asc' | 'desc'
}>()
const emit = defineEmits<{ select: [name: string] }>()
const { t } = useI18n()
const id = useId()
const open = ref(false)
const { hasPermission, isDemoRestrictedAccount } = usePermissions()
const editable = computed(() => hasPermission(Permission.LibraryEditMetadata) && !isDemoRestrictedAccount.value)
const description = ref(props.item.description ?? '')
watch(
  () => props.item,
  (item) => {
    description.value = item.description ?? ''
  },
)
const previous = ref('')
const draft = ref('')
const editing = ref(false)
const saving = ref(false)
const error = ref('')
const editor = ref<HTMLTextAreaElement>()
const trigger = ref<HTMLButtonElement>()
const editLabel = computed(() => t(description.value ? 'taxonomy.index.editDescription' : 'taxonomy.index.addDescription', { name: props.item.name }))
async function edit() {
  if (editing.value) {
    editor.value?.focus()
    return
  }
  open.value = false
  previous.value = description.value
  draft.value = previous.value
  error.value = ''
  editing.value = true
  await nextTick()
  editor.value?.focus()
}
async function closeEditor() {
  if (saving.value) return
  editing.value = false
  await nextTick()
  trigger.value?.focus()
}
async function save() {
  if (saving.value) return
  saving.value = true
  error.value = ''
  const text = draft.value.trim()
  try {
    await saveTagDescription({ name: props.item.name, description: text, previous: previous.value })
    description.value = text
  } catch (e) {
    error.value = t(e instanceof TaxonomyRequestError && e.status === 409 ? 'taxonomy.index.descriptionConflict' : 'taxonomy.index.descriptionError')
  } finally {
    saving.value = false
  }
  if (!error.value) await closeEditor()
}
function handleFocus(event: FocusEvent) {
  if ((event.target as HTMLInputElement).matches(':focus-visible')) open.value = true
}
function handleBlur() {
  open.value = false
}
const { lg } = useBreakpoints(breakpointsTailwind)
const { expanded, children, pending, more, failed, toggle, load } = useTagBranch(props)
const inherited = computed(() => props.selected.some((name) => props.item.name.startsWith(name + '.')))
const covered = computed(() => inherited.value || props.selected.includes(props.item.name))
const omitted = computed(() => props.excluded?.some((name) => name === props.item.name || props.item.name.startsWith(name + '.')))
const partial = computed(() => (covered.value ? (props.excluded ?? []) : props.selected).some((name) => name.startsWith(props.item.name + '.')))
const checked = computed(() => covered.value && !omitted.value && !partial.value)
const atLimit = computed(
  () => !partial.value && (inherited.value ? checked.value && props.excluded?.length === 50 : !checked.value && props.selected.length >= 50),
)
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
          class="group/row flex min-h-10 items-center rounded-md hover:bg-accent focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring"
          :class="checked ? 'bg-accent text-accent-foreground' : ''"
        >
          <label class="flex min-h-10 min-w-0 cursor-pointer items-center gap-2 py-1.5 ps-1 text-sm">
            <input
              :id="`check-${id}`"
              type="checkbox"
              class="size-4 shrink-0 accent-primary"
              :aria-label="item.name"
              :aria-describedby="description ? `description-${id}` : undefined"
              :checked="checked"
              :indeterminate="partial"
              :disabled="atLimit"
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
          <button
            v-if="editable"
            ref="trigger"
            class="grid size-9 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-fine:opacity-0 pointer-fine:group-hover/row:opacity-100 pointer-fine:group-focus-within/row:opacity-100"
            type="button"
            :aria-label="editLabel"
            :aria-expanded="editing"
            @click="edit"
          >
            <Pencil :size="15" aria-hidden="true" />
          </button>
          <label
            :for="`check-${id}`"
            class="flex min-h-10 shrink-0 grow cursor-pointer items-center justify-end ps-2 pe-2 text-xs text-muted-foreground tabular-nums"
            >{{ formatNumber(item.bookCount) }}</label
          >
        </div>
      </TooltipTrigger>
      <TooltipContent
        v-if="!editing"
        :side="lg ? 'right' : 'bottom'"
        :collision-padding="12"
        class="max-w-[min(20rem,80vw)] wrap-anywhere px-3 py-2 text-start text-pretty leading-relaxed"
      >
        <span class="block font-semibold">{{ item.name }}</span>
        <span v-if="description" class="mt-1 block">{{ description }}</span>
      </TooltipContent>
    </Tooltip>
    <span v-if="description" :id="`description-${id}`" class="sr-only">{{ description }}</span>
    <form v-if="editing && editable" class="space-y-2 px-1 pb-3 pt-1 text-sm" @submit.prevent="save" @keydown.esc.stop.prevent="closeEditor">
      <label class="block font-medium" :for="`editor-${id}`">{{ t('taxonomy.index.description') }}</label>
      <textarea
        :id="`editor-${id}`"
        ref="editor"
        v-model="draft"
        class="block w-full resize-y rounded-md border border-input bg-background p-2 focus-visible:ring-2 focus-visible:ring-ring"
        rows="5"
        maxlength="2000"
        :disabled="saving"
      />
      <p v-if="error" role="alert" class="text-destructive">{{ error }}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <button type="button" class="min-h-9 rounded-md px-3 hover:bg-accent" :disabled="saving" @click="closeEditor">
          {{ t('common.cancel') }}
        </button>
        <button
          type="submit"
          class="min-h-9 rounded-md bg-primary px-3 font-medium text-primary-foreground disabled:opacity-50"
          :disabled="saving || draft.trim() === previous"
        >
          {{ t('common.save') }}
        </button>
      </div>
    </form>
    <ul v-if="item.id < 0" v-show="expanded" :id="id" class="border-s border-border" :class="(depth ?? 0) < 5 ? 'ms-5' : ''" :aria-busy="pending">
      <TagPickerNode
        v-for="child in children"
        :key="child.name"
        :item="child"
        :sort="sort"
        :order="order"
        :depth="(depth ?? 0) + 1"
        :selected="selected"
        :excluded="excluded"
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
