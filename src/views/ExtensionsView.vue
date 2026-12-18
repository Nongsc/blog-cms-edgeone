<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  CircleCheck,
  Delete,
  Document,
  MagicStick,
  Plus,
  Refresh,
  Setting,
} from '@element-plus/icons-vue'
import { api } from '@/api/client'
import { useUiStore } from '@/store/modules/cmsUi'
import { useWorkspaceStore } from '@/store/modules/cmsWorkspace'

const ui = useUiStore()
const ws = useWorkspaceStore()
const router = useRouter()

const view = ref<any>(null)
const loading = ref(true)
const error = ref('')
const busy = ref('')

const themeForm = reactive({ name: '', version: '' })
const addonForm = reactive({ name: '', version: '' })

function themeKey(theme: any) {
  return `theme:${theme.packageName}`
}

function addonKey(addon: any) {
  return `addon:${addon.packageName}`
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    view.value = await api<any>('/extensions')
  } catch (err) {
    error.value = ui.errorMessage(err, '主题与插件信息加载失败')
  } finally {
    loading.value = false
  }
}

async function switchTheme(theme: any) {
  if (busy.value) return
  const ok = await ui.confirm({
    title: '切换主题',
    message: `将把 valaxy.config.ts 中的 theme 切换为「${theme.name}」（${theme.packageName}）。\n\n不同主题的 themeConfig 结构可能不同，切换后可能需要按新主题的文档调整 themeConfig 与类型导入。改动先写入草稿集，在草稿集提交并推送后由 Makers 重新构建生效。`,
    confirmText: '切换并写入草稿',
  })
  if (!ok) return
  busy.value = themeKey(theme)
  try {
    view.value = await api<any>('/extensions/theme', { method: 'POST', body: { theme: theme.name } })
    ui.toast(`已切换到主题 ${theme.name}，配置已写入草稿集`)
    await ws.refresh()
  } catch (err) {
    ui.notifyError(err, '切换主题失败')
  } finally {
    busy.value = ''
  }
}

async function installTheme() {
  if (busy.value) return
  const name = themeForm.name.trim()
  if (!name) {
    ui.toast('请输入主题包名，例如 valaxy-theme-yun', 'warn')
    return
  }
  const ok = await ui.confirm({
    title: '安装主题并切换',
    message: `将安装主题包 ${name}${themeForm.version.trim() ? `（版本 ${themeForm.version.trim()}）` : ''}，把依赖加入 package.json，并把 valaxy.config.ts 的 theme 切换为它。\n\n主题包是第三方 npm 包，会在构建时被安装和执行，请确认来源可信。改动先写入草稿集，提交并推送后由 Makers 重新构建生效。`,
    confirmText: '安装并切换',
  })
  if (!ok) return
  busy.value = 'install-theme'
  try {
    const data = await api<any>('/extensions/install', {
      method: 'POST',
      body: { kind: 'theme', name, version: themeForm.version.trim(), activate: true },
    })
    view.value = data
    themeForm.name = ''
    themeForm.version = ''
    ui.toast(`主题 ${data.result?.installed || name} 已安装并切换（已写入草稿集）`)
    await ws.refresh()
  } catch (err) {
    ui.notifyError(err, '安装主题失败')
  } finally {
    busy.value = ''
  }
}

async function toggleAddon(addon: any, enabled: boolean) {
  if (busy.value) return
  if (enabled) {
    const ok = await ui.confirm({
      title: '启用插件',
      message: `将在 valaxy.config.ts 的 addons 中加入 '${addon.packageName}'。\n\n插件是第三方 npm 包，会在构建时被安装和执行，请确认来源可信。改动先写入草稿集，提交并推送后由 Makers 重新构建生效。`,
      confirmText: '启用并写入草稿',
    })
    if (!ok) return
  }
  busy.value = addonKey(addon)
  try {
    view.value = await api<any>('/extensions/addons', {
      method: 'POST',
      body: { name: addon.packageName, enabled },
    })
    ui.toast(`插件 ${addon.packageName} 已${enabled ? '启用' : '停用'}，配置已写入草稿集`)
    await ws.refresh()
  } catch (err) {
    ui.notifyError(err, enabled ? '启用插件失败' : '停用插件失败')
  } finally {
    busy.value = ''
  }
}

async function installAddon() {
  if (busy.value) return
  const name = addonForm.name.trim()
  if (!name) {
    ui.toast('请输入插件包名，例如 valaxy-addon-meting', 'warn')
    return
  }
  const ok = await ui.confirm({
    title: '安装插件并启用',
    message: `将安装插件包 ${name}${addonForm.version.trim() ? `（版本 ${addonForm.version.trim()}）` : ''}，把依赖加入 package.json，并把 '${name}' 加入 valaxy.config.ts 的 addons。\n\n插件是第三方 npm 包，会在构建时被安装和执行，请确认来源可信。改动先写入草稿集，提交并推送后由 Makers 重新构建生效。`,
    confirmText: '安装并启用',
  })
  if (!ok) return
  busy.value = 'install-addon'
  try {
    const data = await api<any>('/extensions/install', {
      method: 'POST',
      body: { kind: 'addon', name, version: addonForm.version.trim(), activate: true },
    })
    view.value = data
    addonForm.name = ''
    addonForm.version = ''
    ui.toast(`插件 ${data.result?.installed || name} 已安装并启用（已写入草稿集）`)
    await ws.refresh()
  } catch (err) {
    ui.notifyError(err, '安装插件失败')
  } finally {
    busy.value = ''
  }
}

async function uninstall(item: any, kind: 'theme' | 'addon') {
  if (busy.value) return
  const ok = await ui.confirm({
    title: kind === 'theme' ? '卸载主题' : '卸载插件',
    message: kind === 'theme'
      ? `将卸载主题包 ${item.packageName}，并从 package.json 中移除依赖。\n\n当前正在使用的主题不能卸载，请先切换到其它主题。`
      : `将卸载插件包 ${item.packageName}，从 addons 配置中移除（如已启用）并从 package.json 中删除依赖。`,
    confirmText: '确认卸载',
    danger: true,
  })
  if (!ok) return
  busy.value = `uninstall:${item.packageName}`
  try {
    view.value = await api<any>('/extensions/uninstall', {
      method: 'POST',
      body: { kind, name: item.packageName },
    })
    ui.toast(`已卸载 ${item.packageName}（已写入草稿集）`)
    await ws.refresh()
  } catch (err) {
    ui.notifyError(err, '卸载失败')
  } finally {
    busy.value = ''
  }
}

onMounted(load)
</script>

<template>
  <div class="cms-page">
    <div class="cms-page-head">
      <div class="cms-page-head__main">
        <h2 class="cms-page-title">主题与插件</h2>
        <p class="cms-page-desc">
          Valaxy 的主题与插件都是 npm 包：主题包名为 valaxy-theme-*，插件（Addons）包名为 valaxy-addon-*。
          这里可以安装包，并同步更新 valaxy.config.ts 的 theme / addons 配置，不用再手动改 package.json 与配置。
        </p>
      </div>
      <div class="cms-page-actions">
        <el-button :icon="Document" @click="router.push('/config')">站点配置源码</el-button>
        <el-button :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
      </div>
    </div>

    <el-alert type="warning" :closable="false" show-icon title="改动先写入草稿集，提交并推送后由 Makers 重新构建生效">
      <template #default>
        安装 / 卸载会修改 GitHub 上仓库的 package.json（仅限 valaxy-theme-* / valaxy-addon-* 依赖），切换主题 / 启用停用插件会修改 valaxy.config.ts。
        这些改动都会通过 GitHub API 进入「草稿集」，在草稿集提交并推送后，构建平台的 <span class="cms-mono">pnpm install</span> 会自动安装新增依赖并重新构建生效，<b>不需要本地仓库或手动执行 pnpm install</b>。
        安装 / 卸载依赖时，系统会自动确保仓库 <span class="cms-mono">.npmrc</span> 中 <span class="cms-mono">frozen-lockfile=false</span>，让 CI 能解析 package.json 中的新依赖；若平台在构建设置里显式强制了 <span class="cms-mono">--frozen-lockfile</span>，请去掉该参数（安装命令保持 <span class="cms-mono">pnpm install</span> 即可）。
        主题 / 插件是第三方代码，会在构建时被安装和执行，请只安装可信来源的包。
      </template>
    </el-alert>

    <el-card v-if="loading && !view" shadow="never">
      <el-skeleton :rows="6" animated />
    </el-card>
    <el-alert v-else-if="error" type="error" :closable="false" show-icon title="主题与插件信息加载失败">
      <div class="cms-row cms-row--between">
        <span>{{ error }}</span>
        <el-button size="small" @click="load">重试</el-button>
      </div>
    </el-alert>

    <template v-else-if="view">
      <el-alert v-if="!view.hasConfig || !view.configFound" type="warning" :closable="false" show-icon title="无法解析 valaxy.config.ts">
        <template #default>
          没有找到可识别的 <span class="cms-mono">defineValaxyConfig({...})</span> 配置对象，自动切换主题 / 插件不可用。
          {{ view.configError ? `（${view.configError}）` : '' }}
          你仍然可以在「站点配置源码」中手动编辑。
        </template>
      </el-alert>
      <el-alert v-if="view.packageError" type="error" :closable="false" show-icon :title="`package.json 解析失败：${view.packageError}`" />
      <el-alert v-if="view.missingAddons?.length" type="warning" :closable="false" show-icon :title="`配置中引用了未安装的插件：${view.missingAddons.join('、')}`" />
      <el-alert v-if="view.hasDraft" type="info" :closable="false" show-icon title="有尚未提交的主题 / 插件改动">
        <template #default>
          草稿文件：<span class="cms-mono">{{ view.draftFiles.join('、') }}</span>
          <el-button link type="primary" @click="router.push('/changeset')">前往草稿集提交</el-button>
        </template>
      </el-alert>

      <div class="cms-grid cms-grid--2 ext-grid">
        <el-card shadow="never">
          <template #header>
            <div class="cms-card-header">
              <el-icon><MagicStick /></el-icon>
              <span>主题</span>
              <el-tag v-if="view.activeTheme" size="small" type="success">当前：{{ view.activeTheme }}</el-tag>
              <el-tag v-else size="small" type="warning">未识别到主题</el-tag>
            </div>
          </template>
          <p class="cms-muted cms-small ext-tip">
            一个站点同时只使用一个主题。已安装的主题可以直接切换；未安装的包在下方输入包名安装。
          </p>
          <el-empty v-if="!view.installedThemes.length" :image-size="64" description="还没有安装主题包" />
          <div v-else class="ext-list">
            <div
              v-for="theme in view.installedThemes"
              :key="theme.packageName"
              class="ext-item"
              :class="{ 'is-active': theme.active }"
            >
              <div class="cms-grow">
                <div class="ext-title">
                  <b>{{ theme.name }}</b>
                  <el-tag v-if="theme.active" type="success" size="small">当前主题</el-tag>
                </div>
                <div class="cms-mono cms-muted">{{ theme.packageName }} · {{ theme.version }}</div>
              </div>
              <div class="ext-actions">
                <el-button
                  v-if="!theme.active"
                  size="small"
                  type="primary"
                  :loading="busy === themeKey(theme)"
                  :disabled="Boolean(busy) && busy !== themeKey(theme)"
                  @click="switchTheme(theme)"
                >
                  切换到此主题
                </el-button>
                <el-button
                  v-if="!theme.active"
                  size="small"
                  link
                  type="danger"
                  :icon="Delete"
                  :loading="busy === `uninstall:${theme.packageName}`"
                  :disabled="Boolean(busy) && busy !== `uninstall:${theme.packageName}`"
                  @click="uninstall(theme, 'theme')"
                >
                  卸载
                </el-button>
              </div>
            </div>
          </div>

          <el-divider content-position="left">安装主题</el-divider>
          <el-form :model="themeForm" label-position="top" @submit.prevent>
            <el-row :gutter="12">
              <el-col :xs="24" :sm="14">
                <el-form-item label="主题包名">
                  <el-input
                    v-model="themeForm.name"
                    class="cms-mono"
                    placeholder="valaxy-theme-xxx（也可只填短名，如 yun）"
                    clearable
                    autocomplete="off"
                  />
                </el-form-item>
              </el-col>
              <el-col :xs="24" :sm="10">
                <el-form-item label="版本（可选）">
                  <el-input
                    v-model="themeForm.version"
                    class="cms-mono"
                    placeholder="留空自动匹配 valaxy 核心版本"
                    clearable
                    autocomplete="off"
                  />
                </el-form-item>
              </el-col>
            </el-row>
          </el-form>
          <div class="cms-row">
            <el-button type="primary" :icon="Plus" :loading="busy === 'install-theme'" :disabled="Boolean(busy) && busy !== 'install-theme'" @click="installTheme">
              安装并切换主题
            </el-button>
            <span class="cms-muted cms-small">未安装时从 npm 解析版本并写入 package.json；已安装时直接切换。</span>
          </div>
        </el-card>

        <el-card shadow="never">
          <template #header>
            <div class="cms-card-header">
              <el-icon><Setting /></el-icon>
              <span>插件（Addons）</span>
              <el-tag size="small" type="info">已安装 {{ view.installedAddons.length }}</el-tag>
              <el-tag v-if="view.enabledAddons.length" size="small" type="success">已启用 {{ view.enabledAddons.length }}</el-tag>
            </div>
          </template>
          <p class="cms-muted cms-small ext-tip">
            一个站点可以同时启用多个插件。启用会在配置的 <span class="cms-mono">addons</span> 数组中加入插件包名（字符串简写）；需要传入选项时，可在「站点配置源码」中改成 addonXxx({...}) 写法。
          </p>
          <el-empty v-if="!view.installedAddons.length" :image-size="64" description="还没有安装插件包" />
          <div v-else class="ext-list">
            <div
              v-for="addon in view.installedAddons"
              :key="addon.packageName"
              class="ext-item"
              :class="{ 'is-active': addon.enabled }"
            >
              <div class="cms-grow">
                <div class="ext-title">
                  <b class="cms-mono">{{ addon.packageName }}</b>
                  <el-tag :type="addon.enabled ? 'success' : 'info'" size="small">{{ addon.enabled ? '已启用' : '未启用' }}</el-tag>
                </div>
                <div class="cms-mono cms-muted">版本 {{ addon.version }}</div>
              </div>
              <div class="ext-actions">
                <el-switch
                  :model-value="addon.enabled"
                  :loading="busy === addonKey(addon)"
                  :disabled="Boolean(busy) && busy !== addonKey(addon)"
                  inline-prompt
                  active-text="开"
                  inactive-text="关"
                  @change="toggleAddon(addon, Boolean($event))"
                />
                <el-button
                  size="small"
                  link
                  type="danger"
                  :icon="Delete"
                  :loading="busy === `uninstall:${addon.packageName}`"
                  :disabled="Boolean(busy) && busy !== `uninstall:${addon.packageName}`"
                  @click="uninstall(addon, 'addon')"
                >
                  卸载
                </el-button>
              </div>
            </div>
          </div>

          <el-divider content-position="left">安装插件</el-divider>
          <el-form :model="addonForm" label-position="top" @submit.prevent>
            <el-row :gutter="12">
              <el-col :xs="24" :sm="14">
                <el-form-item label="插件包名">
                  <el-input
                    v-model="addonForm.name"
                    class="cms-mono"
                    placeholder="valaxy-addon-xxx"
                    clearable
                    autocomplete="off"
                  />
                </el-form-item>
              </el-col>
              <el-col :xs="24" :sm="10">
                <el-form-item label="版本（可选）">
                  <el-input
                    v-model="addonForm.version"
                    class="cms-mono"
                    placeholder="留空使用 npm 最新版本"
                    clearable
                    autocomplete="off"
                  />
                </el-form-item>
              </el-col>
            </el-row>
          </el-form>
          <div class="cms-row">
            <el-button type="primary" :icon="Plus" :loading="busy === 'install-addon'" :disabled="Boolean(busy) && busy !== 'install-addon'" @click="installAddon">
              安装并启用插件
            </el-button>
            <span class="cms-muted cms-small">未安装时从 npm 解析版本并写入 package.json；已安装时直接启用。</span>
          </div>
        </el-card>
      </div>

      <el-card shadow="never">
        <template #header>
          <div class="cms-card-header">
            <el-icon><CircleCheck /></el-icon>
            <span>生效流程</span>
            <el-tag v-if="view.coreVersion" size="small" type="info" effect="plain">valaxy {{ view.coreVersion }}</el-tag>
            <el-tag :type="view.nonFrozenInstall ? 'success' : 'info'" size="small" effect="plain">
              {{ view.nonFrozenInstall ? 'CI 可自动安装新依赖' : '安装依赖时自动写入 .npmrc' }}
            </el-tag>
          </div>
        </template>
        <ol class="ext-steps">
          <li><b>安装 / 切换 / 启停</b>：在「主题与插件」操作后，改动自动写入草稿集（<span class="cms-mono">package.json</span>、<span class="cms-mono">valaxy.config.ts</span>，以及需要时的 <span class="cms-mono">.npmrc</span>）。</li>
          <li><b>提交并推送</b>：前往草稿集提交，生成一个 commit 通过 GitHub API 推送到内容仓库。</li>
          <li><b>构建平台重新构建</b>：平台的 <span class="cms-mono">pnpm install</span> 会根据 package.json 安装新增的主题 / 插件包（系统已自动确保 <span class="cms-mono">.npmrc</span> 中 <span class="cms-mono">frozen-lockfile=false</span>，CI 可重新解析依赖），再按新的 <span class="cms-mono">theme</span> / <span class="cms-mono">addons</span> 配置构建。</li>
          <li><b>确认结果</b>：在「部署记录」查看状态；失败时前往 Makers 控制台查看构建日志。</li>
        </ol>
        <el-alert
          v-if="!view.themeEditable && view.hasConfig"
          class="cms-mt"
          type="info"
          :closable="false"
          show-icon
          title="当前 valaxy.config.ts 的 theme 不是字符串字面量（旧式主题函数写法），主题切换按钮会提示手动调整。"
        />
        <div class="cms-row cms-mt">
          <el-button type="primary" @click="router.push('/changeset')">前往草稿集提交</el-button>
          <el-button @click="router.push('/config')">打开 valaxy.config.ts 源码</el-button>
          <span v-if="view.hasDraft" class="cms-muted cms-small">待提交：{{ view.draftFiles.join('、') }}</span>
        </div>
      </el-card>
    </template>
  </div>
</template>

<style scoped>
.ext-grid {
  align-items: start;
}

.ext-tip {
  margin: 0 0 10px;
  line-height: 1.6;
}

.ext-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ext-item {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 12px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  transition: border-color 0.15s, background 0.15s;
}

.ext-item.is-active {
  border-color: var(--el-color-primary-light-5);
  background: var(--el-color-primary-light-9);
}

.ext-title {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 13px;
  line-height: 1.5;
}

.ext-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ext-steps {
  margin: 0;
  padding-left: 20px;
  color: var(--el-text-color-regular);
  font-size: 13px;
  line-height: 1.9;
}

.ext-steps li + li {
  margin-top: 2px;
}
</style>
