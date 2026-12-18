<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  ArrowRight,
  Box,
  CircleCheck,
  Connection,
  Delete,
  Document,
  DocumentAdd,
  Files,
  Refresh,
  Share,
  Tickets,
  Upload,
  View,
  Warning,
  WarningFilled,
} from '@element-plus/icons-vue'
import type { TableColumns } from '@pureadmin/table'
import { api, relativeTime } from '@/api/client'
import { useUiStore } from '@/store/modules/cmsUi'
import { useWorkspaceStore } from '@/store/modules/cmsWorkspace'
import MonacoDiff from '@/components/MonacoDiff.vue'
import MonacoEditor from '@/components/MonacoEditor.vue'

const router = useRouter()
const ui = useUiStore()
const ws = useWorkspaceStore()

const loading = ref(true)
const error = ref('')
const overview = ref<any>({ items: [], count: 0, conflicts: 0, branch: 'main', changeset: null })
const selectedPath = ref('')
const diffLoading = ref(false)
const diffData = ref<any>(null)
const message = ref('')
const committing = ref(false)
const commitBlocking = ref<any[]>([])
const lastCommit = ref<any>(null)
const conflictOpen = ref(false)
const conflictData = ref<any>(null)
const conflictLoading = ref(false)
const conflictTab = ref<'remote' | 'base' | 'merge'>('remote')
const mergeContent = ref('')
const resolving = ref('')
const conflictError = ref('')
let diffRequestId = 0

const items = computed<any[]>(() => overview.value.items || [])
const count = computed(() => items.value.length)
const conflicts = computed(() => items.value.filter((item) => item.conflict))
const validationErrorCount = computed(() => items.value.filter((item) => item.validation?.errors?.length).length)
const checkErrors = computed(() => items.value.filter((item) => item.checkError))
const selectedItem = computed(() => items.value.find((item) => item.path === selectedPath.value) || null)
const branch = computed(() => overview.value.branch || ws.summary?.repo?.branch || 'main')
const currentDiff = computed(() => diffData.value || null)
const diffLanguage = computed(() => languageFor(selectedPath.value))

const columns: TableColumns[] = [
  { label: '类型', slot: 'type', width: 76 },
  { label: '文件路径', slot: 'path', minWidth: 200 },
  { label: '增删', slot: 'stats', width: 92 },
  { label: 'SHA 复核', slot: 'sha', width: 112 },
  { label: '校验', slot: 'validation', width: 106 },
  { label: '操作', slot: 'operation', width: 152 },
]

function languageFor(path: string) {
  if (path.endsWith('.ts')) return 'typescript'
  if (path.endsWith('.yaml') || path.endsWith('.yml')) return 'yaml'
  if (path.endsWith('.md')) return 'markdown'
  return 'plaintext'
}

function languageForConflict() {
  return languageFor(conflictData.value?.path || selectedPath.value)
}

function defaultMessage() {
  return `chore(cms): 更新 ${count.value} 个文件`
}

function changeLabel(type: string) {
  return type === 'create' ? '新增' : type === 'delete' ? '删除' : '修改'
}

function changeTagType(type: string): 'success' | 'danger' | 'primary' {
  return type === 'create' ? 'success' : type === 'delete' ? 'danger' : 'primary'
}

function fileIcon(path: string) {
  if (path.endsWith('.md')) return Document
  if (path.endsWith('.yaml') || path.endsWith('.yml')) return Tickets
  if (path.endsWith('.ts')) return Document
  return DocumentAdd
}

function rowClassName({ row }: { row: any }) {
  const classes: string[] = []
  if (row.path === selectedPath.value) classes.push('changeset-row--selected')
  if (row.conflict) classes.push('changeset-row--conflict')
  return classes.join(' ')
}

async function load(keepSelection = true) {
  loading.value = true
  error.value = ''
  try {
    const data = await api<any>('/changeset')
    overview.value = data
    if (!message.value || /^chore\(cms\): 更新 \d+ 个文件$/.test(message.value)) {
      message.value = data.items.length ? `chore(cms): 更新 ${data.items.length} 个文件` : ''
    }
    if (!keepSelection || !data.items.some((item: any) => item.path === selectedPath.value)) {
      selectedPath.value = data.items[0]?.path || ''
    }
    await ws.refresh()
  } catch (err) {
    error.value = ui.errorMessage(err, '草稿集加载失败')
  } finally {
    loading.value = false
  }
}

async function loadDiff(path: string) {
  if (!path) {
    diffData.value = null
    return
  }
  const requestId = ++diffRequestId
  diffLoading.value = true
  try {
    const data = await api<any>('/changeset/diff', { query: { path } })
    if (requestId === diffRequestId) diffData.value = data
  } catch (err) {
    if (requestId === diffRequestId) {
      const item = items.value.find((entry: any) => entry.path === path)
      if (item) {
        diffData.value = {
          path,
          base: item.baseContent || '',
          mine: item.content || '',
          theirs: null,
          conflict: item.conflict,
          conflictReason: item.conflictReason,
          validation: item.validation,
          stats: item.stats,
        }
      }
      ui.notifyError(err, 'Diff 加载失败')
    }
  } finally {
    if (requestId === diffRequestId) diffLoading.value = false
  }
}

function selectFile(path: string) {
  selectedPath.value = path
  diffData.value = null
}

async function discardAll() {
  if (!count.value) return
  const ok = await ui.confirm({
    title: '丢弃全部草稿改动',
    message: `将清空草稿集中的 ${count.value} 条改动，仓库内容不受影响。该操作不可恢复。`,
    confirmText: '丢弃全部',
    danger: true,
  })
  if (!ok) return
  try {
    await api('/changeset', { method: 'DELETE' })
    ui.toast('草稿集已清空')
    await load(false)
  } catch (err) {
    ui.notifyError(err, '丢弃失败')
  }
}

async function removeItem(item: any) {
  const ok = await ui.confirm({
    title: '移除草稿改动',
    message: `将从草稿集移除 ${item.path} 的改动，不影响仓库或已保存的其他文件。`,
    confirmText: '移除',
  })
  if (!ok) return
  try {
    await api('/changeset/item', { method: 'DELETE', query: { path: item.path } })
    ui.toast('已从草稿集移除')
    await load(false)
  } catch (err) {
    ui.notifyError(err, '移除失败')
  }
}

async function commit() {
  if (committing.value || !count.value) return
  const ok = await ui.confirm({
    title: '提交并推送到 GitHub',
    message: `将把 ${count.value} 个文件作为 1 个 commit 推送到 ${branch.value}，随后由 Makers 构建。任一文件冲突或校验失败时整体不会提交。\n\n提交说明：${message.value.trim() || defaultMessage()}`,
    confirmText: '提交并推送',
  })
  if (!ok) return
  committing.value = true
  commitBlocking.value = []
  lastCommit.value = null
  try {
    const result = await api<any>('/changeset/commit', {
      method: 'POST',
      body: { message: message.value.trim() || defaultMessage() },
    })
    lastCommit.value = result
    message.value = ''
    ui.toast(result.warning ? 'Git commit 已推送，但存在警告，请查看结果' : '已推送到 GitHub，部署状态等待 Webhook 回传')
    await load(false)
  } catch (err: any) {
    if (err?.code === 'COMMIT_BLOCKED' || err?.code === 'COMMIT_CONFLICT') {
      commitBlocking.value = err?.details?.blocking || err?.details?.conflicts || []
      ui.toast(err.message, 'error', 5000)
      await load(true)
    } else {
      ui.notifyError(err, '提交失败')
    }
  } finally {
    committing.value = false
  }
}

async function openConflict(item: any) {
  conflictOpen.value = true
  conflictError.value = ''
  conflictData.value = null
  conflictLoading.value = true
  conflictTab.value = 'remote'
  try {
    const data = await api<any>('/changeset/diff', { query: { path: item.path } })
    conflictData.value = data
    mergeContent.value = data.mine || ''
  } catch (err) {
    conflictError.value = ui.errorMessage(err, '冲突信息加载失败')
  } finally {
    conflictLoading.value = false
  }
}

async function resolveConflict(strategy: 'theirs' | 'mine' | 'merge') {
  if (!conflictData.value || resolving.value) return
  if (strategy === 'theirs') {
    const ok = await ui.confirm({
      title: '用仓库版本',
      message: '将丢弃你在该文件上的草稿改动，直接采用仓库当前版本。其他文件的改动保留。',
      confirmText: '用仓库版本',
      danger: true,
    })
    if (!ok) return
  }
  resolving.value = strategy
  conflictError.value = ''
  try {
    await api('/changeset/resolve', {
      method: 'POST',
      body: {
        path: conflictData.value.path,
        strategy,
        ...(strategy === 'merge' ? { content: mergeContent.value } : {}),
      },
    })
    conflictOpen.value = false
    ui.toast(strategy === 'theirs' ? '已采用仓库版本' : strategy === 'mine' ? '已按你的版本解决冲突' : '已应用合并结果')
    await load(true)
  } catch (err) {
    conflictError.value = ui.errorMessage(err, '解决冲突失败')
  } finally {
    resolving.value = ''
  }
}

function openDiffForItem(item: any) {
  if (item.conflict) openConflict(item)
  else selectFile(item.path)
}

watch(selectedPath, (path) => {
  if (path) loadDiff(path)
  else diffData.value = null
})

watch(
  () => conflictTab.value,
  (tab) => {
    if (tab === 'merge' && conflictData.value) mergeContent.value = conflictData.value.mine || ''
  },
)

onMounted(async () => {
  await load()
  if (selectedPath.value) await loadDiff(selectedPath.value)
})
</script>

<template>
  <div class="cms-page">
    <div class="cms-page-head">
      <div class="cms-page-head__main">
        <h2 class="cms-page-title">草稿集</h2>
        <p class="cms-page-desc">全后台只有一个草稿集，改动先落库、确认后才推送 GitHub；任一文件冲突则整体不提交。</p>
        <p class="cms-muted cms-small" style="margin: 6px 0 0">S-01 ~ S-07 · Trees API 单 commit · G5 · 目标分支 {{ branch }}</p>
      </div>
      <div class="cms-page-actions">
        <el-button :icon="Refresh" :loading="loading" :disabled="!count || loading" @click="load(true)">刷新</el-button>
        <el-button :icon="Delete" :disabled="!count || committing" @click="discardAll">丢弃</el-button>
        <el-button type="primary" :icon="Upload" :loading="committing" :disabled="!count || committing" @click="commit">
          提交并推送（{{ count }}）
        </el-button>
      </div>
    </div>

    <el-alert v-if="error" type="error" :closable="false" show-icon>
      <template #title>
        <div class="cms-row">
          <span class="cms-grow">{{ error }}</span>
          <el-button size="small" @click="load()">重试</el-button>
        </div>
      </template>
    </el-alert>

    <el-alert v-if="lastCommit" :type="lastCommit.warning ? 'warning' : 'success'" :closable="false" show-icon>
      <template #title>
        <div class="cms-row">
          <div class="cms-grow">
            <strong>commit {{ lastCommit.commitSha?.slice(0, 7) }} 已推送到 GitHub</strong>
            <span v-if="lastCommit.warning"> {{ lastCommit.warning }}</span>
            <span v-else> 部署状态为 queued，等待 Makers Webhook 回传真实结果。</span>
          </div>
          <el-button size="small" :icon="ArrowRight" @click="router.push('/deploy')">查看部署记录</el-button>
        </div>
      </template>
    </el-alert>

    <el-alert v-if="commitBlocking.length" type="error" :closable="false" show-icon>
      <template #title>
        <strong>提交被拦截，本次所有文件均未提交</strong>
      </template>
      <div v-for="entry in commitBlocking" :key="entry.path || entry.reason" class="blocking-entry">
        <span class="cms-mono">{{ entry.path || '' }}</span>
        <span v-if="entry.reason"> — {{ entry.reason }}</span>
        <span v-if="entry.errors"> — {{ entry.errors.map((item: any) => item.message).join('；') }}</span>
      </div>
    </el-alert>

    <el-alert v-if="conflicts.length" type="error" :closable="false" show-icon>
      <template #title>
        <div class="cms-row">
          <span class="cms-grow">
            <strong>提交被阻断：检测到 {{ conflicts.length }} 处并发冲突</strong>
            仓库中相关文件的 blob SHA 已经变化（可能你在本地终端改过）。为保证原子性，<strong>本次所有文件都不会提交</strong>。
          </span>
          <el-button size="small" type="primary" @click="openConflict(conflicts[0])">解决冲突</el-button>
        </div>
      </template>
    </el-alert>

    <el-alert v-if="checkErrors.length" type="warning" :closable="false" show-icon>
      <template #title>
        <strong>无法核对部分文件的远端 SHA</strong>
        {{ checkErrors[0].checkError || 'GitHub 请求失败' }}。提交时仍会重新校验，并可能整体拒绝。
      </template>
    </el-alert>

    <el-card v-if="loading && !count" shadow="never">
      <div v-loading="true" element-loading-text="加载草稿集…" class="loading-panel" />
    </el-card>

    <el-card v-else-if="!count" shadow="never">
      <el-empty description="草稿集是空的">
        <p class="cms-muted cms-small" style="margin: 0">去编辑文章、配置或字段契约，保存后的改动会出现在这里。</p>
        <div class="cms-row" style="justify-content: center; margin-top: 14px">
          <el-button type="primary" :icon="Document" @click="router.push('/posts')">编辑文章</el-button>
          <el-button :icon="Document" @click="router.push('/config')">编辑配置</el-button>
          <el-button :icon="Files" @click="router.push('/media')">图片库</el-button>
        </div>
      </el-empty>
    </el-card>

    <template v-else>
      <div class="changeset-layout">
        <el-card shadow="never">
          <template #header>
            <div class="cms-card-header">
              <el-icon><Box /></el-icon>
              <span>改动清单</span>
              <span class="cms-grow" />
              <span class="cms-muted cms-small">更新于 {{ relativeTime(overview.changeset?.updated_at) }}</span>
            </div>
          </template>
          <pure-table
            row-key="path"
            :data="items"
            :columns="columns"
            :row-class-name="rowClassName"
          >
            <template #type="{ row }">
              <el-tag :type="changeTagType(row.changeType)" size="small" effect="light">{{ changeLabel(row.changeType) }}</el-tag>
            </template>
            <template #path="{ row }">
              <div class="path-cell">
                <el-link class="path-link" :underline="false" :title="row.path" @click.stop="selectFile(row.path)">
                  <el-icon><component :is="fileIcon(row.path)" /></el-icon>
                  <span class="cms-mono">{{ row.path }}</span>
                </el-link>
                <div v-if="row.validation?.errors?.length" class="cell-sub cell-sub--error">
                  {{ row.validation.errors.slice(0, 2).map((entry: any) => entry.message).join('；') }}
                </div>
                <div v-else-if="row.conflict" class="cell-sub cell-sub--error">{{ row.conflictReason }}</div>
              </div>
            </template>
            <template #stats="{ row }">
              <span class="cms-mono" style="color: var(--el-color-success)">+{{ row.stats?.added || 0 }}</span>
              <span class="cms-muted"> / </span>
              <span class="cms-mono" style="color: var(--el-color-danger)">-{{ row.stats?.removed || 0 }}</span>
            </template>
            <template #sha="{ row }">
              <el-tag :type="row.conflict ? 'danger' : 'success'" size="small" effect="light">{{ row.conflict ? '冲突' : '一致' }}</el-tag>
              <div class="cell-sub cms-mono cms-muted">{{ row.baseSha ? row.baseSha.slice(0, 7) : '—' }}</div>
            </template>
            <template #validation="{ row }">
              <el-tag v-if="row.validation?.errors?.length" type="danger" size="small">L-11 error</el-tag>
              <el-tag v-else-if="row.validation?.warnings?.length" type="warning" size="small">{{ row.validation.warnings.length }} warn</el-tag>
              <el-tag v-else type="success" size="small">通过</el-tag>
            </template>
            <template #operation="{ row }">
              <div class="cms-row" style="gap: 4px; flex-wrap: nowrap">
                <el-button
                  link
                  type="primary"
                  size="small"
                  :icon="row.conflict ? Connection : View"
                  @click.stop="openDiffForItem(row)"
                >
                  {{ row.conflict ? '解决冲突' : 'Diff' }}
                </el-button>
                <el-button link type="danger" size="small" @click.stop="removeItem(row)">取消</el-button>
              </div>
            </template>
          </pure-table>
        </el-card>

        <el-card shadow="never">
          <template #header>
            <div class="cms-card-header">
              <el-icon><Share /></el-icon>
              <span>提交信息与门禁</span>
            </div>
          </template>
          <el-form label-position="top" @submit.prevent>
            <el-form-item label="提交说明" class="commit-form-item">
              <el-input
                id="commit-message"
                v-model="message"
                type="textarea"
                :rows="3"
                :disabled="committing"
                resize="vertical"
              />
            </el-form-item>
          </el-form>
          <div class="commit-row">
            <el-tag type="info" size="small" effect="plain">目标分支 {{ branch }}</el-tag>
            <el-tag type="info" size="small" effect="plain">单 commit · Trees API</el-tag>
          </div>
          <el-descriptions :column="1" border size="small" label-width="96px" class="cms-mt">
            <el-descriptions-item label="待提交文件">{{ count }}</el-descriptions-item>
            <el-descriptions-item label="并发冲突">
              <span :style="{ color: conflicts.length ? 'var(--el-color-danger)' : 'var(--el-color-success)' }">
                {{ conflicts.length }}
              </span>
            </el-descriptions-item>
            <el-descriptions-item label="校验未通过">
              <span :style="{ color: validationErrorCount ? 'var(--el-color-danger)' : 'var(--el-color-success)' }">
                {{ validationErrorCount }}
              </span>
            </el-descriptions-item>
            <el-descriptions-item label="baseSha 复核">{{ conflicts.length ? '有冲突' : '逐文件一致' }}</el-descriptions-item>
          </el-descriptions>
          <p class="cms-muted cms-small cms-mt">
            只有主分支提交才会自动触发 Makers 部署。任一文件 SHA 冲突或 L-11 诊断失败时，本次所有改动整体不提交。
          </p>
          <el-button
            type="primary"
            class="cms-w-full cms-mt"
            :icon="Upload"
            :loading="committing"
            :disabled="!count || committing"
            @click="commit"
          >
            提交并推送（{{ count }}）
          </el-button>
          <p class="cms-muted cms-small cms-mt-sm">提交前建议先查看右侧/下方的逐文件 Diff 与草稿集校验结果。</p>
        </el-card>
      </div>

      <el-card shadow="never">
        <template #header>
          <div class="cms-card-header diff-card-head">
            <el-icon><View /></el-icon>
            <span>总 Diff 预览</span>
            <span class="cms-grow" />
            <div class="diff-tabs">
              <el-button
                v-for="item in items"
                :key="item.path"
                size="small"
                class="diff-tab"
                :class="{ 'diff-tab--err': item.conflict }"
                :type="item.path === selectedPath ? 'primary' : 'default'"
                :plain="item.path === selectedPath"
                :title="item.path"
                @click="selectFile(item.path)"
              >
                <span class="diff-tab-label">{{ item.path.split('/').pop() }}</span>
                <span v-if="item.conflict" class="diff-dot" />
              </el-button>
            </div>
          </div>
        </template>
        <div v-if="diffLoading" v-loading="true" element-loading-text="加载 Diff…" class="loading-panel" />
        <template v-else-if="currentDiff">
          <div class="diff-meta">
            <div class="diff-file-line">
              <span class="cms-mono">{{ currentDiff.path }}</span>
              <el-tag :type="changeTagType(currentDiff.changeType)" size="small" effect="light">{{ changeLabel(currentDiff.changeType) }}</el-tag>
              <el-tag v-if="currentDiff.conflict" type="danger" size="small">冲突</el-tag>
            </div>
            <div class="diff-heads">
              <span>仓库版本 {{ currentDiff.baseSha ? `baseSha ${currentDiff.baseSha.slice(0, 7)}` : '（不存在）' }}</span>
              <el-icon><ArrowRight /></el-icon>
              <span>草稿版本（本次改动）</span>
              <span class="cms-grow" />
              <span class="cms-mono" style="color: var(--el-color-success)">+{{ currentDiff.stats?.added || 0 }}</span>
              <span class="cms-mono" style="color: var(--el-color-danger)">-{{ currentDiff.stats?.removed || 0 }}</span>
            </div>
          </div>
          <el-alert v-if="currentDiff.conflict" type="error" :closable="false" show-icon class="cms-mt">
            <template #title>
              <div class="cms-row">
                <span class="cms-grow">
                  <strong>{{ currentDiff.conflictReason }}</strong> 提交前必须选择用仓库版本、用我的版本或手动合并。
                </span>
                <el-button size="small" type="primary" @click="openConflict(selectedItem)">解决冲突</el-button>
              </div>
            </template>
          </el-alert>
          <MonacoDiff
            :original="currentDiff.base || ''"
            :modified="currentDiff.mine || ''"
            :language="diffLanguage"
            height="430px"
          />
        </template>
      </el-card>
    </template>

    <el-dialog
      v-model="conflictOpen"
      :title="`解决冲突 · ${conflictData?.path || ''}`"
      width="min(880px, 94vw)"
      append-to-body
      destroy-on-close
      align-center
      class="cms-dialog"
    >
      <div v-if="conflictLoading" v-loading="true" element-loading-text="加载仓库版本与你的草稿…" class="loading-panel" />
      <el-alert v-else-if="conflictError" type="error" :closable="false" show-icon :title="conflictError" />
      <template v-else-if="conflictData">
        <el-alert type="error" :closable="false" show-icon>
          <template #title>
            <span>
              你读取时的 SHA 为 <span class="cms-mono">{{ conflictData.baseSha ? conflictData.baseSha.slice(0, 8) : '—' }}</span>，仓库当前为
              <span class="cms-mono">{{ conflictData.remoteSha ? conflictData.remoteSha.slice(0, 8) : '文件已删除' }}</span>。
              系统不会静默覆盖仓库内容。
            </span>
          </template>
        </el-alert>
        <el-tabs v-model="conflictTab" class="cms-mt">
          <el-tab-pane label="仓库版本 ↔ 我的版本" name="remote">
            <el-alert v-if="!conflictData.remoteExists" type="warning" :closable="false" show-icon title="仓库中的文件已被删除。" class="cms-mb" />
            <MonacoDiff
              :original="conflictData.theirs || ''"
              :modified="conflictData.mine || ''"
              :language="languageForConflict()"
              height="420px"
            />
          </el-tab-pane>
          <el-tab-pane label="共同基点 ↔ 我的版本" name="base">
            <MonacoDiff
              :original="conflictData.base || ''"
              :modified="conflictData.mine || ''"
              :language="languageForConflict()"
              height="420px"
            />
          </el-tab-pane>
          <el-tab-pane label="手动合并结果" name="merge">
            <el-alert type="info" :closable="false" show-icon class="cms-mb">
              <template #title>
                下面是可编辑的合并结果，默认填入“我的版本”。你可以对照前两个标签页，手动合并后应用。
              </template>
            </el-alert>
            <MonacoEditor v-model="mergeContent" :language="languageForConflict()" height="420px" />
          </el-tab-pane>
        </el-tabs>
        <div class="conflict-options">
          <el-button size="small" :disabled="Boolean(resolving)" @click="resolveConflict('theirs')">用仓库版本</el-button>
          <el-button size="small" :disabled="Boolean(resolving)" @click="resolveConflict('mine')">用我的版本</el-button>
          <el-button
            size="small"
            type="primary"
            :loading="resolving === 'merge'"
            :disabled="Boolean(resolving)"
            @click="resolveConflict('merge')"
          >
            手动合并（可编辑）
          </el-button>
        </div>
        <p class="conflict-legend">
          用仓库版本会丢弃该文件草稿；用我的版本会以仓库当前 SHA 为基点写入你的内容；手动合并会以编辑后的结果覆盖该文件草稿。
        </p>
      </template>
      <template #footer>
        <el-button @click="conflictOpen = false">关闭</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.changeset-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: 16px;
  align-items: start;
}

.loading-panel {
  min-height: 180px;
}

.path-cell {
  min-width: 0;
  max-width: 100%;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.path-link {
  justify-content: flex-start;
  max-width: 100%;
  min-width: 0;
}

.path-link .cms-mono {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.path-link .el-icon {
  margin-right: 4px;
}

.cell-sub {
  font-size: 11.5px;
  line-height: 1.5;
  word-break: break-word;
}

.cell-sub--error {
  color: var(--el-color-danger);
}

:deep(.changeset-row--selected > td.el-table__cell) {
  background: var(--el-color-primary-light-9) !important;
}

:deep(.changeset-row--conflict > td.el-table__cell) {
  background: var(--el-color-danger-light-9) !important;
}

.commit-form-item {
  margin-bottom: 12px;
}

.commit-row {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.diff-card-head {
  flex-wrap: wrap;
}

.diff-tabs {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
  justify-content: flex-end;
  max-width: 100%;
}

.diff-tab {
  max-width: 190px;
}

.diff-tab-label {
  display: inline-block;
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  vertical-align: middle;
}

.diff-tab--err {
  border-color: var(--el-color-danger-light-5);
}

.diff-dot {
  display: inline-block;
  width: 5px;
  height: 5px;
  margin-left: 4px;
  border-radius: 50%;
  background: var(--el-color-danger);
  vertical-align: middle;
}

.diff-meta {
  margin-bottom: 10px;
}

.diff-file-line {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 12px;
  margin-bottom: 8px;
}

.diff-heads {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
  flex-wrap: wrap;
}

.conflict-options {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 14px;
}

.conflict-legend {
  margin: 10px 0 0;
  font-size: 12px;
  color: var(--el-text-color-secondary);
  line-height: 1.6;
}

.blocking-entry {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.6;
}

.cms-mb {
  margin-bottom: 10px;
}

@media (max-width: 1050px) {
  .changeset-layout {
    grid-template-columns: 1fr;
  }
}
</style>
