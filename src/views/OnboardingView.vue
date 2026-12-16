<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { RouterLink } from 'vue-router'
import {
  ListChecks,
  Github,
  Check,
  Circle,
  ChevronRight,
  ChevronLeft,
  LoaderCircle,
  TriangleAlert,
  CircleCheck,
  Info,
  FolderOpen,
  Code2,
  Cloud,
  Webhook,
  Copy,
  Play,
  Database,
  Rocket,
  ArrowRight,
  RefreshCw,
  ShieldCheck,
  KeyRound,
  FlaskConical,
  Settings as SettingsIcon,
} from 'lucide-vue-next'
import { api } from '@/api/client'
import { useUiStore } from '@/stores/ui'
import { useWorkspaceStore } from '@/stores/workspace'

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
const testBusy = ref(false)
const testResult = ref<any>(null)
const testError = ref('')
const completeBusy = ref(false)
const completeError = ref('')
const showToken = ref(false)

const steps = [
  { n: 1, label: '选择 Git 平台', desc: 'GitHub' },
  { n: 2, label: '填写仓库', desc: '令牌 + 仓库校验' },
  { n: 3, label: '确定框架类型', desc: '探测后需确认' },
  { n: 4, label: '系统配置', desc: 'COS / Webhook / 索引' },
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

async function sendTestEvent() {
  if (testBusy.value) return
  testBusy.value = true
  testError.value = ''
  testResult.value = null
  try {
    const result = await api<any>('/deploy/webhook/selftest', {
      method: 'POST',
      body: { eventType: 'deployment.created' },
    })
    testResult.value = result
    ui.toast(result.applied ? '测试事件已处理并更新部署状态' : '测试事件已接收；没有可关联的提交时不会更新状态')
  } catch (err) {
    testError.value = ui.errorMessage(err, '测试事件失败')
  } finally {
    testBusy.value = false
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

onMounted(load)
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h1>初始化向导</h1>
        <p>首次使用或更换仓库时进入。进度可回退、持久化；框架探测结果必须由你确认。</p>
        <div class="page-spec">O-01 ~ O-06 · 四步向导 · 探测不得静默猜测</div>
      </div>
      <div class="page-actions">
        <RouterLink v-if="completed" to="/" class="btn gho">返回概览 <ArrowRight :size="14" /></RouterLink>
      </div>
    </div>

    <div v-if="loading" class="loading-block"><span class="spinner" /> 加载向导状态…</div>
    <div v-else-if="loadError" class="alert r">
      <TriangleAlert :size="18" class="ico" /> {{ loadError }}
      <button class="btn sm gho" type="button" style="margin-left: auto" @click="load">重试</button>
    </div>

    <template v-else>
      <div v-if="completed" class="alert g">
        <CircleCheck :size="18" class="ico" />
        <div><b>初始化已完成</b> 你可以随时回来核对仓库、框架、COS 与 Webhook；继续修改不会撤销已有文章投影。</div>
      </div>
      <div v-if="data?.demo" class="alert b">
        <Info :size="18" class="ico" />
        <div><b>演示模式</b> 演示环境已经预置绑定好的仓库与完成状态，因此这里显示为已完成。你仍然可以按步骤重新验证；不会连接真实 GitHub 或 COS。</div>
      </div>

      <div class="wizard-card card">
        <div class="wizard-steps">
          <div v-for="item in steps" :key="item.n" class="wizard-step" :class="{ done: step > item.n || (item.n === 1 && state.repoVerified && step >= 2), active: step === item.n }">
            <div class="wizard-line" />
            <div class="wizard-dot">
              <Check v-if="step > item.n" :size="15" />
              <span v-else>{{ item.n }}</span>
            </div>
            <div class="wizard-label">{{ item.label }}</div>
            <div class="wizard-desc">{{ item.desc }}</div>
          </div>
        </div>

        <!-- Step 1 -->
        <div v-if="step === 1" class="wizard-body">
          <h2 class="wizard-title">选择 Git 平台</h2>
          <p class="wizard-sub">内容仓库是唯一事实来源。本期仅实现 GitHub；其他平台保留 UI 占位，不会偷偷启用。</p>
          <div class="framework-grid platform-grid">
            <button type="button" class="framework-card selected">
              <div class="framework-head">
                <span class="radio"><span class="radio-dot" /></span>
                <Github :size="20" />
                <b>GitHub</b>
                <span class="tag g">已支持</span>
              </div>
              <p>细粒度 PAT、Contents + Trees API、主分支 push 自动触发 Makers 部署。</p>
            </button>
            <div class="framework-card disabled">
              <div class="framework-head"><span class="radio" /><b>Gitee</b><span class="tag n">未实现</span></div>
              <p>本期仅保留扩展位。</p>
            </div>
            <div class="framework-card disabled">
              <div class="framework-head"><span class="radio" /><b>Gitea</b><span class="tag n">未实现</span></div>
              <p>本期仅保留扩展位。</p>
            </div>
          </div>
          <div class="wizard-actions">
            <span class="spacer" />
            <button class="btn pri" type="button" :disabled="savingStep" @click="nextFromPlatform">
              <LoaderCircle v-if="savingStep" :size="15" class="spin" /> 下一步 <ChevronRight :size="15" />
            </button>
          </div>
        </div>

        <!-- Step 2 -->
        <div v-else-if="step === 2" class="wizard-body">
          <h2 class="wizard-title">填写仓库与 Token</h2>
          <p class="wizard-sub">Token 会先用 GitHub API 验证仓库与写权限；读不到/写不了/分支不是默认分支都会给出明确原因。</p>
          <div v-if="verifyError" class="alert r">
            <TriangleAlert :size="18" class="ico" /> {{ verifyError }}
          </div>
          <div class="form-grid">
            <div class="field">
              <label for="onb-repo">仓库地址 <span class="req">*</span></label>
              <input id="onb-repo" v-model="repoForm.repo" class="inp mono" placeholder="owner/repo 或 https://github.com/owner/repo" :disabled="verifying" />
              <div class="tip">格式 owner/repo。不要填写博客前台域名。</div>
            </div>
            <div class="field">
              <label for="onb-branch">目标分支 <span class="req">*</span></label>
              <input id="onb-branch" v-model="repoForm.branch" class="inp mono" placeholder="main" :disabled="verifying" />
              <div class="tip">必须使用仓库默认分支；否则后台提交不会自动触发 Makers 部署（11.1）。</div>
            </div>
            <div class="field" style="grid-column: 1 / -1">
              <label for="onb-token">GitHub Token <span v-if="!repoInfo.hasToken" class="req">*</span></label>
              <div class="secret-wrap">
                <input
                  id="onb-token"
                  v-model="repoForm.token"
                  class="inp mono"
                  :type="showToken ? 'text' : 'password'"
                  :placeholder="repoInfo.hasToken ? '已配置（后台或环境变量）；留空保持，不回显' : '输入细粒度 PAT（仅内容读写）'"
                  autocomplete="new-password"
                  :disabled="verifying"
                />
                <button class="icon-btn secret-toggle" type="button" tabindex="-1" @click="showToken = !showToken">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>
                </button>
              </div>
              <div class="tip">Token 仅以 AES-256-GCM 密文存储，GET 永不返回明文；不会进入 Git 仓库或前端产物。</div>
            </div>
          </div>
          <div class="wizard-actions">
            <button class="btn gho" type="button" :disabled="verifying" @click="prevStep"><ChevronLeft :size="15" /> 上一步</button>
            <span class="spacer" />
            <button class="btn pri" type="button" :disabled="verifying" @click="verifyRepo">
              <LoaderCircle v-if="verifying" :size="15" class="spin" /><ShieldCheck v-else :size="15" /> 验证仓库并继续
            </button>
          </div>
        </div>

        <!-- Step 3 -->
        <div v-else-if="step === 3" class="wizard-body">
          <h2 class="wizard-title">确定框架类型</h2>
          <p class="wizard-sub">探测结果必须由你确认。默认 Valaxy；探测到错误路径类型会让后台往错误路径写文件。</p>
          <div v-if="detectError" class="alert r">
            <TriangleAlert :size="18" class="ico" /> {{ detectError }}
          </div>
          <div v-if="!detection" class="detect-empty">
            <FolderOpen :size="30" />
            <div>
              <b>还没有探测结果</b>
              <span>点击按钮读取仓库文件树与配置文件特征。不会修改仓库。</span>
            </div>
            <button class="btn pri sm" type="button" :disabled="detectBusy" @click="detectFramework">
              <LoaderCircle v-if="detectBusy" :size="14" class="spin" /><RefreshCw v-else :size="14" /> 开始探测
            </button>
          </div>
          <template v-else>
            <div class="alert" :class="detectedFramework === 'valaxy' ? 'b' : 'o'">
              <CircleCheck v-if="detectedFramework === 'valaxy'" :size="18" class="ico" />
              <TriangleAlert v-else :size="18" class="ico" />
              <div>
                <b>
                  探测到 {{ detectedFramework }}，置信度 {{ confidence !== null ? `${Math.round(Number(confidence) * 100)}%` : '未知' }}
                </b>
                依据：
                <span v-for="item in evidence" :key="item" class="mono evidence-chip">{{ item }}</span>
                <span v-if="detectedFramework !== 'valaxy'" style="display: block; margin-top: 4px">
                  当前只实现 Valaxy 适配器。若你确认该仓库实际使用 Valaxy 兼容路径，可以继续选择 Valaxy；否则请更换仓库或扩展适配器。
                </span>
              </div>
            </div>
            <div class="framework-grid">
              <button
                v-for="framework in frameworks"
                :key="framework.id"
                type="button"
                class="framework-card"
                :class="{ selected: selectedFramework === framework.id, disabled: !framework.implemented }"
                :disabled="!framework.implemented || detectBusy"
                @click="framework.implemented && (selectedFramework = framework.id)"
              >
                <div class="framework-head">
                  <span class="radio"><span v-if="selectedFramework === framework.id" class="radio-dot" /></span>
                  <Code2 :size="18" />
                  <b>{{ framework.name }}</b>
                  <span v-if="framework.implemented" class="tag g">Tier {{ framework.tier }} · 可用</span>
                  <span v-else class="tag n">未实现</span>
                </div>
                <p>{{ framework.description }}</p>
                <div class="framework-paths mono">{{ framework.paths }}</div>
              </button>
            </div>
            <div class="detect-again">
              <button class="btn sm gho" type="button" :disabled="detectBusy" @click="detectFramework">
                <RefreshCw :size="13" :class="{ spinning: detectBusy }" /> 重新探测
              </button>
              <span class="small muted">探测只读取仓库，不会写入任何文件。</span>
            </div>
            <div class="path-table">
              <div class="path-row path-head"><span>用途</span><span>路径 / 文件</span><span>格式</span><span>编辑方式</span></div>
              <div class="path-row"><span>文章</span><span class="mono">pages/posts/</span><span>MD + YAML</span><span><span class="tag g">表单 + Monaco</span></span></div>
              <div class="path-row"><span>独立页面</span><span class="mono">pages/</span><span>MD + YAML</span><span><span class="tag g">表单 + Monaco</span></span></div>
              <div class="path-row"><span>站点配置</span><span class="mono">site.config.ts</span><span>TypeScript</span><span><span class="tag p">源码编辑</span></span></div>
              <div class="path-row"><span>框架配置</span><span class="mono">valaxy.config.ts</span><span>TypeScript</span><span><span class="tag p">源码编辑</span></span></div>
              <div class="path-row"><span>字段契约</span><span class="mono">schema/frontmatter.yaml</span><span>YAML</span><span><span class="tag g">表单</span></span></div>
            </div>
          </template>
          <div class="wizard-actions">
            <button class="btn gho" type="button" :disabled="confirmBusy" @click="prevStep"><ChevronLeft :size="15" /> 上一步</button>
            <span class="spacer" />
            <button class="btn pri" type="button" :disabled="confirmBusy || detectBusy || !detection" @click="confirmFramework">
              <LoaderCircle v-if="confirmBusy" :size="15" class="spin" /><Check v-else :size="15" /> 确认框架并继续
            </button>
          </div>
        </div>

        <!-- Step 4 -->
        <div v-else class="wizard-body">
          <h2 class="wizard-title">系统配置</h2>
          <p class="wizard-sub">配置对象存储、Webhook 与首次索引。COS 可以稍后补齐，但图片上传与缩略图依赖它。</p>
          <div v-if="completeError" class="alert r">
            <TriangleAlert :size="18" class="ico" /> {{ completeError }}
          </div>
          <div class="system-config-grid">
            <div class="system-card">
              <div class="system-head">
                <Cloud :size="17" />
                <b>对象存储（腾讯云 COS）</b>
                <span class="spacer" />
                <span class="tag" :class="storageConfigured ? 'g' : 'o'">{{ storageConfigured ? '已配置' : '待配置' }}</span>
              </div>
              <template v-if="storageConfigured">
                <div class="kv-list">
                  <div class="kv-row"><span>Bucket</span><b class="mono">{{ data?.storage?.bucket || '演示模式' }}</b></div>
                  <div class="kv-row"><span>自定义域名</span><b class="mono">{{ data?.storage?.customDomain || '演示模式' }}</b></div>
                  <div class="kv-row"><span>路径前缀</span><b class="mono">{{ data?.storage?.prefix || 'blog/' }}</b></div>
                </div>
                <div class="tip mt3">公有读私有写；上传由服务端签名直传，删除前会做引用检查。</div>
              </template>
              <template v-else>
                <p class="system-text">没有 COS 也可以写作和提交文章，但图片上传、图片库和封面选择不可用。</p>
                <RouterLink to="/settings" class="btn sm gho" @click="ui.toast('配置 COS 后请回到向导完成初始化', 'info')">
                  <SettingsIcon :size="14" /> 去系统设置配置 COS
                </RouterLink>
              </template>
            </div>

            <div class="system-card">
              <div class="system-head">
                <Webhook :size="17" />
                <b>Webhook 接收端点</b>
                <span class="spacer" />
                <span class="tag" :class="webhook?.webhookSecretConfigured ? 'g' : 'r'">{{ webhook?.webhookSecretConfigured ? '密钥已配置' : 'WEBHOOK_SECRET 未配置' }}</span>
              </div>
              <div class="endpoint-box">
                <span class="mono">{{ webhook?.url || '—' }}</span>
                <button class="icon-btn" type="button" title="复制端点" @click="copy(webhook?.url || '', 'Webhook 端点已复制')"><Copy :size="14" /></button>
              </div>
              <div class="tip">在 Makers 控制台 → 服务总览 → Makers 卡片 → 设置 → Webhooks 填入该 URL，并订阅：</div>
              <div class="event-list">
                <span class="tag n mono">deployment.created</span>
                <span class="tag n mono">deployment.succeeded</span>
                <span class="tag n mono">deployment.failed</span>
              </div>
              <ul class="sys-checks">
                <li><CircleCheck :size="14" /> 验签：优先 HMAC-SHA256；若平台不提供签名，用 <span class="mono">?token=&lt;WEBHOOK_SECRET&gt;</span> 兜底</li>
                <li><CircleCheck :size="14" /> 幂等：event_id 去重，succeeded / failed 终态不回退</li>
                <li><CircleCheck :size="14" /> 不信任 payload：只用于状态与 SHA，绝不触发写仓库</li>
              </ul>
              <button class="btn sm gho" type="button" :disabled="testBusy" @click="sendTestEvent">
                <LoaderCircle v-if="testBusy" :size="14" class="spin" /><Play v-else :size="14" /> 发送测试事件
              </button>
              <div v-if="testError" class="tip err">{{ testError }}</div>
              <div v-if="testResult" class="test-ok">
                <CircleCheck :size="14" /> 已接收（eventId <span class="mono">{{ String(testResult.eventId || '').slice(0, 12) }}…</span>）
                <span v-if="testResult.applied">，状态更新为 {{ testResult.status }}</span>
                <span v-else-if="testResult.duplicate">，重复投递已幂等忽略</span>
                <span v-else>，已记录事件</span>
              </div>
              <div class="tip">该按钮直接调用后端处理链路自检；真实 Makers 投递仍需在控制台配置并触发一次构建。</div>
            </div>
          </div>

          <div class="system-card index-card">
            <div class="system-head">
              <Database :size="17" />
              <b>首次索引</b>
              <span class="spacer" />
              <span class="tag" :class="data?.state?.indexedAt ? 'g' : 'n'">{{ data?.state?.indexedAt ? '已建立' : '尚未建立' }}</span>
            </div>
            <p class="system-text">读取仓库 Markdown，写入 Makers PostgreSQL 的内容投影；列表查询会使用它。没有投影时后台仍能从仓库回退读取，但更慢。</p>
            <button class="btn gho" type="button" :disabled="indexBusy" @click="buildIndex">
              <LoaderCircle v-if="indexBusy" :size="14" class="spin" /><Database v-else :size="14" /> 建立首次索引
            </button>
            <div v-if="indexError" class="alert r" style="margin: 12px 0 0">
              <TriangleAlert :size="16" class="ico" /> {{ indexError }}
            </div>
            <div v-if="indexResult" class="alert g" style="margin: 12px 0 0">
              <CircleCheck :size="16" class="ico" />
              索引完成：读取 {{ indexResult.readFiles ?? 0 }} 个文件，写入 {{ indexResult.writtenRows ?? 0 }} 行，共 {{ indexResult.total ?? '—' }} 篇。
            </div>
          </div>

          <div class="wizard-actions">
            <button class="btn gho" type="button" :disabled="savingStep || completeBusy" @click="prevStep"><ChevronLeft :size="15" /> 上一步</button>
            <span class="spacer" />
            <button class="btn pri" type="button" :disabled="completeBusy" @click="finishOnboardingAction">
              <LoaderCircle v-if="completeBusy" :size="15" class="spin" /><Rocket v-else :size="15" /> {{ completed ? '回到概览' : '完成初始化' }}
            </button>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.wizard-card {
  padding: var(--s6);
}

.wizard-steps {
  display: flex;
  align-items: flex-start;
  padding: 4px 0 28px;
}

.wizard-step {
  flex: 1;
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  min-width: 0;
}

.wizard-line {
  position: absolute;
  top: 15px;
  left: 50%;
  width: 100%;
  height: 2px;
  background: #e8eaf0;
  z-index: 0;
}

.wizard-step:last-child .wizard-line {
  display: none;
}

.wizard-step.done .wizard-line {
  background: var(--theme);
}

.wizard-dot {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: #e8eaf0;
  color: var(--text3);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 600;
  position: relative;
  z-index: 1;
}

.wizard-step.done .wizard-dot,
.wizard-step.active .wizard-dot {
  background: var(--theme);
  color: #fff;
}

.wizard-step.active .wizard-dot {
  box-shadow: 0 0 0 4px var(--theme-light);
}

.wizard-label {
  margin-top: 8px;
  font-size: 12px;
  color: var(--text3);
}

.wizard-step.done .wizard-label,
.wizard-step.active .wizard-label {
  color: var(--text);
  font-weight: 500;
}

.wizard-desc {
  font-size: 11px;
  color: var(--text3);
  margin-top: 2px;
}

.wizard-body {
  border-top: 1px solid var(--border-soft);
  padding-top: 22px;
}

.wizard-title {
  font-size: 17px;
  font-weight: 600;
  margin-bottom: 6px;
}

.wizard-sub {
  font-size: 12px;
  color: var(--text3);
  line-height: 1.65;
  margin-bottom: 18px;
  max-width: 840px;
}

.framework-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin: 14px 0;
}

.platform-grid {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

@media (max-width: 820px) {
  .framework-grid,
  .platform-grid {
    grid-template-columns: 1fr;
  }
}

.framework-card {
  display: flex;
  flex-direction: column;
  text-align: left;
  gap: 8px;
  border: 1px solid var(--border);
  border-radius: var(--r-lg);
  background: #fff;
  padding: 14px;
  color: var(--text2);
  transition: 0.15s;
}

.framework-card:hover:not(.disabled) {
  border-color: #b8c2ff;
  background: #fbfcff;
}

.framework-card.selected {
  border-color: var(--theme);
  background: var(--theme-light);
}

.framework-card.disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.framework-head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.framework-head b {
  font-size: 13px;
  color: var(--text);
  font-weight: 600;
}

.framework-card p {
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--text2);
  margin: 0;
}

.framework-paths {
  font-size: 10.5px;
  color: var(--text3);
  line-height: 1.6;
}

.radio {
  width: 15px;
  height: 15px;
  border: 1.5px solid var(--border);
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  background: #fff;
}

.framework-card.selected .radio {
  border-color: var(--theme);
}

.radio-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--theme);
}

.wizard-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 22px;
  padding-top: 16px;
  border-top: 1px solid var(--border-soft);
}

.evidence-chip {
  display: inline-block;
  background: rgba(255, 255, 255, 0.55);
  border-radius: 4px;
  padding: 0 4px;
  font-size: 10.5px;
  margin-left: 3px;
}

.detect-empty {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 20px;
  border: 1px dashed var(--border);
  border-radius: var(--r-lg);
  color: var(--text3);
  margin-bottom: 14px;
}

.detect-empty > div {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.detect-empty b {
  color: var(--text2);
  font-size: 12.5px;
}

.detect-empty span {
  font-size: 11.5px;
}

.detect-again {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 4px 0 14px;
}

.path-table {
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  overflow: hidden;
  font-size: 11.5px;
}

.path-row {
  display: grid;
  grid-template-columns: 110px 1.2fr 0.8fr 0.9fr;
  gap: 8px;
  align-items: center;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border-soft);
  color: var(--text2);
}

.path-row:last-child {
  border-bottom: 0;
}

.path-head {
  background: #fafbfc;
  color: var(--text3);
  font-weight: 500;
}

.system-config-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
  margin-bottom: 14px;
}

@media (max-width: 900px) {
  .system-config-grid {
    grid-template-columns: 1fr;
  }
}

.system-card {
  border: 1px solid var(--border);
  border-radius: var(--r-lg);
  padding: 16px;
  background: #fff;
}

.system-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 12px;
  flex-wrap: wrap;
}

.system-head b {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text);
}

.system-text {
  font-size: 12px;
  color: var(--text2);
  line-height: 1.65;
  margin-bottom: 12px;
}

.endpoint-box {
  display: flex;
  align-items: center;
  gap: 5px;
  background: var(--bg);
  border-radius: 7px;
  padding: 7px 8px 7px 10px;
  margin-bottom: 8px;
}

.endpoint-box span {
  flex: 1;
  font-size: 10.5px;
  color: var(--text2);
  word-break: break-all;
}

.event-list {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
  margin: 7px 0 10px;
}

.sys-checks {
  list-style: none;
  padding: 0;
  margin: 0 0 12px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 11px;
  color: var(--text2);
  line-height: 1.5;
}

.sys-checks li {
  display: flex;
  gap: 5px;
  align-items: flex-start;
}

.sys-checks svg {
  color: var(--success);
  flex-shrink: 0;
  margin-top: 2px;
}

.test-ok {
  margin-top: 8px;
  font-size: 11px;
  color: #07841f;
  line-height: 1.55;
  display: flex;
  align-items: flex-start;
  gap: 4px;
  flex-wrap: wrap;
}

.index-card {
  margin-bottom: 0;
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

.spin {
  animation: spin 0.8s linear infinite;
}

.spinning {
  animation: spin 0.8s linear infinite;
}

@media (max-width: 760px) {
  .wizard-card {
    padding: var(--s4);
  }

  .wizard-step .wizard-desc {
    display: none;
  }

  .wizard-label {
    font-size: 11px;
  }

  .path-row {
    grid-template-columns: 80px 1.4fr 0.8fr;
  }

  .path-row > span:last-child {
    display: none;
  }
}
</style>
