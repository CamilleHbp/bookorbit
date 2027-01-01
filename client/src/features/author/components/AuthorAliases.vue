<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AuthorDetail } from '@bookorbit/types'
import { changeAuthorAlias, fetchAuthors } from '../api/author'

const props = defineProps<{ author: AuthorDetail; canManage: boolean; editing?: boolean }>()
const emit = defineEmits<{ updated: [author: AuthorDetail] }>()
const credit = defineModel<number | null>({ required: true })
const { t } = useI18n()
const names = computed(() => [props.author, ...(props.author.aliases ?? [])])
const alternateNames = computed(() => props.author.aliases?.map((entry) => entry.name).join(', '))
const query = ref('')
const suggestions = ref<string[]>([])
const saving = ref(false)
const failed = ref(false)
watch(query, (value, _, cleanup) => {
  suggestions.value = []
  failed.value = false
  if (!value.trim() || !props.canManage) return
  let current = true
  const timer = setTimeout(async () => {
    try {
      const page = await fetchAuthors({ q: value.trim(), page: 0, size: 15, sort: 'name', order: 'asc', libraryId: null })
      if (current) suggestions.value = page.items.filter((item) => !names.value.some((entry) => entry.id === item.id)).map((item) => item.name)
    } catch {
      if (current) suggestions.value = []
    }
  }, 250)
  cleanup(() => {
    current = false
    clearTimeout(timer)
  })
})
async function change(name: string, linked: boolean) {
  if (!name.trim() || saving.value) return
  saving.value = true
  failed.value = false
  try {
    const updated = await changeAuthorAlias(props.author.id, { name: name.trim(), linked })
    query.value = ''
    emit('updated', updated)
  } catch {
    failed.value = true
  } finally {
    saving.value = false
  }
}
function link() {
  void change(query.value, true)
}
</script>

<template>
  <section
    v-if="names.length > 1 || canManage"
    class="my-4 flex min-w-0 flex-wrap items-center gap-x-5 gap-y-3 text-sm"
    :aria-label="t('author.header.aliases.title')"
  >
    <p v-if="!editing && author.aliases?.length" class="basis-full break-words text-muted-foreground">
      {{ t('author.header.aliases.also', { names: alternateNames }) }}
    </p>
    <label v-if="!editing && names.length > 1" class="flex min-w-0 flex-wrap items-center gap-2">
      <span class="font-medium">{{ t('author.header.aliases.credit') }}</span>
      <select v-model="credit" class="min-w-0 max-w-full rounded-md border border-border bg-background px-3 py-2 text-foreground">
        <option :value="null">{{ t('author.header.aliases.all') }}</option>
        <option v-for="entry in names" :key="entry.id" :value="entry.id">{{ entry.name }}</option>
      </select>
    </label>
    <details v-if="canManage" :open="editing" class="min-w-0 flex-auto open:basis-full">
      <summary class="w-fit cursor-pointer py-2 font-medium text-primary hover:underline">
        {{ editing ? t('author.header.aliases.title') : t('author.header.aliases.manage') }}
      </summary>
      <div class="max-w-xl space-y-3">
        <div v-for="entry in author.aliases" :key="entry.id" class="flex items-center justify-between gap-3 border-b border-border py-2">
          <span class="break-all">{{ entry.name }}</span>
          <button
            type="button"
            class="shrink-0 px-2 py-1 text-muted-foreground hover:text-foreground"
            :disabled="saving"
            :aria-label="t('author.header.aliases.unlink') + ' ' + entry.name"
            @click="change(entry.name, false)"
          >
            {{ t('author.header.aliases.unlink') }}
          </button>
        </div>
        <form class="flex flex-wrap gap-2" @submit.prevent="link">
          <input
            v-model="query"
            list="alias-suggestions"
            maxlength="500"
            required
            :disabled="saving"
            class="min-w-0 flex-auto rounded-md border border-border bg-background px-3 py-2"
            :aria-label="t('author.header.aliases.name')"
            :placeholder="t('author.header.aliases.name')"
          />
          <datalist id="alias-suggestions"><option v-for="name in suggestions" :key="name" :value="name" /></datalist>
          <button
            type="submit"
            class="rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground disabled:opacity-50"
            :disabled="saving || !query.trim()"
          >
            {{ t('author.header.aliases.link') }}
          </button>
        </form>
        <p class="text-sm text-muted-foreground">{{ editing ? t('author.header.aliases.editHint') : t('author.header.aliases.hint') }}</p>
        <p v-if="failed" role="alert" class="text-sm text-destructive">{{ t('author.header.aliases.error') }}</p>
      </div>
    </details>
  </section>
</template>
