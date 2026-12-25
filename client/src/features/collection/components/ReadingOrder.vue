<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { ListOrdered } from '@lucide/vue'
import { outlineButton } from '@/components/browse-header/browse-header'
import { useReadingOrder, entryUrl } from '../composables/useReadingOrder'
const props = defineProps<{ id: number; owner: boolean }>()
const panel = ref<HTMLDialogElement>()
onMounted(() => {
  if (new URLSearchParams(location.search).get('reading') === '1') open()
})
const { rows, offset, visible, editing, edition, editions, adding, error, busy, page, edit, change, save } = useReadingOrder(props.id)
function open() {
  panel.value?.showModal()
  void page(0)
}
function close() {
  panel.value?.close()
}
function cancel() {
  editing.value = undefined
  error.value = ''
}
function previous() {
  void page(offset.value - 100)
}
function next() {
  void page(offset.value + 100)
}
function submit() {
  void save()
}
function remove() {
  void save(true)
}
function startChanged() {
  if (editing.value) editing.value.end = editing.value.start
}
</script>
<template>
  <button type="button" :class="outlineButton" @click="open"><ListOrdered :size="16" />Reading order</button>
  <Teleport to="body">
    <dialog
      ref="panel"
      class="fixed inset-0 m-auto max-h-[88dvh] w-[min(94vw,46rem)] rounded-xl border bg-background text-foreground shadow-xl backdrop:bg-foreground/30"
      aria-labelledby="order-heading"
    >
      <header class="sticky top-0 z-10 flex items-center justify-between border-b bg-background px-5 py-4">
        <h2 id="order-heading" class="text-lg font-semibold">
          {{ editing ? (adding ? 'Add reading step' : 'Edit reading step') : 'Reading order' }}
        </h2>
        <button type="button" :class="outlineButton" @click="close">Close</button>
      </header>
      <p v-if="error" role="alert" class="px-5 py-3 text-destructive">{{ error }}</p>
      <form v-if="editing" class="grid gap-4 p-5 text-sm" @submit.prevent="submit">
        <strong>{{ editing.title }}</strong>
        <label
          >Edition<select v-model.number="editing.fileId" :disabled="busy" @change="change">
            <option v-for="ed in editions" :key="ed.fileId" :value="ed.fileId">{{ ed.format.toUpperCase() }} · #{{ ed.fileId }}</option>
          </select></label
        >
        <label>Story title<input v-model="editing.label" maxlength="200" :placeholder="editing.title" /></label>
        <template v-if="edition?.format === 'epub'">
          <label
            >First chapter<select v-model="editing.start" @change="startChanged">
              <option value="">Entire book</option>
              <option v-for="c in edition.chapters" :key="c.href" :value="c.href">{{ c.label }}</option>
            </select></label
          >
          <label v-if="editing.start"
            >Read through<select v-model="editing.end">
              <option v-for="c in edition.chapters.slice(edition.chapters.findIndex((x) => x.href === editing?.start))" :key="c.href" :value="c.href">
                {{ c.label }}
              </option>
            </select></label
          >
        </template>
        <template v-else-if="edition">
          <datalist id="pdf-outline">
            <option v-for="(c, i) in edition.chapters" :key="i" :value="c.href">{{ c.label }}</option>
          </datalist>
          <div class="grid grid-cols-2 gap-3">
            <label
              >First page<input
                v-model="editing.start"
                list="pdf-outline"
                inputmode="numeric"
                pattern="[1-9][0-9]*"
                placeholder="Entire PDF"
                @change="startChanged" /></label
            ><label
              >Last page of {{ edition.pages
              }}<input v-model="editing.end" list="pdf-outline" inputmode="numeric" pattern="[1-9][0-9]*" :disabled="!editing.start"
            /></label>
          </div>
        </template>
        <label
          >Reading instructions<textarea v-model="editing.instructions" rows="3" maxlength="1200" placeholder="Where should readers stop?" />
        </label>
        <label>Position<input v-model.number="editing.position" type="number" step="any" min="0" required /></label>
        <p class="text-muted-foreground">Use a number between two positions to place the story between them.</p>
        <div class="sticky bottom-0 flex flex-wrap gap-2 border-t bg-background py-3">
          <button v-if="!adding" type="button" :disabled="busy" class="mr-auto text-destructive" @click="remove">Remove step</button
          ><button type="button" :class="outlineButton" @click="cancel">Cancel</button
          ><button class="rounded-md bg-primary px-4 py-2 text-primary-foreground" :disabled="busy || !edition">Save step</button>
        </div>
      </form>
      <template v-else>
        <p v-if="!visible.length" class="p-5">{{ busy ? 'Loading…' : 'No books in this collection.' }}</p>
        <ol class="divide-y">
          <li v-for="(row, i) in visible" :key="row.id" class="grid grid-cols-[auto_1fr] gap-3 px-5 py-4 text-sm">
            <span class="text-muted-foreground tabular-nums">{{ row.position }}</span>
            <div class="min-w-0 space-y-1 break-words">
              <strong>{{ row.done ? '✓ ' : '' }}{{ row.label || row.title }}</strong>
              <p v-if="row.label" class="text-muted-foreground">{{ row.title }}</p>
              <p v-if="row.start" class="text-muted-foreground">
                {{
                  row.format === 'pdf'
                    ? 'Pages ' + row.start + ' to ' + row.end
                    : [row.firstTitle || row.start, row.end !== row.start ? row.lastTitle || row.end : null].filter(Boolean).join(' to ')
                }}
              </p>
              <p v-if="row.instructions" class="whitespace-pre-line">{{ row.instructions }}</p>
              <p v-if="row.missing" class="text-destructive">Edition changed. Check this link.</p>
              <div class="flex flex-wrap items-center gap-x-4 gap-y-2 pt-2">
                <a
                  v-if="!row.missing && ['epub', 'pdf'].includes(row.format)"
                  :href="entryUrl(id, row, offset + i)"
                  class="font-semibold text-primary"
                  >{{ row.resume ? 'Resume' : row.start ? 'Read selection' : 'Start' }}</a
                >
                <a :href="'/book/' + row.bookId" class="underline">Full book</a>
                <template v-if="owner"
                  ><button type="button" @click="edit(row)">Edit</button><button type="button" @click="edit(row, true)">Add step</button></template
                >
              </div>
            </div>
          </li>
        </ol>
        <footer v-if="offset || rows.length > 100" class="flex justify-between border-t p-4">
          <button :class="outlineButton" :disabled="!offset || busy" @click="previous">Previous</button
          ><button :class="outlineButton" :disabled="rows.length <= 100 || busy" @click="next">Next</button>
        </footer>
      </template>
    </dialog></Teleport
  >
</template>
<style scoped>
label {
  display: grid;
  gap: 0.375rem;
  min-width: 0;
  font-weight: 500;
}
input,
select,
textarea {
  width: 100%;
  min-width: 0;
  border: 1px solid var(--border);
  background: var(--background);
  border-radius: 0.375rem;
  padding: 0.625rem;
  font-weight: 400;
}
button:disabled {
  opacity: 0.55;
}
</style>
