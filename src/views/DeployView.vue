<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  Refresh,
  Coin,
  Tickets,
  Connection,
  CopyDocument,
  TopRight,
} from '@element-plus/icons-vue'
import type { TableColumns } from '@pureadmin/table'
import { api, formatDate, relativeTime } from '@/api/client'
import { useUiStore } from '@/store/modules/cmsUi'
import { useWorkspaceStore } from '@/store/modules/cmsWorkspace'

const ui = useUiStore()
const ws = useWorkspaceStore()
const router = useRouter()

const logs = ref<any[]>([])
const loading = ref(true)
const error = ref('')
const webhook = ref<any>(null)
const projection = ref<any>(null)
const failedOnly = ref(false)
const rebuildBusy = ref(false)
const logDetail = ref<any>(null)

const detailOpen = computed({
  get: () => Boolean(logDetail.value),
  set: (value: boolean) => {
    if (!value) logDetail.value = null
  },
})

const visibleLogs = computed(() => (failedOnly.value ? logs.value.filter((item) => item.status === 'failed') : logs.value))
const failedLogs = computed(() => logs.value.filter((item) => item.status === 'failed'))
const buildCount = computed(() => logs.value.filter((item) => ['queued', 'building'].includes(item.status)).length)
const succeededCount = computed(() => logs.value.filter((item) => item.status === 'succeeded').length)
const projectState = computed(() => projection.value?.state || null)

type TagType = 'primary' | 'success' | 'warning' | 'danger' | 'info'

const statusMeta: Record<string, { label: string; tag: TagType }> = {
  queued: { label: '等待部署', tag: 'primary' },
  building: { label: '构建中', tag: 'primary' },
  succeeded: { label: '已上线', tag: 'success' },
  failed: { label: '构建失败', tag: 'danger' },
  unknown: { label: '状态未知', tag: 'info' },
  stale: { label: '状态过期', tag: 'warning' },
}

const authMethods = computed(() => {
  if (!webhook.value?.bearerSupported) return '未配置'
  const methods = ['Bearer Token']
  if (webhook.value?.signatureSupported) methods.push('HMAC 签名')
  methods.push('URL Token')
  return methods.join(' / ')
})

const columns: TableColumns[] = [
  { label: 'Commit', prop: 'shortSha', width: 110, slot: 'commit' },
  { label: '说明', prop: 'message', minWidth: 260, slot: 'message' },
  { label: '文件', prop: 'fileCount', width: 72, align: 'center' },
  { label: '时间', prop: 'pushedAt', width: 140, slot: 'time' },
  { label: '部署状态', prop: 'status', width: 150, slot: 'status' },
  { label: '耗时', prop: 'duration', width: 88, slot: 'duration' },
  { label: '操作', slot: 'operation', width: 200, fixed: 'right' },
]

function meta(status: string) {
  return statusMeta[status] || statusMeta.unknown
}

function rowClassName({ row }: { row: any }) {
  return row?.status === 'failed' ? 'deploy-row--failed' : ''
}

function statusSub(item: any) {
  if (item.status === 'stale') return '构建超过 15 分钟未收到终态事件，请检查 Makers 控制台'
  if (item.status === 'unknown') return '未收到 Webhook，未知状态不会显示为成功'
  if (item.status === 'queued') return '提交已推送，等待 deployment.created'
  if (item.status === 'building') return '已收到 deployment.created，等待终态事件'
  if (item.status === 'succeeded') return 'deployment.succeeded'
  if (item.status === 'failed') return item.note || 'deployment.failed'
  return ''
}

function duration(item: any) {
  if (!item.deployEventAt || !item.pushedAt) return '—'
  const ms = new Date(item.deployEventAt).getTime() - new Date(item.pushedAt).getTime()
  if (!Number.isFinite(ms) || ms < 0) return '—'
  if (ms < 60000) return `${Math.max(1, Math.round(ms / 1000))}s`
  return `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [logData, infoData, projectionData] = await Promise.all([
      api<any[]>('/push-log'),
      api<any>('/deploy/info').catch(() => null),
      api<any>('/projection/state').catch(() => null),
    ])
    logs.value = logData
    webhook.value = infoData?.webhook || null
    projection.value = projectionData
  } catch (err) {
    error.value = ui.errorMessage(err, '部署记录加载失败')
  } finally {
    loading.value = false
  }
}

async function refresh() {
  await Promise.all([load(), ws.refresh()])
}

async function rebuild() {
  const ok = await ui.confirm({
    title: '重建内容投影',
    message: '将重新读取仓库中的 Markdown 并更新 PostgreSQL 索引、内容 SHA、删除项与媒体引用统计。文章很多时可能需要几十秒。',
    confirmText: '开始重建',
  })
  if (!ok) return
  rebuildBusy.value = true
  try {
    const result = await api<any>('/projection/rebuild', { method: 'POST' })
    ui.toast(`投影已重建：读取 ${result.readFiles ?? 0} 个文件，写入 ${result.writtenRows ?? 0} 行`)
    await refresh()
  } catch (err) {
    ui.notifyError(err, '重建投影失败')
  } finally {
    rebuildBusy.value = false
  }
}

async function copy(value: string, label: string) {
  try {
    await navigator.clipboard.writeText(value)
  } catch {
    const area = document.createElement('textarea')
    area.value = value
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    document.execCommand('copy')
    document.body.removeChild(area)
  }
  ui.toast(label)
}

function openDetail(item: any) {
  logDetail.value = item
}

function goSettingsWebhook() {
  router.push({ path: '/settings', query: { section: 'webhook' } })
}

function openMakersConsole() {
  window.open('https://console.cloud.tencent.com/edgeone/makers', '_blank', 'noopener,noreferrer')
}

onMounted(load)
</script>

<template>
  <div class="cms-page">
    <div class="cms-page-head">
      <div class="cms-page-head__main">
        <h2 class="cms-page-title">部署记录</h2>
        <p class="cms-page-desc">部署由 EdgeOne Makers 控制。本系统只获取并展示状态（由 Makers Webhook 实时回传，并在打开/刷新本页时向 Makers API 校准：queued → building → succeeded / failed；超时未收到终态会标记 stale），需要查看日志或处理时请跳转 Makers 控制台；本系统不提供回滚操作。</p>
        <p class="cms-muted cms-small" style="margin: 4px 0 0">G6 / D-01 ~ D-07 / DRR-16 · 端点 /api/webhook/makers</p>
      </div>
      <div class="cms-page-actions">
        <el-button :icon="Coin" :loading="rebuildBusy" @click="rebuild">重建投影</el-button>
        <el-button :icon="Refresh" :loading="loading" :disabled="loading" @click="refresh">刷新</el-button>
      </div>
    </div>

    <el-alert v-if="error" type="error" :closable="false" show-icon title="部署记录加载失败">
      <div class="cms-row cms-row--between">
        <span>{{ error }}</span>
        <el-button size="small" @click="load">重试</el-button>
      </div>
    </el-alert>

    <el-alert v-if="webhook && !webhook.webhookSecretConfigured" type="warning" :closable="false" show-icon title="Webhook 验签密钥尚未配置">
      <div class="cms-row cms-row--between">
        <span>
          没有密钥时 <span class="cms-mono">/api/webhook/makers</span> 会拒绝所有请求。请到「系统设置 → Webhook」配置验签密钥与 Makers API 信息；Webhook 订阅/密钥令牌/投递由 EdgeOne Makers 控制台管理，本页只展示状态。
        </span>
        <el-button link type="primary" @click="goSettingsWebhook">前往系统设置</el-button>
      </div>
    </el-alert>

    <!-- 部署失败不再以警告框（el-alert）展示：失败状态仅在下方历史表格/详情中作为只读状态显示，
         需要处理时从行内或详情跳转 Makers 控制台。 -->

    <div class="cms-grid cms-grid--3">
      <el-card shadow="never">
        <div class="cms-stat-value" :style="{ color: failedLogs.length ? 'var(--el-color-danger)' : 'var(--el-color-success)' }">{{ failedLogs.length }}</div>
        <div class="cms-stat-label">待处理失败部署</div>
        <div class="cms-stat-note">{{ failedLogs.length ? '请前往 Makers 控制台查看并处理' : '没有未处理失败' }}</div>
      </el-card>
      <el-card shadow="never">
        <div class="cms-stat-value" :style="{ color: buildCount ? 'var(--el-color-warning)' : 'var(--el-color-success)' }">{{ buildCount }}</div>
        <div class="cms-stat-label">等待 / 构建中</div>
        <div class="cms-stat-note">真实三态：未成功前不显示为成功</div>
      </el-card>
      <el-card shadow="never">
        <div class="cms-stat-value">{{ succeededCount }}</div>
        <div class="cms-stat-label">已上线提交（最近记录）</div>
        <div class="cms-stat-note">共 {{ logs.length }} 条提交记录</div>
      </el-card>
    </div>

    <el-card shadow="never">
      <template #header>
        <div class="cms-card-header">
          <el-icon><Tickets /></el-icon>
          <span>提交与部署历史</span>
          <span class="cms-grow" />
          <el-checkbox v-model="failedOnly">仅看失败</el-checkbox>
        </div>
      </template>
      <el-skeleton v-if="loading && !logs.length" :rows="4" animated />
      <el-empty v-else-if="!visibleLogs.length" :image-size="72" :description="failedOnly ? '没有失败的部署' : '还没有提交记录'">
        <p class="cms-muted cms-small" style="margin: 0">在草稿集提交改动后，这里会出现真实部署状态。</p>
      </el-empty>
      <pure-table v-else row-key="id" :data="visibleLogs" :columns="columns" :loading="loading" :row-class-name="rowClassName">
        <template #commit="{ row }">
          <span class="cms-mono">{{ row.shortSha }}</span>
        </template>
        <template #message="{ row }">
          <div style="font-weight: 600">{{ row.message }}</div>
          <div class="cms-small" :style="{ color: row.status === 'failed' ? 'var(--el-color-danger)' : 'var(--el-text-color-secondary)' }">{{ statusSub(row) }}</div>
          <div v-if="row.stale" class="cms-row cms-mt-sm">
            <el-tag type="warning" size="small">stale</el-tag>
          </div>
        </template>
        <template #time="{ row }">
          <div class="cms-small">{{ relativeTime(row.pushedAt) }}</div>
          <div class="cms-small cms-muted">{{ formatDate(row.pushedAt, true) }}</div>
        </template>
        <template #status="{ row }">
          <el-tag :type="meta(row.status).tag" size="small">{{ meta(row.status).label }}</el-tag>
          <div v-if="row.deploymentId" class="cms-mono cms-small cms-muted cms-mt-sm">{{ row.deploymentId }}</div>
        </template>
        <template #duration="{ row }">
          <span class="cms-small cms-muted">{{ duration(row) }}</span>
        </template>
        <template #operation="{ row }">
          <div class="cms-row">
            <el-button link type="primary" size="small" @click="openDetail(row)">日志</el-button>
            <el-button link type="primary" size="small" :icon="TopRight" @click="openMakersConsole">
              Makers 查看处理
            </el-button>
          </div>
        </template>
      </pure-table>
    </el-card>

    <div class="cms-grid cms-grid--2">
      <el-card shadow="never">
        <template #header>
          <div class="cms-card-header">
            <el-icon><Connection /></el-icon>
            <span>Webhook 接入状态</span>
            <el-tag v-if="webhook?.readOnly" size="small" type="info" effect="plain">只读</el-tag>
          </div>
        </template>
        <el-descriptions :column="1" border>
          <el-descriptions-item label="接收端点">
            <div class="cms-row">
              <span class="cms-mono cms-grow">{{ webhook?.url || '—' }}</span>
              <el-button v-if="webhook?.url" link type="primary" size="small" :icon="CopyDocument" @click="copy(webhook.url, 'Webhook 端点已复制')">复制</el-button>
            </div>
          </el-descriptions-item>
          <el-descriptions-item label="订阅事件">
            <span class="cms-mono">{{ (webhook?.events?.length ? webhook.events : ['deployment.created', 'deployment.succeeded', 'deployment.failed']).join(' / ') }}</span>
          </el-descriptions-item>
          <el-descriptions-item label="来源认证">{{ authMethods }}</el-descriptions-item>
          <el-descriptions-item label="兜底 Token">
            <span class="cms-mono">{{ webhook?.urlWithTokenHint || '?token=<验签密钥>' }}</span>
          </el-descriptions-item>
          <el-descriptions-item label="配置来源">
            <el-tag :type="webhook?.configSource === 'database' ? 'success' : 'info'" size="small">
              {{ webhook?.configSource === 'database' ? '系统设置 · 数据库加密保存' : '尚未配置' }}
            </el-tag>
          </el-descriptions-item>
          <el-descriptions-item label="配置更新时间">{{ webhook?.configUpdatedAt ? formatDate(webhook.configUpdatedAt, true) : '—' }}</el-descriptions-item>
          <el-descriptions-item label="密钥配置">
            <el-tag :type="webhook?.webhookSecretConfigured ? 'success' : 'danger'" size="small">{{ webhook?.webhookSecretConfigured ? '已配置' : '未配置' }}</el-tag>
          </el-descriptions-item>
          <el-descriptions-item label="提交反查">
            <el-tag :type="webhook?.demo || webhook?.makersApiLookupConfigured ? 'success' : 'danger'" size="small">
              {{ webhook?.demo ? '演示模式无需反查' : webhook?.makersApiLookupConfigured ? 'Makers API Token 已配置' : '缺少 Makers API Token' }}
            </el-tag>
          </el-descriptions-item>
          <el-descriptions-item v-if="webhook?.makersProjectId" label="博客项目 ID">
            <span class="cms-mono">{{ webhook.makersProjectId }}</span>
          </el-descriptions-item>
          <el-descriptions-item v-if="webhook?.makersProjectId" label="API 区域">
            <span class="cms-mono">{{ webhook.makersApiRegion || '自动探测' }}</span>
          </el-descriptions-item>
        </el-descriptions>
        <p class="cms-muted cms-small cms-mt">
          Webhook 是实时来源；打开或刷新本页时会自动向 Makers API 校准最近部署，避免漏投造成状态过期。密钥和 Token 在「系统设置 → Webhook」中配置，保存后只写不回显。
        </p>
        <p v-if="webhook?.management" class="cms-muted cms-small cms-mt-sm">{{ webhook.management }}</p>
        <el-alert v-if="webhook?.verification" class="cms-mt" type="info" :closable="false" show-icon :title="webhook.verification" />
        <p
          v-if="webhook?.dependency"
          class="cms-small cms-mt-sm"
          :style="{ color: webhook?.makersApiLookupConfigured || webhook?.demo ? 'var(--el-text-color-secondary)' : 'var(--el-color-danger)' }"
        >
          {{ webhook.dependency }}
        </p>
      </el-card>

      <el-card shadow="never">
        <template #header>
          <div class="cms-card-header">
            <el-icon><Coin /></el-icon>
            <span>投影同步（Makers PG）</span>
          </div>
        </template>
        <el-descriptions v-if="projection?.configured" :column="1" border>
          <el-descriptions-item label="同步游标">
            <span class="cms-mono">{{ projectState?.indexedCommit?.slice(0, 10) || '—' }}</span>
          </el-descriptions-item>
          <el-descriptions-item label="仓库 head">
            <span class="cms-mono">{{ projectState?.headCommit?.slice(0, 10) || '—' }}</span>
          </el-descriptions-item>
          <el-descriptions-item label="状态">
            <el-tag :type="projectState?.status === 'ready' ? 'success' : 'warning'" size="small">{{ projectState?.status || '未知' }}</el-tag>
          </el-descriptions-item>
          <el-descriptions-item label="上次同步">{{ relativeTime(projectState?.lastRunAt) }}</el-descriptions-item>
          <el-descriptions-item label="索引文章">{{ projection.total ?? '—' }}</el-descriptions-item>
          <el-descriptions-item label="上次错误">
            <span class="cms-small" style="color: var(--el-color-danger)">{{ projectState?.lastError || '无' }}</span>
          </el-descriptions-item>
        </el-descriptions>
        <el-empty v-else :image-size="72" description="尚未建立投影">
          <p class="cms-muted cms-small" style="margin: 0">到初始化向导完成首次索引，或点击上方「重建投影」。</p>
        </el-empty>
        <p class="cms-muted cms-small cms-mt">只读降级：PostgreSQL 临时不可用时，文章列表会自动回落到 GitHub 仓库读取；提交前仍逐文件复核 baseSha。</p>
      </el-card>
    </div>

    <el-dialog
      v-model="detailOpen"
      :title="`部署详情 · ${logDetail?.shortSha || ''}`"
      width="720px"
      append-to-body
      destroy-on-close
      align-center
      class="cms-dialog"
    >
      <template v-if="logDetail">
        <div class="cms-row" style="margin-bottom: 14px; font-size: 13px">
          <el-tag :type="meta(logDetail.status).tag" size="small">{{ meta(logDetail.status).label }}</el-tag>
          <b>{{ logDetail.message }}</b>
        </div>
        <el-descriptions :column="2" border>
          <el-descriptions-item label="Commit">
            <span class="cms-mono">{{ logDetail.commitSha }}</span>
          </el-descriptions-item>
          <el-descriptions-item label="推送时间">{{ formatDate(logDetail.pushedAt, true) }}</el-descriptions-item>
          <el-descriptions-item label="部署事件">{{ logDetail.deploymentStatus }}</el-descriptions-item>
          <el-descriptions-item label="Deployment ID">
            <span class="cms-mono">{{ logDetail.deploymentId || '—' }}</span>
          </el-descriptions-item>
          <el-descriptions-item label="部署事件时间">{{ logDetail.deployEventAt ? formatDate(logDetail.deployEventAt, true) : '—' }}</el-descriptions-item>
          <el-descriptions-item label="文件数">{{ logDetail.fileCount }}</el-descriptions-item>
        </el-descriptions>
        <div v-if="logDetail.note" class="cms-mt">
          <div class="cms-small cms-muted" style="margin-bottom: 4px">Webhook / 构建摘要</div>
          <pre class="cms-pre">{{ logDetail.note }}</pre>
        </div>
        <div class="cms-row cms-mt">
          <el-button type="primary" :icon="TopRight" @click="openMakersConsole">打开 Makers 控制台查看处理</el-button>
        </div>
      </template>
      <template #footer>
        <el-button @click="logDetail = null">关闭</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
:deep(.deploy-row--failed td.el-table__cell) {
  background: var(--el-color-danger-light-9);
}
</style>
