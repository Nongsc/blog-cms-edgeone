<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  CircleCheck,
  Filter,
  InfoFilled,
  MagicStick,
  Refresh,
  Warning,
} from '@element-plus/icons-vue'
import type { TableColumns } from '@pureadmin/table'
import { api, relativeTime } from '@/api/client'
import { useUiStore } from '@/store/modules/cmsUi'
import { useWorkspaceStore } from '@/store/modules/cmsWorkspace'

const router = useRouter()
const ui = useUiStore()
const ws = useWorkspaceStore()

const result = ref<any>(null)
const loading = ref(true)
const fixing = ref(false)
const error = ref('')
const checkUrls = ref(false)
const selectedRule = ref('')

const rules = computed<any[]>(() => result.value?.rules || [])
const issues = computed<any[]>(() => result.value?.issues || [])
const summary = computed(() => result.value?.summary || { errors: 0, warnings: 0, infos: 0, passed: 0 })
const selectedRuleMeta = computed(() => rules.value.find((rule) => rule.id === selectedRule.value) || null)
const detailIssues = computed(() => {
  const list = selectedRule.value ? issues.value.filter((item) => item.rule === selectedRule.value) : issues.value
  return list.slice(0, 300)
})
const fixableCount = computed(() => rules.value.filter((rule) => rule.fixable && rule.hits > 0).reduce((sum, rule) => sum + rule.hits, 0))

const ruleColumns: TableColumns[] = [
  { label: '规则', slot: 'id', width: 76 },
  { label: '检查项', slot: 'title', minWidth: 180 },
  { label: '级别', slot: 'level', width: 84 },
  { label: '命中', slot: 'hits', width: 68 },
  { label: '可自动修复', slot: 'fixable', width: 110 },
  { label: '示例位置 / 说明', slot: 'example', minWidth: 200 },
  { label: '操作', slot: 'operation', width: 100 },
]

function levelTagType(level: string): 'danger' | 'warning' | 'primary' | 'info' {
  return level === 'error' ? 'danger' : level === 'warn' ? 'warning' : level === 'info' ? 'primary' : 'info'
}

function levelLabel(level: string) {
  return level === 'error' ? 'error' : level === 'warn' ? 'warn' : level === 'info' ? 'info' : level
}

function ruleActionLabel(rule: any) {
  if (rule.id === 'L-02' && rule.hits) return '修复'
  if (rule.id === 'L-06' && rule.hits) return '补录'
  if (rule.id === 'L-11' && rule.hits) return '去配置'
  return rule.hits ? '查看' : '—'
}

function ruleRowClassName({ row }: { row: any }) {
  const classes: string[] = []
  if (row.hits > 0) classes.push('rule-row--clickable')
  if (row.id === selectedRule.value) classes.push('rule-row--selected')
  if (row.level === 'error' && row.hits > 0) classes.push('rule-row--error')
  return classes.join(' ')
}

function onRuleRowClick(row: any) {
  if (row.hits) selectRule(row)
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    result.value = await api<any>('/lint', { query: { checkUrls: checkUrls.value ? 'true' : 'false' } })
    if (selectedRule.value && !rules.value.some((rule) => rule.id === selectedRule.value)) selectedRule.value = ''
  } catch (err) {
    error.value = ui.errorMessage(err, '质检失败')
  } finally {
    loading.value = false
  }
}

async function rescan() {
  await load()
  ws.refresh()
  ui.toast('质检已重新扫描')
}

async function fixDescriptions() {
  if (fixing.value) return
  const fixable = rules.value.find((rule) => rule.id === 'L-02' && rule.hits > 0)
  if (!fixable) {
    ui.toast('当前没有可自动修复的 L-02（摘要）问题', 'info')
    return
  }
  const ok = await ui.confirm({
    title: '一键修复摘要',
    message: `将根据正文首段自动填充/修正约 ${fixable.hits} 篇文章的 description，并加入草稿集。不会直接修改仓库。`,
    confirmText: '修复摘要',
  })
  if (!ok) return
  fixing.value = true
  try {
    const data = await api<any>('/lint/fix', { method: 'POST' })
    result.value = data.result
    ui.toast(`已修复 ${data.fixed.length} 篇摘要${data.failed.length ? `，${data.failed.length} 篇跳过` : ''}`)
    await ws.refresh()
  } catch (err) {
    ui.notifyError(err, '自动修复失败')
  } finally {
    fixing.value = false
  }
}

function selectRule(rule: any) {
  selectedRule.value = selectedRule.value === rule.id ? '' : rule.id
  window.setTimeout(() => {
    document.getElementById('lint-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, 50)
}

function issueLink(item: any): { path: string; query?: Record<string, string> } | null {
  if (!item.path) return null
  if (item.path.endsWith('.md')) return { path: '/posts/edit', query: { path: item.path } }
  if (item.path.endsWith('.ts')) return { path: '/config' }
  if (item.path === 'projection') return { path: '/deploy' }
  if (item.path.startsWith('schema/')) return { path: '/schema' }
  return null
}

function goIssue(item: any) {
  const target = issueLink(item)
  if (target) router.push(target)
}

async function ruleAction(rule: any) {
  if (rule.id === 'L-02') {
    if (rule.hits) await fixDescriptions()
    else selectRule(rule)
    return
  }
  if (rule.id === 'L-06' && rule.hits) {
    await router.push('/taxonomy')
    return
  }
  if (rule.id === 'L-11' && rule.hits) {
    await router.push('/config')
    return
  }
  if (rule.id === 'L-08' && rule.hits) {
    await router.push('/deploy')
    return
  }
  if (rule.id === 'L-07' && rule.hits) {
    await router.push('/media')
    return
  }
  selectRule(rule)
}

async function onDeepScanChange() {
  await load()
}

onMounted(load)
</script>

<template>
  <div class="cms-page">
    <div class="cms-page-head">
      <div class="cms-page-head__main">
        <h2 class="cms-page-title">质检报告</h2>
        <p class="cms-page-desc">提交前门禁。error 级阻断受影响文件的提交，warn 仅提示；可自动修复项一键处理，部分检查覆盖当前草稿集。</p>
        <p class="cms-muted cms-small" style="margin: 6px 0 0">L-01 ~ L-11 + FM · {{ result ? `${result.scope?.posts || 0} 篇 · ${result.scope?.media || 0} 张图片` : '正在扫描' }}</p>
      </div>
      <div class="cms-page-actions">
        <el-tooltip content="图片 URL 可达性需要逐张 HEAD，较慢" placement="top">
          <el-checkbox v-model="checkUrls" :disabled="loading" @change="onDeepScanChange">深度扫描图片 URL</el-checkbox>
        </el-tooltip>
        <el-button :icon="Refresh" :loading="loading" :disabled="loading" @click="rescan">重新扫描</el-button>
        <el-button type="primary" :icon="MagicStick" :loading="fixing" :disabled="fixing || loading" @click="fixDescriptions">
          一键修复摘要{{ fixableCount ? `（${fixableCount}）` : '' }}
        </el-button>
      </div>
    </div>

    <el-alert v-if="error" type="error" :closable="false" show-icon>
      <template #title>
        <div class="cms-row">
          <span class="cms-grow">{{ error }}</span>
          <el-button size="small" @click="load">重试</el-button>
        </div>
      </template>
    </el-alert>

    <el-card v-if="loading && !result" shadow="never">
      <div v-loading="true" element-loading-text="正在扫描仓库内容与草稿集…" class="loading-panel" />
    </el-card>

    <template v-else-if="result">
      <el-alert v-if="summary.errors" type="error" :closable="false" show-icon>
        <template #title>
          <div class="cms-row">
            <span class="cms-grow">
              <strong>存在 {{ summary.errors }} 个 error</strong>，相关文件提交会被阻断。error 级问题需要修复、补录词表或解决配置诊断后才能提交。
            </span>
            <el-button size="small" @click="router.push('/changeset')">去草稿集</el-button>
          </div>
        </template>
      </el-alert>
      <el-alert v-else type="success" :closable="false" show-icon>
        <template #title>
          <div class="cms-row">
            <span class="cms-grow"><strong>没有阻断性 error</strong>，可以前往草稿集提交改动。提交时服务端仍会再次校验。</span>
            <el-button size="small" @click="router.push('/changeset')">去提交</el-button>
          </div>
        </template>
      </el-alert>

      <el-alert v-if="!result.taxonomyFound" type="info" :closable="false" show-icon>
        <template #title>
          <div class="cms-row">
            <span class="cms-grow">
              <strong>未找到 schema/taxonomy.yaml</strong> L-06（词表外标签）在词表文件存在后才生效。你可以在分类与标签页创建词表。
            </span>
            <el-button size="small" @click="router.push('/taxonomy')">去创建词表</el-button>
          </div>
        </template>
      </el-alert>

      <div class="cms-grid cms-grid--4">
        <el-card shadow="never">
          <div class="cms-stat-value" :style="{ color: summary.errors ? 'var(--el-color-danger)' : 'var(--el-color-success)' }">
            {{ summary.errors }}
          </div>
          <div class="cms-stat-label">error（阻断提交）</div>
          <div class="cms-stat-note" :style="{ color: summary.errors ? 'var(--el-color-danger)' : 'var(--el-color-success)' }">
            {{ summary.errors ? '需要处理' : '无阻断项' }}
          </div>
        </el-card>
        <el-card shadow="never">
          <div class="cms-stat-value" :style="{ color: summary.warnings ? 'var(--el-color-warning)' : undefined }">
            {{ summary.warnings }}
          </div>
          <div class="cms-stat-label">warn（提示）</div>
        </el-card>
        <el-card shadow="never">
          <div class="cms-stat-value" :style="{ color: summary.infos ? 'var(--el-color-primary)' : undefined }">
            {{ summary.infos }}
          </div>
          <div class="cms-stat-label">info</div>
        </el-card>
        <el-card shadow="never">
          <div class="cms-stat-value" style="color: var(--el-color-success)">{{ summary.passed }}</div>
          <div class="cms-stat-label">没有命中问题的条目</div>
        </el-card>
      </div>

      <el-card shadow="never">
        <template #header>
          <div class="cms-card-header">
            <el-icon><CircleCheck /></el-icon>
            <span>规则命中明细</span>
            <span class="cms-grow" />
            <span class="cms-muted cms-small">最近扫描 {{ relativeTime(result.scannedAt) }}</span>
          </div>
        </template>
        <pure-table
          row-key="id"
          class="rule-table"
          :data="rules"
          :columns="ruleColumns"
          :row-class-name="ruleRowClassName"
          @row-click="onRuleRowClick"
        >
          <template #id="{ row }">
            <span class="cms-mono">{{ row.id }}</span>
          </template>
          <template #title="{ row }">
            <span class="rule-title">{{ row.title }}</span>
          </template>
          <template #level="{ row }">
            <el-tag :type="levelTagType(row.level)" size="small" effect="light">{{ levelLabel(row.level) }}</el-tag>
          </template>
          <template #hits="{ row }">
            <span :class="{ 'hit-count': row.hits > 0 }">{{ row.hits }}</span>
          </template>
          <template #fixable="{ row }">
            <el-tag v-if="row.fixable" :type="row.id === 'L-02' ? 'success' : 'info'" size="small" effect="light">
              {{ row.id === 'L-02' ? '是' : '提示' }}
            </el-tag>
            <el-tag v-else type="info" size="small" effect="light">否</el-tag>
          </template>
          <template #example="{ row }">
            <span class="rule-example">{{ row.example }}</span>
          </template>
          <template #operation="{ row }">
            <el-button
              link
              size="small"
              :type="row.id === 'L-02' && row.hits ? 'primary' : 'info'"
              @click.stop="ruleAction(row)"
            >
              {{ ruleActionLabel(row) }}
            </el-button>
          </template>
        </pure-table>
        <p class="cms-muted cms-small cms-mt">
          当前有 error 时，受影响的改动提交会被阻断；这与「编辑器无报错 ≠ 构建成功」是两道独立防线，后者由部署 Webhook 回传。
        </p>
      </el-card>

      <el-card v-if="detailIssues.length || selectedRule" id="lint-detail" shadow="never">
        <template #header>
          <div class="cms-card-header">
            <el-icon><Filter /></el-icon>
            <span>命中明细</span>
            <el-tag v-if="selectedRuleMeta" type="danger" size="small" effect="light">
              {{ selectedRuleMeta.id }} · {{ selectedRuleMeta.title }}
            </el-tag>
            <span class="cms-grow" />
            <el-button v-if="selectedRule" link type="primary" size="small" @click="selectedRule = ''">显示全部</el-button>
          </div>
        </template>
        <el-empty v-if="!detailIssues.length" description="该规则没有命中" :image-size="64" />
        <div v-else class="issue-list">
          <div v-for="(item, index) in detailIssues" :key="`${item.rule}-${item.path}-${item.line}-${index}`" class="issue-item">
            <el-tag :type="levelTagType(item.level)" size="small" effect="light">{{ item.rule }}</el-tag>
            <div class="issue-main">
              <div class="issue-msg">{{ item.message }}</div>
              <div class="issue-meta">
                <span v-if="item.path" class="cms-mono">{{ item.path }}</span>
                <span v-if="item.line">:{{ item.line }}</span>
                <span v-if="item.field">字段 {{ item.field }}</span>
              </div>
            </div>
            <el-button v-if="issueLink(item)" link type="primary" size="small" @click="goIssue(item)">定位</el-button>
          </div>
          <div
            v-if="issues.filter((item) => !selectedRule || item.rule === selectedRule).length > detailIssues.length"
            class="cms-small cms-muted"
            style="padding-top: 8px"
          >
            仅显示前 {{ detailIssues.length }} 条，共 {{ issues.filter((item) => !selectedRule || item.rule === selectedRule).length }} 条。
          </div>
        </div>
      </el-card>
    </template>
  </div>
</template>

<style scoped>
.loading-panel {
  min-height: 180px;
}

.rule-title {
  font-weight: 600;
  color: var(--el-text-color-primary);
}

.hit-count {
  color: var(--el-color-danger);
  font-weight: 600;
}

.rule-example {
  color: var(--el-text-color-regular);
  font-size: 12px;
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.rule-table :deep(.rule-row--clickable) {
  cursor: pointer;
}

.rule-table :deep(.rule-row--selected > td.el-table__cell) {
  background: var(--el-color-primary-light-9) !important;
}

.rule-table :deep(.rule-row--error > td.el-table__cell:first-child) {
  box-shadow: inset 3px 0 0 var(--el-color-danger);
}

.issue-list {
  display: flex;
  flex-direction: column;
}

.issue-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 0;
  border-bottom: 1px dashed var(--el-border-color-lighter);
}

.issue-item:last-child {
  border-bottom: 0;
}

.issue-main {
  min-width: 0;
  flex: 1;
}

.issue-msg {
  font-size: 13px;
  color: var(--el-text-color-primary);
  line-height: 1.55;
  word-break: break-word;
}

.issue-meta {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-top: 2px;
}
</style>
