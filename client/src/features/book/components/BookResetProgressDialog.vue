<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import { useProgressReset } from '../composables/useProgressReset'

const { t } = useI18n()
const { request, busy, confirm, cancel } = useProgressReset()

async function handleConfirm() {
  const result = await confirm()
  if (result === true) toast.success(t('book.actions.resetReadingProgressSuccess'))
  if (result === false) toast.error(t('book.actions.resetReadingProgressError'))
}
</script>

<template>
  <ConfirmDialog
    v-if="request"
    open
    :busy="busy"
    :title="t('book.actions.resetReadingProgress')"
    :description="t('book.actions.resetReadingProgressConfirm', { title: request.title })"
    :confirm-label="t('book.actions.resetReadingProgress')"
    @confirm="handleConfirm"
    @cancel="cancel"
  />
</template>
