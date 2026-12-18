import { defineStore } from 'pinia'
import { ElMessage, ElMessageBox } from 'element-plus'

export type ToastType = 'success' | 'error' | 'warn' | 'info'

export interface ConfirmOptions {
  title?: string
  message: string
  confirmText?: string
  cancelText?: string
  danger?: boolean
}

/**
 * CMS 的反馈层统一使用 Element Plus 的 ElMessage / ElMessageBox，
 * 这样各页面只需要调用 ui.toast / ui.confirm，不再需要自建的 Toast/Modal 组件。
 */
export const useUiStore = defineStore('ui', {
  actions: {
    toast(message: string, type: ToastType = 'success', timeout = 3200) {
      ElMessage({
        message,
        type: type === 'warn' ? 'warning' : type,
        duration: timeout,
        showClose: true,
        grouping: true,
      })
    },
    errorMessage(error: unknown, fallback = '操作失败'): string {
      if (error && typeof error === 'object' && 'message' in error) return String((error as { message?: unknown }).message || fallback)
      return fallback
    },
    notifyError(error: unknown, fallback = '操作失败') {
      ElMessage({
        message: this.errorMessage(error, fallback),
        type: 'error',
        duration: 5000,
        showClose: true,
      })
    },
    confirm(options: ConfirmOptions): Promise<boolean> {
      return ElMessageBox.confirm(options.message, options.title || '请确认', {
        confirmButtonText: options.confirmText || '确认',
        cancelButtonText: options.cancelText || '取消',
        type: options.danger ? 'warning' : 'info',
        confirmButtonClass: options.danger ? 'el-button--danger' : undefined,
        customClass: 'cms-confirm-box',
        distinguishCancelAndClose: true,
        autofocus: false,
      })
        .then(() => true)
        .catch(() => false)
    },
  },
})
