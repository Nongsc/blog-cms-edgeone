import { createRouter, createWebHashHistory } from 'vue-router'
import { useAuthStore } from '@/stores/auth'

const routes = [
  {
    path: '/login',
    name: 'login',
    component: () => import('@/views/LoginView.vue'),
    meta: { public: true, title: '登录' },
  },
  {
    path: '/',
    component: () => import('@/layouts/AppLayout.vue'),
    children: [
      {
        path: '',
        name: 'dashboard',
        component: () => import('@/views/DashboardView.vue'),
        meta: { title: '概览', group: '总览' },
      },
      {
        path: 'posts',
        name: 'posts',
        component: () => import('@/views/PostsView.vue'),
        meta: { title: '文章管理', group: '内容' },
      },
      {
        path: 'posts/edit',
        name: 'post-editor',
        component: () => import('@/views/PostEditorView.vue'),
        meta: { title: '编辑文章', group: '内容' },
      },
      {
        path: 'taxonomy',
        name: 'taxonomy',
        component: () => import('@/views/TaxonomyView.vue'),
        meta: { title: '分类与标签', group: '内容' },
      },
      {
        path: 'config',
        name: 'config',
        component: () => import('@/views/ConfigView.vue'),
        meta: { title: '站点配置', group: '配置' },
      },
      {
        path: 'schema',
        name: 'schema',
        component: () => import('@/views/SchemaView.vue'),
        meta: { title: '字段契约', group: '配置' },
      },
      {
        path: 'changeset',
        name: 'changeset',
        component: () => import('@/views/ChangesetView.vue'),
        meta: { title: '草稿集', group: '发布' },
      },
      {
        path: 'deploy',
        name: 'deploy',
        component: () => import('@/views/DeployView.vue'),
        meta: { title: '部署记录', group: '发布' },
      },
      {
        path: 'media',
        name: 'media',
        component: () => import('@/views/MediaView.vue'),
        meta: { title: '图片库', group: '资源' },
      },
      {
        path: 'lint',
        name: 'lint',
        component: () => import('@/views/LintView.vue'),
        meta: { title: '质检报告', group: '资源' },
      },
      {
        path: 'settings',
        name: 'settings',
        component: () => import('@/views/SettingsView.vue'),
        meta: { title: '系统设置', group: '系统' },
      },
      {
        path: 'onboarding',
        name: 'onboarding',
        component: () => import('@/views/OnboardingView.vue'),
        meta: { title: '初始化向导', group: '系统' },
      },
    ],
  },
  { path: '/:pathMatch(.*)*', redirect: '/' },
]

const router = createRouter({
  history: createWebHashHistory(),
  routes,
  scrollBehavior(_to, _from, savedPosition) {
    if (savedPosition) return savedPosition
    return { top: 0 }
  },
})

router.beforeEach(async (to) => {
  if (to.meta.public) return true
  const auth = useAuthStore()
  if (!auth.ready) await auth.fetchMe()
  if (!auth.user) {
    return { name: 'login', query: { redirect: to.fullPath } }
  }
  return true
})

export default router
