import { HttpError } from '../http.js'
import { encryptSecret, decryptSecret } from '../crypto.js'
import { isDemo } from '../env.js'
import { GitHubRepo } from '../git/github.js'
import { getRepositorySetting, resolveRepo, getStore } from './context.js'
import { getMediaSetting, mediaSettingView, saveMediaSetting, testStorage } from './media.js'
import { getWebhookInfo } from './deploy.js'
import { getWebhookSettings, saveWebhookSettings, webhookConfigView } from './webhook-config.js'
import { syncProjection } from './projection.js'

const FRAMEWORKS = new Set(['valaxy'])

function assertRepoFormat(repo) {
  if (!/^(?:https?:\/\/github\.com\/)?[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?$/.test(repo)) {
    throw new HttpError(422, 'REPO_FORMAT', '仓库格式应为 owner/repo')
  }
  return repo.replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, '')
}

export async function getRepositoryView(req) {
  const store = req.ctx.store
  const repo = await getRepositorySetting()
  return {
    platform: repo.platform || 'github',
    repo: repo.repo,
    branch: repo.branch || 'main',
    framework: repo.framework || 'valaxy',
    hasToken: Boolean(repo.hasToken),
    htmlUrl: repo.repo ? `https://github.com/${repo.repo}` : '',
    frameworks: [
      { id: 'valaxy', name: 'Valaxy（Tier 2 · 配置源码编辑）', implemented: true },
      { id: 'hexo', name: 'Hexo（Tier 1 · 未实现）', implemented: false },
      { id: 'gitee', name: 'Gitee（未实现）', implemented: false },
    ],
    demo: isDemo(),
    note: '仓库与 GitHub Token 只在“系统设置”中配置，Token 加密存储在数据库，GET 永不返回明文；部署由 EdgeOne Makers 控制，本系统只读状态。',
  }
}

/** Webhook 配置属于系统设置；部署记录页只读取状态，不提供配置/测试/同步等操作。 */
export async function getWebhookSettingsView(req) {
  const settings = await getWebhookSettings(req.ctx?.store)
  const info = await getWebhookInfo(req)
  return {
    ...webhookConfigView(settings),
    ...info,
  }
}

export async function saveWebhookSettingsFromSettings(req, input) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  await saveWebhookSettings(req, input || {})
  return { saved: true, webhook: await getWebhookInfo(req) }
}

export async function saveRepositorySettings(req, input) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const existingSetting = await store.getSetting('repository').catch(() => null)
  const existing = await getRepositorySetting()
  const repo = assertRepoFormat(String(input?.repo || existing.repo || '').trim())
  const branch = String(input?.branch || existing.branch || 'main').trim()
  const framework = String(input?.framework || existing.framework || 'valaxy')
  if (!FRAMEWORKS.has(framework)) throw new HttpError(422, 'FRAMEWORK_NOT_IMPLEMENTED', `${framework} 本期未实现，仅支持 Valaxy`)
  const token = String(input?.token || '').trim() || existing.token || (isDemo() ? 'demo-token' : '')
  if (!token) throw new HttpError(422, 'TOKEN_REQUIRED', 'GitHub Token 为必填项')
  const changedRepo = repo !== existing.repo || branch !== (existing.branch || 'main')
  if (changedRepo && !input?.confirmChange) {
    throw new HttpError(409, 'REPO_CHANGE_REQUIRES_CONFIRM', '更换仓库或分支需要二次确认，并将触发投影重建', {
      current: { repo: existing.repo, branch: existing.branch },
      next: { repo, branch },
    })
  }
  let verification
  if (isDemo()) {
    verification = { repo, branch, defaultBranch: branch, isDefaultBranch: true, private: false, permissions: { push: true } }
  } else {
    const gateway = new GitHubRepo({ repo, branch, token })
    verification = await gateway.verify()
    if (!verification.isDefaultBranch) {
      throw new HttpError(422, 'BRANCH_NOT_DEFAULT', `目标分支必须是默认分支 ${verification.defaultBranch}，否则 push 不会自动触发部署`, {
        defaultBranch: verification.defaultBranch,
      })
    }
  }
  const secret = input?.token ? encryptSecret(token) : existingSetting?.secret || encryptSecret(token)
  await store.putSetting('repository', {
    platform: 'github',
    repo: verification.repo || repo,
    branch,
    framework,
    private: Boolean(verification.private),
    defaultBranch: verification.defaultBranch || branch,
    htmlUrl: verification.htmlUrl || `https://github.com/${repo}`,
  }, isDemo() ? null : secret)

  let rebuild = null
  let warning = null
  if (changedRepo) {
    try {
      // 让 repo 解析器按新绑定重新实例化。
      await resolveRepo()
      const result = await syncProjection(req, { force: true, source: 'repo_change' })
      rebuild = {
        headCommit: result.headCommit,
        indexedCommit: result.indexedCommit,
        readFiles: result.readFiles,
        writtenRows: result.writtenRows,
        errors: result.errors,
      }
    } catch (error) {
      warning = `仓库绑定已保存，但投影重建失败：${error.message}。请到概览页手动重建投影。`
    }
  }
  await store.addAudit(req.account?.username || 'owner', 'settings.repository', repo, {
    branch,
    framework,
    changedRepo,
    tokenChanged: Boolean(input?.token),
  })
  return { saved: true, changedRepo, rebuild, warning }
}

export async function getStorageView(req) {
  const setting = await getMediaSetting(req.ctx.store)
  return mediaSettingView(setting)
}

export async function saveStorageSettings(req, input) {
  const store = req.ctx.store
  await saveMediaSetting(store, input || {})
  await store.addAudit(req.account?.username || 'owner', 'settings.storage', 'COS', {
    bucket: input?.bucket,
    secretKeyChanged: Boolean(input?.secretKey),
  })
  return { saved: true }
}

export async function testStorageConnection(req) {
  return testStorage(req.ctx.store)
}

export async function getSiteView(req) {
  const store = req.ctx.store
  let value = null
  try {
    value = (await store.getSetting('site'))?.value
  } catch {
    value = null
  }
  return {
    name: value?.name || '博客内容管理后台',
    themeColor: value?.themeColor || '#415fff',
    layout: value?.layout || 'classic',
    logo: value?.logo || '',
    favicon: value?.favicon || '/favicon.svg',
    updatedAt: value?.updatedAt || null,
  }
}

export async function saveSiteSettings(req, input) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const name = String(input?.name || '').trim()
  if (!name || name.length > 60) throw new HttpError(422, 'SITE_NAME', '后台名称需为 1–60 个字符')
  const themeColor = String(input?.themeColor || '#415fff')
  if (!/^#[0-9a-fA-F]{6}$/.test(themeColor)) throw new HttpError(422, 'SITE_COLOR', '主题色需为 #RRGGBB')
  const layout = ['classic', 'top', 'mixed'].includes(input?.layout) ? input.layout : 'classic'
  const logo = String(input?.logo || '').slice(0, 2 * 1024 * 1024)
  const favicon = String(input?.favicon || '/favicon.svg').slice(0, 2 * 1024 * 1024)
  if (logo && !/^(https?:\/\/|\/|data:image\/)/i.test(logo)) {
    throw new HttpError(422, 'SITE_LOGO', 'Logo 必须是 http(s)、站内路径或 data:image')
  }
  if (favicon && !/^(https?:\/\/|\/|data:image\/)/i.test(favicon)) {
    throw new HttpError(422, 'SITE_FAVICON', 'Favicon 必须是 http(s)、站内路径或 data:image')
  }
  const value = { name, themeColor, layout, logo, favicon, updatedAt: new Date().toISOString() }
  await store.putSetting('site', value, null)
  await store.addAudit(req.account?.username || 'owner', 'settings.site', 'site', { name, themeColor, layout })
  return { saved: true, site: value }
}

export async function resetOnboarding(req) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const setting = await store.getSetting('onboarding').catch(() => null)
  const next = {
    platform: 'github',
    step: 1,
    repoVerified: false,
    frameworkConfirmed: false,
    detectedFramework: null,
    evidence: [],
    completed: false,
    completedAt: null,
    indexedAt: setting?.value?.indexedAt || null,
    firstIndexSummary: setting?.value?.firstIndexSummary || null,
  }
  await store.putSetting('onboarding', next, null)
  await store.addAudit(req.account?.username || 'owner', 'onboarding.reset', 'system', {})
  return { state: next }
}
