<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleCheck,
  CircleCheckFilled,
  Cloudy,
  Connection,
  CopyDocument,
  Cpu,
  DataBoard,
  Finished,
  Hide,
  Refresh,
  Setting,
  View,
} from '@element-plus/icons-vue'
import { api } from '@/api/client'
import { useUiStore } from '@/store/modules/cmsUi'
import { useWorkspaceStore } from '@/store/modules/cmsWorkspace'

const router = useRouter()
const ui = useUiStore()
const ws = useWorkspaceStore()

const loading = ref(true)
const loadError = ref('')
const data = ref<any>(null)
const step = ref(1)
const savingStep = ref(false)
const repoForm = reactive({ repo: '', branch: 'main', token: '' })
const verifying = ref(false)
const verifyError = ref('')
const detectBusy = ref(false)
const detectError = ref('')
const detection = ref<any>(null)
const selectedFramework = ref('valaxy')
const confirmBusy = ref(false)
const indexBusy = ref(false)
const indexResult = ref<any>(null)
const indexError = ref('')
const completeBusy = ref(false)
const completeError = ref('')
const showToken = ref(false)

const steps = [
  { n: 1, label: '选择 Git 平台', desc: 'GitHub' },
  { n: 2, label: '填写仓库', desc: '令牌 + 仓库校验' },
  { n: 3, label: '确定框架类型', desc: '探测后需确认' },
  { n: 4, label: '系统配置', desc: 'COS / Webhook / 索引' },
]

const defaultWebhookEvents = ['deployment.created', 'deployment.succeeded', 'deployment.failed']

const pathRows: Array<{ usage: string; path: string; format: string; mode: string; tag: 'success' | 'primary' }> = [
  { usage: '文章', path: 'pages/posts/', format: 'MD + YAML', mode: '表单 + Monaco', tag: 'success' },
  { usage: '独立页面', path: 'pages/', format: 'MD + YAML', mode: '表单 + Monaco', tag: 'success' },
  { usage: '站点配置', path: 'site.config.ts', format: 'TypeScript', mode: '源码编辑', tag: 'primary' },
  { usage: '框架配置', path: 'valaxy.config.ts', format: 'TypeScript', mode: '源码编辑', tag: 'primary' },
  { usage: '字段契约', path: 'schema/frontmatter.yaml', format: 'YAML', mode: '表单', tag: 'success' },
]

const state = computed(() => data.value?.state || {})
const repoInfo = computed(() => data.value?.repo || {})
const storageConfigured = computed(() => Boolean(data.value?.storageConfigured))
const completed = computed(() => Boolean(state.value?.completed))
const evidence = computed<string[]>(() => detection.value?.evidence || state.value?.evidence || [])
const detectedFramework = computed(() => detection.value?.framework || state.value?.detectedFramework || null)
const confidence = computed(() => detection.value?.confidence ?? state.value?.frameworkConfidence ?? null)
const webhook = computed(() => data.value?.webhook || null)

const frameworks = computed(() => [
  { id: 'valaxy', name: 'Valaxy', implemented: true, tier: 2, description: 'Tier 2 · 配置为 TS，走源码编辑；文章 frontmatter 仍表单化。', paths: 'valaxy.config.ts · site.config.ts · pages/posts/*.md' },
  { id: 'hexo', name: 'Hexo', implemented: false, tier: 1, description: 'Tier 1 · _config.yml 可完整表单化（本期仅保留扩展位）。', paths: '_config.yml · source/_posts/*.md' },
  { id: 'astro', name: 'Astro', implemented: false, tier: 2, description: 'Tier 2 · astro.config.mjs（本期仅保留扩展位）。', paths: 'src/content/*.md · src/content.config.ts' },
])

function hydrate() {
  const current = data.value?.state || {}
  step.value = Math.min(4, Math.max(1, Number(current.step) || 1))
  if (current.completed) step.value = 4
  repoForm.repo = data.value?.repo?.repo || current.repo || ''
  repoForm.branch = data.value?.repo?.branch || 'main'
  repoForm.token = ''
  selectedFramework.value = current.detectedFramework && ['valaxy', 'hexo', 'astro'].includes(current.detectedFramework)
    ? (current.detectedFramework === 'valaxy' ? 'valaxy' : 'valaxy')
    : 'valaxy'
  detection.value = current.detectedFramework
    ? {
        framework: current.detectedFramework,
        confidence: current.frameworkConfidence || 0.3,
        evidence: current.evidence || [],
        implemented: current.detectedFramework === 'valaxy',
      }
    : null
}

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    data.value = await api<any>('/onboarding/state')
    hydrate()
  } catch (err) {
    loadError.value = ui.errorMessage(err, '初始化向导加载失败')
  } finally {
    loading.value = false
  }
}

async function persistStep(target: number) {
  if (savingStep.value) return
  savingStep.value = true
  try {
    const result = await api<any>('/onboarding/step', { method: 'POST', body: { step: target } })
    data.value.state = result.state
    step.value = target
  } catch (err) {
    ui.notifyError(err, '保存向导步骤失败')
  } finally {
    savingStep.value = false
  }
}

async function nextFromPlatform() {
  await persistStep(2)
}

async function prevStep() {
  if (step.value <= 1) return
  await persistStep(step.value - 1)
}

async function verifyRepo() {
  if (verifying.value) return
  verifyError.value = ''
  verifying.value = true
  try {
    const result = await api<any>('/onboarding/verify-repo', {
      method: 'POST',
      body: {
        repo: repoForm.repo.trim(),
        branch: repoForm.branch.trim() || 'main',
        ...(repoForm.token.trim() ? { token: repoForm.token.trim() } : {}),
      },
    })
    data.value.state = result.state
    data.value.repo = { ...(data.value.repo || {}), ...result.repo, hasToken: true, framework: data.value.repo?.framework || 'valaxy' }
    repoForm.token = ''
    step.value = 3
    ui.toast('仓库与写权限校验通过，开始探测框架类型')
    await detectFramework()
    await ws.refresh()
  } catch (err) {
    verifyError.value = ui.errorMessage(err, '仓库校验失败')
  } finally {
    verifying.value = false
  }
}

async function detectFramework() {
  if (detectBusy.value) return
  detectBusy.value = true
  detectError.value = ''
  try {
    const result = await api<any>('/onboarding/detect-framework', { method: 'POST' })
    data.value.state = result.state
    detection.value = result.detection
    selectedFramework.value = 'valaxy'
    ui.toast(`探测到 ${result.detection.framework}（置信度 ${Math.round(result.detection.confidence * 100)}%），请确认`)
  } catch (err) {
    detectError.value = ui.errorMessage(err, '框架探测失败')
  } finally {
    detectBusy.value = false
  }
}

async function confirmFramework() {
  if (confirmBusy.value) return
  confirmBusy.value = true
  detectError.value = ''
  try {
    const result = await api<any>('/onboarding/confirm-framework', {
      method: 'POST',
      body: { framework: selectedFramework.value },
    })
    data.value.state = result.state
    step.value = 4
    ui.toast('框架类型已确认：Valaxy')
  } catch (err) {
    detectError.value = ui.errorMessage(err, '确认框架失败')
  } finally {
    confirmBusy.value = false
  }
}

async function copy(value: string, label: string) {
  try {
    await navigator.clipboard.writeText(value)
  } catch {
    const area = document.createElement('textarea')
    area.value = value
    document.body.appendChild(area)
    area.select()
    document.execCommand('copy')
    document.body.removeChild(area)
  }
  ui.toast(label)
}

async function buildIndex() {
  if (indexBusy.value) return
  indexBusy.value = true
  indexError.value = ''
  indexResult.value = null
  try {
    const result = await api<any>('/projection/rebuild', { method: 'POST' })
    indexResult.value = result
    ui.toast(`首次索引完成：读取 ${result.readFiles ?? 0} 个文件，写入 ${result.writtenRows ?? 0} 行`)
    await ws.refresh()
    try {
      const stateData = await api<any>('/onboarding/state')
      data.value.state = stateData.state
    } catch {
      // ignore
    }
  } catch (err) {
    indexError.value = ui.errorMessage(err, '首次索引失败')
  } finally {
    indexBusy.value = false
  }
}

async function finishOnboardingAction() {
  if (completed.value) {
    await router.push('/')
    return
  }
  await complete()
}

async function complete() {
  if (completeBusy.value) return
  if (!storageConfigured.value) {
    const ok = await ui.confirm({
      title: 'COS 尚未配置',
      message: '没有 COS 也可以写作和提交文章，但图片上传、图片库和封面选择不可用。确定现在完成初始化吗？以后可以在系统设置里补齐。',
      confirmText: '仍然完成',
    })
    if (!ok) return
  }
  completeBusy.value = true
  completeError.value = ''
  try {
    const result = await api<any>('/onboarding/complete', { method: 'POST' })
    data.value.state = result.state
    ui.toast('初始化完成')
    if (result.warning) {
      ui.toast(result.warning, 'warn', 5000)
    }
    await ws.refresh()
    await router.push('/')
  } catch (err) {
    completeError.value = ui.errorMessage(err, '完成初始化失败')
  } finally {
    completeBusy.value = false
  }
}

function goSettings(section?: string, message?: string) {
  if (message) ui.toast(message, 'info')
  // 系统设置使用 Tab 切换配置表单，?section= 会直接激活对应 Tab。
  router.push(section ? { path: '/settings', query: { section } } : '/settings')
}

onMounted(load)
</script>

<template>
  <div class="cms-page">
    <div class="cms-page-head">
      <div class="cms-page-head__main">
        <h2 class="cms-page-title">初始化向导</h2>
        <p class="cms-page-desc">首次使用或更换仓库时进入。进度可回退、持久化；框架探测结果必须由你确认。</p>
        <p class="cms-muted cms-small cms-mt-sm">O-01 ~ O-06 · 四步向导 · 探测不得静默猜测</p>
      </div>
      <div class="cms-page-actions">
        <el-button v-if="completed" :icon="ArrowRight" @click="router.push('/')">返回概览</el-button>
      </div>
    </div>

    <el-card v-if="loading" shadow="never">
      <el-skeleton :rows="7" animated />
    </el-card>

    <el-alert v-else-if="loadError" type="error" :closable="false" show-icon :title="loadError">
      <el-button size="small" class="cms-mt-sm" @click="load">重试</el-button>
    </el-alert>

    <template v-else>
      <el-alert v-if="completed" type="success" :closable="false" show-icon title="初始化已完成">
        你可以随时回来核对仓库、框架、COS 与 Webhook；继续修改不会撤销已有文章投影。
      </el-alert>
      <el-alert v-if="data?.demo" type="info" :closable="false" show-icon title="演示模式">
        演示环境已经预置绑定好的仓库与完成状态，因此这里显示为已完成。你仍然可以按步骤重新验证；不会连接真实 GitHub 或 COS。
      </el-alert>

      <el-card shadow="never" class="wizard-card">
        <template #header>
          <el-steps :active="step - 1" align-center finish-status="success" class="wizard-steps">
            <el-step v-for="item in steps" :key="item.n" :title="item.label" :description="item.desc" />
          </el-steps>
        </template>

        <!-- Step 1 -->
        <div v-if="step === 1" class="wizard-body">
          <h3 class="wizard-title">选择 Git 平台</h3>
          <p class="wizard-sub">内容仓库是唯一事实来源。本期仅实现 GitHub；其他平台保留 UI 占位，不会偷偷启用。</p>
          <div class="option-grid">
            <el-card shadow="never" class="option-card option-card--selected">
              <div class="option-head">
                <el-icon :size="20"><Connection /></el-icon>
                <b>GitHub</b>
                <el-tag type="success" size="small">已支持</el-tag>
                <span class="cms-grow" />
                <el-icon class="option-check"><CircleCheckFilled /></el-icon>
              </div>
              <p>细粒度 PAT、Contents + Trees API、主分支 push 自动触发 Makers 部署。</p>
            </el-card>
            <el-card shadow="never" class="option-card option-card--disabled">
              <div class="option-head">
                <b>Gitee</b>
                <el-tag type="info" size="small">未实现</el-tag>
              </div>
              <p>本期仅保留扩展位。</p>
            </el-card>
            <el-card shadow="never" class="option-card option-card--disabled">
              <div class="option-head">
                <b>Gitea</b>
                <el-tag type="info" size="small">未实现</el-tag>
              </div>
              <p>本期仅保留扩展位。</p>
            </el-card>
          </div>
          <div class="wizard-actions">
            <span class="cms-grow" />
            <el-button type="primary" :loading="savingStep" :disabled="savingStep" @click="nextFromPlatform">
              下一步
              <el-icon class="el-icon--right"><ArrowRight /></el-icon>
            </el-button>
          </div>
        </div>

        <!-- Step 2 -->
        <div v-else-if="step === 2" class="wizard-body">
          <h3 class="wizard-title">填写仓库与 Token</h3>
          <p class="wizard-sub">Token 会先用 GitHub API 验证仓库与写权限；读不到/写不了/分支不是默认分支都会给出明确原因。</p>
          <el-alert v-if="verifyError" type="error" :closable="false" show-icon :title="verifyError" class="wizard-alert" />
          <el-form label-position="top" class="repo-form" @submit.prevent="verifyRepo">
            <el-form-item label="仓库地址" required>
              <el-input
                id="onb-repo"
                v-model="repoForm.repo"
                class="cms-mono"
                placeholder="owner/repo 或 https://github.com/owner/repo"
                :disabled="verifying"
              />
              <div class="cms-muted cms-small form-tip">格式 owner/repo。不要填写博客前台域名。</div>
            </el-form-item>
            <el-form-item label="目标分支" required>
              <el-input id="onb-branch" v-model="repoForm.branch" class="cms-mono" placeholder="main" :disabled="verifying" />
              <div class="cms-muted cms-small form-tip">
                必须使用仓库默认分支；否则后台提交不会自动触发 Makers 部署（11.1）。
              </div>
            </el-form-item>
            <el-form-item label="GitHub Token" :required="!repoInfo.hasToken" class="form-span">
              <el-input
                id="onb-token"
                v-model="repoForm.token"
                class="cms-mono"
                :type="showToken ? 'text' : 'password'"
                :placeholder="repoInfo.hasToken ? '已配置（系统设置，不回显）；留空保持' : '输入细粒度 PAT（仅内容读写）'"
                autocomplete="new-password"
                :disabled="verifying"
              >
                <template #suffix>
                  <el-icon
                    class="token-toggle"
                    role="button"
                    tabindex="-1"
                    title="显示/隐藏 Token"
                    @click="showToken = !showToken"
                  >
                    <View v-if="!showToken" />
                    <Hide v-else />
                  </el-icon>
                </template>
              </el-input>
              <div class="cms-muted cms-small form-tip">
                Token 仅以 AES-256-GCM 密文存储，GET 永不返回明文；不会进入 Git 仓库或前端产物。
              </div>
            </el-form-item>
          </el-form>
          <div class="wizard-actions">
            <el-button :icon="ArrowLeft" :disabled="verifying" @click="prevStep">上一步</el-button>
            <span class="cms-grow" />
            <el-button type="primary" :icon="CircleCheck" :loading="verifying" :disabled="verifying" @click="verifyRepo">
              验证仓库并继续
            </el-button>
          </div>
        </div>

        <!-- Step 3 -->
        <div v-else-if="step === 3" class="wizard-body">
          <h3 class="wizard-title">确定框架类型</h3>
          <p class="wizard-sub">探测结果必须由你确认。默认 Valaxy；探测到错误路径类型会让后台往错误路径写文件。</p>
          <el-alert v-if="detectError" type="error" :closable="false" show-icon :title="detectError" class="wizard-alert" />
          <el-card v-if="!detection" shadow="never" class="detect-empty">
            <el-empty :image-size="72" description="还没有探测结果">
              <p class="cms-muted cms-small">点击按钮读取仓库文件树与配置文件特征。不会修改仓库。</p>
              <el-button type="primary" :icon="Refresh" :loading="detectBusy" :disabled="detectBusy" @click="detectFramework">
                开始探测
              </el-button>
            </el-empty>
          </el-card>
          <template v-else>
            <el-alert
              :type="detectedFramework === 'valaxy' ? 'success' : 'warning'"
              :closable="false"
              show-icon
              :title="`探测到 ${detectedFramework}，置信度 ${confidence !== null ? `${Math.round(Number(confidence) * 100)}%` : '未知'}`"
            >
              <div class="cms-row detect-evidence">
                <span>依据：</span>
                <el-tag v-for="item in evidence" :key="item" type="info" size="small" class="cms-mono">{{ item }}</el-tag>
              </div>
              <div v-if="detectedFramework !== 'valaxy'" class="cms-mt-sm">
                当前只实现 Valaxy 适配器。若你确认该仓库实际使用 Valaxy 兼容路径，可以继续选择 Valaxy；否则请更换仓库或扩展适配器。
              </div>
            </el-alert>
            <el-radio-group v-model="selectedFramework" class="framework-options cms-mt" :disabled="detectBusy">
              <el-radio
                v-for="framework in frameworks"
                :key="framework.id"
                :value="framework.id"
                :disabled="!framework.implemented"
                border
                class="framework-radio"
              >
                <span class="framework-radio__body">
                  <span class="option-head">
                    <el-icon :size="18"><Cpu /></el-icon>
                    <b>{{ framework.name }}</b>
                    <el-tag v-if="framework.implemented" type="success" size="small">Tier {{ framework.tier }} · 可用</el-tag>
                    <el-tag v-else type="info" size="small">未实现</el-tag>
                  </span>
                  <span class="framework-desc">{{ framework.description }}</span>
                  <span class="framework-paths cms-mono">{{ framework.paths }}</span>
                </span>
              </el-radio>
            </el-radio-group>
            <div class="detect-again">
              <el-button size="small" :icon="Refresh" :loading="detectBusy" :disabled="detectBusy" @click="detectFramework">
                重新探测
              </el-button>
              <span class="cms-muted cms-small">探测只读取仓库，不会写入任何文件。</span>
            </div>
            <el-table :data="pathRows" size="small" class="path-table">
              <el-table-column label="用途" prop="usage" width="110" />
              <el-table-column label="路径 / 文件" prop="path" min-width="180">
                <template #default="{ row }">
                  <span class="cms-mono">{{ row.path }}</span>
                </template>
              </el-table-column>
              <el-table-column label="格式" prop="format" width="130" />
              <el-table-column label="编辑方式" width="150">
                <template #default="{ row }">
                  <el-tag :type="row.tag" size="small">{{ row.mode }}</el-tag>
                </template>
              </el-table-column>
            </el-table>
          </template>
          <div class="wizard-actions">
            <el-button :icon="ArrowLeft" :disabled="confirmBusy" @click="prevStep">上一步</el-button>
            <span class="cms-grow" />
            <el-button
              type="primary"
              :icon="Check"
              :loading="confirmBusy"
              :disabled="confirmBusy || detectBusy || !detection"
              @click="confirmFramework"
            >
              确认框架并继续
            </el-button>
          </div>
        </div>

        <!-- Step 4 -->
        <div v-else class="wizard-body">
          <h3 class="wizard-title">系统配置</h3>
          <p class="wizard-sub">配置对象存储、Webhook 与首次索引。COS 可以稍后补齐，但图片上传与缩略图依赖它。</p>
          <el-alert v-if="completeError" type="error" :closable="false" show-icon :title="completeError" class="wizard-alert" />
          <div class="system-config-grid">
            <el-card shadow="never">
              <template #header>
                <div class="cms-card-header">
                  <el-icon><Cloudy /></el-icon>
                  <span>对象存储（腾讯云 COS）</span>
                  <span class="cms-grow" />
                  <el-tag :type="storageConfigured ? 'success' : 'warning'" size="small">
                    {{ storageConfigured ? '已配置' : '待配置' }}
                  </el-tag>
                </div>
              </template>
              <template v-if="storageConfigured">
                <el-descriptions :column="1" border size="small">
                  <el-descriptions-item label="Bucket">
                    <span class="cms-mono">{{ data?.storage?.bucket || '演示模式' }}</span>
                  </el-descriptions-item>
                  <el-descriptions-item label="自定义域名">
                    <span class="cms-mono">{{ data?.storage?.customDomain || '演示模式' }}</span>
                  </el-descriptions-item>
                  <el-descriptions-item label="路径前缀">
                    <span class="cms-mono">{{ data?.storage?.prefix || 'blog/' }}</span>
                  </el-descriptions-item>
                </el-descriptions>
                <p class="cms-muted cms-small cms-mt">公有读私有写；上传由服务端签名直传，删除前会做引用检查。</p>
              </template>
              <template v-else>
                <p class="cms-muted cms-small">没有 COS 也可以写作和提交文章，但图片上传、图片库和封面选择不可用。</p>
                <el-button class="cms-mt" :icon="Setting" @click="goSettings('storage', '配置 COS 后请回到向导完成初始化')">
                  去系统设置配置 COS
                </el-button>
              </template>
            </el-card>

            <el-card shadow="never">
              <template #header>
                <div class="cms-card-header">
                  <el-icon><Connection /></el-icon>
                  <span>Webhook 接收端点</span>
                  <span class="cms-grow" />
                  <el-tag :type="webhook?.webhookSecretConfigured ? 'success' : 'danger'" size="small">
                    {{ webhook?.webhookSecretConfigured ? '验签密钥已配置' : '验签密钥未配置' }}
                  </el-tag>
                </div>
              </template>
              <el-alert
                v-if="webhook && !webhook.webhookSecretConfigured"
                type="warning"
                :closable="false"
                show-icon
                title="Webhook 验签密钥未配置（系统设置 → Webhook）"
                class="webhook-alert"
              >
                未配置验签密钥时，Makers 的回调请求会被拒绝。请到「系统设置 → Webhook」填写验签密钥，并在 EdgeOne Makers 控制台使用同一个密钥令牌。
              </el-alert>
              <el-descriptions :column="2" border size="small">
                <el-descriptions-item label="接收端点" :span="2">
                  <div class="endpoint-cell">
                    <span class="cms-mono">{{ webhook?.url || '—' }}</span>
                    <el-button
                      link
                      type="primary"
                      :icon="CopyDocument"
                      :disabled="!webhook?.url"
                      title="复制端点"
                      @click="copy(webhook?.url || '', 'Webhook 端点已复制')"
                    >
                      复制
                    </el-button>
                  </div>
                </el-descriptions-item>
                <el-descriptions-item label="验签密钥">
                  <el-tag :type="webhook?.webhookSecretConfigured ? 'success' : 'danger'" size="small">
                    {{ webhook?.webhookSecretConfigured ? '已配置' : '未配置' }}
                  </el-tag>
                </el-descriptions-item>
                <el-descriptions-item label="Makers API 反查">
                  <el-tag :type="webhook?.makersApiLookupConfigured || webhook?.demo ? 'success' : 'warning'" size="small">
                    {{ webhook?.demo ? '演示模式无需反查' : webhook?.makersApiLookupConfigured ? '已配置' : '未配置' }}
                  </el-tag>
                </el-descriptions-item>
                <el-descriptions-item v-if="webhook?.makersProjectId" label="博客项目 ID">
                  <span class="cms-mono">{{ webhook.makersProjectId }}</span>
                </el-descriptions-item>
                <el-descriptions-item v-if="webhook?.makersProjectId" label="API 区域">
                  <span class="cms-mono">{{ webhook.makersApiRegion || '自动探测' }}</span>
                </el-descriptions-item>
              </el-descriptions>

              <h4 class="cms-section-title webhook-subtitle">事件订阅</h4>
              <div class="cms-row event-list">
                <el-tag
                  v-for="event in webhook?.events || defaultWebhookEvents"
                  :key="event"
                  type="info"
                  size="small"
                  class="cms-mono"
                >
                  {{ event }}
                </el-tag>
              </div>

              <el-alert
                type="info"
                :closable="false"
                show-icon
                title="Webhook 订阅与投递在 EdgeOne Makers 控制台管理"
                class="cms-mt"
              >
                <div>
                  进入 Makers 控制台 → 服务总览 → Makers 卡片 → 设置 → Webhooks，填入上方的接收端点并订阅这些事件。Webhook
                  订阅、密钥令牌与投递都由 EdgeOne Makers 控制台管理。
                </div>
                <div class="cms-mt-sm">
                  CMS 侧的验签密钥、Makers API Token 与项目 ID 在「系统设置 → Webhook」中配置。
                </div>
                <el-button size="small" :icon="Setting" class="cms-mt-sm" @click="goSettings('webhook')">
                  前往「系统设置 → Webhook」
                </el-button>
              </el-alert>

              <ul class="sys-checks">
                <li>
                  <el-icon><CircleCheck /></el-icon>
                  <span>验签：支持 Authorization: Bearer 密钥令牌，也兼容 X-Makers-Signature 等 HMAC 头与 <span class="cms-mono">?token=&lt;密钥令牌&gt;</span> 兜底</span>
                </li>
                <li>
                  <el-icon><CircleCheck /></el-icon>
                  <span>幂等：event_id 去重，succeeded / failed 终态不回退</span>
                </li>
                <li>
                  <el-icon><CircleCheck /></el-icon>
                  <span>不信任 payload：只用于状态与 SHA，绝不触发写仓库</span>
                </li>
                <li>
                  <el-icon><CircleCheck /></el-icon>
                  <span>Makers Webhook 不带 commit SHA；未配置 Makers API Token 时无法反查提交，部署状态保持未知（不会误报成功）</span>
                </li>
              </ul>
            </el-card>
          </div>

          <el-card shadow="never" class="index-card">
            <template #header>
              <div class="cms-card-header">
                <el-icon><DataBoard /></el-icon>
                <span>首次索引</span>
                <span class="cms-grow" />
                <el-tag :type="data?.state?.indexedAt ? 'success' : 'info'" size="small">
                  {{ data?.state?.indexedAt ? '已建立' : '尚未建立' }}
                </el-tag>
              </div>
            </template>
            <p class="cms-muted cms-small">
              读取仓库 Markdown，写入 Makers PostgreSQL 的内容投影；列表查询会使用它。没有投影时后台仍能从仓库回退读取，但更慢。
            </p>
            <el-button class="cms-mt" :icon="DataBoard" :loading="indexBusy" :disabled="indexBusy" @click="buildIndex">
              建立首次索引
            </el-button>
            <el-alert v-if="indexError" type="error" :closable="false" show-icon :title="indexError" class="cms-mt" />
            <el-alert
              v-if="indexResult"
              type="success"
              :closable="false"
              show-icon
              class="cms-mt"
              :title="`索引完成：读取 ${indexResult.readFiles ?? 0} 个文件，写入 ${indexResult.writtenRows ?? 0} 行，共 ${indexResult.total ?? '—'} 篇。`"
            />
          </el-card>

          <div class="wizard-actions">
            <el-button :icon="ArrowLeft" :disabled="savingStep || completeBusy" @click="prevStep">上一步</el-button>
            <span class="cms-grow" />
            <el-button
              type="primary"
              :icon="Finished"
              :loading="completeBusy"
              :disabled="completeBusy"
              @click="finishOnboardingAction"
            >
              {{ completed ? '回到概览' : '完成初始化' }}
            </el-button>
          </div>
        </div>
      </el-card>
    </template>
  </div>
</template>

<style scoped>
.wizard-card :deep(.el-card__header) {
  padding-bottom: 16px;
}

.wizard-steps {
  padding: 4px 0;
}

.wizard-body {
  border-top: 1px solid var(--el-border-color-lighter);
  padding-top: 22px;
}

.wizard-title {
  margin: 0 0 6px;
  font-size: 17px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}

.wizard-sub {
  margin: 0 0 18px;
  max-width: 840px;
  font-size: 12px;
  line-height: 1.65;
  color: var(--el-text-color-secondary);
}

.wizard-alert {
  margin-bottom: 14px;
}

.wizard-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 22px;
  padding-top: 16px;
  border-top: 1px solid var(--el-border-color-lighter);
}

.option-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin: 14px 0;
}

.option-card {
  --el-card-border-radius: 12px;
}

.option-card :deep(.el-card__body) {
  padding: 14px;
}

.option-card--selected {
  --el-card-border-color: var(--el-color-primary);
  --el-card-bg-color: var(--el-color-primary-light-9);
}

.option-card--disabled {
  opacity: 0.6;
}

.option-check {
  color: var(--el-color-primary);
}

.option-head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
}

.option-head b {
  font-size: 13px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}

.option-card p {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--el-text-color-regular);
}

.repo-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 16px;
}

.repo-form .form-span {
  grid-column: 1 / -1;
}

.form-tip {
  width: 100%;
  margin-top: 4px;
  line-height: 1.55;
}

.token-toggle {
  cursor: pointer;
}

.detect-empty :deep(.el-card__body) {
  padding: 10px;
}

.detect-empty .cms-muted {
  margin: 0 0 12px;
}

.detect-evidence {
  gap: 6px;
}

.framework-options {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  width: 100%;
  align-items: stretch;
}

.framework-options .framework-radio {
  width: 100%;
  height: auto;
  margin: 0;
  padding: 14px;
  align-items: flex-start;
  border-radius: 10px;
  white-space: normal;
}

.framework-options .framework-radio.is-checked {
  background: var(--el-color-primary-light-9);
}

.framework-options .framework-radio :deep(.el-radio__input) {
  margin-top: 3px;
}

.framework-options .framework-radio :deep(.el-radio__label) {
  display: block;
  min-width: 0;
  padding-left: 8px;
  white-space: normal;
}

.framework-radio__body {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.framework-desc {
  font-size: 12px;
  line-height: 1.6;
  color: var(--el-text-color-regular);
  font-weight: 400;
}

.framework-paths {
  font-size: 11px;
  line-height: 1.6;
  color: var(--el-text-color-secondary);
  font-weight: 400;
}

.detect-again {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 8px 0 14px;
  flex-wrap: wrap;
}

.path-table {
  margin-top: 4px;
}

.system-config-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  margin-bottom: 16px;
  align-items: start;
}

.webhook-alert {
  margin-bottom: 12px;
}

.webhook-subtitle {
  margin-top: 16px;
  margin-bottom: 8px;
  font-size: 13px;
}

.endpoint-cell {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
}

.endpoint-cell > .cms-mono {
  flex: 1 1 200px;
  min-width: 0;
}

.event-list {
  gap: 6px;
}

.sys-checks {
  list-style: none;
  padding: 0;
  margin: 12px 0 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  color: var(--el-text-color-regular);
  line-height: 1.55;
}

.sys-checks li {
  display: flex;
  gap: 5px;
  align-items: flex-start;
}

.sys-checks .el-icon {
  color: var(--el-color-success);
  flex-shrink: 0;
  margin-top: 2px;
}

.index-card {
  margin-bottom: 0;
}

@media (max-width: 900px) {
  .system-config-grid {
    grid-template-columns: 1fr;
  }

  .option-grid,
  .framework-options {
    grid-template-columns: 1fr;
  }

  .repo-form {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 760px) {
  .wizard-card :deep(.el-card__body) {
    padding: 16px;
  }

  .wizard-steps :deep(.el-step__description) {
    display: none;
  }
}
</style>
