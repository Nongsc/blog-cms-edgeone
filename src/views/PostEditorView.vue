<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import {
  ArrowLeft,
  Check,
  CircleCheck,
  Document,
  DocumentCopy,
  Loading,
  MagicStick,
  Picture,
  RefreshLeft,
  Warning,
} from '@element-plus/icons-vue'
import { api } from '@/api/client'
import { useUiStore } from '@/store/modules/cmsUi'
import { useWorkspaceStore } from '@/store/modules/cmsWorkspace'
import MonacoEditor from '@/components/MonacoEditor.vue'
import MonacoDiff from '@/components/MonacoDiff.vue'
import FrontmatterForm from '@/components/FrontmatterForm.vue'
import PostPreview from '@/components/PostPreview.vue'
import MediaPickerDialog from '@/components/MediaPickerDialog.vue'

const route = useRoute()
const router = useRouter()
const ui = useUiStore()
const ws = useWorkspaceStore()

const path = String(route.query.path || '')
const loading = ref(true)
const loadError = ref('')
const ready = ref(false)
const saving = ref(false)
const saveState = ref<'saved' | 'dirty' | 'saving' | 'error'>('saved')
const lastSavedAt = ref<Date | null>(null)
const saveError = ref('')
const frontmatter = ref<Record<string, any>>({})
const body = ref('')
const contract = ref<any>({ fields: [] })
const validation = ref<{ errors: any[]; warnings: any[] }>({ errors: [], warnings: [] })
const unknownFields = ref<string[]>([])
const baseSha = ref<string | null>(null)
const changeType = ref<string | null>(null)
const hasDraft = ref(false)
const itemId = ref<string | null>(null)
const taxonomy = ref<any>({ tags: [], categories: [], found: false })
const lastSavedSnapshot = ref('')
const splitPreview = ref(false)
const editorRef = ref<InstanceType<typeof MonacoEditor> | null>(null)
const pickerOpen = ref(false)
const pickerMode = ref<'insert' | 'cover'>('insert')
const backupAvailable = ref(false)
const backupTimestamp = ref('')
const restoring = ref(false)
const showDiff = ref(false)
const baseContent = ref('')
const leaveIntentional = ref(false)

let autosaveTimer: number | null = null
let workspaceTimer: number | null = null
let backupTimer: number | null = null
let windowKeyHandler: ((event: KeyboardEvent) => void) | null = null
let beforeUnloadHandler: ((event: BeforeUnloadEvent) => void) | null = null

const backupKey = computed(() => `cms:post-draft:${path}`)
const knownTags = computed<string[] | null>(() => (taxonomy.value?.found ? taxonomy.value.tags || [] : null))
const knownCategories = computed<string[] | null>(() => (taxonomy.value?.found ? taxonomy.value.categories || [] : null))
const isDeleteDraft = computed(() => changeType.value === 'delete')
const title = computed(() => String(frontmatter.value?.title || '').trim())
const titleForDisplay = computed(() => title.value || '未命名文章')
const bodySnapshot = computed(() => {
  try {
    return JSON.stringify({ frontmatter: frontmatter.value, body: body.value })
  } catch {
    return ''
  }
})
const dirty = computed(() => ready.value && bodySnapshot.value !== lastSavedSnapshot.value)
const hasFieldErrors = computed(() => validation.value.errors?.length > 0)
const hasWarnings = computed(() => validation.value.warnings?.length > 0)
const generalErrors = computed(() => validation.value.errors.filter((item) => !item.field))
const baseBodyForDiff = computed(() => {
  const source = baseContent.value || ''
  const match = source.match(/^---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/)
  return match ? source.slice(match[0].length) : source
})
const wordCount = computed(() => {
  const stripped = body.value
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/[#>*_\-|~]/g, ' ')
  const cjk = (stripped.match(/[\u3400-\u9fff]/g) || []).length
  const words = (stripped.replace(/[\u3400-\u9fff]/g, ' ').match(/[A-Za-z0-9]+/g) || []).length
  return cjk + words
})
const lineCount = computed(() => body.value.split('\n').length)
const saveStateMeta = computed(() => {
  if (saving.value || saveState.value === 'saving') return { cls: 'o', label: '保存中' }
  if (saveState.value === 'error') return { cls: 'r', label: '保存失败' }
  if (dirty.value) return { cls: 'o', label: '有未保存修改' }
  return { cls: 'g', label: lastSavedAt.value ? '已保存到草稿集' : '已是最新' }
})
const saveStateTagType = computed<'success' | 'warning' | 'danger'>(() => {
  if (saveStateMeta.value.cls === 'g') return 'success'
  if (saveStateMeta.value.cls === 'r') return 'danger'
  return 'warning'
})

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value ?? null))
}

function showBackupIfPresent() {
  if (isDeleteDraft.value || !ready.value) return
  try {
    const raw = localStorage.getItem(backupKey.value)
    if (!raw) {
      backupAvailable.value = false
      return
    }
    const backup = JSON.parse(raw)
    const baseline = lastSavedSnapshot.value
    const candidate = JSON.stringify({ frontmatter: backup.frontmatter, body: backup.body })
    if (candidate === baseline) {
      localStorage.removeItem(backupKey.value)
      backupAvailable.value = false
      return
    }
    backupAvailable.value = true
    backupTimestamp.value = backup.at || ''
  } catch {
    backupAvailable.value = false
  }
}

function persistBackup() {
  if (!ready.value || isDeleteDraft.value) return
  if (backupTimer) window.clearTimeout(backupTimer)
  backupTimer = window.setTimeout(() => {
    try {
      if (!dirty.value) {
        localStorage.removeItem(backupKey.value)
        backupAvailable.value = false
        return
      }
      localStorage.setItem(
        backupKey.value,
        JSON.stringify({ frontmatter: frontmatter.value, body: body.value, at: new Date().toISOString() }),
      )
    } catch {
      // 本地存储配额不足时，自动保存仍然是主路径。
    }
  }, 250)
}

function restoreBackup() {
  try {
    const raw = localStorage.getItem(backupKey.value)
    if (!raw) return
    const backup = JSON.parse(raw)
    frontmatter.value = backup.frontmatter || {}
    body.value = backup.body || ''
    backupAvailable.value = false
    ui.toast('已恢复本地未保存内容；正在自动保存到草稿集')
  } catch {
    ui.toast('本地备份损坏，无法恢复', 'error')
  }
}

function discardBackup() {
  try {
    localStorage.removeItem(backupKey.value)
  } catch {
    // ignore
  }
  backupAvailable.value = false
}

async function load() {
  loading.value = true
  loadError.value = ''
  ready.value = false
  try {
    if (!path) {
      await router.replace('/posts')
      return
    }
    const [data, schema, tax] = await Promise.all([
      api<any>('/posts/item', { query: { path } }),
      api<any>('/schema'),
      api<any>('/taxonomy').catch(() => ({ tags: [], categories: [], found: false })),
    ])
    contract.value = schema.contract
    taxonomy.value = tax
    frontmatter.value = clone(data.frontmatter || {})
    body.value = data.body || ''
    baseSha.value = data.baseSha ?? null
    baseContent.value = data.baseContent ?? data.content ?? ''
    changeType.value = data.changeType ?? null
    hasDraft.value = Boolean(data.hasDraft)
    itemId.value = data.itemId ?? null
    unknownFields.value = data.unknownFields || []
    validation.value = {
      errors: data.validation?.errors || [],
      warnings: data.validation?.warnings || [],
    }
    lastSavedAt.value = data.hasDraft ? new Date() : null
    lastSavedSnapshot.value = JSON.stringify({ frontmatter: frontmatter.value, body: body.value })
    saveState.value = 'saved'
    saveError.value = ''
    document.title = `${data.frontmatter?.title || '编辑文章'} · 博客管理后台`
  } catch (error: any) {
    if (error?.status === 404) {
      loadError.value = '文章不存在或已在仓库中被删除。'
    } else {
      loadError.value = error?.message || '文章加载失败'
    }
  } finally {
    loading.value = false
    ready.value = true
    showBackupIfPresent()
  }
}

function onFrontmatterUpdate(value: Record<string, any>) {
  frontmatter.value = value
  if (validation.value.errors.length) validation.value = { ...validation.value, errors: [] }
}

function scheduleAutosave() {
  if (!ready.value || isDeleteDraft.value) return
  persistBackup()
  if (autosaveTimer) window.clearTimeout(autosaveTimer)
  autosaveTimer = window.setTimeout(() => {
    saveNow(false)
  }, 850)
}

function scheduleWorkspaceRefresh() {
  if (workspaceTimer) window.clearTimeout(workspaceTimer)
  workspaceTimer = window.setTimeout(() => {
    ws.refresh()
  }, 1200)
}

async function saveNow(manual = false): Promise<boolean> {
  if (!ready.value || isDeleteDraft.value) return true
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
  const snapshotSent = bodySnapshot.value
  try {
    const result = await api<any>('/posts/item', {
      method: 'PUT',
      body: {
        path,
        frontmatter: frontmatter.value,
        body: body.value,
      },
    })
    lastSavedSnapshot.value = snapshotSent
    baseSha.value = result.baseSha ?? baseSha.value
    changeType.value = result.changeType ?? changeType.value
    hasDraft.value = Boolean(result.hasDraft ?? result.item)
    itemId.value = result.item?.id ?? itemId.value
    unknownFields.value = result.unknownFields || unknownFields.value
    validation.value = {
      errors: result.validation?.errors || [],
      warnings: result.validation?.warnings || [],
    }
    lastSavedAt.value = new Date()
    if (bodySnapshot.value === lastSavedSnapshot.value) {
      saveState.value = 'saved'
      try {
        localStorage.removeItem(backupKey.value)
      } catch {
        // ignore
      }
      backupAvailable.value = false
    } else {
      // 保存请求进行期间用户又改了内容，继续保持待保存状态。
      saveState.value = 'dirty'
      scheduleAutosave()
    }
    if (manual) ui.toast('已保存到草稿集，尚未提交到仓库')
    scheduleWorkspaceRefresh()
    return true
  } catch (error: any) {
    saveState.value = 'error'
    saveError.value = error?.message || '保存失败'
    if (error?.details?.errors) {
      validation.value = {
        errors: error.details.errors,
        warnings: error.details.warnings || validation.value.warnings,
      }
    }
    if (manual) ui.notifyError(error, '保存失败')
    return false
  } finally {
    saving.value = false
  }
}

async function discardDraft() {
  if (!hasDraft.value && !dirty.value) return
  const ok = await ui.confirm({
    title: '放弃草稿改动',
    message: '这会从草稿集移除当前文章改动。仓库中的内容不受影响；刷新后编辑器会回到仓库版本。',
    confirmText: '放弃改动',
    danger: true,
  })
  if (!ok) return
  const wasCreate = changeType.value === 'create'
  try {
    if (hasDraft.value) {
      await api('/changeset/item', { method: 'DELETE', query: { path } })
    }
    discardBackup()
    await ws.refresh()
    if (wasCreate) {
      ui.toast('已移除未提交的新文章')
      leaveIntentional.value = true
      await router.replace('/posts')
      return
    }
    lastSavedSnapshot.value = bodySnapshot.value
    hasDraft.value = false
    changeType.value = null
    ui.toast('已放弃草稿改动')
    await load()
  } catch (error) {
    if ((error as any)?.status === 404) {
      discardBackup()
      leaveIntentional.value = true
      await router.replace('/posts')
      return
    }
    ui.notifyError(error, '放弃草稿失败')
  }
}

async function undoDeleteDraft() {
  const ok = await ui.confirm({
    title: '撤销删除改动',
    message: '撤销后，文章会恢复为仓库中的版本，你可以继续编辑。',
    confirmText: '撤销删除',
  })
  if (!ok) return
  try {
    await api('/changeset/item', { method: 'DELETE', query: { path } })
    leaveIntentional.value = true
    ui.toast('已撤销删除改动')
    await ws.refresh()
    await router.replace({ path: '/posts/edit', query: { path } })
  } catch (error) {
    ui.notifyError(error, '撤销失败')
  }
}

function insertImage(media: any) {
  const alt = media.alt || media.originalName?.replace(/\.[^.]+$/, '') || 'image'
  const snippet = `\n![${alt}](${media.publicUrl})\n`
  if (editorRef.value) editorRef.value.insertText(snippet)
  else body.value += snippet
  ui.toast('已插入 Markdown 图片链接')
}

function openImagePicker() {
  pickerMode.value = 'insert'
  pickerOpen.value = true
}

function onMediaSelected(media: any) {
  if (pickerMode.value === 'insert') insertImage(media)
  pickerOpen.value = false
}

function toggleSplit() {
  splitPreview.value = !splitPreview.value
  window.setTimeout(() => editorRef.value?.focus(), 50)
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
  await load()
})

onBeforeUnmount(() => {
  if (autosaveTimer) window.clearTimeout(autosaveTimer)
  if (workspaceTimer) window.clearTimeout(workspaceTimer)
  if (backupTimer) window.clearTimeout(backupTimer)
  if (windowKeyHandler) window.removeEventListener('keydown', windowKeyHandler)
  if (beforeUnloadHandler) window.removeEventListener('beforeunload', beforeUnloadHandler)
})

onBeforeRouteLeave(async () => {
  if (leaveIntentional.value || !dirty.value) return true
  const ok = await saveNow(false)
  if (ok) return true
  const leave = await ui.confirm({
    title: '仍有未保存修改',
    message: '自动保存没有成功（可能是 frontmatter 校验未通过或 API 暂时不可用）。离开后本地会保留一份备份，但你仍需要回来处理。',
    confirmText: '仍然离开',
    danger: true,
  })
  return leave
})

watch(
  [frontmatter, body],
  () => {
    if (!ready.value || isDeleteDraft.value) return
    if (bodySnapshot.value !== lastSavedSnapshot.value) {
      saveState.value = saving.value ? 'saving' : 'dirty'
      scheduleAutosave()
    }
  },
  { deep: true },
)
</script>

<template>
  <div class="cms-page">
    <el-card v-if="loading" shadow="never">
      <el-skeleton :rows="6" animated />
    </el-card>

    <el-card v-else-if="loadError" shadow="never">
      <el-empty :image-size="88">
        <template #description>
          <p class="load-error-title">{{ loadError }}</p>
          <p class="cms-muted cms-small">请返回文章列表重新选择。</p>
        </template>
        <el-button type="primary" :icon="ArrowLeft" @click="router.push('/posts')">返回文章列表</el-button>
      </el-empty>
    </el-card>

    <el-card v-else-if="isDeleteDraft" shadow="never">
      <el-alert type="error" :closable="false" show-icon title="这篇文章已经被加入待删除改动">
        提交草稿集后才会从 GitHub 移除。现在不能直接编辑，以免与删除意图冲突。
      </el-alert>
      <div class="cms-row cms-mt">
        <el-button :icon="RefreshLeft" @click="undoDeleteDraft">撤销删除改动</el-button>
        <el-button :icon="ArrowLeft" @click="router.push('/posts')">返回文章列表</el-button>
      </div>
    </el-card>

    <template v-else>
      <div class="cms-page-head">
        <div class="cms-page-head__main">
          <div class="editor-title-row">
            <el-button
              circle
              text
              :icon="ArrowLeft"
              title="返回文章列表"
              aria-label="返回文章列表"
              @click="router.push('/posts')"
            />
            <h2 class="cms-page-title editor-title">{{ titleForDisplay }}</h2>
          </div>
          <div class="editor-meta cms-row cms-small cms-muted">
            <span class="cms-mono">{{ path }}</span>
            <span>·</span>
            <span>{{ changeType === 'create' ? '新建' : '修改' }}草稿</span>
            <span>·</span>
            <span>baseSha <span class="cms-mono">{{ baseSha ? baseSha.slice(0, 7) : '—' }}</span></span>
          </div>
        </div>
        <div class="cms-page-actions">
          <el-tag :type="saveStateTagType" size="small" effect="light" round class="save-state-tag">
            <el-icon v-if="saving" class="is-loading"><Loading /></el-icon>
            <el-icon v-else-if="saveStateMeta.cls === 'g'"><CircleCheck /></el-icon>
            <el-icon v-else><Warning /></el-icon>
            <span class="save-state-label">{{ saveStateMeta.label }}</span>
          </el-tag>
          <el-radio-group :model-value="splitPreview ? 'split' : 'edit'" size="small" @change="toggleSplit">
            <el-radio-button value="edit">编辑</el-radio-button>
            <el-radio-button value="split">分栏预览</el-radio-button>
          </el-radio-group>
          <el-button size="small" :icon="DocumentCopy" :disabled="saving || !hasDraft" @click="showDiff = true">Diff</el-button>
          <el-button type="primary" :icon="Check" :loading="saving" :disabled="saving" @click="saveNow(true)">保存到草稿集</el-button>
        </div>
      </div>

      <el-alert v-if="backupAvailable" type="warning" :closable="false" show-icon title="发现本地未保存内容">
        <div class="cms-row alert-row">
          <span>时间：{{ new Date(backupTimestamp).toLocaleString('zh-CN') }}。可能是上次刷新或离开前的最后输入。</span>
          <el-button size="small" type="primary" @click="restoreBackup">恢复</el-button>
          <el-button size="small" @click="discardBackup">丢弃</el-button>
        </div>
      </el-alert>

      <el-alert v-if="saveError" type="error" :closable="false" show-icon title="草稿保存失败">
        {{ saveError }}。输入内容已保留在当前页面与本地备份中。
      </el-alert>

      <el-alert
        v-if="validation.errors.length"
        type="error"
        :closable="false"
        show-icon
        title="frontmatter 校验未通过"
      >
        请修正标红字段后再保存。错误详情：{{ validation.errors.map((item) => item.message).join('；') }}
      </el-alert>
      <el-alert
        v-else-if="validation.warnings.length"
        type="warning"
        :closable="false"
        show-icon
        title="提示"
      >
        {{ validation.warnings.map((item) => item.message).slice(0, 4).join('；') }}{{ validation.warnings.length > 4 ? ` 等 ${validation.warnings.length} 条` : '' }}
      </el-alert>

      <div class="editor-layout">
        <div class="editor-main cms-stack">
          <el-card shadow="never" :body-style="{ padding: '0' }" class="editor-card">
            <template #header>
              <div class="cms-card-header editor-card-head">
                <el-icon><Document /></el-icon>
                <span class="cms-mono editor-file">{{ path }}</span>
                <span class="cms-grow" />
                <span class="cms-muted cms-small editor-file-meta">
                  Markdown · LF · UTF-8 · {{ lineCount }} 行 · {{ wordCount }} 字
                </span>
                <el-button size="small" :icon="Picture" title="从图片库插入图片" @click="openImagePicker">插入图片</el-button>
              </div>
            </template>
            <div class="editor-panes" :class="{ 'split-on': splitPreview }">
              <div class="editor-pane">
                <MonacoEditor
                  ref="editorRef"
                  v-model="body"
                  language="markdown"
                  height="600px"
                  word-wrap="on"
                  @save="saveNow(true)"
                />
              </div>
              <div v-if="splitPreview" class="preview-pane">
                <div class="preview-bar">
                  <el-icon><MagicStick /></el-icon>
                  <span>实时预览</span>
                  <span class="cms-grow" />
                  <span class="cms-muted cms-small">最终样式以 Valaxy 主题为准</span>
                </div>
                <div class="preview-scroll">
                  <PostPreview :markdown="body" />
                </div>
              </div>
            </div>
            <div class="editor-foot cms-row cms-small cms-muted">
              <span><span class="editor-dot" /> 自动保存：输入停止约 0.9 秒后写入草稿集</span>
              <span class="cms-grow" />
              <span v-if="lastSavedAt">上次保存 {{ lastSavedAt.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) }}</span>
              <span v-else>尚未保存到草稿集</span>
            </div>
          </el-card>

          <el-alert v-if="unknownFields.length" type="info" :closable="false" show-icon title="未知字段保留（A-07）">
            <div class="cms-row">
              <span>本文件含字段契约未收录的字段：</span>
              <el-tag v-for="field in unknownFields" :key="field" type="info" size="small" class="cms-mono">{{ field }}</el-tag>
              <span>，表单不会改写它们。</span>
            </div>
          </el-alert>

          <div class="editor-hint">
            <el-button size="small" :icon="RefreshLeft" :disabled="!hasDraft && !dirty" @click="discardDraft">
              放弃草稿改动
            </el-button>
            <span class="cms-muted cms-small">
              保存只写入草稿集；在提交页确认总 diff 并复核每个 baseSha 后，才会生成 GitHub 单 commit。
            </span>
          </div>
        </div>

        <aside class="editor-side">
          <el-card shadow="never" class="side-card">
            <template #header>
              <div class="cms-card-header">
                <el-icon><Document /></el-icon>
                <span>Frontmatter</span>
                <span class="cms-grow" />
                <el-tag type="info" size="small">Schema 驱动</el-tag>
              </div>
            </template>
            <FrontmatterForm
              v-model="frontmatter"
              :fields="contract.fields || []"
              :errors="validation.errors"
              :warnings="validation.warnings"
              :known-tags="knownTags"
              :known-categories="knownCategories"
              :disabled="saving"
              @update:model-value="onFrontmatterUpdate"
            />
            <div class="form-foot">
              <el-icon><CircleCheck /></el-icon>
              <span>只修改表单变更的字段；注释、字段顺序和未知字段原样保留。</span>
            </div>
          </el-card>
          <el-card shadow="never" class="side-card">
            <template #header>
              <div class="cms-card-header">
                <el-icon><MagicStick /></el-icon>
                <span>发布提示</span>
              </div>
            </template>
            <ul class="tips-list">
              <li>标题、日期、slug 等字段改动会进入草稿集，等待提交。</li>
              <li>图片在图片库上传后，通过「插入图片」从 COS 图片库选择并插入 Markdown 链接。</li>
              <li>标签不在受控词表时，提交会被 L-06 阻断；可以先到分类与标签页补录。</li>
              <li>提交后的构建结果由 Webhook 回传，请以部署记录为准。</li>
            </ul>
          </el-card>
        </aside>
      </div>

      <el-dialog
        v-model="showDiff"
        title="草稿 Diff"
        width="min(880px, 94vw)"
        append-to-body
        destroy-on-close
        align-center
        class="cms-dialog"
      >
        <div class="cms-row cms-small cms-muted diff-head-note">
          <el-icon><DocumentCopy /></el-icon>
          <span>仓库正文 → 当前正文（frontmatter 字段改动请到草稿集查看总 diff）</span>
        </div>
        <MonacoDiff :original="baseBodyForDiff" :modified="body" language="markdown" height="520px" />
        <template #footer>
          <el-button @click="showDiff = false">关闭</el-button>
        </template>
      </el-dialog>

      <MediaPickerDialog :open="pickerOpen" title="插入图片" @close="pickerOpen = false" @select="onMediaSelected" />
    </template>
  </div>
</template>

<style scoped>
.editor-title-row {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  flex-wrap: nowrap;
}

.editor-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.editor-meta {
  margin-top: 4px;
  gap: 6px;
}

.save-state-tag {
  display: inline-flex;
  align-items: center;
}

.save-state-tag .el-icon {
  margin-right: 4px;
}

.alert-row {
  gap: 10px;
}

.editor-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 360px;
  gap: 16px;
  align-items: start;
}

.editor-card-head {
  flex-wrap: wrap;
}

.editor-file {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.editor-file-meta {
  white-space: nowrap;
}

.editor-panes {
  display: flex;
  min-height: 600px;
  background: #1e1e1e;
}

.editor-pane {
  flex: 1;
  min-width: 0;
}

.editor-panes.split-on .editor-pane {
  width: 50%;
  flex: 0 0 50%;
  border-right: 1px solid var(--el-border-color-darker);
}

.preview-pane {
  flex: 1;
  min-width: 0;
  background: var(--el-bg-color);
  display: flex;
  flex-direction: column;
}

.preview-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--el-border-color-lighter);
  font-size: 12px;
  color: var(--el-text-color-regular);
  flex-shrink: 0;
}

.preview-scroll {
  padding: 20px 24px;
  overflow-y: auto;
  max-height: 600px;
}

.editor-foot {
  padding: 8px 12px;
  border-top: 1px solid var(--el-border-color-lighter);
  background: var(--el-fill-color-lighter);
}

.editor-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--el-color-success);
  margin-right: 4px;
}

.editor-hint {
  display: flex;
  gap: 10px;
  align-items: center;
  flex-wrap: wrap;
}

.editor-side {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.side-card {
  margin: 0;
}

.form-foot {
  display: flex;
  gap: 6px;
  align-items: flex-start;
  border-top: 1px solid var(--el-border-color-lighter);
  margin-top: 10px;
  padding-top: 12px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
  line-height: 1.55;
}

.form-foot .el-icon {
  color: var(--el-color-success);
  margin-top: 2px;
  flex-shrink: 0;
}

.tips-list {
  list-style: none;
  padding: 0;
  margin: 0;
  font-size: 12px;
  color: var(--el-text-color-regular);
  line-height: 1.7;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.tips-list li {
  padding-left: 12px;
  position: relative;
}

.tips-list li::before {
  content: '';
  position: absolute;
  left: 2px;
  top: 8px;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--el-color-primary);
}

.diff-head-note {
  margin-bottom: 10px;
}

.load-error-title {
  margin: 0 0 4px;
  font-size: 14px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}

@media (max-width: 1120px) {
  .editor-layout {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 900px) {
  .editor-panes {
    display: block;
    min-height: 0;
  }

  .editor-panes.split-on .editor-pane {
    width: 100%;
    flex: none;
    border-right: 0;
    border-bottom: 1px solid var(--el-border-color-darker);
  }

  .preview-pane {
    min-height: 300px;
  }

  .preview-scroll {
    max-height: 400px;
  }

  .editor-title {
    white-space: normal;
  }

  .editor-foot {
    flex-wrap: wrap;
  }

  .editor-file-meta {
    display: none;
  }
}
</style>
