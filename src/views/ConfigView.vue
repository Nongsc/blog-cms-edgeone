<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRouter } from 'vue-router'
import {
  Document,
  DocumentChecked,
  Loading,
  CircleCheck,
  Warning,
  RefreshLeft,
  Operation,
  MagicStick,
  Refresh,
  Lock,
} from '@element-plus/icons-vue'
import { api } from '@/api/client'
import { useUiStore } from '@/store/modules/cmsUi'
import { useWorkspaceStore } from '@/store/modules/cmsWorkspace'
import MonacoEditor from '@/components/MonacoEditor.vue'
import MonacoDiff from '@/components/MonacoDiff.vue'
import { analyzeTypeScriptConfig } from '@/monaco/setup'

interface Diagnostic {
  severity?: number
  line?: number
  column?: number
  message: string
  code?: string
}

const ui = useUiStore()
const ws = useWorkspaceStore()
const router = useRouter()

const files = [
  { key: 'valaxy.config.ts', label: 'valaxy.config.ts', desc: '框架 / 主题 / 插件配置', icon: Document },
  { key: 'site.config.ts', label: 'site.config.ts', desc: '站点信息配置', icon: Document },
]
const locked = [
  { path: '.github/workflows', desc: '防 CI 提权链' },
  { path: 'package.json', desc: '依赖与脚本' },
  { path: 'Dockerfile', desc: '构建环境' },
]

const currentKey = ref('valaxy.config.ts')
const content = ref('')
const baseContent = ref('')
const baseSha = ref<string | null>(null)
const hasDraft = ref(false)
const loading = ref(true)
const loadError = ref('')
const ready = ref(false)
const saving = ref(false)
const saveState = ref<'saved' | 'dirty' | 'saving' | 'error'>('saved')
const saveError = ref('')
const serverDiagnostics = ref<Diagnostic[]>([])
const liveDiagnostics = ref<Diagnostic[]>([])
const lastSavedContent = ref('')
const lastSavedAt = ref<Date | null>(null)
const showDiff = ref(false)
const showDiagnostics = ref(false)
let autosaveTimer: number | null = null
let workspaceTimer: number | null = null
let windowKeyHandler: ((event: KeyboardEvent) => void) | null = null
let beforeUnloadHandler: ((event: BeforeUnloadEvent) => void) | null = null

const dirty = computed(() => ready.value && content.value !== lastSavedContent.value)
const liveErrors = computed(() => liveDiagnostics.value.filter((item) => (item.severity ?? 8) === 8))
const liveWarnings = computed(() => liveDiagnostics.value.filter((item) => item.severity === 4))
const errorsForDisplay = computed<Diagnostic[]>(() => {
  if (dirty.value && liveDiagnostics.value.length) {
    return liveDiagnostics.value.map((item) => ({
      ...item,
      message: item.message,
    }))
  }
  return serverDiagnostics.value
})
const errorCount = computed(() => errorsForDisplay.value.filter((item) => (item.severity ?? 8) === 8).length)
const saveStateMeta = computed(() => {
  if (saving.value || saveState.value === 'saving') return { cls: 'o', label: '保存中' }
  if (saveState.value === 'error') return { cls: 'r', label: '保存失败' }
  if (dirty.value) return { cls: 'o', label: '有未保存修改' }
  return { cls: 'g', label: lastSavedAt.value ? '已存入草稿集' : '已是最新' }
})
const lineCount = computed(() => content.value.split('\n').length)
const currentFile = computed(() => files.find((item) => item.key === currentKey.value) || files[0])
const hasDraftCovered = computed(() => hasDraft.value || dirty.value)

async function loadFile(key: string) {
  loading.value = true
  loadError.value = ''
  ready.value = false
  currentKey.value = key
  liveDiagnostics.value = []
  try {
    const data = await api<any>(`/config/${encodeURIComponent(key)}`)
    content.value = data.content || ''
    baseContent.value = data.baseContent ?? data.content ?? ''
    baseSha.value = data.baseSha || null
    hasDraft.value = Boolean(data.hasDraft)
    serverDiagnostics.value = data.diagnostics || []
    lastSavedContent.value = content.value
    lastSavedAt.value = data.hasDraft ? new Date() : null
    saveState.value = 'saved'
    saveError.value = ''
  } catch (error: any) {
    loadError.value = error?.message || '配置加载失败'
    content.value = ''
    lastSavedContent.value = ''
    hasDraft.value = false
  } finally {
    loading.value = false
    ready.value = true
  }
}

function onDiagnostics(items: any[]) {
  liveDiagnostics.value = items
}

function scheduleWorkspaceRefresh() {
  if (workspaceTimer) window.clearTimeout(workspaceTimer)
  workspaceTimer = window.setTimeout(() => ws.refresh(), 1200)
}

function scheduleAutosave() {
  if (!ready.value) return
  if (autosaveTimer) window.clearTimeout(autosaveTimer)
  autosaveTimer = window.setTimeout(() => saveNow(false), 950)
}

async function saveNow(manual = false): Promise<boolean> {
  if (!ready.value) return true
  if (saving.value) {
    if (manual) ui.toast('正在保存，请稍候…')
    return false
  }
  if (!dirty.value) {
    if (manual) ui.toast('没有需要保存的改动')
    return true
  }
  saving.value = true
  saveState.value = 'saving'
  saveError.value = ''
  const sent = content.value
  try {
    // 与编辑器同一套 Valaxy 类型定义做一次类型检查；随内容一起持久化到草稿，
    // 服务端提交门禁据此阻断 L-11（服务端自身仍会二次做语法校验）。
    let clientDiagnostics: any[] = []
    try {
      clientDiagnostics = await analyzeTypeScriptConfig(sent)
    } catch (error) {
      console.warn('[config] TypeScript worker 诊断不可用，仅提交服务端语法诊断', error)
    }
    const result = await api<any>(`/config/${encodeURIComponent(currentKey.value)}`, {
      method: 'PUT',
      body: { content: sent, diagnostics: clientDiagnostics },
    })
    lastSavedContent.value = sent
    hasDraft.value = Boolean(result.hasDraft)
    serverDiagnostics.value = result.diagnostics || []
    lastSavedAt.value = new Date()
    if (content.value === lastSavedContent.value) {
      saveState.value = 'saved'
      if (!result.valid && manual) ui.toast('已存入草稿集，但语法诊断未通过：提交会被 L-11 阻断', 'warn', 4200)
      else if (result.valid && manual) ui.toast('已存入草稿集，语法诊断通过')
    } else {
      saveState.value = 'dirty'
      scheduleAutosave()
    }
    scheduleWorkspaceRefresh()
    return true
  } catch (error: any) {
    saveState.value = 'error'
    saveError.value = error?.message || '保存失败'
    if (manual) ui.notifyError(error, '保存失败')
    return false
  } finally {
    saving.value = false
  }
}

async function switchFile(key: string) {
  if (key === currentKey.value) return
  if (dirty.value) {
    const ok = await saveNow(false)
    if (!ok) {
      ui.toast('当前配置保存失败，已取消切换', 'error')
      return
    }
  }
  await loadFile(key)
}

function onFileChange(value: string | number | boolean) {
  switchFile(String(value))
}

async function discardChanges() {
  if (!hasDraft.value && !dirty.value) return
  const ok = await ui.confirm({
    title: '放弃配置修改',
    message: '这会从草稿集移除该配置文件的改动，并恢复为仓库中的版本。',
    confirmText: '放弃修改',
    danger: true,
  })
  if (!ok) return
  if (hasDraft.value) {
    try {
      await api('/changeset/item', { method: 'DELETE', query: { path: currentKey.value } })
      await ws.refresh()
    } catch (error) {
      ui.notifyError(error, '放弃修改失败')
      return
    }
  }
  await loadFile(currentKey.value)
  ui.toast('已恢复为仓库当前版本')
}

function onWindowKeydown(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault()
    saveNow(true)
  }
}

onMounted(async () => {
  windowKeyHandler = onWindowKeydown
  window.addEventListener('keydown', windowKeyHandler)
  beforeUnloadHandler = (event) => {
    if (dirty.value) {
      event.preventDefault()
      event.returnValue = ''
    }
  }
  window.addEventListener('beforeunload', beforeUnloadHandler)
  await loadFile(currentKey.value)
})

onBeforeUnmount(() => {
  if (autosaveTimer) window.clearTimeout(autosaveTimer)
  if (workspaceTimer) window.clearTimeout(workspaceTimer)
  if (windowKeyHandler) window.removeEventListener('keydown', windowKeyHandler)
  if (beforeUnloadHandler) window.removeEventListener('beforeunload', beforeUnloadHandler)
})

onBeforeRouteLeave(async () => {
  if (!dirty.value) return true
  const ok = await saveNow(false)
  if (ok) return true
  return ui.confirm({
    title: '仍有未保存修改',
    message: '当前配置尚未保存成功。离开会丢失未保存输入，是否仍要离开？',
    confirmText: '仍然离开',
    danger: true,
  })
})

watch(content, () => {
  if (!ready.value) return
  if (content.value !== lastSavedContent.value) {
    saveState.value = saving.value ? 'saving' : 'dirty'
    if (autosaveTimer) window.clearTimeout(autosaveTimer)
    scheduleAutosave()
  }
})
</script>

<template>
  <div class="cms-page">
    <div class="cms-page-head">
      <div class="cms-page-head__main">
        <h2 class="cms-page-title">站点配置（TS 源码）</h2>
        <p class="cms-page-desc">
          Valaxy 配置是 TypeScript，属 Tier 2：源码编辑 + 本地类型提示 + 服务端二次语法校验，不做表单改写。
        </p>
        <p class="cms-muted cms-small" style="margin: 6px 0 0">
          A-05 · DRR-11 · L-11 · 提交后由 Webhook 回传构建结果
        </p>
      </div>
      <div class="cms-page-actions">
        <el-button :icon="RefreshLeft" :disabled="saving || (!hasDraft && !dirty)" @click="discardChanges">
          放弃修改
        </el-button>
        <el-button :icon="Operation" :disabled="!hasDraftCovered" @click="showDiff = true">Diff</el-button>
        <el-button
          type="primary"
          :icon="DocumentChecked"
          :loading="saving"
          :disabled="saving"
          @click="saveNow(true)"
        >
          保存到草稿集
        </el-button>
      </div>
    </div>

    <el-alert type="info" title="编辑范围说明" :closable="false" show-icon>
      语法与基础类型检查在浏览器内即时进行，但「编辑器无报错」不等于「Valaxy 构建成功」。最终结果以部署记录中的
      Webhook 回传为准；部署由 Makers 控制，失败请到 Makers 控制台查看和处理。
    </el-alert>

    <el-segmented
      class="config-tabs"
      :model-value="currentKey"
      :options="files"
      :props="{ value: 'key', label: 'label' }"
      @change="onFileChange"
    >
      <template #default="{ item }">
        <span class="config-tab">
          <el-icon><component :is="item.icon" /></el-icon>
          <span class="cms-mono">{{ item.label }}</span>
          <span class="config-tab-desc">{{ item.desc }}</span>
        </span>
      </template>
    </el-segmented>

    <el-alert v-if="loadError" type="error" title="配置无法读取" :closable="false" show-icon>
      <div class="cms-row cms-row--between">
        <span>{{ loadError }}</span>
        <el-button size="small" :icon="Refresh" @click="loadFile(currentKey)">重试</el-button>
      </div>
    </el-alert>
    <el-alert v-if="saveError" type="error" title="保存失败" :closable="false" show-icon>
      {{ saveError }}
    </el-alert>

    <div class="config-layout">
      <div class="config-main cms-stack">
        <el-card shadow="never" class="code-card" :body-style="{ padding: '0' }">
          <div class="code-bar">
            <div class="code-file">
              <el-icon><Document /></el-icon>
              <span class="cms-mono">{{ currentKey }}</span>
            </div>
            <div class="code-bar-right">
              <span>TypeScript</span>
              <span>·</span>
              <span>baseSha <b class="cms-mono">{{ baseSha ? baseSha.slice(0, 7) : 'new' }}</b></span>
              <span>·</span>
              <span>{{ lineCount }} 行</span>
              <el-button size="small" :icon="CircleCheck" @click="saveNow(true)">保存并校验</el-button>
            </div>
          </div>
          <div v-if="loading" class="code-loading">
            <el-icon class="is-loading"><Loading /></el-icon>
            <span>加载配置…</span>
          </div>
          <MonacoEditor
            v-else
            v-model="content"
            language="typescript"
            height="610px"
            :readonly="loading"
            @diagnostics="onDiagnostics"
            @save="saveNow(true)"
          />
          <div class="lint-bar">
            <el-button
              link
              :type="liveErrors.length ? 'danger' : 'success'"
              size="small"
              :icon="Warning"
              @click="showDiagnostics = true"
            >
              {{ liveErrors.length ? `${liveErrors.length} 处类型/语法错误` : '编辑器诊断无 error' }}
            </el-button>
            <el-tag size="small" type="warning" effect="plain" round>
              <el-icon><Warning /></el-icon>
              {{ liveWarnings.length }} 处 warning
            </el-tag>
            <el-tag size="small" type="success" effect="plain" round>
              <el-icon><MagicStick /></el-icon>
              已注入 Valaxy / theme-yun 类型
            </el-tag>
            <span class="cms-grow" />
            <span class="cms-muted cms-small lint-note">语法检查通过 ≠ 构建成功，最终以部署结果为准</span>
          </div>
        </el-card>

        <el-card v-if="errorsForDisplay.length" shadow="never">
          <template #header>
            <div class="cms-card-header">
              <el-icon color="var(--el-color-danger)"><Warning /></el-icon>
              <span>诊断（{{ errorsForDisplay.length }}）</span>
              <span class="cms-grow" />
              <span class="cms-muted cms-small">
                来自 {{ dirty ? 'Monaco TypeScript worker' : '草稿集诊断（Monaco 类型 + 服务端语法）' }}
              </span>
            </div>
          </template>
          <div
            v-for="(item, index) in errorsForDisplay.slice(0, 6)"
            :key="`${item.line}-${index}`"
            class="diag-item"
          >
            <span class="diag-loc cms-mono">{{ item.line ? `L${item.line}:${item.column || 1}` : '—' }}</span>
            <span class="diag-msg">{{ item.message }}</span>
            <el-tag v-if="item.code" type="info" size="small" effect="plain">
              <span class="cms-mono">{{ item.code }}</span>
            </el-tag>
          </div>
          <div v-if="errorsForDisplay.length > 6" class="cms-muted cms-small" style="padding-top: 6px">
            还有 {{ errorsForDisplay.length - 6 }} 条诊断未显示。
          </div>
        </el-card>

        <el-alert type="info" title="保存说明" :closable="false" show-icon>
          保存只写入草稿集；提交时任一配置诊断未通过（L-11）都会阻断整个草稿集。部署由 Makers 控制，失败请到部署记录查看状态并前往 Makers 控制台处理。
        </el-alert>
      </div>

      <aside class="config-side">
        <el-card shadow="never" class="side-card" :body-style="{ padding: '12px' }">
          <template #header>
            <div class="cms-card-header">
              <el-icon><Document /></el-icon>
              <span>配置文件清单</span>
            </div>
          </template>
          <div class="file-list">
            <el-button
              v-for="file in files"
              :key="file.key"
              text
              class="file-row"
              :class="{ on: currentKey === file.key }"
              @click="switchFile(file.key)"
            >
              <el-icon><component :is="file.icon" /></el-icon>
              <span class="cms-mono file-row__name">{{ file.label }}</span>
              <el-tag type="primary" size="small" effect="plain">源码</el-tag>
            </el-button>
            <div v-for="item in locked" :key="item.path" class="file-row locked" :title="item.desc">
              <el-icon><Lock /></el-icon>
              <span class="cms-mono file-row__name">{{ item.path }}</span>
              <el-tag type="info" size="small" effect="plain">禁改</el-tag>
            </div>
            <el-button text class="file-row" @click="router.push('/schema')">
              <el-icon><Document /></el-icon>
              <span class="cms-mono file-row__name">schema/frontmatter.yaml</span>
              <el-tag type="success" size="small" effect="plain">表单</el-tag>
            </el-button>
          </div>
          <p class="cms-muted cms-small cms-mt" style="margin-bottom: 0">
            禁改清单来自安全要求：防止通过改仓库触发前台 CI 执行恶意代码。
          </p>
        </el-card>

        <el-card shadow="never" class="side-card" :body-style="{ padding: '12px' }">
          <template #header>
            <div class="cms-card-header">
              <el-icon><CircleCheck /></el-icon>
              <span>提交门禁</span>
            </div>
          </template>
          <ul class="gate-list">
            <li>
              <el-tag size="small" :type="errorCount ? 'danger' : 'success'">
                {{ errorCount ? '阻断' : '通过' }}
              </el-tag>
              <div>
                L-11 TS 诊断
                <span class="gate-sub">{{ errorCount ? `${errorCount} 个 error` : '无 error' }}</span>
              </div>
            </li>
            <li>
              <el-tag size="small" :type="hasDraft ? 'success' : 'info'" effect="plain">
                {{ hasDraft ? '已入草稿' : '未入草稿' }}
              </el-tag>
              <div>
                草稿集
                <span class="gate-sub">{{ hasDraft ? '保存后等待提交' : '编辑后自动进入' }}</span>
              </div>
            </li>
            <li>
              <el-tag size="small" type="primary" effect="plain">baseSha</el-tag>
              <div>
                远端 blob
                <span class="gate-sub cms-mono">{{ baseSha ? baseSha.slice(0, 12) : '尚未创建' }}</span>
              </div>
            </li>
            <li>
              <el-tag size="small" :type="dirty ? 'warning' : 'success'">
                {{ dirty ? '保存中' : '已同步' }}
              </el-tag>
              <div>
                保存状态
                <span class="gate-sub">{{ saveStateMeta.label }}</span>
              </div>
            </li>
          </ul>
          <div class="save-block">
            <el-tag
              size="small"
              round
              :type="saveStateMeta.cls === 'g' ? 'success' : saveStateMeta.cls === 'r' ? 'danger' : 'warning'"
            >
              <el-icon v-if="saving" class="is-loading"><Loading /></el-icon>
              <el-icon v-else-if="saveStateMeta.cls === 'g'"><CircleCheck /></el-icon>
              <el-icon v-else><Warning /></el-icon>
              <span style="margin-left: 4px">{{ saveStateMeta.label }}</span>
            </el-tag>
            <span v-if="lastSavedAt" class="cms-muted cms-small">
              {{ lastSavedAt.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) }}
            </span>
          </div>
          <p class="cms-muted cms-small cms-mt" style="margin-bottom: 0">
            自动保存：停止输入约 1 秒后写入草稿集。修改 valaxy.config.ts 只改对应字段，不改其他文件。
          </p>
        </el-card>
      </aside>
    </div>

    <el-dialog
      v-model="showDiff"
      title="配置 Diff"
      width="min(880px, 94vw)"
      append-to-body
      destroy-on-close
      align-center
      class="cms-dialog"
    >
      <div class="cms-small cms-muted" style="margin-bottom: 10px">
        仓库版本（baseSha {{ baseSha ? baseSha.slice(0, 7) : '—' }}） → 当前草稿
      </div>
      <MonacoDiff :original="baseContent" :modified="content" language="typescript" height="560px" />
      <template #footer>
        <el-button @click="showDiff = false">关闭</el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="showDiagnostics"
      title="诊断详情"
      width="min(880px, 94vw)"
      append-to-body
      destroy-on-close
      align-center
      class="cms-dialog"
    >
      <el-alert v-if="!errorsForDisplay.length" type="success" title="没有诊断错误" :closable="false" show-icon>
        这只说明语法与已注入的本地类型检查通过；Valaxy 主题/插件的真实构建仍以部署结果为准。
      </el-alert>
      <div v-else class="diag-list">
        <div v-for="(item, index) in errorsForDisplay" :key="index" class="diag-item">
          <span class="diag-loc cms-mono">{{ item.line ? `L${item.line}:${item.column || 1}` : '—' }}</span>
          <span class="diag-msg">{{ item.message }}</span>
          <el-tag v-if="item.code" type="info" size="small" effect="plain">
            <span class="cms-mono">{{ item.code }}</span>
          </el-tag>
        </div>
      </div>
      <template #footer>
        <el-button @click="showDiagnostics = false">关闭</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.config-tabs {
  align-self: flex-start;
  max-width: 100%;
  overflow-x: auto;
}

.config-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}

.config-tab-desc {
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.config-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 16px;
  align-items: start;
}

.config-main {
  min-width: 0;
}

.code-card {
  overflow: hidden;
}

.code-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 40px;
  padding: 4px 12px;
  background: #252526;
  border-bottom: 1px solid #333;
  color: #9b9b9b;
  font-size: 12px;
  flex-wrap: wrap;
}

.code-file {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #ccc;
}

.code-bar-right {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: nowrap;
  white-space: nowrap;
}

.code-bar-right b {
  color: #4ec9b0;
  font-weight: 400;
}

.code-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 610px;
  background: #1e1e1e;
  color: #9b9b9b;
  font-size: 13px;
}

.lint-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 6px 12px;
  border-top: 1px solid var(--el-border-color-lighter);
  flex-wrap: wrap;
}

.lint-bar .el-tag {
  gap: 4px;
}

.lint-note {
  white-space: nowrap;
}

.diag-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 0;
  border-top: 1px dashed var(--el-border-color-lighter);
  line-height: 1.5;
  font-size: 12px;
}

.diag-item:first-child {
  border-top: 0;
  padding-top: 0;
}

.diag-item:last-child {
  padding-bottom: 0;
}

.diag-loc {
  color: var(--el-color-danger);
  flex-shrink: 0;
  min-width: 46px;
}

.diag-msg {
  flex: 1;
  color: var(--el-text-color-regular);
  word-break: break-word;
  white-space: pre-wrap;
}

.config-side {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.side-card {
  margin: 0;
}

.file-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.file-row {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  height: auto;
  margin: 0;
  padding: 7px 8px;
  border: 0;
  border-radius: 6px;
  justify-content: flex-start;
  font-size: 12px;
  color: var(--el-text-color-regular);
  text-align: left;
}

.file-row + .file-row {
  margin-left: 0;
}

.file-row :deep(> span) {
  display: flex;
  align-items: center;
  gap: 7px;
  flex: 1 1 auto;
  min-width: 0;
}

.file-row .file-row__name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-row:hover {
  background: var(--el-fill-color-light);
}

.file-row.on {
  background: var(--el-color-primary-light-9);
  color: var(--el-color-primary);
}

.file-row.locked {
  opacity: 0.58;
  cursor: default;
}

.file-row.locked:hover {
  background: transparent;
}

.gate-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.gate-list li {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  font-size: 12px;
  color: var(--el-text-color-regular);
}

.gate-list li > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.gate-sub {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.save-block {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--el-border-color-lighter);
  flex-wrap: wrap;
}

@media (max-width: 1000px) {
  .config-layout {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 760px) {
  .code-bar-right > span {
    display: none;
  }

  .lint-note {
    display: none;
  }

  .config-tab-desc {
    display: none;
  }
}
</style>
