<script setup lang="ts">
import { useUiStore } from '@/stores/ui'
import BaseModal from './BaseModal.vue'

const ui = useUiStore()
</script>

<template>
  <BaseModal
    :open="Boolean(ui.confirmState)"
    :title="ui.confirmState?.title || '请确认'"
    :closable="true"
    @close="ui.resolveConfirm(false)"
  >
    <div style="white-space: pre-line; line-height: 1.7">{{ ui.confirmState?.message }}</div>
    <template #footer>
      <button class="btn gho" type="button" @click="ui.resolveConfirm(false)">
        {{ ui.confirmState?.cancelText || '取消' }}
      </button>
      <button
        class="btn"
        :class="ui.confirmState?.danger ? 'dan' : 'pri'"
        type="button"
        @click="ui.resolveConfirm(true)"
      >
        {{ ui.confirmState?.confirmText || '确认' }}
      </button>
    </template>
  </BaseModal>
</template>
