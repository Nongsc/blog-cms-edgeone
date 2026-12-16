import { defineStore } from 'pinia'

export interface ToastItem {
  id: number
  message: string
  type: 'success' | 'error' | 'warn' | 'info'
}

export interface ConfirmOptions {
  title?: string
  message: string
  confirmText?: string
  cancelText?: string
  danger?: boolean
}

interface PendingConfirm extends ConfirmOptions {
  resolve: (value: boolean) => void
}

let nextToastId = 1

export const useUiStore = defineStore('ui', {
  state: () => ({
    toasts: [] as ToastItem[],
    confirmState: null as PendingConfirm | null,
  }),
  actions: {
    toast(message: string, type: ToastItem['type'] = 'success', timeout = 3200) {
      const id = nextToastId++
      this.toasts.push({ id, message, type })
      window.setTimeout(() => {
        this.toasts = this.toasts.filter((item) => item.id !== id)
      }, timeout)
    },
    errorMessage(error: unknown, fallback = '操作失败'): string {
      if (error && typeof error === 'object' && 'message' in error) return String((error as { message?: unknown }).message || fallback)
      return fallback
    },
    notifyError(error: unknown, fallback = '操作失败') {
      this.toast(this.errorMessage(error, fallback), 'error', 5000)
    },
    confirm(options: ConfirmOptions): Promise<boolean> {
      return new Promise((resolve) => {
        this.confirmState = { ...options, resolve }
      })
    },
    resolveConfirm(value: boolean) {
      if (this.confirmState) {
        this.confirmState.resolve(value)
        this.confirmState = null
      }
    },
  },
})
