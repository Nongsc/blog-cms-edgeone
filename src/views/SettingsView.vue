<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Brush,
  Check,
  CircleCheck,
  Cloudy,
  Connection,
  CopyDocument,
  Link,
  Lock,
  Picture,
  Tickets,
  User,
  WarningFilled,
} from '@element-plus/icons-vue'
import { api, formatDate } from '@/api/client'
import { useUiStore } from '@/store/modules/cmsUi'
import { useAuthStore } from '@/store/modules/cmsAuth'
import { useWorkspaceStore } from '@/store/modules/cmsWorkspace'
import MediaPickerDialog from '@/components/MediaPickerDialog.vue'

const ui = useUiStore()
const auth = useAuthStore()
const ws = useWorkspaceStore()
const route = useRoute()
const router = useRouter()

const loading = ref(true)
const loadError = ref('')

// ---------- Tab 页签 ----------
// 对象存储 / 管理员 / 后台站点 / 仓库与部署 / Webhook 通过 Tab 切换；
// 仍支持 ?section=webhook 这类深链直接打开对应 Tab。
const SETTINGS_TABS = ['storage', 'account', 'site', 'repo', 'webhook'] as const
type SettingsTab = (typeof SETTINGS_TABS)[number]
const activeTab = ref<SettingsTab>('storage')

function tabFromQuery(): SettingsTab {
  const section = route.query.section
  return typeof section === 'string' && (SETTINGS_TABS as readonly string[]).includes(section)
    ? (section as SettingsTab)
    : 'storage'
}

function onTabChange(name: string | number) {
  const next = String(name) as SettingsTab
  if (route.query.section !== next) {
    router.replace({ path: route.path, query: { ...route.query, section: next } })
  }
}

watch(
  () => route.query.section,
  () => {
    activeTab.value = tabFromQuery()
  },
)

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
const repoView = ref<any>({ platform: 'github', repo: '', branch: 'main', framework: 'valaxy', hasToken: false, demo: false })
const repoForm = reactive({
  platform: 'github',
  repo: '',
  branch: 'main',
  framework: 'valaxy',
  token: '',
})
const repoSaved = reactive({ repo: '', branch: '', framework: '' })
const repoSnapshot = ref('')
const repoBusy = ref(false)
const repoMessage = ref('')
const repoError = ref('')

// ---------- Webhook（Makers） ----------
const webhookView = ref<any>({
  webhookSecretConfigured: false,
  makersApiLookupConfigured: false,
  makersProjectId: '',
  makersApiRegion: '',
  configSource: 'none',
  configStored: false,
  configUpdatedAt: null,
  path: '/api/webhook/makers',
  url: '',
  urlWithTokenHint: '',
  events: [],
  signatureSupported: true,
  bearerSupported: true,
  verification: '',
  makersApiRequired: true,
  dependency: '',
  demo: false,
  readOnly: true,
  management: '',
})
const webhookForm = reactive({
  webhookSecret: '',
  clearWebhookSecret: false,
  makersApiToken: '',
  clearMakersApiToken: false,
  makersProjectId: '',
  makersApiRegion: '',
})
const webhookSnapshot = ref('')
const webhookBusy = ref(false)
const webhookMessage = ref('')
const webhookError = ref('')

const storageDirty = computed(() => Boolean(storageSnapshot.value) && storageSnapshot.value !== JSON.stringify(storageForm))
const siteDirty = computed(() => Boolean(siteSnapshot.value) && siteSnapshot.value !== JSON.stringify(siteForm))
const repoDirty = computed(() => Boolean(repoSnapshot.value) && repoSnapshot.value !== JSON.stringify(repoForm))
const webhookDirty = computed(() => Boolean(webhookSnapshot.value) && webhookSnapshot.value !== JSON.stringify(webhookForm))
const anyDirty = computed(() => storageDirty.value || siteDirty.value || repoDirty.value || webhookDirty.value)
const storageCanTest = computed(() => !storageDirty.value && !storageTesting.value && (storageView.value.hasSecretKey || storageView.value.demo))
const serviceOptions = [
  { value: 'image/png', label: 'PNG' },
  { value: 'image/jpeg', label: 'JPEG' },
  { value: 'image/webp', label: 'WebP' },
  { value: 'image/gif', label: 'GIF' },
]
const regionOptions = ['ap-guangzhou', 'ap-shanghai', 'ap-beijing', 'ap-singapore']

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
function captureWebhook() {
  webhookSnapshot.value = snapshot(webhookForm)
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
  })
  Object.assign(repoSaved, { repo: data.repo || '', branch: data.branch || 'main', framework: data.framework || 'valaxy' })
  captureRepo()
}

async function loadWebhook() {
  const data = await api<any>('/settings/webhook')
  webhookView.value = data
  Object.assign(webhookForm, {
    webhookSecret: '',
    clearWebhookSecret: false,
    makersApiToken: '',
    clearMakersApiToken: false,
    makersProjectId: data.makersProjectId || '',
    makersApiRegion: data.makersApiRegion || '',
  })
  captureWebhook()
}

async function loadAll() {
  loading.value = true
  loadError.value = ''
  try {
    await Promise.all([loadStorage(), loadSite(), loadRepository(), loadWebhook()])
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

async function saveWebhook() {
  if (webhookBusy.value) return
  webhookError.value = ''
  webhookMessage.value = ''
  if (webhookForm.webhookSecret && webhookForm.webhookSecret.trim().length < 16) {
    webhookError.value = 'Webhook 密钥令牌至少需要 16 个字符'
    return
  }
  if (webhookForm.makersApiToken && webhookForm.makersApiToken.trim().length < 8) {
    webhookError.value = 'Makers API Token 至少需要 8 个字符'
    return
  }
  webhookBusy.value = true
  try {
    const result = await api<any>('/settings/webhook', {
      method: 'PUT',
      body: {
        webhookSecret: webhookForm.webhookSecret,
        clearWebhookSecret: webhookForm.clearWebhookSecret,
        makersApiToken: webhookForm.makersApiToken,
        clearMakersApiToken: webhookForm.clearMakersApiToken,
        makersProjectId: webhookForm.makersProjectId.trim(),
        makersApiRegion: webhookForm.makersApiRegion,
      },
    })
    if (result?.webhook) webhookView.value = { ...webhookView.value, ...result.webhook }
    Object.assign(webhookForm, {
      webhookSecret: '',
      clearWebhookSecret: false,
      makersApiToken: '',
      clearMakersApiToken: false,
      makersProjectId: webhookView.value.makersProjectId || '',
      makersApiRegion: webhookView.value.makersApiRegion || '',
    })
    captureWebhook()
    webhookMessage.value = 'Webhook（Makers）配置已加密保存到系统数据库。'
    ui.toast('Webhook 配置已保存')
  } catch (err) {
    webhookError.value = ui.errorMessage(err, '保存 Webhook 配置失败')
    ui.notifyError(err, '保存 Webhook 配置失败')
  } finally {
    webhookBusy.value = false
  }
}

async function copy(value: string, label: string) {
  if (!value) return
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

function onWindowBeforeUnload(event: BeforeUnloadEvent) {
  if (!anyDirty.value) return
  event.preventDefault()
  event.returnValue = ''
}

onMounted(async () => {
  activeTab.value = tabFromQuery()
  window.addEventListener('beforeunload', onWindowBeforeUnload)
  await loadAll()
})

onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', onWindowBeforeUnload)
})
</script>

<template>
  <div class="cms-page settings-page">
    <div class="cms-page-head">
      <div class="cms-page-head__main">
        <h2 class="cms-page-title">系统设置</h2>
        <p class="cms-page-desc">通过下方 Tab 切换对象存储、管理员、后台站点、仓库与部署、Webhook（Makers）配置。密钥只写入 PostgreSQL 的加密列，永不回显，也不随页面 GET 返回明文。</p>
        <p class="cms-muted cms-small" style="margin: 4px 0 0">T-01 ~ T-05 / DRR-12 / G9 · 所有配置都不写入内容仓库</p>
      </div>
    </div>

    <el-alert type="warning" :closable="false" show-icon title="两类配置分区（T-04）">
      <template #default>
        本页配置全部保存到后台数据库，不写入 GitHub 内容仓库。真正会写进仓库并触发前台构建的 A 类配置在「站点配置」页（<span class="cms-mono">valaxy.config.ts</span> / <span class="cms-mono">site.config.ts</span>）和「字段契约」页。两类配置在页面、存储和校验上保持隔离。
      </template>
    </el-alert>

    <el-skeleton v-if="loading" :rows="8" animated />
    <el-alert v-else-if="loadError" type="error" :closable="false" show-icon title="系统设置加载失败">
      <div class="cms-row cms-row--between">
        <span>{{ loadError }}</span>
        <el-button size="small" @click="loadAll">重试</el-button>
      </div>
    </el-alert>

    <template v-else>
      <el-tabs v-model="activeTab" class="settings-tabs" @tab-change="onTabChange">
        <el-tab-pane label="对象存储" name="storage">
      <el-card id="settings-storage" shadow="never" class="settings-section">
        <template #header>
          <div class="cms-section-head" style="margin-bottom: 0">
            <div class="cms-grow">
              <div class="cms-card-header">
                <el-icon><Cloudy /></el-icon>
                <span>对象存储（腾讯云 COS）</span>
                <el-tag size="small" type="info" effect="plain">B 类 · 只存 PG</el-tag>
              </div>
              <p class="cms-section-desc">图片存放位置。公有读私有写；自定义域名为必填，否则 2024 年后创建的桶无法在浏览器显示。</p>
            </div>
            <el-button type="primary" :icon="Check" :loading="storageBusy" @click="saveStorage">保存 COS 配置</el-button>
          </div>
        </template>
        <el-alert v-if="storageMessage" type="success" :closable="false" show-icon :title="storageMessage" style="margin-bottom: 14px" />
        <el-alert v-if="storageError" type="error" :closable="false" show-icon :title="storageError" style="margin-bottom: 14px" />
        <el-form :model="storageForm" label-position="top" @submit.prevent>
          <el-row :gutter="16">
            <el-col :xs="24" :sm="12" :md="8">
              <el-form-item label="SecretId">
                <el-input
                  v-model="storageForm.secretId"
                  class="cms-mono"
                  :placeholder="storageView.secretIdHint ? `已配置 ${storageView.secretIdHint}；留空保持不变` : 'AKID...'"
                  autocomplete="off"
                />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :sm="12" :md="8">
              <el-form-item label="SecretKey" required>
                <el-input
                  v-model="storageForm.secretKey"
                  type="password"
                  show-password
                  class="cms-mono"
                  :placeholder="storageView.hasSecretKey ? '已加密存储（AES-256-GCM），不回显；留空保持不变' : '请输入子账号 SecretKey'"
                  autocomplete="new-password"
                />
                <div class="cms-muted cms-small cms-w-full">已加密存储（AES-256-GCM），GET 永不返回明文；保存时只更新密文。</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :sm="12" :md="8">
              <el-form-item label="Bucket" required>
                <el-input v-model="storageForm.bucket" class="cms-mono" placeholder="my-blog-1250000000" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :sm="12" :md="8">
              <el-form-item label="Region" required>
                <el-select v-model="storageForm.region" filterable allow-create default-first-option placeholder="ap-guangzhou" class="cms-w-full">
                  <el-option v-for="region in regionOptions" :key="region" :label="region" :value="region" />
                </el-select>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :sm="12" :md="8">
              <el-form-item label="自定义访问域名" required>
                <el-input v-model="storageForm.customDomain" class="cms-mono" placeholder="img.example.com" />
                <div class="cms-muted cms-small cms-w-full">必填。2024-01-01 后创建的桶不支持默认域名浏览器预览（DRR-15）。</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :sm="12" :md="8">
              <el-form-item label="路径前缀">
                <el-input v-model="storageForm.prefix" class="cms-mono" placeholder="blog/" />
                <div class="cms-muted cms-small cms-w-full">STS 的 resource 将限定到此目录下；服务端生成随机 Key 防覆盖。</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :sm="12" :md="8">
              <el-form-item label="读写权限">
                <el-select v-model="storageForm.acl" class="cms-w-full">
                  <el-option label="公有读 · 私有写（推荐）" value="public-read" />
                  <el-option label="私有读写" value="private" />
                </el-select>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :sm="12" :md="8">
              <el-form-item label="单文件大小上限（MB）">
                <el-input-number v-model="storageForm.maxSizeMb" :min="1" :max="50" controls-position="right" />
              </el-form-item>
            </el-col>
          </el-row>
          <el-form-item label="允许的图片类型" required>
            <div class="cms-row cms-w-full">
              <el-checkbox-group v-model="storageForm.allowedTypes">
                <el-checkbox v-for="item in serviceOptions" :key="item.value" :value="item.value">{{ item.label }}</el-checkbox>
              </el-checkbox-group>
              <el-tag type="info" size="small">SVG 默认禁用（XSS）</el-tag>
            </div>
          </el-form-item>
        </el-form>
        <div class="cms-row">
          <el-button :icon="Connection" :loading="storageTesting" :disabled="!storageCanTest" @click="runStorageTest">测试连接（三步）</el-button>
          <span class="cms-muted cms-small">{{ storageDirty ? '有未保存修改，请先保存再测试' : 'HeadBucket → 试传探针（服务端定 Key）→ 自定义域名回读' }}</span>
        </div>
        <div v-if="testResult" class="cms-mt">
          <el-tag v-if="testResult.demo" type="primary" size="small">演示模式，跳过真实网络请求</el-tag>
          <div v-for="step in testResult.steps || []" :key="step.key" class="settings-step">
            <el-icon :size="16" :color="step.ok ? 'var(--el-color-success)' : 'var(--el-color-danger)'">
              <CircleCheck v-if="step.ok" />
              <WarningFilled v-else />
            </el-icon>
            <div class="cms-grow">
              <b>{{ step.label }}</b>
              <div class="cms-small cms-muted">{{ step.detail }}</div>
            </div>
            <el-tag :type="step.ok ? 'success' : 'danger'" size="small">{{ step.ok ? '通过' : '失败' }}</el-tag>
          </div>
        </div>
        <p class="cms-muted cms-small cms-mt">
          上传使用服务端生成随机 Key + STS 最小权限临时密钥（仅 PutObject，不含 DeleteObject）+ policy condition 限制大小与类型。请给桶配置 CORS：AllowHeader *、ExposeHeaders ETag / Content-Length。
        </p>
      </el-card>
        </el-tab-pane>

        <el-tab-pane label="管理员" name="account">
      <el-card id="settings-account" shadow="never" class="settings-section">
        <template #header>
          <div class="cms-section-head" style="margin-bottom: 0">
            <div class="cms-grow">
              <div class="cms-card-header">
                <el-icon><User /></el-icon>
                <span>管理员信息</span>
                <el-tag size="small" type="info" effect="plain">B 类 · 只存 PG</el-tag>
              </div>
              <p class="cms-section-desc">后台唯一登录账号。修改登录名或密码都需要验证原密码；密码变更后，旧登录态立即失效。</p>
            </div>
            <el-button type="primary" :icon="Check" :loading="accountBusy" @click="saveAccount">更新账号</el-button>
          </div>
        </template>
        <el-alert v-if="accountMessage" type="success" :closable="false" show-icon :title="accountMessage" style="margin-bottom: 14px" />
        <el-alert v-if="accountError" type="error" :closable="false" show-icon :title="accountError" style="margin-bottom: 14px" />
        <el-form :model="accountForm" label-position="top" @submit.prevent>
          <el-row :gutter="16">
            <el-col :xs="24" :sm="12" :md="12" :lg="6">
              <el-form-item label="登录名">
                <el-input v-model="accountForm.username" autocomplete="username" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :sm="12" :md="12" :lg="6">
              <el-form-item label="原密码">
                <el-input v-model="accountForm.currentPassword" type="password" show-password placeholder="修改账号时必填" autocomplete="current-password" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :sm="12" :md="12" :lg="6">
              <el-form-item label="新密码">
                <el-input v-model="accountForm.newPassword" type="password" show-password placeholder="留空表示不修改" autocomplete="new-password" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :sm="12" :md="12" :lg="6">
              <el-form-item label="确认新密码">
                <el-input v-model="accountForm.confirmPassword" type="password" show-password placeholder="再次输入新密码" autocomplete="new-password" />
              </el-form-item>
            </el-col>
          </el-row>
        </el-form>
        <p class="cms-muted cms-small" style="margin: 0">
          密码至少 12 位，需包含大小写字母与数字；使用 scrypt 哈希存储。修改密码后会签发新的 HttpOnly 会话 Cookie，旧 JWT 全部失效（T-01）。
        </p>
      </el-card>
        </el-tab-pane>

        <el-tab-pane label="后台站点" name="site">
      <el-card id="settings-site" shadow="never" class="settings-section">
        <template #header>
          <div class="cms-section-head" style="margin-bottom: 0">
            <div class="cms-grow">
              <div class="cms-card-header">
                <el-icon><Brush /></el-icon>
                <span>后台站点信息</span>
                <el-tag size="small" type="info" effect="plain">B 类 · 只存 PG</el-tag>
              </div>
              <p class="cms-section-desc">只影响后台界面本身，与博客站点的前台配置无关。真正的博客站点信息在「站点配置」的 site.config.ts 中。</p>
            </div>
            <el-button type="primary" :icon="Check" :loading="siteBusy" @click="saveSite">保存站点信息</el-button>
          </div>
        </template>
        <el-alert v-if="siteMessage" type="success" :closable="false" show-icon :title="siteMessage" style="margin-bottom: 14px" />
        <el-alert v-if="siteError" type="error" :closable="false" show-icon :title="siteError" style="margin-bottom: 14px" />
        <el-form :model="siteForm" label-position="top" @submit.prevent>
          <el-row :gutter="16">
            <el-col :xs="24" :md="12">
              <el-form-item label="后台名称">
                <el-input v-model="siteForm.name" maxlength="60" />
                <div class="cms-muted cms-small cms-w-full">显示在侧边栏与登录页顶部。</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="主题色">
                <div class="cms-row cms-w-full">
                  <el-color-picker v-model="siteForm.themeColor" />
                  <div class="cms-grow">
                    <el-input v-model="siteForm.themeColor" class="cms-mono" placeholder="#415fff" />
                  </div>
                </div>
                <div class="cms-muted cms-small cms-w-full">十六进制颜色值，保存后立即应用到后台界面。</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="Logo">
                <div class="cms-row cms-w-full">
                  <el-avatar shape="square" :size="40" :src="siteForm.logo || undefined">
                    <el-icon><Picture /></el-icon>
                  </el-avatar>
                  <div class="cms-grow">
                    <el-input v-model="siteForm.logo" class="cms-mono" placeholder="https://... 或 /assets/logo.png" />
                  </div>
                  <el-button @click="openMediaPicker('logo')">图片库</el-button>
                </div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="Favicon">
                <div class="cms-row cms-w-full">
                  <el-avatar shape="square" :size="40" :src="siteForm.favicon || undefined">
                    <el-icon><Picture /></el-icon>
                  </el-avatar>
                  <div class="cms-grow">
                    <el-input v-model="siteForm.favicon" class="cms-mono" placeholder="/favicon.svg" />
                  </div>
                  <el-button @click="openMediaPicker('favicon')">图片库</el-button>
                </div>
              </el-form-item>
            </el-col>
          </el-row>
        </el-form>
      </el-card>
        </el-tab-pane>

        <el-tab-pane label="仓库与部署" name="repo">
      <el-card id="settings-repo" shadow="never" class="settings-section">
        <template #header>
          <div class="cms-section-head" style="margin-bottom: 0">
            <div class="cms-grow">
              <div class="cms-card-header">
                <el-icon><Link /></el-icon>
                <span>仓库绑定（GitHub）</span>
                <el-tag size="small" type="primary" effect="plain">决定推送目标</el-tag>
              </div>
              <p class="cms-section-desc">这里定义后台读写哪个 GitHub 仓库与分支；配置仍存在后台数据库。更换仓库 / 分支需要二次确认并重建投影。博客部署由 EdgeOne Makers 控制，本系统只获取并展示状态，不提供触发或回滚操作。</p>
            </div>
            <el-button type="primary" :icon="Check" :loading="repoBusy" @click="saveRepo">保存仓库设置</el-button>
          </div>
        </template>
        <el-alert v-if="repoMessage" type="success" :closable="false" show-icon :title="repoMessage" style="margin-bottom: 14px" />
        <el-alert v-if="repoError" type="error" :closable="false" show-icon :title="repoError" style="margin-bottom: 14px" />
        <el-form :model="repoForm" label-position="top" @submit.prevent>
          <el-row :gutter="16">
            <el-col :xs="24" :sm="12" :md="8">
              <el-form-item label="Git 平台">
                <el-select v-model="repoForm.platform" disabled class="cms-w-full">
                  <el-option label="GitHub（已支持）" value="github" />
                </el-select>
                <div class="cms-muted cms-small cms-w-full">Gitee / Gitea 本期仅保留扩展位。</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :sm="12" :md="8">
              <el-form-item label="仓库地址" required>
                <el-input v-model="repoForm.repo" class="cms-mono" placeholder="owner/repo" autocomplete="off" />
                <div class="cms-muted cms-small cms-w-full">格式 owner/repo；不要填博客前台域名。</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :sm="12" :md="8">
              <el-form-item label="目标分支" required>
                <el-input v-model="repoForm.branch" class="cms-mono" placeholder="main" />
                <div class="cms-small cms-w-full" style="color: var(--el-color-danger)">必须使用仓库默认分支（通常是 main），否则提交不会自动触发 Makers 部署。</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :sm="12" :md="8">
              <el-form-item label="框架类型">
                <el-select v-model="repoForm.framework" class="cms-w-full">
                  <el-option label="Valaxy（Tier 2 · 配置源码编辑）" value="valaxy" />
                  <el-option label="Hexo（Tier 1 · 未实现）" value="hexo" disabled />
                  <el-option label="Astro（Tier 2 · 未实现）" value="astro" disabled />
                </el-select>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :sm="12" :md="8">
              <el-form-item label="GitHub Token" required>
                <el-input
                  v-model="repoForm.token"
                  type="password"
                  show-password
                  class="cms-mono"
                  :placeholder="repoView.hasToken ? '已加密存储，不回显；留空保持不变' : '请输入细粒度 PAT'"
                  autocomplete="new-password"
                />
                <div class="cms-muted cms-small cms-w-full">细粒度、限单仓库、仅内容读写；AES-256-GCM 加密存储，永不回显（G9）。</div>
              </el-form-item>
            </el-col>
          </el-row>
        </el-form>
        <div class="cms-row">
          <el-button :icon="Tickets" @click="router.push('/deploy')">查看 Webhook 与部署记录</el-button>
          <el-tag v-if="repoView.hasToken" type="success" size="small">Token 已加密配置</el-tag>
          <el-tag v-if="repoView.demo" type="primary" size="small">演示模式</el-tag>
        </div>
        <p class="cms-muted cms-small cms-mt">
          部署（构建、重试、回滚等）由 EdgeOne Makers 负责；本系统只接收 Webhook 状态并在「部署记录」展示，需要处理时请前往 Makers 控制台。
        </p>
      </el-card>
        </el-tab-pane>

        <el-tab-pane label="Webhook" name="webhook">
      <el-card id="settings-webhook" shadow="never" class="settings-section">
        <template #header>
          <div class="cms-section-head" style="margin-bottom: 0">
            <div class="cms-grow">
              <div class="cms-card-header">
                <el-icon><Connection /></el-icon>
                <span>Webhook（Makers）</span>
                <el-tag size="small" type="info" effect="plain">B 类 · 只存 PG</el-tag>
                <el-tag v-if="webhookView.demo" size="small" type="primary" effect="plain">演示模式</el-tag>
              </div>
              <p class="cms-section-desc">
                这些值保存在系统数据库并加密；Webhook 的订阅、密钥令牌与事件投递由 EdgeOne Makers 控制台管理；本系统只在「部署记录」查看状态 / 接收回调。
              </p>
            </div>
            <el-button type="primary" :icon="Check" :loading="webhookBusy" @click="saveWebhook">保存 Webhook 配置</el-button>
          </div>
        </template>
        <el-alert v-if="webhookMessage" type="success" :closable="false" show-icon :title="webhookMessage" style="margin-bottom: 14px" />
        <el-alert v-if="webhookError" type="error" :closable="false" show-icon :title="webhookError" style="margin-bottom: 14px" />

        <div class="cms-row" style="margin-bottom: 8px">
          <el-tag :type="webhookView.webhookSecretConfigured ? 'success' : 'danger'" size="small">密钥{{ webhookView.webhookSecretConfigured ? '已配置' : '未配置' }}</el-tag>
          <el-tag :type="webhookView.makersApiLookupConfigured ? 'success' : 'warning'" size="small">API Token {{ webhookView.makersApiLookupConfigured ? '已配置' : '未配置' }}</el-tag>
          <el-tag :type="webhookView.configSource === 'database' ? 'success' : 'info'" size="small">
            配置来源：{{ webhookView.configSource === 'database' ? '系统数据库（加密保存）' : '尚未配置' }}
          </el-tag>
          <span v-if="webhookView.configUpdatedAt" class="cms-muted cms-small">更新时间：{{ formatDate(webhookView.configUpdatedAt, true) }}</span>
          <span class="cms-muted cms-small">· 密钥只写不回显</span>
        </div>

        <el-form label-position="top" @submit.prevent>
          <el-form-item label="Webhook 接收端点（只读）">
            <div class="cms-row cms-w-full">
              <div class="cms-grow">
                <el-input :model-value="webhookView.url || ''" readonly class="cms-mono" placeholder="保存配置后由服务端生成" />
              </div>
              <el-button :icon="CopyDocument" :disabled="!webhookView.url" @click="copy(webhookView.url, 'Webhook 端点已复制')">复制</el-button>
            </div>
            <div class="cms-muted cms-small cms-w-full">
              在 EdgeOne Makers 控制台将该端点填入博客项目的 Webhook，并订阅 deployment.created / deployment.succeeded / deployment.failed。兜底 Token 形式：
              <span class="cms-mono">{{ webhookView.urlWithTokenHint || '?token=<验签密钥>' }}</span>
            </div>
          </el-form-item>
        </el-form>

        <el-form :model="webhookForm" label-position="top" @submit.prevent>
          <el-row :gutter="16">
            <el-col :xs="24" :md="12">
              <el-form-item label="Webhook 密钥令牌">
                <el-input
                  v-model="webhookForm.webhookSecret"
                  type="password"
                  show-password
                  class="cms-mono"
                  autocomplete="new-password"
                  :disabled="webhookBusy || webhookForm.clearWebhookSecret"
                  :placeholder="webhookView.webhookSecretConfigured ? '已配置（不回显）；留空保持不变' : '至少 16 位；同时填入 Makers Webhook 的密钥令牌'"
                />
                <div class="cms-w-full cms-mt-sm">
                  <el-checkbox v-model="webhookForm.clearWebhookSecret" :disabled="webhookBusy">清除已保存的 Webhook 密钥</el-checkbox>
                </div>
                <div class="cms-muted cms-small cms-w-full">
                  <template v-if="!webhookView.webhookSecretConfigured">尚未配置密钥时，<span class="cms-mono">/api/webhook/makers</span> 会拒绝所有请求。至少 16 位。</template>
                  平台以 <span class="cms-mono">Authorization: Bearer &lt;密钥令牌&gt;</span> 发送事件。修改后，需要把同一个值同步修改到 EdgeOne Makers 的 Webhook 配置。
                </div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="Makers API Token">
                <el-input
                  v-model="webhookForm.makersApiToken"
                  type="password"
                  show-password
                  class="cms-mono"
                  autocomplete="new-password"
                  :disabled="webhookBusy || webhookForm.clearMakersApiToken"
                  :placeholder="webhookView.makersApiLookupConfigured ? '已配置（不回显）；留空保持不变' : '用于反查 deployment → commit，并校准部署状态'"
                />
                <div class="cms-w-full cms-mt-sm">
                  <el-checkbox v-model="webhookForm.clearMakersApiToken" :disabled="webhookBusy">清除已保存的 Makers API Token</el-checkbox>
                </div>
                <div class="cms-muted cms-small cms-w-full">
                  Makers Webhook 不携带 commit SHA；没有这个 Token 时只能记录未知事件，不能准确更新部署状态。至少 8 位。
                </div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="博客项目 ID">
                <el-input v-model="webhookForm.makersProjectId" class="cms-mono" autocomplete="off" :disabled="webhookBusy" placeholder="例如 makers-zmbok6rvnsyd" />
                <div class="cms-muted cms-small cms-w-full">填被部署的博客项目 ID，不是当前 CMS 项目 ID。后台只接受该项目的事件，并只同步它的部署。</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="Makers API 区域">
                <el-select v-model="webhookForm.makersApiRegion" :disabled="webhookBusy" placeholder="自动探测（留空）" class="cms-w-full">
                  <el-option label="china（中国站）" value="china" />
                  <el-option label="global（国际站）" value="global" />
                  <el-option label="自动探测" value="" />
                </el-select>
                <div class="cms-muted cms-small cms-w-full">必须与 Makers API Token 所属站点一致；当前项目应使用 china。</div>
              </el-form-item>
            </el-col>
          </el-row>
        </el-form>

        <el-alert class="cms-mt" type="info" :closable="false" show-icon :title="webhookView.management || 'Webhook 订阅、密钥令牌与投递由 EdgeOne Makers 控制台管理；本系统只接收回调并展示状态。'" />
        <p v-if="webhookView.dependency" class="cms-muted cms-small cms-mt-sm">{{ webhookView.dependency }}</p>
        <p v-if="webhookView.verification" class="cms-muted cms-small cms-mt-sm">{{ webhookView.verification }}</p>
      </el-card>
        </el-tab-pane>
      </el-tabs>

      <div class="settings-foot">
        <el-icon><Lock /></el-icon>
        <span>密钥最小权限、加密存储、不回显；GitHub Token 与 Webhook 密钥 / Token 不会出现在 Git 仓库、前端产物、日志或接口响应中。</span>
      </div>
    </template>

    <MediaPickerDialog :open="pickerOpen" :title="pickerPurpose === 'logo' ? '选择后台 Logo' : '选择后台 Favicon'" @close="pickerOpen = false" @select="onMediaSelected" />
  </div>
</template>

<style scoped>
/* 与概览 / 初始化向导 / 图片库等页面保持一致：跟随后台内容区的自动宽度，不再限制 1120px 最大宽度。
   （根元素已由 vue-pure-admin 布局附加 .main-content 的 24px 外边距，这里不能再写 width:100%，否则会横向溢出。） */
.settings-page {
  max-width: none;
}

.settings-tabs :deep(.el-tabs__header) {
  margin-bottom: 16px;
}

.settings-tabs :deep(.el-tabs__item) {
  font-size: 14px;
}

.settings-step {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 0;
  border-bottom: 1px dashed var(--el-border-color-lighter);
  font-size: 12px;
}

.settings-step:last-child {
  border-bottom: 0;
}

.settings-foot {
  display: flex;
  gap: 6px;
  align-items: flex-start;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  line-height: 1.6;
  padding: 4px 4px 20px;
}
</style>
