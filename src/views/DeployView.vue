<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { RouterLink } from 'vue-router'
import {
  Rocket,
  RefreshCw,
  Webhook,
  Database,
  TriangleAlert,
  CircleCheck,
  LoaderCircle,
  RotateCcw,
  Copy,
  ExternalLink,
  FlaskConical,
  History,
  Clock,
  ChevronDown,
  X,
  Play,
  CircleHelp,
  GitCommitHorizontal,
  Settings2,
} from 'lucide-vue-next'
import { api, formatDate, relativeTime } from '@/api/client'
import { useUiStore } from '@/stores/ui'
import { useWorkspaceStore } from '@/stores/workspace'
import BaseModal from '@/components/BaseModal.vue'

const ui = useUiStore()
const ws = useWorkspaceStore()

const logs = ref<any[]>([])
const loading = ref(true)
const error = ref('')
const webhook = ref<any>(null)
const projection = ref<any>(null)
const failedOnly = ref(false)
const rebuildBusy = ref(false)
const revertBusy = ref('')
const testOpen = ref(false)
const testBusy = ref(false)
const testEventType = ref('deployment.created')
const testError = ref('')
const logDetail = ref<any>(null)
const configOpen = ref(false)
const configBusy = ref(false)
const configError = ref('')
const syncBusy = ref(false)
const configForm = reactive({
  webhookSecret: '',
  clearWebhookSecret: false,
  makersApiToken: '',
  clearMakersApiToken: false,
  makersProjectId: '',
  makersApiRegion: 'china',
})

const visibleLogs = computed(() => (failedOnly.value ? logs.value.filter((item) => item.status === 'failed') : logs.value))
const failedLogs = computed(() => logs.value.filter((item) => item.status === 'failed' && !item.reverted))
const latestFailed = computed(() => failedLogs.value[0] || null)
const buildCount = computed(() => logs.value.filter((item) => ['queued', 'building'].includes(item.status)).length)
const succeededCount = computed(() => logs.value.filter((item) => item.status === 'succeeded').length)
const projectState = computed(() => projection.value?.state || null)

const statusMeta: Record<string, { label: string; cls: string; icon: any; spin?: boolean }> = {
  queued: { label: '等待部署', cls: 'b', icon: Clock },
  building: { label: '构建中', cls: 'b', icon: LoaderCircle, spin: true },
  succeeded: { label: '已上线', cls: 'g', icon: CircleCheck },
  failed: { label: '构建失败', cls: 'r', icon: TriangleAlert },
  unknown: { label: '状态未知', cls: 'o', icon: CircleHelp },
  stale: { label: '状态过期', cls: 'o', icon: Clock },
}

function meta(status: string) {
  return statusMeta[status] || statusMeta.unknown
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

function openTest() {
  testError.value = ''
  testEventType.value = 'deployment.created'
  testOpen.value = true
}

async function sendTest() {
  if (testBusy.value) return
  testBusy.value = true
  testError.value = ''
  try {
    const result = await api<any>('/deploy/webhook/selftest', {
      method: 'POST',
      body: { eventType: testEventType.value },
    })
    if (!result.webhookSecretConfigured) {
      testError.value = '尚未配置 Webhook 验签密钥，请先在“配置 Webhook”中保存密钥'
      return
    }
    if (result.makersApiReachable === false) {
      testError.value = `Makers API 校验失败：${result.makersApiError || '请检查 Token、区域和项目 ID'}`
      return
    }
    testOpen.value = false
    const lookup = result.makersApiReachable ? '，Makers API 可读取项目部署' : ''
    ui.toast(`事件映射正常：${result.eventType} → ${result.status}${lookup}；未改动真实部署记录`)
  } catch (err) {
    testError.value = ui.errorMessage(err, '自检失败')
  } finally {
    testBusy.value = false
  }
}

function openConfig() {
  configError.value = ''
  configForm.webhookSecret = ''
  configForm.clearWebhookSecret = false
  configForm.makersApiToken = ''
  configForm.clearMakersApiToken = false
  configForm.makersProjectId = webhook.value?.makersProjectId || ''
  configForm.makersApiRegion = webhook.value?.makersApiRegion || 'china'
  configOpen.value = true
}

async function saveConfig() {
  if (configBusy.value) return
  configBusy.value = true
  configError.value = ''
  try {
    const result = await api<any>('/deploy/webhook/config', {
      method: 'PUT',
      body: {
        webhookSecret: configForm.webhookSecret,
        clearWebhookSecret: configForm.clearWebhookSecret,
        makersApiToken: configForm.makersApiToken,
        clearMakersApiToken: configForm.clearMakersApiToken,
        makersProjectId: configForm.makersProjectId.trim(),
        makersApiRegion: configForm.makersApiRegion,
      },
    })
    webhook.value = result.webhook
    configOpen.value = false
    ui.toast('Webhook 配置已加密保存到后台数据库')
    await refresh()
  } catch (err) {
    configError.value = ui.errorMessage(err, '保存 Webhook 配置失败')
  } finally {
    configBusy.value = false
  }
}

async function syncStatuses(manual = true) {
  if (syncBusy.value) return
  syncBusy.value = true
  try {
    const result = await api<any>('/deploy/sync', { method: 'POST' })
    if (result.available === false) {
      if (manual) ui.toast(result.reason || '当前无法从 Makers 同步状态', 'warn', 5000)
    } else {
      const count = result.updated?.length || 0
      if (manual) ui.toast(count ? `已从 Makers 同步 ${count} 条部署状态` : '部署状态已是最新')
    }
  } catch (err) {
    if (manual) ui.notifyError(err, '同步 Makers 部署状态失败')
  } finally {
    syncBusy.value = false
  }
  await load()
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

async function revert(item: any) {
  const ok = await ui.confirm({
    title: '回滚失败的提交',
    message: `将为 commit ${item.shortSha} 生成一个 revert commit 并推送到 ${ws.branchLabel}。\n\n若该提交之后的提交修改了同一文件，服务端会拒绝并返回冲突，避免覆盖后续改动。`,
    confirmText: '生成 revert 并推送',
    danger: true,
  })
  if (!ok) return
  revertBusy.value = item.commitSha
  try {
    const result = await api<any>(`/deploy/${item.commitSha}/revert`, { method: 'POST' })
    ui.toast(result.warning ? result.warning : `已生成 revert commit ${String(result.commitSha || '').slice(0, 7)}`)
    await refresh()
  } catch (err) {
    ui.notifyError(err, '回滚失败')
  } finally {
    revertBusy.value = ''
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

onMounted(load)
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h1>部署记录</h1>
        <p>部署状态由 Makers Webhook 实时回传，并在打开/刷新本页时向 Makers API 校准：queued → building → succeeded / failed；超时未收到终态会标记 stale。</p>
        <div class="page-spec">G6 / D-01 ~ D-07 / DRR-16 · 端点 /api/webhook/makers</div>
      </div>
      <div class="page-actions">
        <button class="btn gho" type="button" @click="openTest">
          <FlaskConical :size="15" /> 自检 Webhook
        </button>
        <button class="btn gho" type="button" :disabled="rebuildBusy" @click="rebuild">
          <LoaderCircle v-if="rebuildBusy" :size="15" class="spin" /><Database v-else :size="15" /> 重建投影
        </button>
        <button class="btn gho" type="button" :disabled="loading" @click="refresh">
          <RefreshCw :size="15" :class="{ spinning: loading }" /> 刷新
        </button>
      </div>
    </div>

    <div v-if="error" class="alert r">
      <TriangleAlert :size="18" class="ico" /> {{ error }}
      <button class="btn sm gho" type="button" style="margin-left: auto" @click="load">重试</button>
    </div>

    <div v-if="webhook && !webhook.webhookSecretConfigured" class="alert o">
      <Webhook :size="18" class="ico" />
      <div>
        <b>Webhook 验签密钥尚未配置</b>
        没有密钥时 <span class="mono">/api/webhook/makers</span> 会拒绝所有请求。点击下方“配置 Webhook”，在页面内填写并保存密钥，再把同一密钥填入 EdgeOne Makers 的 Webhook。
      </div>
    </div>

    <div v-if="latestFailed" class="alert r">
      <TriangleAlert :size="18" class="ico" />
      <div style="min-width: 0">
        <b>commit {{ latestFailed.shortSha }} 构建失败（deployment.failed）</b><span>&nbsp;{{ latestFailed.note || '请查看构建日志与平台控制台。' }}</span>
      </div>
      <button class="btn sm dan" type="button" :disabled="revertBusy === latestFailed.commitSha" style="margin-left: auto" @click="revert(latestFailed)">
        <LoaderCircle v-if="revertBusy === latestFailed.commitSha" :size="13" class="spin" /><RotateCcw v-else :size="13" /> 一键回滚
      </button>
      <button class="btn sm gho" type="button" @click="openDetail(latestFailed)">查看详情</button>
    </div>

    <div class="grid g3" style="margin-bottom: 16px">
      <div class="stat" :class="failedLogs.length ? 'r' : 'g'">
        <div class="v">{{ failedLogs.length }}</div>
        <div class="l">待处理失败部署</div>
        <div class="d" :style="{ color: failedLogs.length ? 'var(--error)' : 'var(--success)' }">{{ failedLogs.length ? '建议尽快回滚或修复' : '没有未处理失败' }}</div>
      </div>
      <div class="stat" :class="buildCount ? 'w' : 'g'">
        <div class="v">{{ buildCount }}</div>
        <div class="l">等待 / 构建中</div>
        <div class="d" style="color: var(--text3)">真实三态：未成功前不显示为成功</div>
      </div>
      <div class="stat">
        <div class="v">{{ succeededCount }}</div>
        <div class="l">已上线提交（最近记录）</div>
        <div class="d" style="color: var(--text3)">共 {{ logs.length }} 条提交记录</div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <History :size="18" class="ico" /> 提交与部署历史
        <span class="spacer" />
        <label class="failed-filter"><input v-model="failedOnly" type="checkbox" /> 仅看失败</label>
      </div>
      <div v-if="loading && !logs.length" class="loading-block"><span class="spinner" /> 加载部署记录…</div>
      <div v-else-if="!visibleLogs.length" class="empty">
        <Rocket :size="36" class="ico" />
        <b>{{ failedOnly ? '没有失败的部署' : '还没有提交记录' }}</b>
        <span>在草稿集提交改动后，这里会出现真实部署状态。</span>
      </div>
      <div v-else class="table-wrap">
        <table>
          <thead>
            <tr>
              <th style="width: 105px">Commit</th>
              <th>说明</th>
              <th style="width: 68px">文件</th>
              <th style="width: 110px">时间</th>
              <th style="width: 125px">部署状态</th>
              <th style="width: 88px">耗时</th>
              <th style="width: 150px">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in visibleLogs" :key="item.id" :class="{ failed: item.status === 'failed' }">
              <td class="mono">{{ item.shortSha }}</td>
              <td>
                <b>{{ item.message }}</b>
                <div class="cell-sub" :style="{ color: item.status === 'failed' ? 'var(--error)' : undefined }">{{ statusSub(item) }}</div>
                <span v-if="item.reverted" class="tag n" style="margin-top: 4px">已回滚</span>
                <span v-if="item.stale" class="tag o" style="margin-top: 4px">stale</span>
              </td>
              <td>{{ item.fileCount }}</td>
              <td>
                <div class="small">{{ relativeTime(item.pushedAt) }}</div>
                <div class="cell-sub">{{ formatDate(item.pushedAt, true) }}</div>
              </td>
              <td>
                <span class="tag" :class="meta(item.status).cls">
                  <component :is="meta(item.status).icon" :size="12" :class="{ spin: meta(item.status).spin }" />
                  {{ meta(item.status).label }}
                </span>
                <div class="cell-sub mono" v-if="item.deploymentId">{{ item.deploymentId }}</div>
              </td>
              <td class="small muted">{{ duration(item) }}</td>
              <td>
                <div class="table-actions">
                  <button v-if="item.status === 'failed' && !item.reverted" class="btn xs dan" type="button" :disabled="revertBusy === item.commitSha" @click="revert(item)">
                    <LoaderCircle v-if="revertBusy === item.commitSha" :size="12" class="spin" /><RotateCcw v-else :size="12" /> 回滚
                  </button>
                  <button class="btn xs gho" type="button" @click="openDetail(item)">日志</button>
                  <a v-if="webhook?.url" class="btn xs gho" :href="'https://console.cloud.tencent.com/edgeone/makers'" target="_blank" rel="noreferrer" title="打开 EdgeOne Makers 控制台">
                    <ExternalLink :size="12" />
                  </a>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="grid g2">
      <div class="card">
        <div class="card-head">
          <Webhook :size="18" class="ico" /> Webhook 接入状态
          <span class="spacer" />
          <button class="btn xs gho" type="button" :disabled="syncBusy" title="主动向 Makers API 查询最近部署，修正未收到 Webhook 的状态" @click="syncStatuses(true)">
            <LoaderCircle v-if="syncBusy" :size="12" class="spin" /><RefreshCw v-else :size="12" /> 同步状态
          </button>
          <button class="btn xs pri" type="button" @click="openConfig">
            <Settings2 :size="12" /> 配置 Webhook
          </button>
        </div>
        <div class="kv-list">
          <div class="kv-row"><span>接收端点</span><button class="endpoint" type="button" title="复制端点" @click="copy(webhook?.url || '', 'Webhook 端点已复制')">{{ webhook?.url || '—' }} <Copy :size="12" /></button></div>
          <div class="kv-row"><span>订阅事件</span><b class="mono" style="font-size: 10.5px">deployment.created / succeeded / failed</b></div>
          <div class="kv-row"><span>来源认证</span><b>{{ webhook?.bearerSupported ? 'Bearer Token / HMAC / URL Token' : '未配置' }}</b></div>
          <div class="kv-row"><span>兜底 Token</span><b class="mono" style="font-size: 10.5px">?token=&lt;WEBHOOK_SECRET&gt;</b></div>
          <div class="kv-row"><span>配置位置</span><span class="tag" :class="webhook?.configSource === 'database' ? 'g' : 'o'">{{ webhook?.configSource === 'database' ? '后台页面 · 数据库加密保存' : '环境变量回落' }}</span></div>
          <div class="kv-row"><span>密钥配置</span><span class="tag" :class="webhook?.webhookSecretConfigured ? 'g' : 'r'">{{ webhook?.webhookSecretConfigured ? '已配置' : '未配置' }}</span></div>
          <div class="kv-row">
            <span>提交反查</span>
            <span class="tag" :class="webhook?.demo || webhook?.makersApiLookupConfigured ? 'g' : 'r'">{{ webhook?.demo ? '演示模式无需反查' : webhook?.makersApiLookupConfigured ? 'Makers API Token 已配置' : '缺少 Makers API Token' }}</span>
          </div>
          <div v-if="webhook?.makersProjectId" class="kv-row"><span>博客项目 ID</span><b class="mono">{{ webhook.makersProjectId }}</b></div>
          <div v-if="webhook?.makersProjectId" class="kv-row"><span>API 区域</span><b class="mono">{{ webhook.makersApiRegion || '自动探测' }}</b></div>
        </div>
        <div class="tip mt3">Webhook 是实时来源；打开或刷新本页时也会主动向 Makers API 校准一次最近部署，避免漏投或自检造成状态过期。密钥和 Token 保存后只写不回显。</div>
        <div class="tip mt3">{{ webhook?.verification }}</div>
        <div class="tip" :style="{ color: webhook?.makersApiLookupConfigured || webhook?.demo ? 'var(--muted)' : 'var(--error)' }">{{ webhook?.dependency }}</div>
      </div>

      <div class="card">
        <div class="card-head"><Database :size="18" class="ico" /> 投影同步（Makers PG）</div>
        <div v-if="projection?.configured" class="kv-list">
          <div class="kv-row"><span>同步游标</span><b class="mono">{{ projectState?.indexedCommit?.slice(0, 10) || '—' }}</b></div>
          <div class="kv-row"><span>仓库 head</span><b class="mono">{{ projectState?.headCommit?.slice(0, 10) || '—' }}</b></div>
          <div class="kv-row"><span>状态</span><span class="tag" :class="projectState?.status === 'ready' ? 'g' : 'o'">{{ projectState?.status || '未知' }}</span></div>
          <div class="kv-row"><span>上次同步</span><b>{{ relativeTime(projectState?.lastRunAt) }}</b></div>
          <div class="kv-row"><span>索引文章</span><b>{{ projection.total ?? '—' }}</b></div>
          <div class="kv-row"><span>上次错误</span><b style="color: var(--error)" class="small">{{ projectState?.lastError || '无' }}</b></div>
        </div>
        <div v-else class="empty" style="padding: 20px 8px">
          <Database :size="28" class="ico" />
          <b>尚未建立投影</b>
          <span>到初始化向导完成首次索引，或点击上方「重建投影」。</span>
        </div>
        <div class="tip mt3">只读降级：PostgreSQL 临时不可用时，文章列表会自动回落到 GitHub 仓库读取；提交前仍逐文件复核 baseSha。</div>
      </div>
    </div>

    <BaseModal :open="configOpen" title="配置 Webhook" wide @close="configOpen = false">
      <template #icon><Settings2 :size="18" style="color: var(--theme)" /></template>
      <div class="alert b">
        <Webhook :size="18" class="ico" />
        <div>
          Webhook 订阅需要在 EdgeOne Makers 控制台添加一次：指定博客项目，事件选 deployment.created / succeeded / failed，端点填
          <span class="mono">{{ webhook?.url }}</span>。本页保存接收端密钥与 Makers API 查询配置；密钥只写不回显。
        </div>
      </div>
      <div class="field">
        <label for="webhook-secret-input">Webhook 密钥令牌</label>
        <input id="webhook-secret-input" v-model="configForm.webhookSecret" class="inp mono" type="password" autocomplete="new-password" :disabled="configBusy || configForm.clearWebhookSecret" :placeholder="webhook?.webhookSecretConfigured ? '已配置（不回显）；留空保持不变' : '至少 16 位；同时填入 Makers Webhook 的密钥令牌'" />
        <label class="clear-hook"><input v-model="configForm.clearWebhookSecret" type="checkbox" :disabled="configBusy" /> 清除已保存的 Webhook 密钥</label>
        <div class="tip">平台以 <span class="mono">Authorization: Bearer &lt;密钥令牌&gt;</span> 发送事件。修改后，需要把同一个值同步修改到 EdgeOne Makers 的 Webhook 配置。</div>
      </div>
      <div class="field">
        <label for="makers-token-input">Makers API Token</label>
        <input id="makers-token-input" v-model="configForm.makersApiToken" class="inp mono" type="password" autocomplete="new-password" :disabled="configBusy || configForm.clearMakersApiToken" :placeholder="webhook?.makersApiLookupConfigured ? '已配置（不回显）；留空保持不变' : '用于反查 deployment → commit，并校准部署状态'" />
        <label class="clear-hook"><input v-model="configForm.clearMakersApiToken" type="checkbox" :disabled="configBusy" /> 清除已保存的 Makers API Token</label>
        <div class="tip">Makers Webhook 不携带 commit SHA；没有这个 Token 时只能记录未知事件，不能准确更新部署状态。</div>
      </div>
      <div class="field">
        <label for="makers-project-input">博客项目 ID</label>
        <input id="makers-project-input" v-model="configForm.makersProjectId" class="inp mono" autocomplete="off" :disabled="configBusy" placeholder="例如 makers-zmbok6rvnsyd" />
        <div class="tip">填被部署的博客项目 ID，不是当前 CMS 项目 ID。后台只接受该项目的事件，并只同步它的部署。</div>
      </div>
      <div class="field">
        <label for="makers-region-input">Makers API 区域</label>
        <select id="makers-region-input" v-model="configForm.makersApiRegion" class="inp" :disabled="configBusy">
          <option value="china">china</option>
          <option value="global">global</option>
          <option value="">自动探测</option>
        </select>
        <div class="tip">必须与 Makers API Token 所属站点一致；当前项目应使用 china。</div>
      </div>
      <div v-if="configError" class="form-error">{{ configError }}</div>
      <template #footer>
        <button class="btn gho" type="button" :disabled="configBusy" @click="configOpen = false">取消</button>
        <button class="btn pri" type="button" :disabled="configBusy" @click="saveConfig">
          <LoaderCircle v-if="configBusy" :size="15" class="spin" /><Settings2 v-else :size="15" /> 保存到后台
        </button>
      </template>
    </BaseModal>

    <BaseModal :open="testOpen" title="自检 Webhook 配置" @close="testOpen = false">
      <template #icon><FlaskConical :size="18" style="color: var(--theme)" /></template>
      <div class="alert b">
        <Webhook :size="18" class="ico" />
        <div>自检只验证事件映射和配置是否齐全，并尝试只读连接 Makers API。<b>它不会写入任何真实部署记录，也不会改变部署状态。</b>真实回调仍需在 EdgeOne Makers 的 Webhooks 中配置。</div>
      </div>
      <div class="field">
        <label for="test-event-type">事件类型</label>
        <select id="test-event-type" v-model="testEventType" class="inp">
          <option value="deployment.created">deployment.created → building</option>
          <option value="deployment.succeeded">deployment.succeeded → succeeded</option>
          <option value="deployment.failed">deployment.failed → failed</option>
        </select>
      </div>
      <div v-if="testError" class="form-error">{{ testError }}</div>
      <template #footer>
        <button class="btn gho" type="button" :disabled="testBusy" @click="testOpen = false">取消</button>
        <button class="btn pri" type="button" :disabled="testBusy" @click="sendTest">
          <LoaderCircle v-if="testBusy" :size="15" class="spin" /><Play v-else :size="15" /> 运行自检
        </button>
      </template>
    </BaseModal>

    <BaseModal :open="Boolean(logDetail)" :title="`部署详情 · ${logDetail?.shortSha || ''}`" wide @close="logDetail = null">
      <template #icon><GitCommitHorizontal :size="18" style="color: var(--theme)" /></template>
      <template v-if="logDetail">
        <div class="detail-head">
          <span class="tag" :class="meta(logDetail.status).cls">{{ meta(logDetail.status).label }}</span>
          <b>{{ logDetail.message }}</b>
        </div>
        <div class="kv-list">
          <div class="kv-row"><span>Commit</span><b class="mono">{{ logDetail.commitSha }}</b></div>
          <div class="kv-row"><span>推送时间</span><b>{{ formatDate(logDetail.pushedAt, true) }}</b></div>
          <div class="kv-row"><span>部署事件</span><b>{{ logDetail.deploymentStatus }}</b></div>
          <div class="kv-row"><span>Deployment ID</span><b class="mono">{{ logDetail.deploymentId || '—' }}</b></div>
          <div class="kv-row"><span>部署事件时间</span><b>{{ logDetail.deployEventAt ? formatDate(logDetail.deployEventAt, true) : '—' }}</b></div>
          <div class="kv-row"><span>回滚状态</span><b>{{ logDetail.reverted ? '已回滚' : '未回滚' }}</b></div>
          <div class="kv-row"><span>文件数</span><b>{{ logDetail.fileCount }}</b></div>
        </div>
        <div v-if="logDetail.note" class="log-note">
          <div class="small muted" style="margin-bottom: 4px">Webhook / 构建摘要</div>
          <pre class="code-block">{{ logDetail.note }}</pre>
        </div>
        <div v-if="logDetail.status === 'failed'" class="alert r" style="margin-top: 14px">
          <TriangleAlert :size="18" class="ico" />
          <div>失败部署建议先修复配置再重新提交，或直接一键回滚。Makers 控制台保存完整构建日志。</div>
        </div>
        <div class="detail-actions">
          <a class="btn gho" href="https://console.cloud.tencent.com/edgeone/makers" target="_blank" rel="noreferrer"><ExternalLink :size="14" /> 打开 Makers 控制台</a>
          <button v-if="logDetail.status === 'failed' && !logDetail.reverted" class="btn dan" type="button" :disabled="revertBusy === logDetail.commitSha" @click="revert(logDetail); logDetail = null">
            <RotateCcw :size="14" /> 回滚该 commit
          </button>
        </div>
      </template>
      <template #footer>
        <button class="btn gho" type="button" @click="logDetail = null">关闭</button>
      </template>
    </BaseModal>
  </div>
</template>

<style scoped>
.failed-filter {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--text2);
  cursor: pointer;
}

tr.failed td {
  background: #fff9f9;
}

.endpoint {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 0;
  background: transparent;
  color: var(--theme);
  font-size: 11px;
  padding: 0;
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.spin {
  animation: spin 0.8s linear infinite;
}

.spinning {
  animation: spin 0.8s linear infinite;
}

.detail-head {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  margin-bottom: 14px;
  font-size: 13px;
  flex-wrap: wrap;
}

.log-note {
  margin-top: 14px;
}

.detail-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 16px;
}

.form-error {
  padding: 9px 12px;
  border-radius: 8px;
  background: var(--error-bg);
  color: #cb272d;
  font-size: 12px;
}

.clear-hook {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  color: var(--text3);
  margin-top: 5px;
  cursor: pointer;
}
</style>
