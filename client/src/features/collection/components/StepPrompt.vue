<script setup lang="ts">
import type { useReadingStep } from '../composables/useReadingStep'
import { outlineButton } from '@/components/browse-header/browse-header'
const props = defineProps<{ session: ReturnType<typeof useReadingStep> }>()
const { step, next, prompt, error, dismiss, finish } = props.session
function advance() {
  void finish(true)
}
function continueBook() {
  void finish(false)
}
function show() {
  prompt.value = true
}
</script>
<template>
  <Teleport to="body"
    ><aside
      v-if="step"
      class="fixed right-3 bottom-16 z-[100] max-w-[min(24rem,92vw)] rounded-lg border bg-background p-2 text-sm text-foreground shadow-lg"
      aria-live="polite"
    >
      <template v-if="prompt"
        ><h2 class="px-2 pt-2 font-semibold">{{ step.label || step.title }}</h2>
        <p class="p-2 whitespace-pre-line">{{ step.instructions }}</p>
        <div class="grid gap-2">
          <button class="rounded-md bg-primary p-3 text-primary-foreground" @click="advance">
            {{ next ? 'Finish and continue to ' + (next.label || next.title) : 'Finish and return to reading order' }}
          </button>
          <button :class="outlineButton" @click="continueBook">Finish and keep reading this book</button
          ><button class="p-2" @click="dismiss">Dismiss</button>
        </div></template
      >
      <button v-else class="px-2 py-1" @click="show">Reading step</button>
      <p v-if="error" role="alert">{{ error }}</p>
    </aside></Teleport
  >
</template>
