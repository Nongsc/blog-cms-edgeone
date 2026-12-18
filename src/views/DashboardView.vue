<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import {
  ArrowRight,
  CircleCheck,
  DataAnalysis,
  Document,
  FolderOpened,
  Monitor,
  Picture,
  Plus,
  Promotion,
  Refresh,
  Setting,
  WarningFilled,
} from '@element-plus/icons-vue'
import { api, formatBytes, relativeTime } from '@/api/client'
import { useWorkspaceStore } from '@/store/modules/cmsWorkspace'

const ws = useWorkspaceStore()
const router = useRouter()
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

type AlertTone = 'r' | 'o' | 'b'
const alertType: Record<AlertTone, 'error' | 'warning' | 'info'> = {
  r: 'error',
  o: 'warning',
  b: 'info',
}

const statusMeta: Record<string, { label: string; type: 'primary' | 'success' | 'warning' | 'danger' | 'info' }> = {
  queued: { label: '等待部署', type: 'primary' },
  building: { label: '构建中', type: 'primary' },
  succeeded: { label: '已上线', type: 'success' },
  failed: { label: '构建失败', type: 'danger' },
  unknown: { label: '状态未知', type: 'warning' },
  stale: { label: '状态过期', type: 'warning' },
}

function meta(status: string) {
  return statusMeta[status] || statusMeta.unknown
}

const alerts = computed(() => {
  const list: Array<{ key: string; tone: AlertTone; title: string; text: string; to: string; action: string }> = []
  const data = summary.value
  if (!data) return list
  // 概览不展示部署失败警告（el-alert 及其待办项）：部署由 EdgeOne Makers 控制，
  // 失败状态仅在「部署记录」中只读查看，并从那里跳转 Makers 控制台处理。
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
  <div class="cms-page">
    <div class="cms-page-head">
      <div class="cms-page-head__main">
        <h2 class="cms-page-title">概览</h2>
        <p class="cms-page-desc">
          仓库健康度、待办事项与最近部署。当前工作区{{ summary?.demo ? '使用演示数据' : '连接真实内容仓库' }}。
        </p>
      </div>
      <div class="cms-page-actions">
        <el-button :icon="Refresh" :loading="loading" :disabled="loading" @click="load">刷新</el-button>
        <el-button type="primary" :icon="Plus" @click="router.push('/posts?new=1')">写新文章</el-button>
      </div>
    </div>

    <el-card v-if="loading && !summary" shadow="never">
      <el-skeleton animated :rows="6" />
      <div class="cms-small cms-muted cms-mt">加载概览…</div>
    </el-card>

    <template v-else>
      <div v-if="summary" class="cms-grid cms-grid--4">
        <el-card shadow="never" class="stat-card">
          <div class="cms-stat-value">{{ summary.projection.postCount }}</div>
          <div class="cms-stat-label">文章与页面</div>
          <div class="cms-stat-note">投影读取，含 pages</div>
        </el-card>
        <el-card shadow="never" class="stat-card">
          <div class="cms-stat-value">{{ summary.changeset.count }}</div>
          <div class="cms-stat-label">未提交改动</div>
          <div class="cms-stat-note" :class="summary.changeset.count ? 'tone-warning' : 'tone-success'">
            {{ summary.changeset.count ? '待发布' : '工作区干净' }}
          </div>
        </el-card>
        <el-card shadow="never" class="stat-card">
          <div class="cms-stat-value">{{ passRate !== null ? `${passRate}%` : '—' }}</div>
          <div class="cms-stat-label">质检通过率</div>
          <div class="cms-stat-note" :class="lint?.errors ? 'tone-danger' : lint ? 'tone-success' : 'tone-muted'">
            {{ lint ? `${lint.errors} error · ${lint.warnings} warn` : '尚未扫描' }}
          </div>
        </el-card>
        <el-card shadow="never" class="stat-card">
          <div class="cms-stat-value">{{ summary.media.count }}</div>
          <div class="cms-stat-label">COS 图片</div>
          <div class="cms-stat-note">{{ summary.media.unused }} 个未被引用 · {{ formatBytes(summary.media.bytes) }}</div>
        </el-card>
      </div>

      <div v-if="alerts.length" class="cms-grid cms-grid--2 dash-alerts">
        <el-alert
          v-for="item in alerts"
          :key="item.key"
          :type="alertType[item.tone]"
          :title="item.title"
          :closable="false"
          show-icon
        >
          <div class="dash-alert__body">
            <span class="cms-small">{{ item.text }}</span>
            <el-button link type="primary" size="small" @click="router.push(item.to)">{{ item.action }}</el-button>
          </div>
        </el-alert>
      </div>

      <div class="cms-grid dash-grid">
        <div class="cms-stack">
          <el-card shadow="never">
            <template #header>
              <div class="cms-card-header">
                <el-icon><CircleCheck /></el-icon>
                <span>检查与待办</span>
                <span class="cms-grow" />
                <el-button link type="primary" size="small" @click="router.push('/lint')">
                  打开质检
                  <el-icon class="el-icon--right"><ArrowRight /></el-icon>
                </el-button>
              </div>
            </template>
            <ul v-if="alerts.length" class="todo-list">
              <li v-for="item in alerts" :key="item.key">
                <el-icon
                  :size="16"
                  :color="item.tone === 'r' ? 'var(--el-color-danger)' : 'var(--el-color-warning)'"
                  class="todo-icon"
                >
                  <WarningFilled />
                </el-icon>
                <div class="cms-grow">
                  <div class="todo-title">{{ item.title }}</div>
                  <div class="cms-small cms-muted">{{ item.text }}</div>
                </div>
                <el-button link type="primary" size="small" @click="router.push(item.to)">处理</el-button>
              </li>
            </ul>
            <el-empty
              v-else
              description="没有待处理告警 · 草稿集、部署状态与数据投影均处于正常状态。"
              :image-size="72"
            />
          </el-card>

          <el-card shadow="never">
            <template #header>
              <div class="cms-card-header">
                <el-icon><DataAnalysis /></el-icon>
                <span>数据投影与仓库</span>
              </div>
            </template>
            <el-descriptions v-if="summary" :column="1" border size="small" class="dash-desc">
              <el-descriptions-item label="绑定仓库">{{ summary.repo?.repo || '—' }}</el-descriptions-item>
              <el-descriptions-item label="目标分支">{{ summary.repo?.branch || '—' }}</el-descriptions-item>
              <el-descriptions-item label="仓库 head">
                <span class="cms-mono">{{ summary.projection.state?.headCommit?.slice(0, 10) || '—' }}</span>
              </el-descriptions-item>
              <el-descriptions-item label="已索引 commit">
                <span class="cms-mono">{{ summary.projection.state?.indexedCommit?.slice(0, 10) || '—' }}</span>
              </el-descriptions-item>
              <el-descriptions-item label="同步状态">
                <el-tag :type="summary.projection.state?.status === 'ready' ? 'success' : 'warning'" size="small">
                  {{ summary.projection.state?.status || '尚未建立' }}
                </el-tag>
              </el-descriptions-item>
              <el-descriptions-item label="上次同步">
                {{ relativeTime(summary.projection.state?.lastRunAt) }}
              </el-descriptions-item>
            </el-descriptions>
            <div class="cms-muted cms-small cms-mt">
              数据库不可用时文章列表会自动回落到 GitHub 仓库读取；草稿提交前的 SHA 复核保持不变。
            </div>
          </el-card>

          <el-card shadow="never">
            <template #header>
              <div class="cms-card-header">
                <el-icon><FolderOpened /></el-icon>
                <span>创建与发布</span>
                <span class="cms-grow" />
                <span class="cms-small cms-muted">GitHub 唯一事实来源</span>
              </div>
            </template>
            <div class="quick-links">
              <RouterLink to="/posts?new=1" class="quick-link">
                <span class="quick-icon"><el-icon><Document /></el-icon></span>
                <span class="quick-link__body">
                  <span class="quick-link__title">写新文章</span>
                  <span class="quick-link__desc">Markdown 正文 + frontmatter 表单</span>
                </span>
                <el-icon class="quick-link__arrow"><ArrowRight /></el-icon>
              </RouterLink>
              <RouterLink to="/config" class="quick-link">
                <span class="quick-icon"><el-icon><Setting /></el-icon></span>
                <span class="quick-link__body">
                  <span class="quick-link__title">编辑 Valaxy 配置</span>
                  <span class="quick-link__desc">TS 类型诊断 + 提交后 webhook 回传</span>
                </span>
                <el-icon class="quick-link__arrow"><ArrowRight /></el-icon>
              </RouterLink>
              <RouterLink to="/media" class="quick-link">
                <span class="quick-icon"><el-icon><Picture /></el-icon></span>
                <span class="quick-link__body">
                  <span class="quick-link__title">管理图片库</span>
                  <span class="quick-link__desc">COS 直传、复制 MD 链接、引用保护</span>
                </span>
                <el-icon class="quick-link__arrow"><ArrowRight /></el-icon>
              </RouterLink>
              <RouterLink to="/settings" class="quick-link">
                <span class="quick-icon"><el-icon><Monitor /></el-icon></span>
                <span class="quick-link__body">
                  <span class="quick-link__title">检查系统连接</span>
                  <span class="quick-link__desc">COS 三步测试、Webhook 与仓库绑定</span>
                </span>
                <el-icon class="quick-link__arrow"><ArrowRight /></el-icon>
              </RouterLink>
            </div>
          </el-card>
        </div>

        <div class="cms-stack">
          <el-card shadow="never">
            <template #header>
              <div class="cms-card-header">
                <el-icon><Promotion /></el-icon>
                <span>最近部署</span>
                <span class="cms-grow" />
                <el-button link type="primary" size="small" @click="router.push('/deploy')">
                  全部记录
                  <el-icon class="el-icon--right"><ArrowRight /></el-icon>
                </el-button>
              </div>
            </template>
            <el-alert v-if="logsError" :title="logsError" type="error" :closable="false" show-icon />
            <el-empty v-else-if="!logs.length" description="暂无提交记录" :image-size="72" />
            <el-table v-else :data="logs.slice(0, 5)" row-key="id" size="small" class="deploy-table">
              <el-table-column label="状态" width="112">
                <template #default="{ row }">
                  <el-tag :type="meta(row.status).type" size="small" effect="light">{{ meta(row.status).label }}</el-tag>
                </template>
              </el-table-column>
              <el-table-column label="提交" min-width="180">
                <template #default="{ row }">
                  <div class="deploy-msg">{{ row.message }}</div>
                  <div class="cms-small cms-muted deploy-meta">
                    <span class="cms-mono">{{ row.shortSha }}</span>
                    <span>{{ relativeTime(row.pushedAt) }}</span>
                    <span>{{ row.fileCount }} 个文件</span>
                  </div>
                </template>
              </el-table-column>
              <el-table-column label="操作" width="64" align="right">
                <template #default="{ row }">
                  <el-button v-if="row.status === 'failed'" link type="primary" size="small" @click="router.push('/deploy')">
                    查看
                  </el-button>
                </template>
              </el-table-column>
            </el-table>
          </el-card>

          <el-card shadow="never">
            <template #header>
              <div class="cms-card-header">
                <el-icon><Picture /></el-icon>
                <span>媒体使用</span>
              </div>
            </template>
            <el-descriptions v-if="summary" :column="1" border size="small" class="dash-desc">
              <el-descriptions-item label="对象数量">{{ summary.media.count }}</el-descriptions-item>
              <el-descriptions-item label="占用存储">{{ formatBytes(summary.media.bytes) }}</el-descriptions-item>
              <el-descriptions-item label="未被引用">
                <span :class="summary.media.unused ? 'tone-warning' : 'tone-success'">{{ summary.media.unused }}</span>
              </el-descriptions-item>
              <el-descriptions-item label="COS 配置">
                {{ summary.media.configured ? (summary.demo ? '演示模式' : '已配置') : '未配置' }}
              </el-descriptions-item>
            </el-descriptions>
            <div class="cms-muted cms-small cms-mt">
              图片不入 Git；删除前会检查正文与 frontmatter cover 的引用。被引用的图片默认拒绝删除。
            </div>
          </el-card>

          <el-alert
            v-if="logs.some((item) => ['queued', 'building', 'stale', 'unknown'].includes(item.status))"
            type="warning"
            :closable="false"
            show-icon
            title="仍有提交未拿到终态部署结果"
          >
            <div class="cms-small">
              Webhook 没到时，后台不会把未知状态显示成成功。请前往部署记录查看最新状态，或到 Makers 控制台核对（系统 Webhook 为只读）。
            </div>
          </el-alert>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.dash-grid {
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr);
  align-items: start;
}

.dash-alerts {
  align-items: stretch;
}

.stat-card :deep(.el-card__body) {
  padding: 16px 18px;
}

.tone-warning {
  color: var(--el-color-warning);
}

.tone-success {
  color: var(--el-color-success);
}

.tone-danger {
  color: var(--el-color-danger);
}

.tone-muted {
  color: var(--el-text-color-secondary);
}

.dash-alert__body {
  display: flex;
  align-items: center;
  gap: 2px 10px;
  flex-wrap: wrap;
}

.todo-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.todo-list li {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 0;
  border-bottom: 1px solid var(--el-border-color-lighter);
}

.todo-list li:first-child {
  padding-top: 0;
}

.todo-list li:last-child {
  padding-bottom: 0;
  border-bottom: none;
}

.todo-icon {
  margin-top: 2px;
  flex-shrink: 0;
}

.todo-title {
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
  color: var(--el-text-color-primary);
}

.dash-desc :deep(.el-descriptions__label) {
  width: 108px;
  white-space: nowrap;
}

.quick-links {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.quick-link {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  color: var(--el-text-color-regular);
  text-decoration: none;
  transition: border-color 0.15s, background-color 0.15s;
}

.quick-link:hover {
  border-color: var(--el-color-primary);
  background: var(--el-color-primary-light-9);
}

.quick-link__body {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.quick-link__title {
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
  color: var(--el-text-color-primary);
}

.quick-link__desc {
  font-size: 12px;
  line-height: 1.5;
  color: var(--el-text-color-secondary);
}

.quick-icon {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 17px;
  background: var(--el-color-primary-light-9);
  color: var(--el-color-primary);
}

.quick-link__arrow {
  flex-shrink: 0;
  font-size: 14px;
  color: var(--el-text-color-placeholder);
}

.deploy-table :deep(.cell) {
  line-height: 1.5;
}

.deploy-msg {
  color: var(--el-text-color-primary);
  overflow-wrap: anywhere;
}

.deploy-meta {
  display: flex;
  align-items: center;
  gap: 2px 8px;
  flex-wrap: wrap;
  margin-top: 2px;
}

@media (max-width: 1000px) {
  .dash-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
