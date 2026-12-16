<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import {
  ShieldCheck,
  RefreshCw,
  TriangleAlert,
  CircleCheck,
  Info,
  LoaderCircle,
  ListFilter,
  Wand2,
} from 'lucide-vue-next'
import { api, relativeTime } from '@/api/client'
import { useUiStore } from '@/stores/ui'
import { useWorkspaceStore } from '@/stores/workspace'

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

function levelClass(level: string) {
  return level === 'error' ? 'r' : level === 'warn' ? 'o' : level === 'info' ? 'b' : 'n'
}

function levelLabel(level: string) {
  return level === 'error' ? 'error' : level === 'warn' ? 'warn' : level === 'info' ? 'info' : level
}

function ruleLevel(rule: any) {
  return selectedRule.value === rule.id ? 'r' : ''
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
  <div>
    <div class="page-head">
      <div>
        <h1>质检报告</h1>
        <p>提交前门禁。error 级阻断受影响文件的提交，warn 仅提示；可自动修复项一键处理，部分检查覆盖当前草稿集。</p>
        <div class="page-spec">L-01 ~ L-11 + FM · {{ result ? `${result.scope?.posts || 0} 篇 · ${result.scope?.media || 0} 张图片` : '正在扫描' }}</div>
      </div>
      <div class="page-actions">
        <label class="deep-scan" title="图片 URL 可达性需要逐张 HEAD，较慢">
          <input v-model="checkUrls" type="checkbox" :disabled="loading" @change="onDeepScanChange" />
          深度扫描图片 URL
        </label>
        <button class="btn gho" type="button" :disabled="loading" @click="rescan">
          <RefreshCw :size="15" :class="{ spinning: loading }" /> 重新扫描
        </button>
        <button class="btn pri" type="button" :disabled="fixing || loading" @click="fixDescriptions">
          <LoaderCircle v-if="fixing" :size="15" class="spin" /><Wand2 v-else :size="15" /> 一键修复摘要
          <span v-if="fixableCount" class="btn-badge">{{ fixableCount }}</span>
        </button>
      </div>
    </div>

    <div v-if="error" class="alert r">
      <TriangleAlert :size="18" class="ico" /> {{ error }}
      <button class="btn sm gho" type="button" style="margin-left: auto" @click="load">重试</button>
    </div>

    <div v-if="loading && !result" class="loading-block"><span class="spinner" /> 正在扫描仓库内容与草稿集…</div>

    <template v-else-if="result">
      <div v-if="summary.errors" class="alert r">
        <TriangleAlert :size="18" class="ico" />
        <div>
          <b>存在 {{ summary.errors }} 个 error</b>，相关文件提交会被阻断。error 级问题需要修复、补录词表或解决配置诊断后才能提交。
        </div>
        <RouterLink to="/changeset" class="btn sm gho" style="margin-left: auto">去草稿集</RouterLink>
      </div>
      <div v-else class="alert g">
        <CircleCheck :size="18" class="ico" />
        <div><b>没有阻断性 error</b>，可以前往草稿集提交改动。提交时服务端仍会再次校验。</div>
        <RouterLink to="/changeset" class="btn sm gho" style="margin-left: auto">去提交</RouterLink>
      </div>

      <div v-if="!result.taxonomyFound" class="alert b">
        <Info :size="18" class="ico" />
        <div><b>未找到 schema/taxonomy.yaml</b> L-06（词表外标签）在词表文件存在后才生效。你可以在分类与标签页创建词表。</div>
        <RouterLink to="/taxonomy" class="btn sm gho" style="margin-left: auto">去创建词表</RouterLink>
      </div>

      <div class="grid g4" style="margin-bottom: 16px">
        <div class="stat" :class="summary.errors ? 'r' : 'g'">
          <div class="v">{{ summary.errors }}</div>
          <div class="l">error（阻断提交）</div>
          <div class="d" :style="{ color: summary.errors ? 'var(--error)' : 'var(--success)' }">{{ summary.errors ? '需要处理' : '无阻断项' }}</div>
        </div>
        <div class="stat w">
          <div class="v">{{ summary.warnings }}</div>
          <div class="l">warn（提示）</div>
        </div>
        <div class="stat">
          <div class="v">{{ summary.infos }}</div>
          <div class="l">info</div>
        </div>
        <div class="stat g">
          <div class="v">{{ summary.passed }}</div>
          <div class="l">没有命中问题的条目</div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <ShieldCheck :size="18" class="ico" /> 规则命中明细
          <span class="spacer" />
          <span class="small muted">最近扫描 {{ relativeTime(result.scannedAt) }}</span>
        </div>
        <div class="table-wrap">
          <table class="rule-table">
            <thead>
              <tr>
                <th style="width: 64px">规则</th>
                <th>检查项</th>
                <th style="width: 76px">级别</th>
                <th style="width: 62px">命中</th>
                <th style="width: 88px">可自动修复</th>
                <th>示例位置 / 说明</th>
                <th style="width: 108px">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="rule in rules"
                :key="rule.id"
                :class="{ selected: selectedRule === rule.id, 'has-hits': rule.hits > 0, 'has-error': rule.level === 'error' && rule.hits > 0 }"
                @click="rule.hits && selectRule(rule)"
              >
                <td class="mono">{{ rule.id }}</td>
                <td>
                  <b>{{ rule.title }}</b>
                </td>
                <td><span class="tag" :class="levelClass(rule.level)">{{ levelLabel(rule.level) }}</span></td>
                <td>
                  <span :class="{ 'hit-count': rule.hits > 0 }">{{ rule.hits }}</span>
                </td>
                <td>
                  <span v-if="rule.fixable" class="tag" :class="rule.id === 'L-02' ? 'g' : 'n'">{{ rule.id === 'L-02' ? '是' : '提示' }}</span>
                  <span v-else class="tag n">否</span>
                </td>
                <td>
                  <span class="rule-example">{{ rule.example }}</span>
                </td>
                <td>
                  <button class="btn xs" :class="rule.id === 'L-02' && rule.hits ? 'pri' : 'gho'" type="button" @click.stop="ruleAction(rule)">
                    {{ rule.id === 'L-02' && rule.hits ? '修复' : rule.id === 'L-06' && rule.hits ? '补录' : rule.id === 'L-11' && rule.hits ? '去配置' : rule.hits ? '查看' : '—' }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="tip mt4">
          当前有 error 时，受影响的改动提交会被阻断；这与「编辑器无报错 ≠ 构建成功」是两道独立防线，后者由部署 Webhook 回传。
        </div>
      </div>

      <div id="lint-detail" class="card" v-if="detailIssues.length || selectedRule">
        <div class="card-head">
          <ListFilter :size="18" class="ico" /> 命中明细
          <span v-if="selectedRuleMeta" class="tag r">{{ selectedRuleMeta.id }} · {{ selectedRuleMeta.title }}</span>
          <span class="spacer" />
          <button v-if="selectedRule" class="btn xs gho" type="button" @click="selectedRule = ''">显示全部</button>
        </div>
        <div v-if="!detailIssues.length" class="empty" style="padding: 24px">
          <CircleCheck :size="30" class="ico" style="color: var(--success)" />
          <b>该规则没有命中</b>
        </div>
        <div v-else class="issue-list">
          <div v-for="(item, index) in detailIssues" :key="`${item.rule}-${item.path}-${item.line}-${index}`" class="issue-item">
            <span class="tag" :class="levelClass(item.level)">{{ item.rule }}</span>
            <div class="issue-main">
              <div class="issue-msg">{{ item.message }}</div>
              <div class="issue-meta">
                <span v-if="item.path" class="mono">{{ item.path }}</span>
                <span v-if="item.line">:{{ item.line }}</span>
                <span v-if="item.field">字段 {{ item.field }}</span>
              </div>
            </div>
            <button v-if="issueLink(item)" class="btn xs gho" type="button" @click="goIssue(item)">定位</button>
          </div>
          <div v-if="issues.filter((item) => !selectedRule || item.rule === selectedRule).length > detailIssues.length" class="small muted" style="padding-top: 8px">
            仅显示前 {{ detailIssues.length }} 条，共 {{ issues.filter((item) => !selectedRule || item.rule === selectedRule).length }} 条。
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.deep-scan {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--text2);
  cursor: pointer;
  user-select: none;
}

.btn-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.24);
  font-size: 10px;
  font-weight: 600;
}

.rule-table tbody tr {
  cursor: default;
}

.rule-table tbody tr.has-hits {
  cursor: pointer;
}

.rule-table tbody tr.selected td {
  background: var(--theme-light) !important;
}

.rule-table tbody tr.has-error td:first-child {
  border-left: 3px solid var(--error);
}

.rule-table tbody tr.has-hits:hover td {
  background: #fafbff;
}

.hit-count {
  color: var(--error);
  font-weight: 600;
}

.rule-example {
  color: var(--text2);
  font-size: 11.5px;
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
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
  border-bottom: 1px dashed var(--border-soft);
}

.issue-item:last-child {
  border-bottom: 0;
}

.issue-main {
  min-width: 0;
  flex: 1;
}

.issue-msg {
  font-size: 12px;
  color: var(--text);
  line-height: 1.55;
  word-break: break-word;
}

.issue-meta {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
  font-size: 10.5px;
  color: var(--text3);
  margin-top: 2px;
}

.spin {
  animation: spin 0.8s linear infinite;
}

.spinning {
  animation: spin 0.8s linear infinite;
}
</style>
