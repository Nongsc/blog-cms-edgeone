<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { FileText, ShieldCheck, Cloud, Database, Eye, EyeOff, LoaderCircle, LockKeyhole, Github } from 'lucide-vue-next'
import { api } from '@/api/client'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'

const router = useRouter()
const route = useRoute()
const auth = useAuthStore()
const ui = useUiStore()

const status = ref<any>(null)
const loading = ref(true)
const busy = ref(false)
const formError = ref('')
const showPassword = ref(false)
const showConfirm = ref(false)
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
  <div class="login-page">
    <div class="login-shell">
      <div class="login-art">
        <div class="art-top">
          <div class="art-brand">
            <div class="art-logo"><FileText :size="23" /></div>
            <div>
              <div class="art-name">{{ auth.site.name }}</div>
              <div class="art-sub">Valaxy · GitHub · EdgeOne</div>
            </div>
          </div>
          <span v-if="status?.demo" class="art-demo">DEMO</span>
        </div>
        <div class="art-copy">
          <h2>写文章，改配置，管图片，<br />一次发布。</h2>
          <p>后台只做内容编排；GitHub 是唯一事实来源，EdgeOne Makers 负责构建，Webhook 回传真实部署结果。</p>
        </div>
        <div class="art-points">
          <div class="art-point"><ShieldCheck :size="16" /><span>HttpOnly Cookie · CSRF · scrypt</span></div>
          <div class="art-point"><Database :size="16" /><span>草稿集 · 乐观锁 · 原子多文件提交</span></div>
          <div class="art-point"><Cloud :size="16" /><span>图片直传 COS，不经过云函数</span></div>
        </div>
        <div class="art-grid" />
      </div>

      <div class="login-box">
        <div v-if="loading" class="loading-block">
          <LoaderCircle :size="18" class="spin" /> 正在检查后台状态…
        </div>

        <template v-else>
          <div v-if="status && !status.dbReady" class="setup-blocked">
            <div class="login-kicker"><Database :size="14" /> 初始化未完成</div>
            <h2>数据库尚未准备就绪</h2>
            <p class="login-desc">{{ status.error || '无法连接数据存储。' }}</p>
            <div class="login-hint">
              <b>需要做什么</b>
              <p>请在 EdgeOne Makers 中申请 PostgreSQL，完成项目绑定后重新部署，并在数据库执行仓库内的 <span class="mono">db/migrations</span> 迁移脚本。</p>
            </div>
            <button class="btn gho" type="button" style="width: 100%; justify-content: center" @click="reloadPage">重新检查</button>
          </div>

          <template v-else>
            <div class="login-kicker">
              <LockKeyhole :size="14" />
              {{ mode === 'setup' ? '首次启动' : '单用户后台' }}
            </div>
            <h2>{{ mode === 'setup' ? '创建管理员账号' : '登录后台' }}</h2>
            <p class="login-desc">
              {{ mode === 'setup'
                ? '没有默认账号和默认口令。请现在创建唯一的后台管理员。'
                : '登录后继续管理你的内容仓库。' }}
            </p>

            <div v-if="mode === 'setup' && status?.demo" class="demo-note">
              <b>当前是演示模式</b>
              <span>数据存于服务进程内存，重启即清空；创建账号后使用内存中的示例仓库。</span>
            </div>

            <form class="login-form" @submit.prevent="submit">
              <div class="field">
                <label for="login-username">登录名</label>
                <input
                  id="login-username"
                  v-model="form.username"
                  class="inp"
                  autocomplete="username"
                  placeholder="3–32 位字母、数字或 . _ -"
                  :disabled="busy"
                />
              </div>
              <div class="field">
                <label for="login-password">密码</label>
                <div class="password-wrap">
                  <input
                    id="login-password"
                    v-model="form.password"
                    class="inp"
                    :type="showPassword ? 'text' : 'password'"
                    :autocomplete="mode === 'setup' ? 'new-password' : 'current-password'"
                    :placeholder="mode === 'setup' ? '至少 12 位，含大小写与数字' : '请输入密码'"
                    :disabled="busy"
                  />
                  <button class="icon-btn pw-toggle" type="button" tabindex="-1" @click="showPassword = !showPassword">
                    <EyeOff v-if="showPassword" :size="16" /><Eye v-else :size="16" />
                  </button>
                </div>
              </div>

              <div v-if="mode === 'setup'" class="field">
                <label for="login-confirm">确认密码</label>
                <div class="password-wrap">
                  <input
                    id="login-confirm"
                    v-model="form.confirmPassword"
                    class="inp"
                    :type="showConfirm ? 'text' : 'password'"
                    autocomplete="new-password"
                    placeholder="再次输入密码"
                    :disabled="busy"
                  />
                  <button class="icon-btn pw-toggle" type="button" tabindex="-1" @click="showConfirm = !showConfirm">
                    <EyeOff v-if="showConfirm" :size="16" /><Eye v-else :size="16" />
                  </button>
                </div>
              </div>

              <div v-if="mode === 'setup' && status?.setupTokenRequired" class="field">
                <label for="login-token">初始化口令 <span class="req">*</span></label>
                <input
                  id="login-token"
                  v-model="form.setupToken"
                  class="inp mono"
                  type="password"
                  autocomplete="off"
                  placeholder="服务端环境变量 SETUP_TOKEN"
                  :disabled="busy"
                />
                <div class="tip">该值只在服务端环境变量中配置，不会出现在前端产物。</div>
              </div>

              <label v-if="mode === 'login'" class="remember-row">
                <input v-model="form.remember" type="checkbox" />
                记住登录状态（HttpOnly Cookie，30 天）
              </label>

              <div v-if="formError" class="form-error">{{ formError }}</div>

              <button class="btn pri login-submit" type="submit" :disabled="busy">
                <LoaderCircle v-if="busy" :size="16" class="spin" />
                {{ busy ? '请稍候…' : mode === 'setup' ? '创建管理员并进入' : '登录' }}
              </button>
            </form>

            <div class="login-foot">
              <span>口令以 scrypt 哈希存储</span>
              <span>·</span>
              <span>Cookie 仅用于本后台</span>
            </div>
            <a class="repo-link" href="https://github.com" target="_blank" rel="noreferrer">
              <Github :size="13" /> 管理的是 GitHub 内容仓库，不是博客前台
            </a>
          </template>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.login-page {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 32px 20px;
  background:
    radial-gradient(circle at 15% 20%, rgba(65, 95, 255, 0.18), transparent 34%),
    radial-gradient(circle at 85% 85%, rgba(123, 140, 255, 0.18), transparent 36%),
    #dfe3ea;
}

.login-shell {
  width: min(1040px, 100%);
  min-height: 600px;
  display: grid;
  grid-template-columns: 1.08fr 0.92fr;
  background: #fff;
  border-radius: 18px;
  overflow: hidden;
  box-shadow: 0 30px 80px rgba(24, 36, 84, 0.18);
}

.login-art {
  position: relative;
  padding: 34px 36px;
  background: linear-gradient(150deg, #3248e5 0%, #5167ff 46%, #8c9bff 100%);
  color: #fff;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.art-grid {
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(rgba(255, 255, 255, 0.075) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255, 255, 255, 0.075) 1px, transparent 1px);
  background-size: 42px 42px;
  mask-image: linear-gradient(to bottom, transparent, black 30%, black 75%, transparent);
  pointer-events: none;
}

.art-top,
.art-copy,
.art-points {
  position: relative;
  z-index: 1;
}

.art-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.art-brand {
  display: flex;
  align-items: center;
  gap: 12px;
}

.art-logo {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.16);
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(255, 255, 255, 0.2);
}

.art-name {
  font-size: 15px;
  font-weight: 600;
}

.art-sub {
  font-size: 11px;
  opacity: 0.76;
  margin-top: 2px;
}

.art-demo {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.6px;
  padding: 4px 9px;
  border-radius: 20px;
  border: 1px solid rgba(255, 255, 255, 0.35);
  background: rgba(255, 255, 255, 0.13);
}

.art-copy {
  margin-top: 64px;
}

.art-copy h2 {
  color: #fff;
  font-size: 30px;
  line-height: 1.4;
  font-weight: 600;
  letter-spacing: -0.3px;
}

.art-copy p {
  max-width: 390px;
  margin-top: 14px;
  font-size: 13px;
  line-height: 1.85;
  opacity: 0.82;
}

.art-points {
  margin-top: auto;
  padding-top: 36px;
  display: flex;
  flex-direction: column;
  gap: 11px;
  font-size: 12px;
}

.art-point {
  display: flex;
  align-items: center;
  gap: 8px;
  opacity: 0.9;
}

.login-box {
  padding: 48px 48px 34px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  background: #fff;
}

.login-kicker {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--theme);
  font-weight: 600;
  letter-spacing: 0.4px;
  margin-bottom: 10px;
}

.login-box h2 {
  font-size: 24px;
  font-weight: 650;
  letter-spacing: -0.3px;
}

.login-desc {
  font-size: 13px;
  color: var(--text3);
  margin-top: 8px;
  line-height: 1.7;
}

.demo-note {
  margin-top: 16px;
  padding: 10px 12px;
  border-radius: 9px;
  background: var(--theme-light);
  border: 1px solid #d9deff;
  font-size: 11.5px;
  color: #3145b8;
  display: flex;
  flex-direction: column;
  gap: 2px;
  line-height: 1.6;
}

.login-form {
  margin-top: 24px;
}

.password-wrap {
  position: relative;
}

.password-wrap .inp {
  padding-right: 40px;
}

.pw-toggle {
  position: absolute;
  right: 4px;
  top: 50%;
  transform: translateY(-50%);
  width: 28px;
  height: 28px;
}

.remember-row {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  color: var(--text2);
  margin: 2px 0 16px;
  cursor: pointer;
}

.form-error {
  padding: 9px 12px;
  border-radius: 8px;
  background: var(--error-bg);
  color: #cb272d;
  font-size: 12px;
  line-height: 1.55;
  margin-bottom: 14px;
}

.login-submit {
  width: 100%;
  padding: 11px 0;
  font-size: 13.5px;
}

.login-foot {
  margin-top: 22px;
  display: flex;
  gap: 7px;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  color: var(--text3);
  flex-wrap: wrap;
}

.repo-link {
  margin-top: 15px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  font-size: 11px;
  color: var(--text3);
}

.repo-link:hover {
  color: var(--theme);
}

.setup-blocked {
  max-width: 380px;
}

.login-hint {
  background: var(--bg);
  border-radius: 9px;
  padding: 13px 14px;
  margin: 18px 0;
  font-size: 12px;
  line-height: 1.75;
  color: var(--text2);
}

.login-hint b {
  color: var(--text);
}

.spin {
  animation: spin 0.8s linear infinite;
}

@media (max-width: 860px) {
  .login-shell {
    grid-template-columns: 1fr;
  }

  .login-art {
    min-height: 230px;
    padding: 24px;
  }

  .art-copy {
    margin-top: 26px;
  }

  .art-copy h2 {
    font-size: 23px;
  }

  .art-points {
    display: none;
  }

  .login-box {
    padding: 30px 24px;
  }
}
</style>
