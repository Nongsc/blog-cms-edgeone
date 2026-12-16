<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import {
  PackageOpen,
  CloudUpload,
  Trash2,
  RefreshCw,
  TriangleAlert,
  LoaderCircle,
  FileText,
  Columns2,
  GitMerge,
  GitBranch,
  ArrowRight,
  CircleCheck,
  ShieldAlert,
  X,
  FileCode2,
  FileJson,
  FilePlus2,
  Files,
} from 'lucide-vue-next'
import { api, relativeTime } from '@/api/client'
import { useUiStore } from '@/stores/ui'
import { useWorkspaceStore } from '@/stores/workspace'
import MonacoDiff from '@/components/MonacoDiff.vue'
import MonacoEditor from '@/components/MonacoEditor.vue'
import BaseModal from '@/components/BaseModal.vue'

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

function changeClass(type: string) {
  return type === 'create' ? 'g' : type === 'delete' ? 'r' : 'b'
}

function fileIcon(path: string) {
  if (path.endsWith('.md')) return FileText
  if (path.endsWith('.yaml') || path.endsWith('.yml')) return FileJson
  if (path.endsWith('.ts')) return FileCode2
  return FilePlus2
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
  <div>
    <div class="page-head">
      <div>
        <h1>草稿集</h1>
        <p>全后台只有一个草稿集，改动先落库、确认后才推送 GitHub；任一文件冲突则整体不提交。</p>
        <div class="page-spec">S-01 ~ S-07 · Trees API 单 commit · G5 · 目标分支 {{ branch }}</div>
      </div>
      <div class="page-actions">
        <button class="btn gho" type="button" :disabled="!count || loading" @click="load(true)">
          <RefreshCw :size="15" :class="{ spinning: loading }" /> 刷新
        </button>
        <button class="btn gho" type="button" :disabled="!count || committing" @click="discardAll">
          <Trash2 :size="15" /> 丢弃
        </button>
        <button class="btn pri" type="button" :disabled="!count || committing" @click="commit">
          <LoaderCircle v-if="committing" :size="15" class="spin" /><CloudUpload v-else :size="15" />
          提交并推送（{{ count }}）
        </button>
      </div>
    </div>

    <div v-if="error" class="alert r">
      <TriangleAlert :size="18" class="ico" /> {{ error }}
      <button class="btn sm gho" type="button" style="margin-left: auto" @click="load()">重试</button>
    </div>

    <div v-if="lastCommit" class="alert" :class="lastCommit.warning ? 'o' : 'g'">
      <CircleCheck v-if="!lastCommit.warning" :size="18" class="ico" />
      <TriangleAlert v-else :size="18" class="ico" />
      <div>
        <b>commit {{ lastCommit.commitSha?.slice(0, 7) }} 已推送到 GitHub</b>
        <span v-if="lastCommit.warning"> {{ lastCommit.warning }}</span>
        <span v-else> 部署状态为 queued，等待 Makers Webhook 回传真实结果。</span>
      </div>
      <RouterLink to="/deploy" class="btn sm gho" style="margin-left: auto">查看部署记录 <ArrowRight :size="13" /></RouterLink>
    </div>

    <div v-if="commitBlocking.length" class="alert r">
      <ShieldAlert :size="18" class="ico" />
      <div style="min-width: 0">
        <b>提交被拦截，本次所有文件均未提交</b>
        <div v-for="entry in commitBlocking" :key="entry.path || entry.reason" class="blocking-entry">
          <span class="mono">{{ entry.path || '' }}</span>
          <span v-if="entry.reason"> — {{ entry.reason }}</span>
          <span v-if="entry.errors"> — {{ entry.errors.map((item: any) => item.message).join('；') }}</span>
        </div>
      </div>
    </div>

    <div v-if="conflicts.length" class="alert r">
      <GitMerge :size="18" class="ico" />
      <div>
        <b>提交被阻断：检测到 {{ conflicts.length }} 处并发冲突</b>
        仓库中相关文件的 blob SHA 已经变化（可能你在本地终端改过）。为保证原子性，<b style="display: inline">本次所有文件都不会提交</b>。
      </div>
      <button class="btn sm pri" type="button" style="margin-left: auto" @click="openConflict(conflicts[0])">解决冲突</button>
    </div>

    <div v-if="checkErrors.length" class="alert o">
      <TriangleAlert :size="18" class="ico" />
      <div>
        <b>无法核对部分文件的远端 SHA</b> {{ checkErrors[0].checkError || 'GitHub 请求失败' }}。提交时仍会重新校验，并可能整体拒绝。
      </div>
    </div>

    <div v-if="loading && !count" class="loading-block"><span class="spinner" /> 加载草稿集…</div>

    <div v-else-if="!count" class="card">
      <div class="empty">
        <PackageOpen :size="38" class="ico" />
        <b>草稿集是空的</b>
        <span>去编辑文章、配置或字段契约，保存后的改动会出现在这里。</span>
        <div class="empty-actions">
          <RouterLink to="/posts" class="btn pri sm"><FileText :size="14" /> 编辑文章</RouterLink>
          <RouterLink to="/config" class="btn gho sm"><FileCode2 :size="14" /> 编辑配置</RouterLink>
          <RouterLink to="/media" class="btn gho sm"><Files :size="14" /> 图片库</RouterLink>
        </div>
      </div>
    </div>

    <template v-else>
      <div class="changeset-layout">
        <div class="card compact changeset-card">
          <div class="card-head" style="margin-bottom: 12px">
            <PackageOpen :size="18" class="ico" /> 改动清单
            <span class="spacer" />
            <span class="small muted">更新于 {{ relativeTime(overview.changeset?.updated_at) }}</span>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th style="width: 70px">类型</th>
                  <th>文件路径</th>
                  <th style="width: 92px">+/-</th>
                  <th style="width: 115px">SHA 复核</th>
                  <th style="width: 100px">校验</th>
                  <th style="width: 135px">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="item in items" :key="item.path" :class="{ selected: item.path === selectedPath, conflicting: item.conflict }">
                  <td><span class="tag" :class="changeClass(item.changeType)"><span class="pd" />{{ changeLabel(item.changeType) }}</span></td>
                  <td>
                    <button type="button" class="path-btn" @click="selectFile(item.path)">
                      <component :is="fileIcon(item.path)" :size="14" />
                      <span class="mono">{{ item.path }}</span>
                    </button>
                    <div v-if="item.validation?.errors?.length" class="cell-sub err">
                      {{ item.validation.errors.slice(0, 2).map((entry: any) => entry.message).join('；') }}
                    </div>
                    <div v-else-if="item.conflict" class="cell-sub err">{{ item.conflictReason }}</div>
                  </td>
                  <td class="mono">
                    <span style="color: var(--success)">+{{ item.stats?.added || 0 }}</span>
                    <span class="muted"> / </span>
                    <span style="color: var(--error)">-{{ item.stats?.removed || 0 }}</span>
                  </td>
                  <td>
                    <span class="tag" :class="item.conflict ? 'r' : 'g'">{{ item.conflict ? '冲突' : '一致' }}</span>
                    <div class="cell-sub mono">{{ item.baseSha ? item.baseSha.slice(0, 7) : '—' }}</div>
                  </td>
                  <td>
                    <span v-if="item.validation?.errors?.length" class="tag r">L-11 error</span>
                    <span v-else-if="item.validation?.warnings?.length" class="tag o">{{ item.validation.warnings.length }} warn</span>
                    <span v-else class="tag g">通过</span>
                  </td>
                  <td>
                    <div class="table-actions">
                      <button class="btn xs gho" type="button" @click="openDiffForItem(item)">
                        <GitMerge v-if="item.conflict" :size="13" /><Columns2 v-else :size="13" />
                        {{ item.conflict ? '解决冲突' : 'Diff' }}
                      </button>
                      <button class="btn xs gho" type="button" @click="removeItem(item)">取消</button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="card compact commit-card">
          <div class="card-head" style="margin-bottom: 12px"><GitBranch :size="18" class="ico" /> 提交信息与门禁</div>
          <div class="field" style="margin-bottom: 12px">
            <label for="commit-message">提交说明</label>
            <textarea id="commit-message" v-model="message" class="inp" rows="3" :disabled="committing" />
          </div>
          <div class="commit-row">
            <span class="tag n"><GitBranch :size="12" /> 目标分支 {{ branch }}</span>
            <span class="tag n">单 commit · Trees API</span>
          </div>
          <div class="gate-box">
            <div class="gate-row"><span>待提交文件</span><b>{{ count }}</b></div>
            <div class="gate-row"><span>并发冲突</span><b :style="{ color: conflicts.length ? 'var(--error)' : 'var(--success)' }">{{ conflicts.length }}</b></div>
            <div class="gate-row"><span>校验未通过</span><b :style="{ color: validationErrorCount ? 'var(--error)' : 'var(--success)' }">{{ validationErrorCount }}</b></div>
            <div class="gate-row"><span>baseSha 复核</span><b>{{ conflicts.length ? '有冲突' : '逐文件一致' }}</b></div>
          </div>
          <div class="tip mt3">
            只有主分支提交才会自动触发 Makers 部署。任一文件 SHA 冲突或 L-11 诊断失败时，本次所有改动整体不提交。
          </div>
          <button class="btn pri wfull mt4" type="button" :disabled="!count || committing" @click="commit">
            <LoaderCircle v-if="committing" :size="15" class="spin" /><CloudUpload v-else :size="15" /> 提交并推送（{{ count }}）
          </button>
          <div class="tip mt3">提交前建议先查看右侧/下方的逐文件 Diff 与草稿集校验结果。</div>
        </div>
      </div>

      <div class="card diff-card">
        <div class="card-head diff-card-head">
          <Columns2 :size="18" class="ico" /> 总 Diff 预览
          <span class="spacer" />
          <div class="diff-tabs">
            <button
              v-for="item in items"
              :key="item.path"
              type="button"
              class="diff-tab"
              :class="{ on: item.path === selectedPath, err: item.conflict }"
              :title="item.path"
              @click="selectFile(item.path)"
            >
              {{ item.path.split('/').pop() }}
              <span v-if="item.conflict" class="diff-dot" />
            </button>
          </div>
        </div>
        <div v-if="diffLoading" class="loading-block"><span class="spinner" /> 加载 Diff…</div>
        <template v-else-if="currentDiff">
          <div class="diff-meta">
            <div class="diff-file-line">
              <span class="mono">{{ currentDiff.path }}</span>
              <span class="tag" :class="changeClass(currentDiff.changeType)">{{ changeLabel(currentDiff.changeType) }}</span>
              <span v-if="currentDiff.conflict" class="tag r">冲突</span>
            </div>
            <div class="diff-heads">
              <span>仓库版本 {{ currentDiff.baseSha ? `baseSha ${currentDiff.baseSha.slice(0, 7)}` : '（不存在）' }}</span>
              <ArrowRight :size="13" />
              <span>草稿版本（本次改动）</span>
              <span class="spacer" />
              <span class="mono" style="color: var(--success)">+{{ currentDiff.stats?.added || 0 }}</span>
              <span class="mono" style="color: var(--error)">-{{ currentDiff.stats?.removed || 0 }}</span>
            </div>
          </div>
          <div v-if="currentDiff.conflict" class="alert r" style="margin: 10px 0">
            <TriangleAlert :size="16" class="ico" />
            <div><b>{{ currentDiff.conflictReason }}</b> 提交前必须选择用仓库版本、用我的版本或手动合并。</div>
            <button class="btn sm pri" type="button" @click="openConflict(selectedItem)">解决冲突</button>
          </div>
          <MonacoDiff
            :original="currentDiff.base || ''"
            :modified="currentDiff.mine || ''"
            :language="diffLanguage"
            height="430px"
          />
        </template>
      </div>
    </template>

    <BaseModal :open="conflictOpen" :title="`解决冲突 · ${conflictData?.path || ''}`" wide @close="conflictOpen = false">
      <template #icon><GitMerge :size="18" style="color: var(--error)" /></template>
      <div v-if="conflictLoading" class="loading-block"><span class="spinner" /> 加载仓库版本与你的草稿…</div>
      <div v-else-if="conflictError" class="alert r" style="margin: 0">{{ conflictError }}</div>
      <template v-else-if="conflictData">
        <div class="alert r">
          <TriangleAlert :size="18" class="ico" />
          <div>
            你读取时的 SHA 为 <span class="mono">{{ conflictData.baseSha ? conflictData.baseSha.slice(0, 8) : '—' }}</span>，仓库当前为
            <span class="mono">{{ conflictData.remoteSha ? conflictData.remoteSha.slice(0, 8) : '文件已删除' }}</span>。
            系统不会静默覆盖仓库内容。
          </div>
        </div>
        <div class="conflict-tabs">
          <button type="button" :class="{ on: conflictTab === 'remote' }" @click="conflictTab = 'remote'">仓库版本 ↔ 我的版本</button>
          <button type="button" :class="{ on: conflictTab === 'base' }" @click="conflictTab = 'base'">共同基点 ↔ 我的版本</button>
          <button type="button" :class="{ on: conflictTab === 'merge' }" @click="conflictTab = 'merge'">手动合并结果</button>
        </div>
        <div v-if="conflictTab === 'remote'">
          <div v-if="!conflictData.remoteExists" class="alert o">
            <TriangleAlert :size="18" class="ico" /> 仓库中的文件已被删除。
          </div>
          <MonacoDiff
            :original="conflictData.theirs || ''"
            :modified="conflictData.mine || ''"
            :language="languageForConflict()"
            height="420px"
          />
        </div>
        <div v-else-if="conflictTab === 'base'">
          <MonacoDiff
            :original="conflictData.base || ''"
            :modified="conflictData.mine || ''"
            :language="languageForConflict()"
            height="420px"
          />
        </div>
        <div v-else>
          <div class="alert b">
            <TriangleAlert :size="18" class="ico" />
            <div>下面是可编辑的合并结果，默认填入“我的版本”。你可以对照前两个标签页，手动合并后应用。</div>
          </div>
          <MonacoEditor v-model="mergeContent" :language="languageForConflict()" height="420px" />
        </div>
        <div class="conflict-options">
          <button class="btn sm gho" type="button" :disabled="Boolean(resolving)" @click="resolveConflict('theirs')">用仓库版本</button>
          <button class="btn sm gho" type="button" :disabled="Boolean(resolving)" @click="resolveConflict('mine')">用我的版本</button>
          <button class="btn sm pri" type="button" :disabled="Boolean(resolving)" @click="resolveConflict('merge')">
            <LoaderCircle v-if="resolving === 'merge'" :size="14" class="spin" /> 手动合并（可编辑）
          </button>
        </div>
        <div class="conflict-legend">
          用仓库版本会丢弃该文件草稿；用我的版本会以仓库当前 SHA 为基点写入你的内容；手动合并会以编辑后的结果覆盖该文件草稿。
        </div>
      </template>
      <template #footer>
        <button class="btn gho" type="button" @click="conflictOpen = false">关闭</button>
      </template>
    </BaseModal>
  </div>
</template>

<style scoped>
.changeset-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: 16px;
  align-items: start;
}

.changeset-card,
.commit-card {
  margin: 0;
}

.path-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 0;
  background: transparent;
  padding: 0;
  color: var(--text2);
  max-width: 100%;
  text-align: left;
}

.path-btn span {
  overflow: hidden;
  text-overflow: ellipsis;
}

.path-btn:hover {
  color: var(--theme);
}

tr.selected td {
  background: #f4f6ff !important;
}

tr.conflicting td {
  background: #fff9f9 !important;
}

.commit-row {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.gate-box {
  margin-top: 14px;
  border: 1px solid var(--border-soft);
  border-radius: var(--r-md);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.gate-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  color: var(--text2);
}

.gate-row b {
  color: var(--text);
  font-weight: 500;
}

.diff-card {
  margin-top: 16px;
}

.diff-card-head {
  flex-wrap: wrap;
}

.diff-tabs {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
  max-width: 100%;
}

.diff-tab {
  border: 1px solid var(--border);
  background: #fff;
  border-radius: 6px;
  padding: 4px 9px;
  font-size: 11px;
  color: var(--text2);
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.diff-tab.on {
  border-color: var(--theme);
  background: var(--theme-light);
  color: var(--theme);
}

.diff-tab.err {
  border-color: #fdbcba;
}

.diff-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--error);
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
  font-size: 11px;
  color: var(--text3);
  flex-wrap: wrap;
}

.conflict-tabs {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.conflict-tabs button {
  border: 1px solid var(--border);
  border-radius: 6px;
  background: #fff;
  padding: 5px 10px;
  font-size: 11.5px;
  color: var(--text2);
}

.conflict-tabs button.on {
  border-color: var(--theme);
  background: var(--theme-light);
  color: var(--theme);
}

.conflict-options {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 14px;
}

.conflict-legend {
  margin-top: 10px;
  font-size: 11px;
  color: var(--text3);
  line-height: 1.6;
}

.blocking-entry {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.6;
}

.empty-actions {
  display: flex;
  gap: 8px;
  justify-content: center;
  flex-wrap: wrap;
  margin-top: 14px;
}

.spin {
  animation: spin 0.8s linear infinite;
}

.spinning {
  animation: spin 0.8s linear infinite;
}

@media (max-width: 1050px) {
  .changeset-layout {
    grid-template-columns: 1fr;
  }
}
</style>
