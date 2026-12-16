<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { RouterLink } from 'vue-router'
import {
  Cloud,
  UserCog,
  Palette,
  GitBranch,
  Save,
  LoaderCircle,
  ShieldCheck,
  TriangleAlert,
  CircleCheck,
  Info,
  UploadCloud,
  Eye,
  EyeOff,
  Image as ImageIcon,
  ExternalLink,
  Zap,
  KeyRound,
  Database,
  Webhook,
} from 'lucide-vue-next'
import { api } from '@/api/client'
import { useUiStore } from '@/stores/ui'
import { useAuthStore } from '@/stores/auth'
import { useWorkspaceStore } from '@/stores/workspace'
import MediaPickerDialog from '@/components/MediaPickerDialog.vue'

const ui = useUiStore()
const auth = useAuthStore()
const ws = useWorkspaceStore()

const loading = ref(true)
const loadError = ref('')

// ---------- 对象存储 ----------
const storageView = ref<any>({ hasSecretKey: false, secretIdHint: '', bucket: '', region: 'ap-guangzhou', customDomain: '', prefix: 'blog/', acl: 'public-read', maxSizeMb: 10, allowedTypes: [], configured: false, demo: false })
const storageForm = reactive({
  secretId: '',
  secretKey: '',
  bucket: '',
  region: 'ap-guangzhou',
  customDomain: '',
  prefix: 'blog/',
  acl: 'public-read',
  maxSizeMb: 10,
  allowedTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as string[],
})
const storageSnapshot = ref('')
const storageBusy = ref(false)
const storageTesting = ref(false)
const storageMessage = ref('')
const storageError = ref('')
const testResult = ref<any>(null)
const showSecretKey = ref(false)

// ---------- 管理员 ----------
const accountForm = reactive({
  username: '',
  currentPassword: '',
  newPassword: '',
  confirmPassword: '',
})
const accountBusy = ref(false)
const accountMessage = ref('')
const accountError = ref('')
const showCurrentPassword = ref(false)
const showNewPassword = ref(false)

// ---------- 后台站点 ----------
const siteForm = reactive({
  name: '博客内容管理后台',
  themeColor: '#415fff',
  logo: '',
  favicon: '/favicon.svg',
})
const siteSnapshot = ref('')
const siteBusy = ref(false)
const siteMessage = ref('')
const siteError = ref('')
const pickerOpen = ref(false)
const pickerPurpose = ref<'logo' | 'favicon'>('logo')

// ---------- 仓库绑定 ----------
const repoView = ref<any>({ platform: 'github', repo: '', branch: 'main', framework: 'valaxy', hasToken: false, fromEnv: false, deployHook: { configured: false, name: '' }, demo: false })
const repoForm = reactive({
  platform: 'github',
  repo: '',
  branch: 'main',
  framework: 'valaxy',
  token: '',
  deployHookUrl: '',
  clearHook: false,
})
const repoSaved = reactive({ repo: '', branch: '', framework: '' })
const repoSnapshot = ref('')
const repoBusy = ref(false)
const repoTriggerBusy = ref(false)
const repoMessage = ref('')
const repoError = ref('')
const showToken = ref(false)

const storageDirty = computed(() => Boolean(storageSnapshot.value) && storageSnapshot.value !== JSON.stringify(storageForm))
const siteDirty = computed(() => Boolean(siteSnapshot.value) && siteSnapshot.value !== JSON.stringify(siteForm))
const repoDirty = computed(() => Boolean(repoSnapshot.value) && repoSnapshot.value !== JSON.stringify(repoForm))
const anyDirty = computed(() => storageDirty.value || siteDirty.value || repoDirty.value)
const storageCanTest = computed(() => !storageDirty.value && !storageTesting.value && (storageView.value.hasSecretKey || storageView.value.demo))
const serviceOptions = [
  { value: 'image/png', label: 'PNG' },
  { value: 'image/jpeg', label: 'JPEG' },
  { value: 'image/webp', label: 'WebP' },
  { value: 'image/gif', label: 'GIF' },
]

function snapshot(form: Record<string, any>) {
  return JSON.stringify(form)
}

function captureStorage() {
  storageSnapshot.value = snapshot(storageForm)
}
function captureSite() {
  siteSnapshot.value = snapshot(siteForm)
}
function captureRepo() {
  repoSnapshot.value = snapshot(repoForm)
}

async function loadStorage() {
  const data = await api<any>('/settings/storage')
  storageView.value = data
  Object.assign(storageForm, {
    secretId: '',
    secretKey: '',
    bucket: data.bucket || '',
    region: data.region || 'ap-guangzhou',
    customDomain: data.customDomain || '',
    prefix: data.prefix || 'blog/',
    acl: data.acl || 'public-read',
    maxSizeMb: data.maxSizeMb || 10,
    allowedTypes: data.allowedTypes?.length ? [...data.allowedTypes] : ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
  })
  captureStorage()
}

async function loadSite() {
  const data = await api<any>('/settings/site')
  Object.assign(siteForm, { name: data.name || '博客内容管理后台', themeColor: data.themeColor || '#415fff', logo: data.logo || '', favicon: data.favicon || '/favicon.svg' })
  captureSite()
}

async function loadRepository() {
  const data = await api<any>('/settings/repository')
  repoView.value = data
  Object.assign(repoForm, {
    platform: data.platform || 'github',
    repo: data.repo || '',
    branch: data.branch || 'main',
    framework: data.framework || 'valaxy',
    token: '',
    deployHookUrl: '',
    clearHook: false,
  })
  Object.assign(repoSaved, { repo: data.repo || '', branch: data.branch || 'main', framework: data.framework || 'valaxy' })
  captureRepo()
}

async function loadAll() {
  loading.value = true
  loadError.value = ''
  try {
    await Promise.all([loadStorage(), loadSite(), loadRepository()])
    accountForm.username = auth.user?.username || ''
    accountMessage.value = ''
  } catch (err) {
    loadError.value = ui.errorMessage(err, '系统设置加载失败')
  } finally {
    loading.value = false
  }
}

async function saveStorage() {
  if (storageBusy.value) return
  storageError.value = ''
  storageMessage.value = ''
  if (!storageForm.allowedTypes.length) {
    storageError.value = '至少允许一种图片类型'
    return
  }
  if (!Number.isFinite(Number(storageForm.maxSizeMb)) || Number(storageForm.maxSizeMb) < 1 || Number(storageForm.maxSizeMb) > 50) {
    storageError.value = '单文件大小上限需在 1–50 MB 之间'
    return
  }
  storageBusy.value = true
  try {
    await api('/settings/storage', {
      method: 'PUT',
      body: {
        secretId: storageForm.secretId,
        ...(storageForm.secretKey ? { secretKey: storageForm.secretKey } : {}),
        bucket: storageForm.bucket,
        region: storageForm.region,
        customDomain: storageForm.customDomain,
        prefix: storageForm.prefix,
        acl: storageForm.acl,
        maxSizeMb: Number(storageForm.maxSizeMb),
        allowedTypes: storageForm.allowedTypes,
      },
    })
    await loadStorage()
    testResult.value = null
    storageMessage.value = '对象存储配置已保存（SecretKey 仅更新密文）。'
    ui.toast('对象存储配置已保存')
  } catch (err) {
    storageError.value = ui.errorMessage(err, '保存失败')
    ui.notifyError(err, '保存失败')
  } finally {
    storageBusy.value = false
  }
}

async function runStorageTest() {
  if (storageTesting.value) return
  if (storageDirty.value) {
    ui.toast('请先保存配置，再运行三步连通性测试', 'warn')
    return
  }
  storageTesting.value = true
  storageError.value = ''
  testResult.value = null
  try {
    const result = await api<any>('/settings/storage/test', { method: 'POST' })
    testResult.value = result
    if (result.demo) {
      ui.toast('演示模式跳过真实 COS 请求，三步测试返回模拟结果', 'info')
    } else if (result.ok === false) {
      ui.toast('连通性测试未通过，请查看步骤详情', 'warn', 4200)
    } else {
      ui.toast('COS 三步连通性测试通过')
    }
  } catch (err) {
    storageError.value = ui.errorMessage(err, '测试失败')
    ui.notifyError(err, '测试失败')
  } finally {
    storageTesting.value = false
  }
}

function validatePasswordClient(password: string) {
  if (password.length < 12) return '新密码至少 12 位'
  if (!/[a-z]/.test(password)) return '新密码至少包含一个小写字母'
  if (!/[A-Z]/.test(password)) return '新密码至少包含一个大写字母'
  if (!/\d/.test(password)) return '新密码至少包含一个数字'
  return ''
}

async function saveAccount() {
  if (accountBusy.value) return
  accountMessage.value = ''
  accountError.value = ''
  const username = accountForm.username.trim()
  if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) {
    accountError.value = '登录名需为 3–32 位字母、数字、点、下划线或连字符'
    return
  }
  const passwordChanged = Boolean(accountForm.newPassword)
  const usernameChanged = username !== (auth.user?.username || '')
  if (!passwordChanged && !usernameChanged) {
    ui.toast('没有需要更新的账号信息', 'info')
    return
  }
  if (!accountForm.currentPassword) {
    accountError.value = '修改账号信息前请输入原密码'
    return
  }
  if (passwordChanged) {
    const passwordError = validatePasswordClient(accountForm.newPassword)
    if (passwordError) {
      accountError.value = passwordError
      return
    }
    if (accountForm.newPassword !== accountForm.confirmPassword) {
      accountError.value = '两次输入的新密码不一致'
      return
    }
  }
  accountBusy.value = true
  try {
    const result = await api<any>('/settings/account', {
      method: 'PUT',
      body: {
        username,
        currentPassword: accountForm.currentPassword,
        ...(passwordChanged ? { newPassword: accountForm.newPassword } : {}),
      },
    })
    await auth.fetchMe(true)
    accountForm.username = result.user.username
    accountForm.currentPassword = ''
    accountForm.newPassword = ''
    accountForm.confirmPassword = ''
    accountMessage.value = result.passwordChanged
      ? '账号信息已更新。密码已变更，旧登录态已在服务端失效；当前浏览器已签发新会话。'
      : '登录名已更新。'
    ui.toast('账号信息已保存')
  } catch (err) {
    accountError.value = ui.errorMessage(err, '保存失败')
    ui.notifyError(err, '保存失败')
  } finally {
    accountBusy.value = false
  }
}

async function saveSite() {
  if (siteBusy.value) return
  siteError.value = ''
  siteMessage.value = ''
  if (!siteForm.name.trim()) {
    siteError.value = '后台名称不能为空'
    return
  }
  if (!/^#[0-9a-fA-F]{6}$/.test(siteForm.themeColor)) {
    siteError.value = '主题色需为 #RRGGBB'
    return
  }
  siteBusy.value = true
  try {
    await api('/settings/site', { method: 'PUT', body: { ...siteForm, name: siteForm.name.trim() } })
    await auth.fetchMe(true)
    await loadSite()
    siteMessage.value = '后台站点信息已保存并应用。'
    ui.toast('后台站点信息已保存')
  } catch (err) {
    siteError.value = ui.errorMessage(err, '保存失败')
    ui.notifyError(err, '保存失败')
  } finally {
    siteBusy.value = false
  }
}

function openMediaPicker(purpose: 'logo' | 'favicon') {
  pickerPurpose.value = purpose
  pickerOpen.value = true
}

function onMediaSelected(media: any) {
  if (pickerPurpose.value === 'logo') siteForm.logo = media.publicUrl
  else siteForm.favicon = media.publicUrl
  pickerOpen.value = false
  ui.toast(pickerPurpose.value === 'logo' ? '已选择 Logo' : '已选择 Favicon')
}

async function saveRepo() {
  if (repoBusy.value) return
  repoError.value = ''
  repoMessage.value = ''
  if (!repoForm.repo.trim()) {
    repoError.value = '请输入仓库地址'
    return
  }
  const changingTarget = repoForm.repo.trim() !== repoSaved.repo || repoForm.branch.trim() !== repoSaved.branch
  if (changingTarget) {
    const ok = await ui.confirm({
      title: '更换仓库 / 分支',
      message: `当前绑定：${repoSaved.repo || '未绑定'} @ ${repoSaved.branch}。\n即将切换到：${repoForm.repo.trim()} @ ${repoForm.branch.trim()}。\n\n更换仓库或分支需要二次确认，并会重建内容投影（读取该仓库的 Markdown 建立索引）。Token 会先经 GitHub 校验可写权限。`,
      confirmText: '确认更换并重建投影',
      danger: true,
    })
    if (!ok) return
  }
  repoBusy.value = true
  const payload: Record<string, any> = {
    repo: repoForm.repo.trim(),
    branch: repoForm.branch.trim() || 'main',
    framework: repoForm.framework,
    ...(changingTarget ? { confirmChange: true } : {}),
    ...(repoForm.token.trim() ? { token: repoForm.token.trim() } : {}),
    ...(repoForm.clearHook ? { deployHookUrl: null } : repoForm.deployHookUrl.trim() ? { deployHookUrl: repoForm.deployHookUrl.trim() } : {}),
  }
  try {
    const result = await api<any>('/settings/repository', { method: 'PUT', body: payload })
    await loadRepository()
    await ws.refresh()
    repoMessage.value = result.changedRepo && result.rebuild
      ? `仓库绑定已保存，投影重建完成：读取 ${result.rebuild.readFiles} 个文件，写入 ${result.rebuild.writtenRows} 行。`
      : '仓库绑定已保存。'
    if (result.warning) repoError.value = result.warning
    else ui.toast('仓库绑定已保存')
  } catch (err: any) {
    if (err?.code === 'REPO_CHANGE_REQUIRES_CONFIRM') {
      repoBusy.value = false
      const ok = await ui.confirm({
        title: '更换仓库 / 分支',
        message: `${err.message}\n\n${JSON.stringify(err.details?.current || {})} → ${JSON.stringify(err.details?.next || {})}`,
        confirmText: '确认更换并重建投影',
        danger: true,
      })
      return ok ? saveRepoWithConfirm() : undefined
    }
    repoError.value = ui.errorMessage(err, '保存失败')
    ui.notifyError(err, '保存失败')
  } finally {
    repoBusy.value = false
  }
}

async function saveRepoWithConfirm() {
  repoBusy.value = true
  repoError.value = ''
  repoMessage.value = ''
  const payload: Record<string, any> = {
    repo: repoForm.repo.trim(),
    branch: repoForm.branch.trim() || 'main',
    framework: repoForm.framework,
    confirmChange: true,
    ...(repoForm.token.trim() ? { token: repoForm.token.trim() } : {}),
    ...(repoForm.clearHook ? { deployHookUrl: null } : repoForm.deployHookUrl.trim() ? { deployHookUrl: repoForm.deployHookUrl.trim() } : {}),
  }
  try {
    const result = await api<any>('/settings/repository', { method: 'PUT', body: payload })
    await loadRepository()
    await ws.refresh()
    repoMessage.value = result.changedRepo && result.rebuild
      ? `仓库绑定已保存，投影重建完成：读取 ${result.rebuild.readFiles} 个文件，写入 ${result.rebuild.writtenRows} 行。`
      : '仓库绑定已保存。'
    if (result.warning) repoError.value = result.warning
    else ui.toast('仓库绑定已保存')
  } catch (err) {
    repoError.value = ui.errorMessage(err, '保存失败')
    ui.notifyError(err, '保存失败')
  } finally {
    repoBusy.value = false
  }
}

async function testDeployHook() {
  if (repoDirty.value) {
    ui.toast('请先保存仓库设置，再触发部署钩子', 'warn')
    return
  }
  if (!repoView.value.deployHook?.configured) {
    ui.toast('尚未配置部署钩子 URL', 'warn')
    return
  }
  const ok = await ui.confirm({
    title: '主动触发一次部署',
    message: '部署钩子 URL 无需额外认证，泄露即可被任意人触发部署。确认现在用它触发一次 Makers 构建吗？',
    confirmText: '触发部署',
    danger: true,
  })
  if (!ok) return
  repoTriggerBusy.value = true
  try {
    await api('/deploy/trigger', { method: 'POST' })
    ui.toast('部署钩子已触发，部署记录会通过 Webhook 回传状态')
    await ws.refresh()
  } catch (err) {
    ui.notifyError(err, '触发部署失败')
  } finally {
    repoTriggerBusy.value = false
  }
}

function scrollToSection(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

function onWindowBeforeUnload(event: BeforeUnloadEvent) {
  if (!anyDirty.value) return
  event.preventDefault()
  event.returnValue = ''
}

onMounted(async () => {
  window.addEventListener('beforeunload', onWindowBeforeUnload)
  await loadAll()
})

onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', onWindowBeforeUnload)
})
</script>

<template>
  <div class="settings-page">
    <div class="page-head">
      <div>
        <h1>系统设置</h1>
        <p>对象存储、账号、后台站点与仓库绑定。密钥只写入 PostgreSQL 的加密列，永不回显，也不随页面 GET 返回明文。</p>
        <div class="page-spec">T-01 ~ T-05 / DRR-12 / G9 · 所有配置都不写入内容仓库</div>
      </div>
    </div>

    <div class="alert o">
      <ShieldCheck :size="18" class="ico" />
      <div>
        <b>两类配置分区（T-04）</b>
        本页配置全部保存到后台数据库，不写入 GitHub 内容仓库。真正会写进仓库并触发前台构建的 A 类配置在「站点配置」页（<span class="mono">valaxy.config.ts</span> / <span class="mono">site.config.ts</span>）和「字段契约」页。两类配置在页面、存储和校验上保持隔离。
      </div>
    </div>

    <div class="settings-nav">
      <button type="button" @click="scrollToSection('settings-storage')"><Cloud :size="14" /> 对象存储</button>
      <button type="button" @click="scrollToSection('settings-account')"><UserCog :size="14" /> 管理员</button>
      <button type="button" @click="scrollToSection('settings-site')"><Palette :size="14" /> 后台站点</button>
      <button type="button" @click="scrollToSection('settings-repo')"><GitBranch :size="14" /> 仓库与部署</button>
    </div>

    <div v-if="loading" class="loading-block"><span class="spinner" /> 加载系统设置…</div>
    <div v-else-if="loadError" class="alert r">
      <TriangleAlert :size="18" class="ico" /> {{ loadError }}
      <button class="btn sm gho" type="button" style="margin-left: auto" @click="loadAll">重试</button>
    </div>

    <template v-else>
      <section id="settings-storage" class="card settings-card">
        <div class="section-head">
          <span class="section-icon"><Cloud :size="19" /></span>
          <div>
            <h3>对象存储（腾讯云 COS） <span class="tag n">B 类 · 只存 PG</span></h3>
            <p>图片存放位置。公有读私有写；自定义域名为必填，否则 2024 年后创建的桶无法在浏览器显示。</p>
          </div>
          <span class="spacer" />
          <button class="btn pri" type="button" :disabled="storageBusy" @click="saveStorage">
            <LoaderCircle v-if="storageBusy" :size="15" class="spin" /><Save v-else :size="15" /> 保存 COS 配置
          </button>
        </div>
        <div v-if="storageMessage" class="alert g" style="margin: 0 0 14px"><CircleCheck :size="16" class="ico" /> {{ storageMessage }}</div>
        <div v-if="storageError" class="alert r" style="margin: 0 0 14px"><TriangleAlert :size="16" class="ico" /> {{ storageError }}</div>
        <div class="form-grid">
          <div class="field">
            <label for="cos-secret-id">SecretId</label>
            <input
              id="cos-secret-id"
              v-model="storageForm.secretId"
              class="inp mono"
              :placeholder="storageView.secretIdHint ? `已配置 ${storageView.secretIdHint}；留空保持不变` : 'AKID...'"
              autocomplete="off"
            />
          </div>
          <div class="field">
            <label for="cos-secret-key">SecretKey <span class="req">*</span></label>
            <div class="secret-wrap">
              <input
                id="cos-secret-key"
                v-model="storageForm.secretKey"
                class="inp mono"
                :type="showSecretKey ? 'text' : 'password'"
                :placeholder="storageView.hasSecretKey ? '已加密存储（AES-256-GCM），不回显；留空保持不变' : '请输入子账号 SecretKey'"
                autocomplete="new-password"
              />
              <button class="icon-btn secret-toggle" type="button" tabindex="-1" @click="showSecretKey = !showSecretKey">
                <EyeOff v-if="showSecretKey" :size="15" /><Eye v-else :size="15" />
              </button>
            </div>
            <div class="tip">已加密存储（AES-256-GCM），GET 永不返回明文；保存时只更新密文。</div>
          </div>
          <div class="field">
            <label for="cos-bucket">Bucket <span class="req">*</span></label>
            <input id="cos-bucket" v-model="storageForm.bucket" class="inp mono" placeholder="my-blog-1250000000" />
          </div>
          <div class="field">
            <label for="cos-region">Region <span class="req">*</span></label>
            <input id="cos-region" v-model="storageForm.region" class="inp mono" list="cos-regions" placeholder="ap-guangzhou" />
            <datalist id="cos-regions">
              <option value="ap-guangzhou" /><option value="ap-shanghai" /><option value="ap-beijing" /><option value="ap-singapore" />
            </datalist>
          </div>
          <div class="field">
            <label for="cos-domain">自定义访问域名 <span class="req">*</span></label>
            <input id="cos-domain" v-model="storageForm.customDomain" class="inp mono" placeholder="img.example.com" />
            <div class="tip">必填。2024-01-01 后创建的桶不支持默认域名浏览器预览（DRR-15）。</div>
          </div>
          <div class="field">
            <label for="cos-prefix">路径前缀</label>
            <input id="cos-prefix" v-model="storageForm.prefix" class="inp mono" placeholder="blog/" />
            <div class="tip">STS 的 resource 将限定到此目录下；服务端生成随机 Key 防覆盖。</div>
          </div>
          <div class="field">
            <label for="cos-acl">读写权限</label>
            <select id="cos-acl" v-model="storageForm.acl" class="inp">
              <option value="public-read">公有读 · 私有写（推荐）</option>
              <option value="private">私有读写</option>
            </select>
          </div>
          <div class="field">
            <label for="cos-max">单文件大小上限（MB）</label>
            <input id="cos-max" v-model.number="storageForm.maxSizeMb" class="inp" type="number" min="1" max="50" />
          </div>
        </div>
        <div class="field" style="margin-bottom: 12px">
          <label>允许的图片类型 <span class="req">*</span></label>
          <div class="type-checks">
            <label v-for="item in serviceOptions" :key="item.value" class="type-check">
              <input v-model="storageForm.allowedTypes" type="checkbox" :value="item.value" />
              {{ item.label }}
            </label>
            <span class="tag n">SVG 默认禁用（XSS）</span>
          </div>
        </div>
        <div class="storage-actions">
          <button class="btn gho" type="button" :disabled="!storageCanTest" @click="runStorageTest">
            <LoaderCircle v-if="storageTesting" :size="15" class="spin" /><Zap v-else :size="15" /> 测试连接（三步）
          </button>
          <span class="small muted">{{ storageDirty ? '有未保存修改，请先保存再测试' : 'HeadBucket → 试传探针（服务端定 Key）→ 自定义域名回读' }}</span>
        </div>
        <div v-if="testResult" class="test-steps">
          <div v-if="testResult.demo" class="tag b">演示模式，跳过真实网络请求</div>
          <div v-for="step in testResult.steps || []" :key="step.key" class="test-step">
            <CircleCheck v-if="step.ok" :size="15" style="color: var(--success)" />
            <TriangleAlert v-else :size="15" style="color: var(--error)" />
            <div>
              <b>{{ step.label }}</b>
              <div class="cell-sub">{{ step.detail }}</div>
            </div>
            <span class="tag" :class="step.ok ? 'g' : 'r'">{{ step.ok ? '通过' : '失败' }}</span>
          </div>
        </div>
        <div class="tip mt3">
          上传使用服务端生成随机 Key + STS 最小权限临时密钥（仅 PutObject，不含 DeleteObject）+ policy condition 限制大小与类型。请给桶配置 CORS：AllowHeader *、ExposeHeaders ETag / Content-Length。
        </div>
      </section>

      <section id="settings-account" class="card settings-card">
        <div class="section-head">
          <span class="section-icon"><UserCog :size="19" /></span>
          <div>
            <h3>管理员信息 <span class="tag n">B 类 · 只存 PG</span></h3>
            <p>后台唯一登录账号。修改登录名或密码都需要验证原密码；密码变更后，旧登录态立即失效。</p>
          </div>
          <span class="spacer" />
          <button class="btn pri" type="button" :disabled="accountBusy" @click="saveAccount">
            <LoaderCircle v-if="accountBusy" :size="15" class="spin" /><Save v-else :size="15" /> 更新账号
          </button>
        </div>
        <div v-if="accountMessage" class="alert g" style="margin: 0 0 14px"><CircleCheck :size="16" class="ico" /> {{ accountMessage }}</div>
        <div v-if="accountError" class="alert r" style="margin: 0 0 14px"><TriangleAlert :size="16" class="ico" /> {{ accountError }}</div>
        <div class="form-grid" style="grid-template-columns: repeat(3, minmax(0, 1fr))">
          <div class="field">
            <label for="account-username">登录名</label>
            <input id="account-username" v-model="accountForm.username" class="inp" autocomplete="username" />
          </div>
          <div class="field">
            <label for="account-current">原密码</label>
            <div class="secret-wrap">
              <input id="account-current" v-model="accountForm.currentPassword" class="inp" :type="showCurrentPassword ? 'text' : 'password'" placeholder="修改账号时必填" autocomplete="current-password" />
              <button class="icon-btn secret-toggle" type="button" tabindex="-1" @click="showCurrentPassword = !showCurrentPassword">
                <EyeOff v-if="showCurrentPassword" :size="15" /><Eye v-else :size="15" />
              </button>
            </div>
          </div>
          <div class="field">
            <label for="account-new">新密码</label>
            <div class="secret-wrap">
              <input id="account-new" v-model="accountForm.newPassword" class="inp" :type="showNewPassword ? 'text' : 'password'" placeholder="留空表示不修改" autocomplete="new-password" />
              <button class="icon-btn secret-toggle" type="button" tabindex="-1" @click="showNewPassword = !showNewPassword">
                <EyeOff v-if="showNewPassword" :size="15" /><Eye v-else :size="15" />
              </button>
            </div>
          </div>
          <div class="field">
            <label for="account-confirm">确认新密码</label>
            <input id="account-confirm" v-model="accountForm.confirmPassword" class="inp" type="password" placeholder="再次输入新密码" autocomplete="new-password" />
          </div>
        </div>
        <div class="tip">
          密码至少 12 位，需包含大小写字母与数字；使用 scrypt 哈希存储。修改密码后会签发新的 HttpOnly 会话 Cookie，旧 JWT 全部失效（T-01）。
        </div>
      </section>

      <section id="settings-site" class="card settings-card">
        <div class="section-head">
          <span class="section-icon"><Palette :size="19" /></span>
          <div>
            <h3>后台站点信息 <span class="tag n">B 类 · 只存 PG</span></h3>
            <p>只影响后台界面本身，与博客站点的前台配置无关。真正的博客站点信息在「站点配置」的 site.config.ts 中。</p>
          </div>
          <span class="spacer" />
          <button class="btn pri" type="button" :disabled="siteBusy" @click="saveSite">
            <LoaderCircle v-if="siteBusy" :size="15" class="spin" /><Save v-else :size="15" /> 保存站点信息
          </button>
        </div>
        <div v-if="siteMessage" class="alert g" style="margin: 0 0 14px"><CircleCheck :size="16" class="ico" /> {{ siteMessage }}</div>
        <div v-if="siteError" class="alert r" style="margin: 0 0 14px"><TriangleAlert :size="16" class="ico" /> {{ siteError }}</div>
        <div class="form-grid">
          <div class="field">
            <label for="site-name">后台名称</label>
            <input id="site-name" v-model="siteForm.name" class="inp" maxlength="60" />
            <div class="tip">显示在侧边栏与登录页顶部。</div>
          </div>
          <div class="field">
            <label for="site-color">主题色</label>
            <div class="color-row">
              <input v-model="siteForm.themeColor" type="color" class="color-input" aria-label="选择主题色" />
              <input id="site-color" v-model="siteForm.themeColor" class="inp mono" placeholder="#415fff" />
            </div>
            <div class="tip">十六进制颜色值，保存后立即应用到后台界面。</div>
          </div>
          <div class="field">
            <label>Logo</label>
            <div class="asset-row">
              <div class="asset-preview">
                <img v-if="siteForm.logo" :src="siteForm.logo" alt="Logo" />
                <ImageIcon v-else :size="18" />
              </div>
              <input v-model="siteForm.logo" class="inp mono" placeholder="https://... 或 /assets/logo.png" />
              <button class="btn sm gho" type="button" @click="openMediaPicker('logo')">图片库</button>
            </div>
          </div>
          <div class="field">
            <label>Favicon</label>
            <div class="asset-row">
              <div class="asset-preview">
                <img v-if="siteForm.favicon" :src="siteForm.favicon" alt="Favicon" />
                <ImageIcon v-else :size="18" />
              </div>
              <input v-model="siteForm.favicon" class="inp mono" placeholder="/favicon.svg" />
              <button class="btn sm gho" type="button" @click="openMediaPicker('favicon')">图片库</button>
            </div>
          </div>
        </div>
      </section>

      <section id="settings-repo" class="card settings-card repo-section">
        <div class="section-head">
          <span class="section-icon"><GitBranch :size="19" /></span>
          <div>
            <h3>仓库绑定与部署 <span class="tag b">决定推送目标</span></h3>
            <p>这里定义后台读写哪个 GitHub 仓库与分支；配置仍存在后台数据库。更换仓库 / 分支需要二次确认并重建投影。</p>
          </div>
          <span class="spacer" />
          <button class="btn pri" type="button" :disabled="repoBusy" @click="saveRepo">
            <LoaderCircle v-if="repoBusy" :size="15" class="spin" /><Save v-else :size="15" /> 保存仓库设置
          </button>
        </div>
        <div v-if="repoMessage" class="alert g" style="margin: 0 0 14px"><CircleCheck :size="16" class="ico" /> {{ repoMessage }}</div>
        <div v-if="repoError" class="alert r" style="margin: 0 0 14px"><TriangleAlert :size="16" class="ico" /> {{ repoError }}</div>
        <div class="repo-warning">
          <TriangleAlert :size="15" />
          <span>部署钩子 URL 无需额外认证，泄露即等于凭据；它不入 Git、不回显、不进前端产物。怀疑泄露请立即在 Makers 控制台重新生成。</span>
        </div>
        <div class="form-grid">
          <div class="field">
            <label for="repo-platform">Git 平台</label>
            <select id="repo-platform" v-model="repoForm.platform" class="inp" disabled>
              <option value="github">GitHub（已支持）</option>
            </select>
            <div class="tip">Gitee / Gitea 本期仅保留扩展位。</div>
          </div>
          <div class="field">
            <label for="repo-repo">仓库地址 <span class="req">*</span></label>
            <input id="repo-repo" v-model="repoForm.repo" class="inp mono" placeholder="owner/repo" autocomplete="off" />
            <div class="tip">格式 owner/repo；不要填博客前台域名。</div>
          </div>
          <div class="field">
            <label for="repo-branch">目标分支 <span class="req">*</span></label>
            <input id="repo-branch" v-model="repoForm.branch" class="inp mono" placeholder="main" />
            <div class="tip err">必须使用仓库默认分支（通常是 main），否则提交不会自动触发 Makers 部署。</div>
          </div>
          <div class="field">
            <label for="repo-framework">框架类型</label>
            <select id="repo-framework" v-model="repoForm.framework" class="inp">
              <option value="valaxy">Valaxy（Tier 2 · 配置源码编辑）</option>
              <option value="hexo" disabled>Hexo（Tier 1 · 未实现）</option>
              <option value="astro" disabled>Astro（Tier 2 · 未实现）</option>
            </select>
          </div>
          <div class="field">
            <label for="repo-token">GitHub Token <span class="req">*</span></label>
            <div class="secret-wrap">
              <input
                id="repo-token"
                v-model="repoForm.token"
                class="inp mono"
                :type="showToken ? 'text' : 'password'"
                :placeholder="repoView.hasToken ? '已加密存储，不回显；留空保持不变' : repoView.fromEnv ? '当前由环境变量提供，留空保持不变' : '请输入细粒度 PAT'"
                autocomplete="new-password"
              />
              <button class="icon-btn secret-toggle" type="button" tabindex="-1" @click="showToken = !showToken">
                <EyeOff v-if="showToken" :size="15" /><Eye v-else :size="15" />
              </button>
            </div>
            <div class="tip">细粒度、限单仓库、仅内容读写；AES-256-GCM 加密存储，永不回显（G9）。</div>
          </div>
          <div class="field">
            <label for="repo-hook">部署钩子 URL（可选）</label>
            <input
              id="repo-hook"
              v-model="repoForm.deployHookUrl"
              class="inp mono"
              type="password"
              :disabled="repoForm.clearHook"
              :placeholder="repoView.deployHook?.configured ? '已配置（不回显）；留空保持不变' : 'https://...（Makers 部署钩子）'"
              autocomplete="new-password"
            />
            <label class="clear-hook"><input v-model="repoForm.clearHook" type="checkbox" /> 清除已保存的部署钩子 URL</label>
            <div class="tip">这是主动触发构建的 Deploy Hook（出站），不是接收 deployment.* 状态回调的 Webhook。Webhook 的接收端点、密钥与 Makers API 配置在“部署记录”页。</div>
          </div>
        </div>
        <div class="repo-actions">
          <button class="btn gho" type="button" :disabled="repoTriggerBusy || !repoView.deployHook?.configured" @click="testDeployHook">
            <LoaderCircle v-if="repoTriggerBusy" :size="15" class="spin" /><Zap v-else :size="15" /> 测试触发部署（可选）
          </button>
          <RouterLink to="/deploy" class="btn gho"><Webhook :size="15" /> 查看 Webhook 与部署记录</RouterLink>
          <span v-if="repoView.hasToken && !repoView.fromEnv" class="tag g"><KeyRound :size="12" /> Token 已加密配置</span>
          <span v-if="repoView.fromEnv" class="tag b"><Database :size="12" /> 当前由环境变量提供</span>
          <span v-if="repoView.demo" class="tag p">演示模式</span>
        </div>
        <div v-if="repoForm.clearHook" class="alert o" style="margin: 12px 0 0">
          保存后将清除部署钩子 URL。此操作不会影响 Webhook 接收端点。
        </div>
      </section>

      <div class="settings-foot">
        <ShieldCheck :size="14" />
        <span>密钥最小权限、加密存储、不回显；GitHub Token 与部署钩子 URL 不会出现在 Git 仓库、前端产物、日志或接口响应中。</span>
      </div>
    </template>

    <MediaPickerDialog :open="pickerOpen" :title="pickerPurpose === 'logo' ? '选择后台 Logo' : '选择后台 Favicon'" @close="pickerOpen = false" @select="onMediaSelected" />
  </div>
</template>

<style scoped>
.settings-page {
  max-width: 1120px;
}

.settings-nav {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  margin-bottom: 16px;
}

.settings-nav button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 1px solid var(--border);
  background: #fff;
  color: var(--text2);
  border-radius: 16px;
  padding: 5px 11px;
  font-size: 11.5px;
}

.settings-nav button:hover {
  border-color: var(--theme);
  color: var(--theme);
}

.settings-card {
  padding: var(--s6);
  scroll-margin-top: 120px;
}

.repo-section {
  border-left: 3px solid #94bfff;
}

.section-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 16px;
  flex-wrap: wrap;
}

.section-head > div {
  min-width: 0;
  flex: 1;
}

.section-head h3 {
  font-size: 14px;
  font-weight: 600;
  margin: 0 0 3px;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.section-head p {
  font-size: 12px;
  color: var(--text3);
  margin: 0;
  line-height: 1.6;
}

.section-icon {
  width: 34px;
  height: 34px;
  border-radius: 9px;
  background: var(--theme-light);
  color: var(--theme);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.secret-wrap {
  position: relative;
}

.secret-wrap .inp {
  padding-right: 38px;
}

.secret-toggle {
  position: absolute;
  right: 4px;
  top: 50%;
  transform: translateY(-50%);
  width: 27px;
  height: 27px;
}

.type-checks {
  display: flex;
  gap: 14px;
  align-items: center;
  flex-wrap: wrap;
}

.type-check {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--text2);
  cursor: pointer;
}

.storage-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 4px;
}

.test-steps {
  margin-top: 14px;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  padding: 6px 12px;
  display: flex;
  flex-direction: column;
}

.test-step {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 0;
  border-bottom: 1px dashed var(--border-soft);
  font-size: 12px;
}

.test-step:last-child {
  border-bottom: 0;
}

.test-step > div {
  flex: 1;
}

.test-step b {
  font-weight: 500;
}

.color-row {
  display: flex;
  gap: 7px;
  align-items: center;
}

.color-input {
  width: 34px;
  height: 32px;
  border: 1px solid var(--border);
  border-radius: 7px;
  padding: 2px;
  background: #fff;
  cursor: pointer;
  flex-shrink: 0;
}

.asset-row {
  display: flex;
  gap: 7px;
  align-items: center;
}

.asset-preview {
  width: 32px;
  height: 32px;
  border-radius: 7px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text3);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  flex-shrink: 0;
}

.asset-preview img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.repo-warning {
  display: flex;
  gap: 6px;
  align-items: flex-start;
  padding: 9px 11px;
  border-radius: 8px;
  background: var(--warning-bg);
  color: #a25b00;
  font-size: 11.5px;
  line-height: 1.55;
  margin-bottom: 14px;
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

.repo-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 6px;
}

.settings-foot {
  display: flex;
  gap: 6px;
  align-items: flex-start;
  color: var(--text3);
  font-size: 11px;
  line-height: 1.6;
  padding: 4px 4px 20px;
}

.spin {
  animation: spin 0.8s linear infinite;
}

@media (max-width: 760px) {
  .settings-card {
    padding: var(--s4);
  }

  .section-head {
    gap: 8px;
  }
}
</style>
