<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Cloudy,
  DataAnalysis,
  Document,
  Files,
  Key,
  Link,
  Loading,
  Lock,
  Refresh,
  User,
} from '@element-plus/icons-vue'
import { api } from '@/api/client'
import { useAuthStore } from '@/store/modules/cmsAuth'
import { useUiStore } from '@/store/modules/cmsUi'

const router = useRouter()
const route = useRoute()
const auth = useAuthStore()
const ui = useUiStore()

const status = ref<any>(null)
const loading = ref(true)
const busy = ref(false)
const formError = ref('')
const form = reactive({
  username: '',
  password: '',
  confirmPassword: '',
  setupToken: '',
  remember: true,
})

const mode = ref<'login' | 'setup'>('login')

async function goAfterAuth() {
  try {
    const data = await api('/onboarding/state')
    if (!data?.state?.completed) {
      await router.replace('/onboarding')
      return
    }
  } catch {
    // 无法读取向导状态时进入概览，由布局提示继续。
  }
  const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : '/'
  await router.replace(redirect && redirect !== '/login' ? redirect : '/')
}

function validateSetup() {
  if (!/^[A-Za-z0-9_.-]{3,32}$/.test(form.username.trim())) return '登录名需为 3–32 位字母、数字、点、下划线或连字符'
  if (form.password.length < 12) return '密码至少 12 位'
  if (!/[a-z]/.test(form.password)) return '密码至少包含一个小写字母'
  if (!/[A-Z]/.test(form.password)) return '密码至少包含一个大写字母'
  if (!/\d/.test(form.password)) return '密码至少包含一个数字'
  if (form.password !== form.confirmPassword) return '两次输入的密码不一致'
  if (status.value?.setupTokenRequired && !form.setupToken.trim()) return '请输入服务端配置的 SETUP_TOKEN'
  return ''
}

function reloadPage() {
  window.location.reload()
}

async function submit() {
  if (busy.value) return
  formError.value = ''
  if (mode.value === 'setup') {
    const error = validateSetup()
    if (error) {
      formError.value = error
      return
    }
  } else if (!form.username.trim() || !form.password) {
    formError.value = '请输入登录名和密码'
    return
  }
  busy.value = true
  try {
    if (mode.value === 'setup') {
      await auth.setupOwner(form.username.trim(), form.password, form.setupToken.trim())
      ui.toast('管理员账号已创建')
    } else {
      await auth.login(form.username.trim(), form.password, form.remember)
      ui.toast('登录成功')
    }
    await goAfterAuth()
  } catch (error: any) {
    if (error?.details?.remaining !== undefined) {
      const remaining = error.details.remaining
      formError.value = remaining > 0 ? `${error.message}，还剩 ${remaining} 次尝试机会` : `${error.message}，账号已触发冷却`
    } else if (error?.code === 'LOGIN_THROTTLED') {
      formError.value = `${error.message}（剩余冷却 ${error.details?.retryAfter || 60} 秒）`
    } else {
      formError.value = error?.message || '操作失败，请稍后重试'
    }
  } finally {
    busy.value = false
  }
}

onMounted(async () => {
  try {
    const [setup, site] = await Promise.all([
      api('/setup/status').catch((error) => ({ firstRun: false, dbReady: false, error: error?.message || '无法连接 API', demo: false, setupTokenRequired: false })),
      api('/site').catch(() => null),
    ])
    status.value = setup
    if (site) auth.applySite(site)
    mode.value = setup.firstRun ? 'setup' : 'login'
    // 保护路由的守卫已经检查过会话时不再重复请求 /me，避免首次打开登录页时的重复 401。
    const user = auth.ready ? auth.user : await auth.fetchMe()
    if (user && !setup.firstRun) {
      await goAfterAuth()
      return
    }
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <div class="auth-page">
    <div class="auth-shell">
      <aside class="auth-hero">
        <div class="auth-hero__top">
          <div class="auth-brand">
            <span class="auth-brand__logo"><el-icon><Document /></el-icon></span>
            <span>
              <span class="auth-brand__name">{{ auth.site.name }}</span>
              <span class="auth-brand__sub">Valaxy · GitHub · EdgeOne</span>
            </span>
          </div>
          <el-tag v-if="status?.demo" class="auth-demo" effect="plain" round size="small">DEMO</el-tag>
        </div>

        <div class="auth-hero__copy">
          <h1>写文章，改配置，管图片，<br />一次发布。</h1>
          <p>后台只做内容编排；GitHub 是唯一事实来源，EdgeOne Makers 负责构建，Webhook 回传真实部署结果。</p>
        </div>

        <ul class="auth-points">
          <li><el-icon><Lock /></el-icon><span>HttpOnly Cookie · CSRF · scrypt</span></li>
          <li><el-icon><Files /></el-icon><span>草稿集 · 乐观锁 · 原子多文件提交</span></li>
          <li><el-icon><Cloudy /></el-icon><span>图片直传 COS，不经过云函数</span></li>
        </ul>
      </aside>

      <main class="auth-panel">
        <div v-if="loading" class="auth-loading">
          <el-icon :size="20"><Loading /></el-icon>
          <span>正在检查后台状态…</span>
        </div>

        <template v-else>
          <section v-if="status && !status.dbReady" class="auth-blocked">
            <div class="auth-kicker">
              <el-icon><DataAnalysis /></el-icon>
              初始化未完成
            </div>
            <h2>数据库尚未准备就绪</h2>
            <p class="auth-desc">{{ status.error || '无法连接数据存储。' }}</p>
            <el-alert type="warning" :closable="false" show-icon title="需要做什么" class="auth-hint">
              <p class="auth-hint__text">
                请在 EdgeOne Makers 中申请 PostgreSQL，完成项目绑定后重新部署，并在数据库执行仓库内的
                <span class="cms-mono">db/migrations</span> 迁移脚本。
              </p>
            </el-alert>
            <el-button class="auth-blocked__btn" :icon="Refresh" @click="reloadPage">重新检查</el-button>
          </section>

          <template v-else>
            <div class="auth-kicker">
              <el-icon><Lock /></el-icon>
              {{ mode === 'setup' ? '首次启动' : '单用户后台' }}
            </div>
            <h2>{{ mode === 'setup' ? '创建管理员账号' : '登录后台' }}</h2>
            <p class="auth-desc">
              {{
                mode === 'setup'
                  ? '没有默认账号和默认口令。请现在创建唯一的后台管理员。'
                  : '登录后继续管理你的内容仓库。'
              }}
            </p>

            <el-alert
              v-if="mode === 'setup' && status?.demo"
              type="info"
              :closable="false"
              show-icon
              title="当前是演示模式"
              class="auth-note"
            >
              数据存于服务进程内存，重启即清空；创建账号后使用内存中的示例仓库。
            </el-alert>

            <el-form class="auth-form" :model="form" label-position="top" :disabled="busy" @submit.prevent="submit">
              <el-form-item label="登录名" prop="username">
                <el-input
                  id="login-username"
                  v-model="form.username"
                  :prefix-icon="User"
                  autocomplete="username"
                  placeholder="3–32 位字母、数字或 . _ -"
                  :disabled="busy"
                />
              </el-form-item>

              <el-form-item label="密码" prop="password">
                <el-input
                  id="login-password"
                  v-model="form.password"
                  type="password"
                  show-password
                  :prefix-icon="Lock"
                  :autocomplete="mode === 'setup' ? 'new-password' : 'current-password'"
                  :placeholder="mode === 'setup' ? '至少 12 位，含大小写与数字' : '请输入密码'"
                  :disabled="busy"
                />
              </el-form-item>

              <template v-if="mode === 'setup'">
                <el-form-item label="确认密码" prop="confirmPassword">
                  <el-input
                    id="login-confirm"
                    v-model="form.confirmPassword"
                    type="password"
                    show-password
                    :prefix-icon="Lock"
                    autocomplete="new-password"
                    placeholder="再次输入密码"
                    :disabled="busy"
                  />
                </el-form-item>

                <el-form-item v-if="status?.setupTokenRequired" label="初始化口令" prop="setupToken" required>
                  <el-input
                    id="login-token"
                    v-model="form.setupToken"
                    type="password"
                    show-password
                    :prefix-icon="Key"
                    autocomplete="off"
                    placeholder="服务端环境变量 SETUP_TOKEN"
                    :disabled="busy"
                  />
                  <div class="auth-tip">该值只在服务端环境变量中配置，不会出现在前端产物。</div>
                </el-form-item>
              </template>

              <el-form-item v-if="mode === 'login'" class="auth-remember">
                <el-checkbox v-model="form.remember" :disabled="busy">记住登录状态（HttpOnly Cookie，30 天）</el-checkbox>
              </el-form-item>

              <el-alert v-if="formError" type="error" :closable="false" show-icon :title="formError" class="auth-error" />

              <el-button
                class="auth-submit"
                type="primary"
                native-type="submit"
                size="large"
                :loading="busy"
                :disabled="busy"
              >
                {{ busy ? '请稍候…' : mode === 'setup' ? '创建管理员并进入' : '登录' }}
              </el-button>
            </el-form>

            <el-divider class="auth-divider" />
            <div class="auth-foot">
              <span>口令以 scrypt 哈希存储</span>
              <span>·</span>
              <span>Cookie 仅用于本后台</span>
            </div>
            <el-link
              class="auth-repo"
              href="https://github.com"
              target="_blank"
              rel="noreferrer"
              :underline="false"
            >
              <el-icon class="auth-repo__icon"><Link /></el-icon>
              管理的是 GitHub 内容仓库，不是博客前台
            </el-link>
          </template>
        </template>
      </main>
    </div>
  </div>
</template>

<style scoped>
.auth-page {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 32px 20px;
  box-sizing: border-box;
  background:
    radial-gradient(circle at 15% 20%, color-mix(in srgb, var(--el-color-primary) 16%, transparent), transparent 36%),
    radial-gradient(circle at 85% 85%, color-mix(in srgb, var(--el-color-primary) 12%, transparent), transparent 38%),
    var(--el-fill-color-lighter);
}

.auth-shell {
  width: min(1060px, 100%);
  min-height: 600px;
  display: grid;
  grid-template-columns: 1.08fr 0.92fr;
  background: var(--el-bg-color);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 18px;
  overflow: hidden;
  box-shadow: 0 24px 70px rgba(24, 36, 84, 0.16);
}

.auth-hero {
  position: relative;
  padding: 34px 36px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: #fff;
  background: linear-gradient(
    150deg,
    var(--el-color-primary) 0%,
    color-mix(in srgb, var(--el-color-primary) 70%, #fff) 55%,
    color-mix(in srgb, var(--el-color-primary) 42%, #fff) 100%
  );
}

.auth-hero::before {
  content: '';
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(rgba(255, 255, 255, 0.075) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255, 255, 255, 0.075) 1px, transparent 1px);
  background-size: 42px 42px;
  mask-image: linear-gradient(to bottom, transparent, black 30%, black 75%, transparent);
  pointer-events: none;
}

.auth-hero > * {
  position: relative;
  z-index: 1;
}

.auth-hero__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.auth-brand {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.auth-brand__logo {
  width: 40px;
  height: 40px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: rgba(255, 255, 255, 0.16);
  font-size: 22px;
}

.auth-brand__name {
  display: block;
  font-size: 15px;
  line-height: 1.4;
  font-weight: 600;
}

.auth-brand__sub {
  display: block;
  margin-top: 2px;
  font-size: 11px;
  opacity: 0.76;
}

.auth-demo {
  flex-shrink: 0;
  --el-tag-bg-color: rgba(255, 255, 255, 0.13);
  --el-tag-border-color: rgba(255, 255, 255, 0.35);
  --el-tag-text-color: #ffffff;
  font-weight: 700;
  letter-spacing: 0.6px;
}

.auth-hero__copy {
  margin-top: 64px;
}

.auth-hero__copy h1 {
  margin: 0;
  color: #fff;
  font-size: 30px;
  line-height: 1.4;
  font-weight: 600;
  letter-spacing: -0.3px;
}

.auth-hero__copy p {
  max-width: 390px;
  margin: 14px 0 0;
  font-size: 13px;
  line-height: 1.85;
  opacity: 0.82;
}

.auth-points {
  list-style: none;
  margin: auto 0 0;
  padding: 36px 0 0;
  display: flex;
  flex-direction: column;
  gap: 11px;
  font-size: 12px;
}

.auth-points li {
  display: flex;
  align-items: center;
  gap: 8px;
  opacity: 0.9;
}

.auth-panel {
  padding: 48px 48px 34px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
  background: var(--el-bg-color);
}

.auth-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 40px 0;
  font-size: 13px;
  color: var(--el-text-color-secondary);
}

.auth-loading .el-icon {
  animation: auth-spin 0.9s linear infinite;
}

.auth-kicker {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.4px;
  color: var(--el-color-primary);
}

.auth-panel h2 {
  margin: 0;
  font-size: 24px;
  line-height: 1.4;
  font-weight: 600;
  letter-spacing: -0.3px;
  color: var(--el-text-color-primary);
}

.auth-desc {
  margin: 8px 0 0;
  font-size: 13px;
  line-height: 1.7;
  color: var(--el-text-color-secondary);
}

.auth-note {
  margin-top: 16px;
}

.auth-note :deep(.el-alert__description) {
  font-size: 12px;
  line-height: 1.6;
}

.auth-form {
  margin-top: 20px;
}

.auth-form :deep(.el-form-item) {
  margin-bottom: 16px;
}

.auth-form :deep(.el-form-item__label) {
  margin-bottom: 2px;
  font-size: 12px;
  font-weight: 500;
  color: var(--el-text-color-regular);
}

.auth-tip {
  width: 100%;
  margin-top: 4px;
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--el-text-color-secondary);
}

.auth-remember {
  margin-bottom: 12px !important;
}

.auth-remember :deep(.el-checkbox) {
  height: auto;
  align-items: flex-start;
  white-space: normal;
}

.auth-remember :deep(.el-checkbox__input) {
  margin-top: 2px;
}

.auth-remember :deep(.el-checkbox__label) {
  font-size: 12px;
  line-height: 1.6;
  white-space: normal;
  color: var(--el-text-color-regular);
}

.auth-error {
  margin-bottom: 14px;
}

.auth-error :deep(.el-alert__title) {
  font-size: 12px;
  line-height: 1.55;
}

.auth-submit {
  width: 100%;
}

.auth-hint {
  margin: 16px 0;
}

.auth-hint__text {
  margin: 0;
  font-size: 12px;
  line-height: 1.7;
}

.auth-blocked {
  max-width: 380px;
}

.auth-blocked__btn {
  width: 100%;
  margin-top: 16px;
}

.auth-divider {
  margin: 20px 0 12px;
}

.auth-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 7px;
  font-size: 11px;
  color: var(--el-text-color-secondary);
}

.auth-repo {
  align-self: center;
  margin-top: 14px;
  font-size: 11px;
  --el-link-text-color: var(--el-text-color-secondary);
  --el-link-hover-text-color: var(--el-color-primary);
}

.auth-repo__icon {
  margin-right: 4px;
}

@keyframes auth-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 860px) {
  .auth-shell {
    grid-template-columns: minmax(0, 1fr);
  }

  .auth-hero {
    min-height: 230px;
    padding: 24px;
  }

  .auth-hero__copy {
    margin-top: 26px;
  }

  .auth-hero__copy h1 {
    font-size: 23px;
  }

  .auth-points {
    display: none;
  }

  .auth-panel {
    padding: 30px 24px;
  }
}
</style>
