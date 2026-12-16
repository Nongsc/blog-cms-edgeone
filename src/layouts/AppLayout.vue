<script setup lang="ts">
import { computed, onMounted, ref, watch, type Component } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  LayoutDashboard,
  FileText,
  Tags,
  Code2,
  FileJson,
  PackageOpen,
  Rocket,
  Images,
  ShieldCheck,
  Settings as SettingsIcon,
  ListChecks,
  ChevronRight,
  TriangleAlert,
  CircleCheck,
  Database,
  LogOut,
  UserCog,
  Menu,
  RefreshCw,
  X,
} from 'lucide-vue-next'
import { api } from '@/api/client'
import { useAuthStore } from '@/stores/auth'
import { useWorkspaceStore } from '@/stores/workspace'
import { useUiStore } from '@/stores/ui'
import BaseModal from '@/components/BaseModal.vue'

const auth = useAuthStore()
const ws = useWorkspaceStore()
const ui = useUiStore()
const route = useRoute()
const router = useRouter()

const sidebarOpen = ref(false)
const userMenuOpen = ref(false)
const statusOpen = ref(false)
const onboardingIncomplete = ref(false)
const dismissedFailure = ref(false)

interface MenuItem {
  name: string
  label: string
  icon: Component
  to: string
  match: (path: string) => boolean
  badge?: number | null
  warn?: boolean
}

const menuGroups = computed<Array<{ label: string; items: MenuItem[] }>>(() => [
  {
    label: '总览',
    items: [
      { name: 'dash', label: '概览', icon: LayoutDashboard, to: '/', match: (path: string) => path === '/' },
      { name: 'posts', label: '文章管理', icon: FileText, to: '/posts', match: (path: string) => path.startsWith('/posts'), badge: null as number | null },
      { name: 'taxonomy', label: '分类与标签', icon: Tags, to: '/taxonomy', match: (path: string) => path.startsWith('/taxonomy'), badge: null },
    ],
  },
  {
    label: '配置',
    items: [
      { name: 'config', label: '站点配置', icon: Code2, to: '/config', match: (path: string) => path.startsWith('/config'), badge: null },
      { name: 'schema', label: '字段契约', icon: FileJson, to: '/schema', match: (path: string) => path.startsWith('/schema'), badge: null },
    ],
  },
  {
    label: '发布',
    items: [
      { name: 'changeset', label: '草稿集', icon: PackageOpen, to: '/changeset', match: (path: string) => path.startsWith('/changeset'), badge: ws.pendingCount || null },
      { name: 'deploy', label: '部署记录', icon: Rocket, to: '/deploy', match: (path: string) => path.startsWith('/deploy'), badge: null },
    ],
  },
  {
    label: '资源',
    items: [
      { name: 'media', label: '图片库', icon: Images, to: '/media', match: (path: string) => path.startsWith('/media'), badge: null },
      { name: 'lint', label: '质检报告', icon: ShieldCheck, to: '/lint', match: (path: string) => path.startsWith('/lint'), badge: ws.lintSummary?.errors || null, warn: true },
    ],
  },
  {
    label: '系统',
    items: [
      { name: 'settings', label: '系统设置', icon: SettingsIcon, to: '/settings', match: (path: string) => path.startsWith('/settings'), badge: null },
      { name: 'onboarding', label: '初始化向导', icon: ListChecks, to: '/onboarding', match: (path: string) => path.startsWith('/onboarding'), badge: null },
    ],
  },
])

const activeTitle = computed(() => (route.meta.title as string) || '概览')
const activeGroup = computed(() => (route.meta.group as string) || '内容')
const failedDeployment = computed(() => ws.failedDeployments[0] || null)
const showFailureBanner = computed(() => Boolean(failedDeployment.value && !dismissedFailure.value))
const projection = computed(() => ws.summary?.projection)

function isActive(item: any) {
  return item.match(route.path)
}

function menuClick() {
  sidebarOpen.value = false
  userMenuOpen.value = false
}

function formatTime(value?: string | number) {
  if (!value) return '—'
  return new Date(value).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

async function refresh() {
  await ws.refresh()
}

async function logout() {
  await auth.logout()
  router.push({ name: 'login' })
}

async function goChangeset() {
  await router.push('/changeset')
}

watch(
  () => route.fullPath,
  () => {
    sidebarOpen.value = false
    userMenuOpen.value = false
  },
)

onMounted(async () => {
  await Promise.all([
    ws.refresh(),
    api('/onboarding/state')
      .then((data) => {
        onboardingIncomplete.value = !data?.state?.completed
      })
      .catch(() => {
        onboardingIncomplete.value = false
      }),
  ])
})
</script>

<template>
  <div class="app-shell" @click="userMenuOpen = false">
    <div v-if="sidebarOpen" class="mobile-backdrop" @click="sidebarOpen = false" />
    <aside class="sidebar" :class="{ 'mobile-open': sidebarOpen }">
      <div class="logo">
        <div class="logo-mark">
          <img v-if="auth.site.logo" :src="auth.site.logo" alt="logo" style="width: 100%; height: 100%; object-fit: cover; border-radius: inherit" />
          <FileText v-else :size="17" />
        </div>
        <div style="min-width: 0">
          <div class="logo-text">{{ auth.site.name }}</div>
          <div class="logo-sub">Valaxy · {{ ws.repoLabel }}</div>
        </div>
      </div>
      <nav class="menu">
        <template v-for="group in menuGroups" :key="group.label">
          <div class="menu-group">{{ group.label }}</div>
          <RouterLink
            v-for="item in group.items"
            :key="item.name"
            :to="item.to"
            class="menu-item"
            :class="{ on: isActive(item) }"
            @click="menuClick"
          >
            <component :is="item.icon" :size="17" />
            <span>{{ item.label }}</span>
            <span v-if="item.badge" class="badge" :class="{ warn: item.warn }">{{ item.badge }}</span>
          </RouterLink>
        </template>
      </nav>
      <div class="side-footer">
        <b>{{ ws.repoLabel }}</b>
        <span>分支 {{ ws.branchLabel }} · {{ ws.summary?.repo?.framework || 'Valaxy' }}</span>
        <span v-if="ws.summary?.repo">· GitHub 已连接</span>
        <span v-else>尚未绑定仓库</span>
      </div>
    </aside>

    <div class="main">
      <header class="header">
        <button class="icon-btn mobile-only" type="button" aria-label="打开菜单" @click.stop="sidebarOpen = true">
          <Menu :size="20" />
        </button>
        <div class="crumb">
          <span class="hide-mobile">{{ activeGroup }}</span>
          <ChevronRight v-if="activeGroup" :size="14" class="hide-mobile" />
          <b>{{ activeTitle }}</b>
        </div>
        <div class="header-right">
          <RouterLink to="/changeset" class="dirty-pill hide-mobile" :class="{ zero: !ws.pendingCount }">
            <TriangleAlert v-if="ws.pendingCount" :size="14" />
            <CircleCheck v-else :size="14" />
            {{ ws.pendingCount ? `${ws.pendingCount} 个未提交改动` : '草稿集已清空' }}
          </RouterLink>
          <button class="icon-btn hide-mobile" type="button" title="查看数据投影状态" @click.stop="statusOpen = true">
            <Database :size="18" :style="{ color: projection?.available ? 'var(--success)' : 'var(--warning)' }" />
          </button>
          <span v-if="ws.summary?.demo" class="demo-pill hide-mobile" title="演示模式：数据存于内存，不会写入真实仓库">DEMO</span>
          <button class="icon-btn hide-mobile" type="button" title="刷新概览" @click.stop="refresh">
            <RefreshCw :size="17" :class="{ spinning: ws.loading }" />
          </button>
          <div class="me" @click.stop>
            <button type="button" class="me" style="border: 0; background: transparent; padding: 0" @click="userMenuOpen = !userMenuOpen">
              <span class="avatar">{{ auth.initials }}</span>
              <span class="me-name hide-mobile">{{ auth.user?.username }}</span>
            </button>
            <div v-if="userMenuOpen" class="me-popover">
              <button type="button" @click="router.push('/settings'); userMenuOpen = false">
                <UserCog :size="15" /> 账号与系统设置
              </button>
              <button type="button" @click="router.push('/onboarding'); userMenuOpen = false">
                <ListChecks :size="15" /> 初始化向导
              </button>
              <button type="button" @click="logout">
                <LogOut :size="15" /> 退出登录
              </button>
            </div>
          </div>
        </div>
      </header>

      <div class="tabbar">
        <RouterLink to="/" class="tab" :class="{ on: route.path === '/' }">概览</RouterLink>
        <RouterLink to="/posts" class="tab" :class="{ on: route.path.startsWith('/posts') }">文章管理</RouterLink>
        <RouterLink to="/changeset" class="tab" :class="{ on: route.path.startsWith('/changeset') }">
          草稿集{{ ws.pendingCount ? `（${ws.pendingCount}）` : '' }}
        </RouterLink>
        <RouterLink to="/deploy" class="tab" :class="{ on: route.path.startsWith('/deploy') }">部署记录</RouterLink>
        <span class="spacer" />
        <span v-if="ws.summary?.demo" class="small muted hide-mobile">演示环境</span>
      </div>

      <div v-if="onboardingIncomplete && route.path !== '/onboarding'" class="layout-banner-wrap">
        <div class="alert o" style="margin: 0">
          <ListChecks :size="18" class="ico" />
          <div><b>初始化向导尚未完成</b> — 请确认仓库、框架与系统配置，否则首次索引和部署回调可能不可用。</div>
          <span class="spacer" />
          <RouterLink to="/onboarding" class="btn sm gho">继续向导</RouterLink>
        </div>
      </div>

      <div v-if="showFailureBanner" class="layout-banner-wrap bottom">
        <div class="alert r" style="margin: 0">
          <TriangleAlert :size="18" class="ico" />
          <div>
            <b>commit {{ failedDeployment?.shortSha }} 构建失败</b><span>&nbsp;{{ failedDeployment?.note || '请到部署记录查看详情。' }}</span>
          </div>
          <span class="spacer" />
          <button class="btn sm gho" type="button" @click="goChangeset">查看草稿</button>
          <RouterLink to="/deploy" class="btn sm dan">处理失败部署</RouterLink>
          <button class="icon-btn" type="button" title="暂时关闭" @click="dismissedFailure = true">
            <X :size="16" />
          </button>
        </div>
      </div>

      <main class="content">
        <div class="page-wrap">
          <RouterView v-slot="{ Component }">
            <component :is="Component" :key="route.name === 'post-editor' ? route.fullPath : String(route.name)" />
          </RouterView>
        </div>
      </main>
    </div>

    <BaseModal :open="statusOpen" title="数据投影状态（Makers PostgreSQL）" @close="statusOpen = false">
      <div class="kv-list">
        <div class="kv-row"><span>投影可用</span><b>{{ projection?.available ? '正常' : '不可用' }}</b></div>
        <div class="kv-row"><span>文章数量</span><b>{{ projection?.postCount ?? '—' }}</b></div>
        <div class="kv-row"><span>仓库 head</span><b class="mono">{{ projection?.state?.headCommit?.slice(0, 12) || '—' }}</b></div>
        <div class="kv-row"><span>已索引 commit</span><b class="mono">{{ projection?.state?.indexedCommit?.slice(0, 12) || '—' }}</b></div>
        <div class="kv-row"><span>状态</span><b>{{ projection?.state?.status || '未建立' }}</b></div>
        <div class="kv-row"><span>上次同步</span><b>{{ formatTime(projection?.state?.lastRunAt) }}</b></div>
        <div class="kv-row"><span>数据库存储</span><b>{{ ws.summary?.repo ? '已配置' : '—' }}</b></div>
      </div>
      <div class="alert b" style="margin: 16px 0 0">
        <Database :size="18" class="ico" />
        <div>数据库不可用时，文章列表会自动回落到 GitHub 仓库读取；提交前仍会复核每个文件的 blob SHA。</div>
      </div>
      <template #footer>
        <button class="btn gho" type="button" @click="statusOpen = false">关闭</button>
        <RouterLink to="/deploy" class="btn pri" @click="statusOpen = false">查看部署记录</RouterLink>
      </template>
    </BaseModal>
  </div>
</template>

<style scoped>
.layout-banner-wrap {
  padding: var(--s4) var(--s6) 0;
}

.layout-banner-wrap.bottom {
  padding-top: var(--s3);
}

@media (max-width: 900px) {
  .layout-banner-wrap {
    padding: var(--s3) var(--s4) 0;
  }
}

.spinning {
  animation: spin 0.8s linear infinite;
}
</style>
