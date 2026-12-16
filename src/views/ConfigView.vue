<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import {
  Code2,
  Save,
  LoaderCircle,
  CircleCheck,
  TriangleAlert,
  Info,
  Undo2,
  Lock,
  FileJson,
  Columns2,
  Sparkles,
  RefreshCw,
  ShieldCheck,
  FileCode2,
} from 'lucide-vue-next'
import { api } from '@/api/client'
import { useUiStore } from '@/stores/ui'
import { useWorkspaceStore } from '@/stores/workspace'
import MonacoEditor from '@/components/MonacoEditor.vue'
import MonacoDiff from '@/components/MonacoDiff.vue'
import BaseModal from '@/components/BaseModal.vue'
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

const files = [
  { key: 'valaxy.config.ts', label: 'valaxy.config.ts', desc: '框架 / 主题 / 插件配置', icon: FileCode2 },
  { key: 'site.config.ts', label: 'site.config.ts', desc: '站点信息配置', icon: FileCode2 },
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
  <div>
    <div class="page-head">
      <div>
        <h1>站点配置（TS 源码）</h1>
        <p>Valaxy 配置是 TypeScript，属 Tier 2：源码编辑 + 本地类型提示 + 服务端二次语法校验，不做表单改写。</p>
        <div class="page-spec">A-05 · DRR-11 · L-11 · 提交后由 Webhook 回传构建结果</div>
      </div>
      <div class="page-actions">
        <button class="btn gho" type="button" :disabled="saving || (!hasDraft && !dirty)" @click="discardChanges">
          <Undo2 :size="15" /> 放弃修改
        </button>
        <button class="btn gho" type="button" :disabled="!hasDraftCovered" @click="showDiff = true">
          <Columns2 :size="15" /> Diff
        </button>
        <button class="btn pri" type="button" :disabled="saving" @click="saveNow(true)">
          <LoaderCircle v-if="saving" :size="15" class="spin" /><Save v-else :size="15" /> 保存到草稿集
        </button>
      </div>
    </div>

    <div class="alert b">
      <Info :size="18" class="ico" />
      <div>
        <b>编辑范围说明</b>
        语法与基础类型检查在浏览器内即时进行，但 <b style="display: inline">「编辑器无报错」不等于「Valaxy 构建成功」</b>。最终结果以部署记录中的 Webhook 回传为准，失败可一键回滚。
      </div>
    </div>

    <div class="config-tabs">
      <button
        v-for="file in files"
        :key="file.key"
        type="button"
        class="config-tab"
        :class="{ on: currentKey === file.key }"
        @click="switchFile(file.key)"
      >
        <component :is="file.icon" :size="15" />
        <span class="mono">{{ file.label }}</span>
        <span class="config-tab-desc">{{ file.desc }}</span>
      </button>
    </div>

    <div v-if="loadError" class="alert r">
      <TriangleAlert :size="18" class="ico" />
      <div><b>配置无法读取</b> {{ loadError }}</div>
      <button class="btn sm gho" type="button" style="margin-left: auto" @click="loadFile(currentKey)">
        <RefreshCw :size="14" /> 重试
      </button>
    </div>
    <div v-if="saveError" class="alert r">
      <TriangleAlert :size="18" class="ico" />
      <div><b>保存失败</b> {{ saveError }}</div>
    </div>

    <div class="config-layout">
      <div class="config-main">
        <div class="code-card">
          <div class="code-bar">
            <div class="code-file"><Code2 :size="15" /> <span class="mono">{{ currentKey }}</span></div>
            <div class="code-bar-right">
              <span>TypeScript</span>
              <span>·</span>
              <span>baseSha <b class="mono">{{ baseSha ? baseSha.slice(0, 7) : 'new' }}</b></span>
              <span>·</span>
              <span>{{ lineCount }} 行</span>
              <button class="bar-btn" type="button" @click="saveNow(true)"><ShieldCheck :size="13" /> 保存并校验</button>
            </div>
          </div>
          <div v-if="loading" class="loading-block" style="background: #1e1e1e; color: #9b9b9b">
            <span class="spinner" /> 加载配置…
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
            <button class="lint-chip" :class="{ err: liveErrors.length }" type="button" @click="showDiagnostics = true">
              <TriangleAlert :size="13" />
              {{ liveErrors.length ? `${liveErrors.length} 处类型/语法错误` : '编辑器诊断无 error' }}
            </button>
            <span class="lint-chip warning"><TriangleAlert :size="13" /> {{ liveWarnings.length }} 处 warning</span>
            <span class="lint-chip info"><Sparkles :size="13" /> 已注入 Valaxy / theme-yun 类型</span>
            <span class="spacer" />
            <span class="lint-note">语法检查通过 ≠ 构建成功，最终以部署结果为准</span>
          </div>
        </div>

        <div v-if="errorsForDisplay.length" class="diagnostic-list">
          <div class="diag-head">
            <TriangleAlert :size="15" /> 诊断（{{ errorsForDisplay.length }}）
            <span class="spacer" />
            <span class="small muted">来自 {{ dirty ? 'Monaco TypeScript worker' : '草稿集诊断（Monaco 类型 + 服务端语法）' }}</span>
          </div>
          <div v-for="(item, index) in errorsForDisplay.slice(0, 6)" :key="`${item.line}-${index}`" class="diag-item">
            <span class="diag-loc mono">{{ item.line ? `L${item.line}:${item.column || 1}` : '—' }}</span>
            <span class="diag-msg">{{ item.message }}</span>
            <span v-if="item.code" class="tag n mono">{{ item.code }}</span>
          </div>
          <div v-if="errorsForDisplay.length > 6" class="small muted" style="padding-top: 6px">
            还有 {{ errorsForDisplay.length - 6 }} 条诊断未显示。
          </div>
        </div>

        <div class="config-note">
          <Info :size="15" />
          <span>保存只写入草稿集；提交时任一配置诊断未通过（L-11）都会阻断整个草稿集。部署失败后可在部署记录一键 revert。</span>
        </div>
      </div>

      <aside class="config-side">
        <div class="card compact side-card">
          <div class="card-head" style="margin-bottom: 12px"><FileJson :size="17" class="ico" /> 配置文件清单</div>
          <div class="file-list">
            <button type="button" class="file-row" :class="{ on: currentKey === 'valaxy.config.ts' }" @click="switchFile('valaxy.config.ts')">
              <FileCode2 :size="15" />
              <span class="mono">valaxy.config.ts</span>
              <span class="tag p">源码</span>
            </button>
            <button type="button" class="file-row" :class="{ on: currentKey === 'site.config.ts' }" @click="switchFile('site.config.ts')">
              <FileCode2 :size="15" />
              <span class="mono">site.config.ts</span>
              <span class="tag p">源码</span>
            </button>
            <div v-for="item in locked" :key="item.path" class="file-row locked" :title="item.desc">
              <Lock :size="14" />
              <span class="mono">{{ item.path }}</span>
              <span class="tag n">禁改</span>
            </div>
            <RouterLink to="/schema" class="file-row">
              <FileJson :size="15" />
              <span class="mono">schema/frontmatter.yaml</span>
              <span class="tag g">表单</span>
            </RouterLink>
          </div>
          <div class="tip mt3">禁改清单来自安全要求：防止通过改仓库触发前台 CI 执行恶意代码。</div>
        </div>

        <div class="card compact side-card">
          <div class="card-head" style="margin-bottom: 10px"><ShieldCheck :size="17" class="ico" /> 提交门禁</div>
          <ul class="gate-list">
            <li>
              <span class="tag" :class="errorCount ? 'r' : 'g'">{{ errorCount ? '阻断' : '通过' }}</span>
              <div>
                L-11 TS 诊断
                <span class="gate-sub">{{ errorCount ? `${errorCount} 个 error` : '无 error' }}</span>
              </div>
            </li>
            <li>
              <span class="tag" :class="hasDraft ? 'g' : 'n'">{{ hasDraft ? '已入草稿' : '未入草稿' }}</span>
              <div>
                草稿集
                <span class="gate-sub">{{ hasDraft ? '保存后等待提交' : '编辑后自动进入' }}</span>
              </div>
            </li>
            <li>
              <span class="tag b">baseSha</span>
              <div>
                远端 blob
                <span class="gate-sub mono">{{ baseSha ? baseSha.slice(0, 12) : '尚未创建' }}</span>
              </div>
            </li>
            <li>
              <span class="tag" :class="dirty ? 'o' : 'g'">{{ dirty ? '保存中' : '已同步' }}</span>
              <div>
                保存状态
                <span class="gate-sub">{{ saveStateMeta.label }}</span>
              </div>
            </li>
          </ul>
          <div class="save-block">
            <span class="save-state" :class="saveStateMeta.cls">
              <LoaderCircle v-if="saving" :size="13" class="spin" />
              <CircleCheck v-else-if="saveStateMeta.cls === 'g'" :size="13" />
              <TriangleAlert v-else :size="13" />
              {{ saveStateMeta.label }}
            </span>
            <span v-if="lastSavedAt" class="small muted">{{ lastSavedAt.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) }}</span>
          </div>
          <div class="tip mt3">自动保存：停止输入约 1 秒后写入草稿集。修改 valaxy.config.ts 只改对应字段，不改其他文件。</div>
        </div>
      </aside>
    </div>

    <BaseModal :open="showDiff" title="配置 Diff" wide @close="showDiff = false">
      <template #icon><Columns2 :size="18" style="color: var(--theme)" /></template>
      <div class="small muted" style="margin-bottom: 10px">仓库版本（baseSha {{ baseSha ? baseSha.slice(0, 7) : '—' }}） → 当前草稿</div>
      <MonacoDiff :original="baseContent" :modified="content" language="typescript" height="560px" />
      <template #footer>
        <button class="btn gho" type="button" @click="showDiff = false">关闭</button>
      </template>
    </BaseModal>

    <BaseModal :open="showDiagnostics" title="诊断详情" wide @close="showDiagnostics = false">
      <template #icon><ShieldCheck :size="18" style="color: var(--theme)" /></template>
      <div v-if="!errorsForDisplay.length" class="alert g" style="margin: 0">
        <CircleCheck :size="18" class="ico" />
        <div><b>没有诊断错误</b> 这只说明语法与已注入的本地类型检查通过；Valaxy 主题/插件的真实构建仍以部署结果为准。</div>
      </div>
      <div v-else class="diagnostic-list" style="margin-top: 0">
        <div v-for="(item, index) in errorsForDisplay" :key="index" class="diag-item">
          <span class="diag-loc mono">{{ item.line ? `L${item.line}:${item.column || 1}` : '—' }}</span>
          <span class="diag-msg">{{ item.message }}</span>
          <span v-if="item.code" class="tag n mono">{{ item.code }}</span>
        </div>
      </div>
      <template #footer>
        <button class="btn gho" type="button" @click="showDiagnostics = false">关闭</button>
      </template>
    </BaseModal>
  </div>
</template>

<style scoped>
.config-tabs {
  display: flex;
  gap: 8px;
  margin-bottom: 14px;
  flex-wrap: wrap;
}

.config-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: #fff;
  color: var(--text2);
  font-size: 12px;
}

.config-tab.on {
  border-color: var(--theme);
  background: var(--theme-light);
  color: var(--theme);
}

.config-tab-desc {
  color: var(--text3);
  font-size: 11px;
}

.config-tab.on .config-tab-desc {
  color: #6573c7;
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
  background: #1e1e1e;
  border-radius: var(--r-lg);
  overflow: hidden;
  box-shadow: var(--shadow);
}

.code-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 36px;
  padding: 0 12px;
  background: #252526;
  border-bottom: 1px solid #333;
  color: #9b9b9b;
  font-size: 11.5px;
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

.bar-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid #3c3c3c;
  background: #2d2d2d;
  color: #c5c5c5;
  border-radius: 5px;
  font-size: 11px;
  padding: 3px 8px;
}

.bar-btn:hover {
  border-color: #5663ff;
  color: #fff;
}

.lint-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 34px;
  padding: 6px 12px;
  background: #1b1b1b;
  border-top: 1px solid #333;
  color: #9d9d9d;
  font-size: 11px;
  flex-wrap: wrap;
}

.lint-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  background: transparent;
  color: #9d9d9d;
  font-size: 11px;
  padding: 0;
}

.lint-chip.err {
  color: #ff8a80;
}

.lint-chip.warning {
  color: #e6b450;
}

.lint-chip.info {
  color: #6fbf8a;
}

.lint-note {
  color: #7f7f7f;
}

.diagnostic-list {
  margin-top: 14px;
  background: #fff;
  border: 1px solid var(--border);
  border-radius: var(--r-lg);
  padding: 12px 14px;
  font-size: 12px;
}

.diag-head {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--error);
  font-weight: 500;
  margin-bottom: 7px;
}

.diag-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 0;
  border-top: 1px dashed var(--border-soft);
  line-height: 1.5;
}

.diag-loc {
  color: var(--error);
  flex-shrink: 0;
  min-width: 46px;
}

.diag-msg {
  flex: 1;
  color: var(--text2);
  word-break: break-word;
  white-space: pre-wrap;
}

.config-note {
  display: flex;
  gap: 7px;
  align-items: flex-start;
  margin-top: 12px;
  font-size: 11.5px;
  color: var(--text3);
  line-height: 1.6;
}

.config-side {
  display: flex;
  flex-direction: column;
  gap: 14px;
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
  border: 0;
  background: transparent;
  padding: 7px 6px;
  border-radius: 6px;
  font-size: 11.5px;
  color: var(--text2);
  text-align: left;
  width: 100%;
}

.file-row span:nth-child(2) {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
}

.file-row:hover {
  background: var(--bg);
}

.file-row.on {
  background: var(--theme-light);
  color: var(--theme);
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
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.gate-list li {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  font-size: 12px;
  color: var(--text2);
}

.gate-list li > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.gate-sub {
  font-size: 10.5px;
  color: var(--text3);
}

.save-block {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--border-soft);
}

.save-state {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  padding: 3px 8px;
  border-radius: 14px;
  background: var(--bg);
  color: var(--text2);
  white-space: nowrap;
}

.save-state.g {
  background: var(--success-bg);
  color: #07841f;
}

.save-state.o {
  background: var(--warning-bg);
  color: #a25b00;
}

.save-state.r {
  background: var(--error-bg);
  color: #cb272d;
}

.spin {
  animation: spin 0.8s linear infinite;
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
}
</style>
