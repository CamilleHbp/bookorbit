<script setup lang="ts">
import { computed } from 'vue'
import { Eye, EyeOff } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useSessionCoverVisibility } from '@/composables/useSessionCoverVisibility'

const { t } = useI18n()
const { hideSensitiveCovers, overridden, toggle } = useSessionCoverVisibility()
const label = computed(() => (hideSensitiveCovers.value ? t('book.sensitiveCover.showSession') : t('book.sensitiveCover.hideSession')))
</script>

<template>
  <Tooltip>
    <TooltipTrigger as-child>
      <button
        type="button"
        :aria-label="label"
        class="grid size-9 shrink-0 place-items-center rounded-md hover:bg-(--shell-accent-wash) focus-visible:outline-2 focus-visible:outline-ring md:size-7"
        :class="{ 'bg-(--shell-accent-wash) text-primary': overridden }"
        @click="toggle"
      >
        <EyeOff v-if="hideSensitiveCovers" :size="17" aria-hidden="true" />
        <Eye v-else :size="17" aria-hidden="true" />
      </button>
    </TooltipTrigger>
    <TooltipContent side="bottom">{{ label }}</TooltipContent>
  </Tooltip>
</template>
