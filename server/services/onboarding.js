import { HttpError } from '../http.js'
import { encryptSecret, decryptSecret } from '../crypto.js'
import { env, isDemo } from '../env.js'
import { GitHubRepo } from '../git/github.js'
import { getRepoForRequest, getRepositorySetting } from './context.js'
import { getMediaSetting, mediaSettingView } from './media.js'
import { getWebhookInfo } from './deploy.js'
import { CONFIG_PATHS } from './content.js'

const DEFAULT_FRAMEWORK = 'valaxy'
const IMPLEMENTED_FRAMEWORKS = new Set(['valaxy'])

function cleanState(raw) {
  return {
    platform: raw?.platform || 'github',
    step: Number(raw?.step) || 1,
    repoVerified: Boolean(raw?.repoVerified),
    frameworkConfirmed: Boolean(raw?.frameworkConfirmed),
    detectedFramework: raw?.detectedFramework || null,
    frameworkConfidence: raw?.frameworkConfidence ?? null,
    evidence: Array.isArray(raw?.evidence) ? raw.evidence : [],
    completed: Boolean(raw?.completed),
    completedAt: raw?.completedAt || null,
    indexedAt: raw?.indexedAt || null,
    firstIndexSummary: raw?.firstIndexSummary || null,
  }
}

async function readOnboarding(store) {
  try {
    return cleanState((await store.getSetting('onboarding'))?.value)
  } catch {
    return cleanState(null)
  }
}

async function writeOnboarding(store, patch) {
  const next = { ...(await readOnboarding(store)), ...patch }
  await store.putSetting('onboarding', next, null)
  return next
}

export async function getOnboardingState(req) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const state = await readOnboarding(store)
  const repo = await getRepositorySetting().catch(() => null)
  const media = await getMediaSetting(store).catch(() => null)
  const webhook = await getWebhookInfo(req)
  return {
    state,
    repo: repo?.repo
      ? {
          platform: repo.platform || 'github',
          repo: repo.repo,
          branch: repo.branch,
          framework: repo.framework || DEFAULT_FRAMEWORK,
          hasToken: Boolean(repo.hasToken),
        }
      : { platform: 'github', repo: '', branch: 'main', framework: DEFAULT_FRAMEWORK, hasToken: false },
    webhook,
    storageConfigured: Boolean(media && (media.demo || (media.bucket && media.hasSecretKey && media.customDomain))),
    storage: media ? mediaSettingView(media) : null,
    frameworks: [
      { id: 'valaxy', name: 'Valaxy', tier: 2, implemented: true, description: 'Tier 2 · 配置为 TS，走源码编辑；文章 frontmatter 仍表单化。', paths: ['valaxy.config.ts', 'site.config.ts', 'pages/posts/*.md'] },
      { id: 'hexo', name: 'Hexo', tier: 1, implemented: false, description: 'Tier 1 · _config.yml 可完整表单化（本期仅保留扩展位）。', paths: ['_config.yml', 'source/_posts/*.md'] },
      { id: 'astro', name: 'Astro', tier: 2, implemented: false, description: 'Tier 2 · astro.config.mjs（本期仅保留扩展位）。', paths: ['src/content/*.md', 'src/content.config.ts'] },
    ],
    demo: isDemo(),
  }
}

function cleanRepoInput(input) {
  const repo = String(input?.repo || '').trim()
  if (!/^(?:https?:\/\/github\.com\/)?[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?$/.test(repo)) {
    throw new HttpError(422, 'REPO_FORMAT', '仓库格式应为 owner/repo 或 https://github.com/owner/repo')
  }
  const branch = String(input?.branch || 'main').trim() || 'main'
  if (!/^[A-Za-z0-9._\/-]+$/.test(branch) || branch.includes('..')) {
    throw new HttpError(422, 'BRANCH_INVALID', '分支名称不合法')
  }
  return { repo: repo.replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, ''), branch }
}

export async function saveOnboardingStep(req, step) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const next = Number(step)
  if (![1, 2, 3, 4].includes(next)) throw new HttpError(422, 'STEP_INVALID', '步骤必须是 1–4')
  const state = await readOnboarding(store)
  if (next >= 3 && !state.repoVerified) throw new HttpError(412, 'ONBOARDING_REPO', '请先验证仓库与 Token')
  if (next >= 4 && !state.frameworkConfirmed) throw new HttpError(412, 'ONBOARDING_FRAMEWORK', '请先确认框架类型')
  return { state: await writeOnboarding(store, { step: next }) }
}

export async function verifyAndSaveRepo(req, input) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const { repo, branch } = cleanRepoInput(input)
  const existing = await store.getSetting('repository').catch(() => null)
  // 输入 > 已保存密文 > 环境变量回落（用户把 GitHub 配置在 .env.local 时，
  // 首次向导可以留空 Token，直接验证并加密保存到 PG）。
  const token =
    String(input?.token || '').trim() ||
    decryptSecret(existing?.secret) ||
    (isDemo() ? 'demo-token' : env('GITHUB_TOKEN')) ||
    ''
  if (!token) throw new HttpError(422, 'TOKEN_REQUIRED', 'GitHub Token 为必填项')
  let verification
  if (isDemo()) {
    verification = {
      repo,
      branch,
      defaultBranch: branch,
      isDefaultBranch: true,
      private: false,
      permissions: { pull: true, push: true, admin: true },
    }
  } else {
    const gateway = new GitHubRepo({ repo, branch, token })
    verification = await gateway.verify()
    if (!verification.isDefaultBranch) {
      throw new HttpError(
        422,
        'BRANCH_NOT_DEFAULT',
        `当前仓库默认分支是 ${verification.defaultBranch}。为保证 push 后自动触发 Makers 构建，必须使用默认分支 ${verification.defaultBranch}。`,
        { defaultBranch: verification.defaultBranch, branch },
      )
    }
  }
  const secret = input?.token ? encryptSecret(token) : existing?.secret || encryptSecret(token)
  await store.putSetting('repository', {
    platform: 'github',
    repo: verification.repo || repo,
    branch,
    framework: existing?.value?.framework || DEFAULT_FRAMEWORK,
    private: Boolean(verification.private),
    defaultBranch: verification.defaultBranch || branch,
    htmlUrl: verification.htmlUrl || `https://github.com/${repo}`,
  }, secret)
  const state = await writeOnboarding(store, {
    platform: 'github',
    step: 3,
    repoVerified: true,
    frameworkConfirmed: false,
    detectedFramework: null,
    evidence: [],
  })
  await store.addAudit(req.account?.username || 'owner', 'onboarding.verify_repo', repo, { branch })
  return { state, repo: { repo: verification.repo || repo, branch, defaultBranch: verification.defaultBranch || branch } }
}

export async function detectFramework(req) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const repoSetting = await getRepositorySetting()
  if (!repoSetting.repo) throw new HttpError(412, 'REPO_NOT_CONFIGURED', '请先验证仓库与 Token')
  const repo = await getRepoForRequest(req)
  const tree = await repo.getTree()
  const paths = new Set(tree.map((entry) => entry.path))
  const evidence = []
  let framework = 'valaxy'
  let confidence = 0.3
  if (paths.has('valaxy.config.ts')) {
    evidence.push('valaxy.config.ts')
    confidence = 0.92
  }
  if (paths.has('site.config.ts')) {
    evidence.push('site.config.ts')
    confidence = Math.max(confidence, 0.9)
  }
  if ([...paths].some((path) => path.startsWith('pages/posts/'))) {
    evidence.push('pages/posts/')
    confidence = Math.max(confidence, 0.86)
  }
  let packageJson = null
  if (paths.has('package.json')) {
    try {
      const file = await repo.getFile('package.json')
      packageJson = JSON.parse(file.content)
      const deps = { ...(packageJson.dependencies || {}), ...(packageJson.devDependencies || {}) }
      if (deps.valaxy) {
        evidence.push('package.json 含 "valaxy"')
        confidence = Math.min(0.96, confidence + 0.04)
      }
    } catch {
      // 无法读取 package.json 不影响配置文件的证据。
    }
  }
  const hexoEvidence = []
  if (paths.has('_config.yml')) hexoEvidence.push('_config.yml')
  if ([...paths].some((path) => path.startsWith('source/_posts/'))) hexoEvidence.push('source/_posts/')
  const astroEvidence = []
  if ([...paths].some((path) => /^astro\.config\.(mjs|ts|js)$/.test(path))) astroEvidence.push('astro.config.*')
  if ([...paths].some((path) => path.startsWith('src/content/'))) astroEvidence.push('src/content/')
  if (hexoEvidence.length >= 2 && evidence.length === 0) {
    framework = 'hexo'
    confidence = 0.75
    evidence.push(...hexoEvidence)
  } else if (astroEvidence.length >= 2 && evidence.length === 0) {
    framework = 'astro'
    confidence = 0.78
    evidence.push(...astroEvidence)
  }
  if (!evidence.length) {
    framework = DEFAULT_FRAMEWORK
    confidence = 0.3
    evidence.push('未发现明确特征，按默认 Valaxy 处理，需人工确认')
  }
  const next = await writeOnboarding(store, {
    step: 3,
    repoVerified: true,
    detectedFramework: framework,
    frameworkConfidence: confidence,
    evidence,
    frameworkConfirmed: false,
  })
  return {
    state: next,
    detection: {
      framework,
      confidence,
      evidence,
      implemented: IMPLEMENTED_FRAMEWORKS.has(framework),
      alternatives: ['valaxy', 'hexo', 'astro'],
      message: `探测到 ${framework}，置信度 ${Math.round(confidence * 100)}%，请确认`,
    },
  }
}

export async function confirmFramework(req, input) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const framework = String(input?.framework || '').trim()
  if (!IMPLEMENTED_FRAMEWORKS.has(framework)) {
    throw new HttpError(422, 'FRAMEWORK_NOT_IMPLEMENTED', `${framework || '该框架'} 本期仅保留扩展位，当前只实现 Valaxy 适配器`)
  }
  const repoSetting = await store.getSetting('repository')
  if (!repoSetting?.value?.repo) throw new HttpError(412, 'REPO_NOT_CONFIGURED', '请先验证仓库与 Token')
  const updated = {
    ...repoSetting.value,
    framework,
  }
  await store.putSetting('repository', updated, repoSetting.secret || null)
  const state = await writeOnboarding(store, {
    step: 4,
    repoVerified: true,
    frameworkConfirmed: true,
    detectedFramework: framework,
  })
  await store.addAudit(req.account?.username || 'owner', 'onboarding.confirm_framework', framework, {})
  return { state }
}

export async function completeOnboarding(req) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const state = await readOnboarding(store)
  if (!state.repoVerified) throw new HttpError(412, 'ONBOARDING_REPO', '请先验证仓库与 Token')
  if (!state.frameworkConfirmed) throw new HttpError(412, 'ONBOARDING_FRAMEWORK', '请先确认框架类型')
  const media = await getMediaSetting(store).catch(() => null)
  const storageConfigured = Boolean(media && (media.demo || (media.bucket && media.hasSecretKey && media.customDomain)))
  const next = await writeOnboarding(store, {
    step: 4,
    completed: true,
    completedAt: new Date().toISOString(),
  })
  await store.addAudit(req.account?.username || 'owner', 'onboarding.complete', 'system', {
    storageConfigured,
    demo: isDemo(),
  })
  return {
    state: next,
    storageConfigured,
    warning: storageConfigured ? null : '尚未配置 COS，文章编辑仍可使用，但图片上传与图片库不可用。',
  }
}

export async function markIndexed(req, summary) {
  const store = req.ctx.store
  if (!store) return
  // 向导第 4 步允许先建索引再完成初始化，因此这里不要求 completed=true；
  // 否则 indexedAt / firstIndexSummary 会在向导路径里丢失。
  await writeOnboarding(store, {
    indexedAt: new Date().toISOString(),
    firstIndexSummary: {
      readFiles: summary.readFiles ?? null,
      writtenRows: summary.writtenRows ?? null,
      total: summary.total ?? null,
    },
  })
}

export function implementedConfigPaths() {
  return CONFIG_PATHS
}
