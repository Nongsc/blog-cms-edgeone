<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import {
  Plus,
  FileText,
  PackageOpen,
  ShieldCheck,
  Images,
  Rocket,
  Database,
  TriangleAlert,
  CircleCheck,
  RefreshCw,
  ArrowRight,
  WifiOff,
  Link2,
  Settings as SettingsIcon,
} from 'lucide-vue-next'
import { api, formatBytes, relativeTime } from '@/api/client'
import { useWorkspaceStore } from '@/stores/workspace'

const ws = useWorkspaceStore()
const logs = ref<any[]>([])
const logsError = ref('')
const loading = ref(true)

const summary = computed(() => ws.summary)
const lint = computed(() => summary.value?.lint?.summary || null)
const passRate = computed(() => {
  const data = summary.value?.lint
  if (!data?.summary || !data.scope?.posts) return null
  return Math.round((data.summary.passed / data.scope.posts) * 100)
})

const statusMeta: Record<string, { label: string; cls: string; dot: string }> = {
  queued: { label: '等待部署', cls: 'b', dot: 'b' },
  building: { label: '构建中', cls: 'b', dot: 'b' },
  succeeded: { label: '已上线', cls: 'g', dot: 'g' },
  failed: { label: '构建失败', cls: 'r', dot: 'r' },
  unknown: { label: '状态未知', cls: 'o', dot: 'o' },
  stale: { label: '状态过期', cls: 'o', dot: 'o' },
}

function meta(status: string) {
  return statusMeta[status] || statusMeta.unknown
}

const alerts = computed(() => {
  const list: Array<{ key: string; tone: 'r' | 'o' | 'b'; title: string; text: string; to: string; action: string }> = []
  const data = summary.value
  if (!data) return list
  if (data.deploy.failed.length) {
    const item = data.deploy.failed[0]
    list.push({
      key: 'deploy',
      tone: 'r',
      title: `commit ${item.shortSha} 构建失败`,
      text: item.note || '请查看部署记录，必要时一键回滚。',
      to: '/deploy',
      action: '处理失败部署',
    })
  }
  if (data.lint?.summary?.errors) {
    list.push({
      key: 'lint',
      tone: 'r',
      title: `质检发现 ${data.lint.summary.errors} 个 error`,
      text: 'error 会阻断受影响的草稿文件提交；可以先在质检报告里定位或修复。',
      to: '/lint',
      action: '打开质检报告',
    })
  }
  if (!data.repo) {
    list.push({
      key: 'repo',
      tone: 'o',
      title: '尚未绑定 GitHub 仓库',
      text: '完成初始化向导后才能读取文章、提交改动和接收部署回调。',
      to: '/onboarding',
      action: '继续初始化',
    })
  }
  if (data.projection.available && data.projection.state && data.projection.state.headCommit !== data.projection.state.indexedCommit) {
    list.push({
      key: 'projection',
      tone: 'o',
      title: '投影与仓库 head 不一致',
      text: '列表可能短暂落后。重建投影会重新核对全部文章与媒体引用。',
      to: '/deploy',
      action: '查看投影状态',
    })
  }
  if (!data.media.configured) {
    list.push({
      key: 'media',
      tone: 'b',
      title: 'COS 尚未配置',
      text: '文章编辑仍可使用，但无法上传和展示图片。配置后支持三步连通性测试。',
      to: '/settings',
      action: '配置对象存储',
    })
  }
  return list
})

async function load() {
  loading.value = true
  await ws.refresh()
  try {
    logs.value = await api<any[]>('/push-log')
    logsError.value = ''
  } catch (error) {
    logsError.value = error instanceof Error ? error.message : '部署记录加载失败'
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h1>概览</h1>
        <p>仓库健康度、待办事项与最近部署。当前工作区{{ summary?.demo ? '使用演示数据' : '连接真实内容仓库' }}。</p>
        <div class="page-spec">views/dashboard · G6 / F-03 / M-01</div>
      </div>
      <div class="page-actions">
        <button class="btn gho" type="button" :disabled="loading" @click="load">
          <RefreshCw :size="15" :class="{ spinning: loading }" /> 刷新
        </button>
        <RouterLink to="/posts?new=1" class="btn pri"><Plus :size="15" /> 写新文章</RouterLink>
      </div>
    </div>

    <div v-if="summary" class="grid g4" style="margin-bottom: var(--s4)">
      <div class="stat">
        <div class="v">{{ summary.projection.postCount }}</div>
        <div class="l">文章与页面</div>
        <div class="d" style="color: var(--text3)">投影读取，含 pages</div>
      </div>
      <div class="stat" :class="summary.changeset.count ? 'w' : 'g'">
        <div class="v">{{ summary.changeset.count }}</div>
        <div class="l">未提交改动</div>
        <div class="d" :style="{ color: summary.changeset.count ? 'var(--warning)' : 'var(--success)' }">
          {{ summary.changeset.count ? '待发布' : '工作区干净' }}
        </div>
      </div>
      <div class="stat" :class="lint?.errors ? 'r' : 'g'">
        <div class="v">{{ passRate !== null ? `${passRate}%` : '—' }}</div>
        <div class="l">质检通过率</div>
        <div class="d" :style="{ color: lint?.errors ? 'var(--error)' : lint ? 'var(--success)' : 'var(--text3)' }">
          {{ lint ? `${lint.errors} error · ${lint.warnings} warn` : '尚未扫描' }}
        </div>
      </div>
      <div class="stat">
        <div class="v">{{ summary.media.count }}</div>
        <div class="l">COS 图片</div>
        <div class="d" style="color: var(--text3)">{{ summary.media.unused }} 个未被引用 · {{ formatBytes(summary.media.bytes) }}</div>
      </div>
    </div>

    <div v-if="alerts.length" class="grid g2" style="margin-bottom: var(--s4)">
      <div v-for="item in alerts" :key="item.key" class="alert" :class="item.tone" style="margin: 0">
        <TriangleAlert v-if="item.tone === 'r' || item.tone === 'o'" :size="18" class="ico" />
        <Link2 v-else :size="18" class="ico" />
        <div style="min-width: 0">
          <b>{{ item.title }}</b>
          <div class="small" style="margin-top: 2px">&nbsp;{{ item.text }}</div>
        </div>
        <RouterLink :to="item.to" class="btn sm gho" style="margin-left: auto">{{ item.action }}</RouterLink>
      </div>
    </div>

    <div class="grid dash-grid">
      <div>
        <div class="card">
          <div class="card-head">
            <ShieldCheck :size="18" class="ico" /> 检查与待办
            <span class="spacer" />
            <RouterLink to="/lint" class="small link-btn">打开质检 <ArrowRight :size="13" style="vertical-align: -2px" /></RouterLink>
          </div>
          <ul v-if="alerts.length" class="check-list">
            <li v-for="item in alerts" :key="item.key">
              <TriangleAlert v-if="item.tone === 'r'" :size="15" style="color: var(--error)" />
              <TriangleAlert v-else :size="15" style="color: var(--warning)" />
              <div style="min-width: 0">
                <b>{{ item.title }}</b>
                <div class="small muted">{{ item.text }}</div>
              </div>
              <RouterLink :to="item.to" class="btn xs gho" style="margin-left: auto">处理</RouterLink>
            </li>
          </ul>
          <div v-else class="empty" style="padding: 28px 12px">
            <CircleCheck :size="32" class="ico" style="color: var(--success)" />
            <b>没有待处理告警</b>
            <span>草稿集、部署状态与数据投影均处于正常状态。</span>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <Database :size="18" class="ico" /> 数据投影与仓库
          </div>
          <div v-if="summary" class="kv-list">
            <div class="kv-row"><span>绑定仓库</span><b>{{ summary.repo?.repo || '—' }}</b></div>
            <div class="kv-row"><span>目标分支</span><b>{{ summary.repo?.branch || '—' }}</b></div>
            <div class="kv-row"><span>仓库 head</span><b class="mono">{{ summary.projection.state?.headCommit?.slice(0, 10) || '—' }}</b></div>
            <div class="kv-row"><span>已索引 commit</span><b class="mono">{{ summary.projection.state?.indexedCommit?.slice(0, 10) || '—' }}</b></div>
            <div class="kv-row">
              <span>同步状态</span>
              <b>
                <span class="tag" :class="summary.projection.state?.status === 'ready' ? 'g' : 'o'">
                  {{ summary.projection.state?.status || '尚未建立' }}
                </span>
              </b>
            </div>
            <div class="kv-row"><span>上次同步</span><b>{{ relativeTime(summary.projection.state?.lastRunAt) }}</b></div>
          </div>
          <div class="tip mt3">数据库不可用时文章列表会自动回落到 GitHub 仓库读取；草稿提交前的 SHA 复核保持不变。</div>
        </div>

        <div class="card">
          <div class="card-head">
            <PackageOpen :size="18" class="ico" /> 创建与发布
            <span class="spacer" />
            <span class="small muted">GitHub 唯一事实来源</span>
          </div>
          <div class="quick-links">
            <RouterLink to="/posts?new=1" class="quick-link">
              <span class="quick-icon"><FileText :size="18" /></span>
              <span><b>写新文章</b><small>Markdown 正文 + frontmatter 表单</small></span>
              <ArrowRight :size="15" />
            </RouterLink>
            <RouterLink to="/config" class="quick-link">
              <span class="quick-icon"><SettingsIcon :size="18" /></span>
              <span><b>编辑 Valaxy 配置</b><small>TS 类型诊断 + 提交后 webhook 回传</small></span>
              <ArrowRight :size="15" />
            </RouterLink>
            <RouterLink to="/media" class="quick-link">
              <span class="quick-icon"><Images :size="18" /></span>
              <span><b>管理图片库</b><small>COS 直传、复制 MD 链接、引用保护</small></span>
              <ArrowRight :size="15" />
            </RouterLink>
            <RouterLink to="/settings" class="quick-link">
              <span class="quick-icon"><Database :size="18" /></span>
              <span><b>检查系统连接</b><small>COS 三步测试、Webhook 与仓库绑定</small></span>
              <ArrowRight :size="15" />
            </RouterLink>
          </div>
        </div>
      </div>

      <div>
        <div class="card">
          <div class="card-head">
            <Rocket :size="18" class="ico" /> 最近部署
            <span class="spacer" />
            <RouterLink to="/deploy" class="small link-btn">全部记录 <ArrowRight :size="13" style="vertical-align: -2px" /></RouterLink>
          </div>
          <div v-if="logsError" class="alert r" style="margin: 0">{{ logsError }}</div>
          <div v-else-if="!logs.length" class="empty">暂无提交记录</div>
          <div v-else class="timeline">
            <div v-for="item in logs.slice(0, 5)" :key="item.id" class="timeline-item">
              <div class="timeline-dot" :class="meta(item.status).dot" />
              <div>
                <div class="timeline-head">
                  {{ meta(item.status).label }}
                  <span class="tag" :class="meta(item.status).cls"><span class="pd" />{{ item.status }}</span>
                </div>
                <div class="timeline-msg">{{ item.message }}</div>
                <div class="timeline-meta">
                  <span class="mono">{{ item.shortSha }}</span>
                  <span>{{ relativeTime(item.pushedAt) }}</span>
                  <span>{{ item.fileCount }} 个文件</span>
                  <RouterLink v-if="item.status === 'failed'" to="/deploy" class="btn xs dan">处理</RouterLink>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <Images :size="18" class="ico" /> 媒体使用
          </div>
          <div v-if="summary" class="kv-list">
            <div class="kv-row"><span>对象数量</span><b>{{ summary.media.count }}</b></div>
            <div class="kv-row"><span>占用存储</span><b>{{ formatBytes(summary.media.bytes) }}</b></div>
            <div class="kv-row"><span>未被引用</span><b :style="{ color: summary.media.unused ? 'var(--warning)' : 'var(--success)' }">{{ summary.media.unused }}</b></div>
            <div class="kv-row"><span>COS 配置</span><b>{{ summary.media.configured ? (summary.demo ? '演示模式' : '已配置') : '未配置' }}</b></div>
          </div>
          <div class="tip mt3">图片不入 Git；删除前会检查正文与 frontmatter cover 的引用。被引用的图片默认拒绝删除。</div>
        </div>

        <div v-if="logs.some((item) => ['queued', 'building', 'stale', 'unknown'].includes(item.status))" class="alert o" style="margin: 0">
          <WifiOff :size="18" class="ico" />
          <div>
            <b>仍有提交未拿到终态部署结果</b>
            <div class="small" style="margin-top: 2px">Webhook 没到时，后台不会把未知状态显示成成功。请到部署记录发送测试事件或查看 Makers 控制台。</div>
          </div>
        </div>
      </div>
    </div>

    <div v-if="loading && !summary" class="loading-block"><span class="spinner" /> 加载概览…</div>
  </div>
</template>

<style scoped>
.dash-grid {
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr);
  align-items: start;
}

.quick-links {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.quick-link {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 11px 12px;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  transition: 0.15s;
  color: var(--text2);
}

.quick-link:hover {
  border-color: var(--theme);
  background: var(--theme-light);
}

.quick-link > span:nth-child(2) {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.quick-link b {
  color: var(--text);
  font-weight: 500;
  font-size: 12.5px;
}

.quick-link small {
  font-size: 11px;
  color: var(--text3);
}

.quick-icon {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  background: var(--bg);
  color: var(--theme);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.spinning {
  animation: spin 0.8s linear infinite;
}

@media (max-width: 1000px) {
  .dash-grid {
    grid-template-columns: 1fr;
  }
}
</style>
