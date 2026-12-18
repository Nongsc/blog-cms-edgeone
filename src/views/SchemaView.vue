<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { onBeforeRouteLeave, useRouter } from 'vue-router'
import {
  Document,
  DocumentChecked,
  CircleCheck,
  Grid,
  CopyDocument,
  RefreshLeft,
  Operation,
  Refresh,
  Lock,
  EditPen,
  InfoFilled,
} from '@element-plus/icons-vue'
import { api } from '@/api/client'
import { useUiStore } from '@/store/modules/cmsUi'
import { useWorkspaceStore } from '@/store/modules/cmsWorkspace'
import MonacoEditor from '@/components/MonacoEditor.vue'
import MonacoDiff from '@/components/MonacoDiff.vue'

const ui = useUiStore()
const ws = useWorkspaceStore()
const router = useRouter()

const loading = ref(true)
const error = ref('')
const data = ref<any>(null)
const content = ref('')
const baseContent = ref('')
const lastSaved = ref('')
const mode = ref<'table' | 'source'>('table')
const saving = ref(false)
const discardBusy = ref(false)
const saveError = ref('')
const saveMessage = ref('')
const hasDraft = ref(false)
const baseSha = ref<string | null>(null)
const showDiff = ref(false)
const ready = ref(false)
let windowKeyHandler: ((event: KeyboardEvent) => void) | null = null

const forbiddenPatterns = ['*secret*', '*token*', '*key*', '*password*']

const fields = computed<any[]>(() => data.value?.contract?.fields || [])
const discovered = computed<any[]>(() => data.value?.discovered || [])
const fieldRows = computed<any[]>(() => [
  ...fields.value.map((field) => ({ ...field, discoveredRow: false })),
  ...discovered.value.map((item) => ({ ...item, discoveredRow: true })),
])
const dirty = computed(() => ready.value && content.value !== lastSaved.value)
const lineCount = computed(() => content.value.split('\n').length)

const templateSnippet = `  new_field:\n    label: 新字段\n    type: string\n    required: false\n    hint: 字段说明`

function constraintText(field: any) {
  const parts: string[] = []
  if (field.min !== undefined) parts.push(`min ${field.min}`)
  if (field.max !== undefined) parts.push(`max ${field.max}`)
  if (field.pattern) parts.push(`/${field.pattern}/`)
  if (field.values?.length) parts.push(field.values.join(' | '))
  if (field.default !== undefined) parts.push(`default: ${JSON.stringify(field.default)}`)
  return parts.join(' · ') || '—'
}

function rowClass({ row }: { row: any }) {
  return row.discoveredRow ? 'discovered-row' : ''
}

function onModeChange(name: string | number) {
  mode.value = name === 'source' ? 'source' : 'table'
}

async function load() {
  loading.value = true
  error.value = ''
  ready.value = false
  saveMessage.value = ''
  try {
    const res = await api<any>('/schema')
    data.value = res
    content.value = res.source || ''
    lastSaved.value = content.value
    baseContent.value = res.baseContent || ''
    baseSha.value = res.baseSha || null
    hasDraft.value = Boolean(res.hasDraft)
    saveError.value = ''
  } catch (err) {
    error.value = ui.errorMessage(err, '字段契约加载失败')
  } finally {
    loading.value = false
    ready.value = true
  }
}

async function refresh() {
  await Promise.all([load(), ws.refresh()])
}

async function save() {
  if (saving.value) return
  if (!dirty.value) {
    ui.toast('没有需要保存的改动')
    return
  }
  saving.value = true
  saveError.value = ''
  saveMessage.value = ''
  const sent = content.value
  try {
    const result = await api<any>('/files', {
      method: 'PUT',
      body: { path: 'schema/frontmatter.yaml', content: sent },
    })
    lastSaved.value = sent
    hasDraft.value = Boolean(result.hasDraft)
    baseSha.value = result.baseSha || baseSha.value
    baseContent.value = result.baseContent ?? baseContent.value
    ui.toast(result.hasDraft ? '字段契约已保存到草稿集，表单将按新契约生成' : '内容与仓库一致，草稿改动已移除')
    await Promise.all([load(), ws.refresh()])
    if (!dirty.value) saveMessage.value = '字段契约已保存到草稿集。文章编辑器的 frontmatter 表单会使用新定义。'
  } catch (err: any) {
    saveError.value = err?.message || '保存失败'
    if (err?.details?.errors) {
      saveError.value = `${saveError.value}：${err.details.errors.map((item: any) => `${item.line ? `L${item.line} ` : ''}${item.message}`).join('；')}`
    }
    ui.notifyError(err, '保存失败')
  } finally {
    saving.value = false
  }
}

async function discard() {
  if (!hasDraft.value && !dirty.value) return
  const ok = await ui.confirm({
    title: '放弃契约修改',
    message: '会从草稿集移除 schema/frontmatter.yaml 的改动，并重新读取仓库中的版本。',
    confirmText: '放弃修改',
    danger: true,
  })
  if (!ok) return
  discardBusy.value = true
  try {
    if (hasDraft.value) {
      await api('/changeset/item', { method: 'DELETE', query: { path: 'schema/frontmatter.yaml' } })
      await ws.refresh()
    }
    await load()
    ui.toast('已恢复为仓库中的字段契约')
  } catch (err) {
    ui.notifyError(err, '放弃修改失败')
  } finally {
    discardBusy.value = false
  }
}

async function copyTemplate() {
  const text = templateSnippet
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    document.body.appendChild(area)
    area.select()
    document.execCommand('copy')
    document.body.removeChild(area)
  }
  ui.toast('字段模板已复制，可粘贴到 YAML 的 fields 下')
  mode.value = 'source'
}

function onWindowKeydown(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault()
    save()
  }
}

onMounted(async () => {
  windowKeyHandler = onWindowKeydown
  window.addEventListener('keydown', windowKeyHandler)
  await load()
})

onBeforeUnmount(() => {
  if (windowKeyHandler) window.removeEventListener('keydown', windowKeyHandler)
})

onBeforeRouteLeave(async () => {
  if (!dirty.value) return true
  return ui.confirm({
    title: '字段契约尚未保存',
    message: '退出会丢失当前 YAML 编辑内容。是否仍要离开？',
    confirmText: '仍然离开',
    danger: true,
  })
})
</script>

<template>
  <div class="cms-page">
    <div class="cms-page-head">
      <div class="cms-page-head__main">
        <h2 class="cms-page-title">字段契约</h2>
        <p class="cms-page-desc">
          契约文件放在内容仓库 <span class="cms-mono">schema/frontmatter.yaml</span>，后台引用它驱动表单、校验与质检。一份定义，不在多处各写一份。
        </p>
        <p class="cms-muted cms-small" style="margin: 6px 0 0">
          A-03 / A-07 / schema/frontmatter.yaml · 变更先入草稿集
        </p>
      </div>
      <div class="cms-page-actions">
        <el-button
          :icon="RefreshLeft"
          :loading="discardBusy"
          :disabled="saving || (!hasDraft && !dirty)"
          @click="discard"
        >
          放弃修改
        </el-button>
        <el-button :icon="Operation" :disabled="!hasDraft && !dirty" @click="showDiff = true">Diff</el-button>
        <el-button
          type="primary"
          :icon="DocumentChecked"
          :loading="saving"
          :disabled="saving || !dirty"
          @click="save"
        >
          保存到草稿集
        </el-button>
      </div>
    </div>

    <el-alert type="info" title="契约归属：内容仓库" :closable="false" show-icon>
      谁拥有内容谁拥有契约。后台读取同一份 <span class="cms-mono">schema/frontmatter.yaml</span>
      生成表单与校验；请在提交草稿集前确认它对前台 Valaxy 构建也兼容。
    </el-alert>

    <el-alert v-if="error" type="error" :title="error" :closable="false" show-icon>
      <el-button size="small" :icon="Refresh" @click="refresh">重试</el-button>
    </el-alert>
    <el-alert v-if="saveError" type="error" :title="saveError" :closable="false" show-icon />
    <el-alert v-if="saveMessage" type="success" :title="saveMessage" :closable="false" show-icon>
      <el-button size="small" @click="router.push('/changeset')">去草稿集提交</el-button>
    </el-alert>

    <el-alert
      v-if="data && !data.found && !loading"
      type="warning"
      title="仓库中尚未找到 schema/frontmatter.yaml"
      :closable="false"
      show-icon
    >
      当前使用内置默认契约。你可以在下方 YAML 中保存一份到草稿集，创建这个文件；在此之前字段契约不会影响仓库。
    </el-alert>

    <el-skeleton v-if="loading && !data" :rows="8" animated />

    <template v-else-if="data">
      <div class="schema-layout">
        <div class="schema-main cms-stack">
          <el-card shadow="never" class="contract-card" :body-style="{ padding: '0' }">
            <template #header>
              <div class="contract-head">
                <el-tabs class="mode-tabs" :model-value="mode" @tab-change="onModeChange">
                  <el-tab-pane name="table">
                    <template #label>
                      <span class="mode-label"><el-icon><Grid /></el-icon>字段表</span>
                    </template>
                  </el-tab-pane>
                  <el-tab-pane name="source">
                    <template #label>
                      <span class="mode-label"><el-icon><Document /></el-icon>YAML 源码</span>
                    </template>
                  </el-tab-pane>
                </el-tabs>
                <span class="cms-grow" />
                <el-tag :type="hasDraft ? 'warning' : 'info'" size="small">
                  {{ hasDraft ? '已加入草稿集' : '仓库版本' }}
                </el-tag>
                <span class="cms-muted cms-small cms-nowrap">
                  baseSha <span class="cms-mono">{{ baseSha ? baseSha.slice(0, 7) : '—' }}</span>
                </span>
              </div>
            </template>

            <template v-if="mode === 'table'">
              <el-table :data="fieldRows" row-key="name" :row-class-name="rowClass" class="contract-table">
                <el-table-column label="字段" min-width="150">
                  <template #default="{ row }">
                    <span class="cms-mono field-name">{{ row.name }}</span>
                    <div class="cms-muted cms-small cms-mt-sm">
                      {{ row.discoveredRow ? `${row.count} 篇文章使用` : row.label }}
                    </div>
                  </template>
                </el-table-column>
                <el-table-column label="类型" width="100">
                  <template #default="{ row }">
                    <el-tag v-if="row.discoveredRow" type="info" size="small" effect="plain">
                      <span class="cms-mono">unknown</span>
                    </el-tag>
                    <el-tag v-else type="primary" size="small" effect="plain">
                      <span class="cms-mono">{{ row.type }}</span>
                    </el-tag>
                  </template>
                </el-table-column>
                <el-table-column label="必填" width="68">
                  <template #default="{ row }">
                    <el-tag
                      :type="row.required ? 'danger' : 'info'"
                      size="small"
                      :effect="row.required ? 'light' : 'plain'"
                    >
                      {{ row.required ? '是' : '否' }}
                    </el-tag>
                  </template>
                </el-table-column>
                <el-table-column label="校验规则 / 默认值" min-width="220">
                  <template #default="{ row }">
                    <template v-if="row.discoveredRow">
                      <span class="cms-small cms-muted">未在契约中声明；后台不解释语义，原样保留（A-07）</span>
                    </template>
                    <template v-else>
                      <span class="cms-mono constraint">{{ constraintText(row) }}</span>
                      <div v-if="row.hint" class="cms-muted cms-small cms-mt-sm">{{ row.hint }}</div>
                    </template>
                  </template>
                </el-table-column>
                <el-table-column label="来源" width="100">
                  <template #default="{ row }">
                    <el-tag
                      :type="row.discoveredRow || !row.builtin ? 'primary' : 'info'"
                      size="small"
                      effect="plain"
                    >
                      {{ row.discoveredRow ? '仓库发现' : row.builtin ? '内置' : '自定义' }}
                    </el-tag>
                  </template>
                </el-table-column>
                <template #empty>
                  <el-empty description="当前契约尚未定义字段" :image-size="72" />
                </template>
              </el-table>
              <div class="contract-foot">
                <el-icon><InfoFilled /></el-icon>
                <span>
                  当前契约共 {{ fields.length }} 个字段{{
                    discovered.length ? `，另有 ${discovered.length} 个仓库中发现但未收录的字段` : ''
                  }}。未知字段会在编辑时原样保留，表单不会提供编辑入口。
                </span>
              </div>
            </template>

            <template v-else>
              <div class="yaml-editor-wrap">
                <MonacoEditor v-model="content" language="yaml" height="560px" word-wrap="on" @save="save" />
              </div>
              <div class="yaml-status">
                <span class="cms-row">
                  <el-icon><Document /></el-icon>
                  <span class="cms-mono">schema/frontmatter.yaml</span>
                </span>
                <span>YAML</span>
                <span>{{ lineCount }} 行</span>
                <span class="cms-grow" />
                <el-tag v-if="dirty" type="warning" size="small">未保存修改</el-tag>
                <el-tag v-else type="success" size="small">与服务端草稿一致</el-tag>
              </div>
            </template>
          </el-card>

          <el-alert type="info" :closable="false" show-icon>
            保存时服务端会按契约格式解析 YAML：字段名、类型、必填与约束不合法都会被拒绝。修改表单定义后，还需在草稿集中提交，GitHub
            仓库才会变化。
          </el-alert>
        </div>

        <aside class="schema-side">
          <el-card shadow="never" class="side-card" :body-style="{ padding: '12px' }">
            <template #header>
              <div class="cms-card-header">
                <el-icon><Document /></el-icon>
                <span>一份定义 → 多处使用</span>
              </div>
            </template>
            <div class="usage-flow">
              <div class="flow-item">
                <el-icon><CircleCheck /></el-icon>
                <div><b>后台表单与校验</b><small>FrontmatterForm 由 fields 动态生成</small></div>
              </div>
              <div class="flow-item">
                <el-icon><CircleCheck /></el-icon>
                <div><b>文章保存前拦截</b><small>必填、类型、日期、枚举、长度与正则</small></div>
              </div>
              <div class="flow-item">
                <el-icon><CircleCheck /></el-icon>
                <div><b>质检与提交门禁</b><small>FM 规则与标签词表校验</small></div>
              </div>
              <div class="flow-item">
                <el-icon><CircleCheck /></el-icon>
                <div><b>投影存储</b><small>frontmatter 以 JSONB 原样保存，不因字段变更重建 DDL</small></div>
              </div>
            </div>
            <p class="cms-muted cms-small cms-mt" style="margin-bottom: 0">
              前台 Valaxy 若也读取同一份契约，请确保其字段语义一致；字段契约改动会影响两侧。
            </p>
          </el-card>

          <el-card shadow="never" class="side-card" :body-style="{ padding: '12px' }">
            <template #header>
              <div class="cms-card-header">
                <el-icon><Lock /></el-icon>
                <span>禁入仓库的字段</span>
              </div>
            </template>
            <div class="cms-small cms-muted">
              以下模式不允许出现在仓库配置或字段名中，防止把 Token / SecretKey 写进公开仓库：
            </div>
            <div class="forbidden-tags">
              <el-tag
                v-for="pattern in forbiddenPatterns"
                :key="pattern"
                type="danger"
                size="small"
                effect="light"
              >
                <span class="cms-mono">{{ pattern }}</span>
              </el-tag>
            </div>
            <p class="cms-muted cms-small cms-mt" style="margin-bottom: 0">
              凭证只存后台数据库的加密列，GET 永不返回明文；两套配置在页面与数据模型中保持隔离。
            </p>
          </el-card>

          <el-card shadow="never" class="side-card" :body-style="{ padding: '12px' }">
            <template #header>
              <div class="cms-card-header">
                <el-icon><EditPen /></el-icon>
                <span>编辑辅助</span>
              </div>
            </template>
            <el-button class="cms-w-full" size="small" :icon="CopyDocument" @click="copyTemplate">
              复制新字段模板
            </el-button>
            <p class="cms-muted cms-small cms-mt" style="margin-bottom: 0">
              粘贴到 <span class="cms-mono">fields:</span> 下，按需修改名称、类型与约束。不要修改其他文件。
            </p>
          </el-card>
        </aside>
      </div>
    </template>

    <el-dialog
      v-model="showDiff"
      title="字段契约 Diff"
      width="min(880px, 94vw)"
      append-to-body
      destroy-on-close
      align-center
      class="cms-dialog"
    >
      <div class="cms-small cms-muted" style="margin-bottom: 10px">仓库版本 → 当前 YAML</div>
      <MonacoDiff :original="baseContent || ''" :modified="content" language="yaml" height="560px" />
      <template #footer>
        <el-button @click="showDiff = false">关闭</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.schema-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  gap: 16px;
  align-items: start;
}

.schema-main {
  min-width: 0;
}

.schema-side {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.side-card {
  margin: 0;
}

.contract-card {
  overflow: hidden;
}

.contract-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.mode-tabs :deep(.el-tabs__header) {
  margin-bottom: 0;
}

.mode-tabs :deep(.el-tabs__content) {
  display: none;
}

.mode-tabs :deep(.el-tabs__nav-wrap::after) {
  display: none;
}

.mode-label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.field-name {
  font-weight: 600;
  color: var(--el-text-color-primary);
}

.constraint {
  color: var(--el-text-color-regular);
  font-size: 12px;
}

.contract-table :deep(.discovered-row td.el-table__cell) {
  background: var(--el-fill-color-lighter);
}

.contract-foot {
  display: flex;
  gap: 6px;
  align-items: flex-start;
  padding: 11px 16px;
  border-top: 1px solid var(--el-border-color-lighter);
  font-size: 12px;
  color: var(--el-text-color-secondary);
  line-height: 1.55;
  background: var(--el-fill-color-lighter);
}

.contract-foot > .el-icon {
  flex-shrink: 0;
  margin-top: 2px;
}

.yaml-editor-wrap {
  padding: 0;
}

.yaml-status {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-top: 1px solid var(--el-border-color-lighter);
  background: var(--el-fill-color-light);
  color: var(--el-text-color-secondary);
  font-size: 12px;
  flex-wrap: wrap;
}

.usage-flow {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.flow-item {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  color: var(--el-color-success);
}

.flow-item > .el-icon {
  flex-shrink: 0;
  margin-top: 2px;
}

.flow-item > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.flow-item b {
  font-size: 12px;
  color: var(--el-text-color-regular);
  font-weight: 500;
}

.flow-item small {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  line-height: 1.5;
}

.forbidden-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 10px;
}

@media (max-width: 1000px) {
  .schema-layout {
    grid-template-columns: 1fr;
  }
}
</style>
