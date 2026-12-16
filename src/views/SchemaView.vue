<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import {
  FileJson,
  Save,
  LoaderCircle,
  TriangleAlert,
  Info,
  Code2,
  Table2,
  Copy,
  Undo2,
  ArrowRight,
  Shield,
  Columns2,
  RefreshCw,
  CircleCheck,
  FileCode2,
} from 'lucide-vue-next'
import { api } from '@/api/client'
import { useUiStore } from '@/stores/ui'
import { useWorkspaceStore } from '@/stores/workspace'
import MonacoEditor from '@/components/MonacoEditor.vue'
import MonacoDiff from '@/components/MonacoDiff.vue'
import BaseModal from '@/components/BaseModal.vue'

const ui = useUiStore()
const ws = useWorkspaceStore()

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

const fields = computed<any[]>(() => data.value?.contract?.fields || [])
const discovered = computed<any[]>(() => data.value?.discovered || [])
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
  <div>
    <div class="page-head">
      <div>
        <h1>字段契约</h1>
        <p>契约文件放在内容仓库 <span class="mono">schema/frontmatter.yaml</span>，后台引用它驱动表单、校验与质检。一份定义，不在多处各写一份。</p>
        <div class="page-spec">A-03 / A-07 / schema/frontmatter.yaml · 变更先入草稿集</div>
      </div>
      <div class="page-actions">
        <button class="btn gho" type="button" :disabled="saving || (!hasDraft && !dirty)" @click="discard">
          <LoaderCircle v-if="discardBusy" :size="15" class="spin" /><Undo2 v-else :size="15" /> 放弃修改
        </button>
        <button class="btn gho" type="button" :disabled="!hasDraft && !dirty" @click="showDiff = true">
          <Columns2 :size="15" /> Diff
        </button>
        <button class="btn pri" type="button" :disabled="saving || !dirty" @click="save">
          <LoaderCircle v-if="saving" :size="15" class="spin" /><Save v-else :size="15" /> 保存到草稿集
        </button>
      </div>
    </div>

    <div class="alert b">
      <Info :size="18" class="ico" />
      <div>
        <b>契约归属：内容仓库</b>
        谁拥有内容谁拥有契约。后台读取同一份 <span class="mono">schema/frontmatter.yaml</span> 生成表单与校验；请在提交草稿集前确认它对前台 Valaxy 构建也兼容。
      </div>
    </div>

    <div v-if="error" class="alert r">
      <TriangleAlert :size="18" class="ico" /> {{ error }}
      <button class="btn sm gho" type="button" style="margin-left: auto" @click="refresh">重试</button>
    </div>
    <div v-if="saveError" class="alert r">
      <TriangleAlert :size="18" class="ico" /> {{ saveError }}
    </div>
    <div v-if="saveMessage" class="alert g">
      <CircleCheck :size="18" class="ico" /> {{ saveMessage }}
      <RouterLink to="/changeset" class="btn sm gho" style="margin-left: auto">去草稿集提交</RouterLink>
    </div>

    <div v-if="data && !data.found && !loading" class="alert o">
      <FileJson :size="18" class="ico" />
      <div>
        <b>仓库中尚未找到 schema/frontmatter.yaml</b>
        当前使用内置默认契约。你可以在下方 YAML 中保存一份到草稿集，创建这个文件；在此之前字段契约不会影响仓库。
      </div>
    </div>

    <div v-if="loading && !data" class="loading-block"><span class="spinner" /> 加载字段契约…</div>

    <template v-else-if="data">
      <div class="schema-layout">
        <div class="schema-main">
          <div class="contract-card card">
            <div class="card-head contract-head">
              <div class="mode-switch">
                <button type="button" :class="{ on: mode === 'table' }" @click="mode = 'table'"><Table2 :size="14" /> 字段表</button>
                <button type="button" :class="{ on: mode === 'source' }" @click="mode = 'source'"><Code2 :size="14" /> YAML 源码</button>
              </div>
              <span class="spacer" />
              <span class="tag" :class="hasDraft ? 'o' : 'n'">{{ hasDraft ? '已加入草稿集' : '仓库版本' }}</span>
              <span class="small muted">baseSha <span class="mono">{{ baseSha ? baseSha.slice(0, 7) : '—' }}</span></span>
            </div>

            <template v-if="mode === 'table'">
              <div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th style="width: 150px">字段</th>
                      <th style="width: 100px">类型</th>
                      <th style="width: 68px">必填</th>
                      <th>校验规则 / 默认值</th>
                      <th style="width: 100px">来源</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="field in fields" :key="field.name">
                      <td>
                        <span class="mono field-name">{{ field.name }}</span>
                        <div class="cell-sub">{{ field.label }}</div>
                      </td>
                      <td><span class="tag p mono">{{ field.type }}</span></td>
                      <td>
                        <span class="tag" :class="field.required ? 'r' : 'n'">{{ field.required ? '是' : '否' }}</span>
                      </td>
                      <td class="small">
                        <span class="mono constraint">{{ constraintText(field) }}</span>
                        <div v-if="field.hint" class="cell-sub">{{ field.hint }}</div>
                      </td>
                      <td><span class="tag" :class="field.builtin ? 'n' : 'p'">{{ field.builtin ? '内置' : '自定义' }}</span></td>
                    </tr>
                    <tr v-for="item in discovered" :key="`discovered-${item.name}`" class="discovered">
                      <td>
                        <span class="mono field-name">{{ item.name }}</span>
                        <div class="cell-sub">{{ item.count }} 篇文章使用</div>
                      </td>
                      <td><span class="tag n">unknown</span></td>
                      <td><span class="tag n">否</span></td>
                      <td class="small">未在契约中声明；后台不解释语义，原样保留（A-07）</td>
                      <td><span class="tag p">仓库发现</span></td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div class="contract-foot">
                <Info :size="15" />
                <span>当前契约共 {{ fields.length }} 个字段{{ discovered.length ? `，另有 ${discovered.length} 个仓库中发现但未收录的字段` : '' }}。未知字段会在编辑时原样保留，表单不会提供编辑入口。</span>
              </div>
            </template>

            <template v-else>
              <div class="yaml-editor-wrap">
                <MonacoEditor v-model="content" language="yaml" height="560px" word-wrap="on" @save="save" />
              </div>
              <div class="yaml-status">
                <span><FileCode2 :size="13" /> schema/frontmatter.yaml</span>
                <span>YAML</span>
                <span>{{ lineCount }} 行</span>
                <span class="spacer" />
                <span v-if="dirty" style="color: var(--warning)">未保存修改</span>
                <span v-else style="color: var(--success)">与服务端草稿一致</span>
              </div>
            </template>
          </div>

          <div class="schema-note">
            <Info :size="15" />
            <span>保存时服务端会按契约格式解析 YAML：字段名、类型、必填与约束不合法都会被拒绝。修改表单定义后，还需在草稿集中提交，GitHub 仓库才会变化。</span>
          </div>
        </div>

        <aside class="schema-side">
          <div class="card compact side-card">
            <div class="card-head" style="margin-bottom: 10px"><FileJson :size="17" class="ico" /> 一份定义 → 多处使用</div>
            <div class="usage-flow">
              <div class="flow-item"><CircleCheck :size="15" /><div><b>后台表单与校验</b><small>FrontmatterForm 由 fields 动态生成</small></div></div>
              <div class="flow-item"><CircleCheck :size="15" /><div><b>文章保存前拦截</b><small>必填、类型、日期、枚举、长度与正则</small></div></div>
              <div class="flow-item"><CircleCheck :size="15" /><div><b>质检与提交门禁</b><small>FM 规则与标签词表校验</small></div></div>
              <div class="flow-item"><CircleCheck :size="15" /><div><b>投影存储</b><small>frontmatter 以 JSONB 原样保存，不因字段变更重建 DDL</small></div></div>
            </div>
            <div class="tip mt3">前台 Valaxy 若也读取同一份契约，请确保其字段语义一致；字段契约改动会影响两侧。</div>
          </div>

          <div class="card compact side-card">
            <div class="card-head" style="margin-bottom: 10px"><Shield :size="17" class="ico" /> 禁入仓库的字段</div>
            <div class="small muted">以下模式不允许出现在仓库配置或字段名中，防止把 Token / SecretKey 写进公开仓库：</div>
            <div class="forbidden-tags">
              <span class="tag r mono">*secret*</span>
              <span class="tag r mono">*token*</span>
              <span class="tag r mono">*key*</span>
              <span class="tag r mono">*password*</span>
            </div>
            <div class="tip mt3">凭证只存后台数据库的加密列，GET 永不返回明文；两套配置在页面与数据模型中保持隔离。</div>
          </div>

          <div class="card compact side-card">
            <div class="card-head" style="margin-bottom: 10px"><Code2 :size="17" class="ico" /> 编辑辅助</div>
            <button class="btn sm gho wfull" type="button" @click="copyTemplate"><Copy :size="14" /> 复制新字段模板</button>
            <div class="tip mt3">粘贴到 <span class="mono">fields:</span> 下，按需修改名称、类型与约束。不要修改其他文件。</div>
          </div>
        </aside>
      </div>
    </template>

    <BaseModal :open="showDiff" title="字段契约 Diff" wide @close="showDiff = false">
      <template #icon><Columns2 :size="18" style="color: var(--theme)" /></template>
      <div class="small muted" style="margin-bottom: 10px">仓库版本 → 当前 YAML</div>
      <MonacoDiff :original="baseContent || ''" :modified="content" language="yaml" height="560px" />
      <template #footer>
        <button class="btn gho" type="button" @click="showDiff = false">关闭</button>
      </template>
    </BaseModal>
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
  gap: 14px;
}

.side-card {
  margin: 0;
}

.contract-card {
  margin: 0;
  padding: 0;
  overflow: hidden;
}

.contract-head {
  margin: 0;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border-soft);
}

.mode-switch {
  display: flex;
  background: var(--bg);
  border-radius: 8px;
  padding: 3px;
  gap: 2px;
}

.mode-switch button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  background: transparent;
  padding: 5px 10px;
  border-radius: 6px;
  font-size: 12px;
  color: var(--text2);
}

.mode-switch button.on {
  background: #fff;
  color: var(--theme);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  font-weight: 500;
}

.field-name {
  font-weight: 600;
  color: var(--text);
}

.constraint {
  color: var(--text2);
  font-size: 11px;
}

tr.discovered td {
  background: #fcfcff;
}

.contract-foot {
  display: flex;
  gap: 6px;
  align-items: flex-start;
  padding: 11px 16px;
  border-top: 1px solid var(--border-soft);
  font-size: 11px;
  color: var(--text3);
  line-height: 1.55;
  background: #fcfcfd;
}

.schema-note {
  display: flex;
  gap: 6px;
  align-items: flex-start;
  margin-top: 12px;
  font-size: 11.5px;
  color: var(--text3);
  line-height: 1.6;
}

.yaml-editor-wrap {
  padding: 0;
}

.yaml-status {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: #1b1b1b;
  color: #8d8d8d;
  font-size: 11px;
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
  color: var(--success);
}

.flow-item > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.flow-item b {
  font-size: 12px;
  color: var(--text2);
  font-weight: 500;
}

.flow-item small {
  font-size: 10.5px;
  color: var(--text3);
  line-height: 1.5;
}

.forbidden-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 10px;
}

.spin {
  animation: spin 0.8s linear infinite;
}

@media (max-width: 1000px) {
  .schema-layout {
    grid-template-columns: 1fr;
  }
}
</style>
