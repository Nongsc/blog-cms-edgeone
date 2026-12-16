import { env, isDemo } from '../env.js'
import { HttpError } from '../http.js'
import { decryptSecret } from '../crypto.js'
import { PgStore } from '../store/pg.js'
import { DemoStore } from '../store/demo.js'
import { DemoRepo } from '../git/demo.js'
import { GitHubRepo } from '../git/github.js'
import { StoreError } from '../store/errors.js'

let runtimeStore = null
let runtimeDemoRepo = null
let runtimeGitHubRepo = null
let runtimeGitHubSignature = ''

export function resetRuntime() {
  runtimeStore = null
  runtimeDemoRepo = null
  runtimeGitHubRepo = null
  runtimeGitHubSignature = ''
}

export function getStore() {
  if (isDemo()) {
    if (!runtimeStore) runtimeStore = new DemoStore()
    return runtimeStore
  }
  if (runtimeStore) return runtimeStore
  const url = env('MY_PG_URL')
  const key = env('MY_PG_SECRET_KEY')
  if (!url || !key) {
    throw new HttpError(503, 'PG_NOT_CONFIGURED', 'EdgeOne Makers PostgreSQL 尚未配置：请绑定 MY_PG_URL / MY_PG_SECRET_KEY')
  }
  try {
    runtimeStore = new PgStore({ url, key })
  } catch (error) {
    if (error instanceof StoreError) {
      throw new HttpError(503, error.code, error.message)
    }
    throw error
  }
  return runtimeStore
}

export function getDemoRepo() {
  const store = getStore()
  if (!runtimeDemoRepo) runtimeDemoRepo = new DemoRepo(store.seed)
  return runtimeDemoRepo
}

export async function getRepositorySetting() {
  const store = getStore()
  let setting = null
  try {
    setting = await store.getSetting('repository')
  } catch (error) {
    if (isDemo()) throw error
  }
  if (setting?.value?.repo) {
    const token = decryptSecret(setting.secret)
    return {
      ...setting.value,
      token,
      hasToken: Boolean(token),
      fromEnv: false,
    }
  }
  if (!isDemo() && env('GITHUB_REPO') && env('GITHUB_TOKEN')) {
    return {
      platform: 'github',
      repo: env('GITHUB_REPO'),
      branch: env('GITHUB_BRANCH', 'main'),
      framework: 'valaxy',
      token: env('GITHUB_TOKEN'),
      hasToken: true,
      fromEnv: true,
    }
  }
  return {
    platform: 'github',
    repo: '',
    branch: env('GITHUB_BRANCH', 'main'),
    framework: 'valaxy',
    token: '',
    hasToken: false,
    fromEnv: false,
  }
}

export async function resolveRepo() {
  if (isDemo()) return getDemoRepo()
  const config = await getRepositorySetting()
  if (!config.repo || !config.token) {
    throw new HttpError(412, 'REPO_NOT_CONFIGURED', '尚未绑定 GitHub 仓库，请先完成初始化向导')
  }
  const signature = `${config.repo}|${config.branch}|${config.token.slice(-8)}`
  if (runtimeGitHubRepo && runtimeGitHubSignature === signature) return runtimeGitHubRepo
  runtimeGitHubRepo = new GitHubRepo({
    repo: config.repo,
    branch: config.branch,
    token: config.token,
  })
  runtimeGitHubSignature = signature
  return runtimeGitHubRepo
}

export async function attachContext(req, _res, next) {
  try {
    req.ctx = {
      store: getStore(),
    }
  } catch (error) {
    req.ctx = { store: null, storeError: error }
  }
  next()
}

export async function getRepoForRequest(req) {
  if (req._repo) return req._repo
  req._repo = await resolveRepo()
  return req._repo
}

export function requireStore(req) {
  if (!req.ctx?.store) {
    if (req.ctx?.storeError) throw req.ctx.storeError
    throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  }
  return req.ctx.store
}

export async function getSiteSetting() {
  const store = getStore()
  let setting = null
  try {
    setting = await store.getSetting('site')
  } catch {
    setting = null
  }
  return {
    name: '博客内容管理后台',
    themeColor: '#415fff',
    layout: 'classic',
    logo: '',
    favicon: '/favicon.svg',
    ...(setting?.value || {}),
  }
}

export function isDemoMode() {
  return isDemo()
}
