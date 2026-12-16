import { defineStore } from 'pinia'
import { api } from '@/api/client'

export interface WorkspaceSummary {
  demo: boolean
  changeset: { count: number; updatedAt: string | null; validationErrors: number }
  projection: {
    available: boolean
    postCount: number
    state: { headCommit: string; indexedCommit: string; status: string; lastRunAt: string; lastError?: string | null } | null
  }
  deploy: {
    available: boolean
    failed: any[]
    building: any[]
    total: number
    latest?: any
  }
  lint: {
    scannedAt?: string
    summary?: { errors: number; warnings: number; infos: number; passed: number; blocking: boolean }
    scope?: { posts: number; media: number; rules: number }
  } | null
  media: { count: number; bytes: number; unused: number; configured: boolean }
  repo: { repo: string; branch: string; framework: string; hasToken: boolean } | null
}

export const useWorkspaceStore = defineStore('workspace', {
  state: () => ({
    summary: null as WorkspaceSummary | null,
    loading: false,
    lastError: '',
  }),
  getters: {
    pendingCount(state): number {
      return state.summary?.changeset.count || 0
    },
    failedDeployments(state): any[] {
      return state.summary?.deploy.failed || []
    },
    lintSummary(state) {
      return state.summary?.lint?.summary || null
    },
    repoLabel(state): string {
      return state.summary?.repo?.repo || '未绑定仓库'
    },
    branchLabel(state): string {
      return state.summary?.repo?.branch || '—'
    },
  },
  actions: {
    async refresh() {
      this.loading = true
      try {
        this.summary = await api<WorkspaceSummary>('/workspace/summary')
        this.lastError = ''
      } catch (error) {
        this.lastError = error instanceof Error ? error.message : '概览加载失败'
      } finally {
        this.loading = false
      }
    },
  },
})
