import jwt from 'jsonwebtoken'
import { env, isDemo } from '../env.js'
import { HttpError, getClientIp } from '../http.js'
import {
  getJwtSecret,
  hashPassword,
  verifyPassword,
  sessionVersion,
  safeEqual,
  randomToken,
} from '../crypto.js'

export const SESSION_COOKIE = 'cms_session'
export const CSRF_COOKIE = 'cms_csrf'
const MAX_FAILURES = 5
const WINDOW_MS = 15 * 60 * 1000
const USERNAME_RE = /^[A-Za-z0-9_.-]{3,32}$/

let dummyHashPromise = null
function getDummyHash() {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword('DummyPassword-For-Timing-Only-9')
  }
  return dummyHashPromise
}

function publicUser(account) {
  return { id: account.id, username: account.username }
}

function cookieOptions(req, maxAge) {
  return {
    httpOnly: true,
    secure: !isDemo() && (req.secure || String(req.headers['x-forwarded-proto'] || '').startsWith('https')),
    sameSite: 'lax',
    path: '/',
    maxAge,
  }
}

function csrfCookieOptions(req, maxAge) {
  return { ...cookieOptions(req, maxAge), httpOnly: false }
}

export function issueCsrf(req, res, maxAge = 8 * 3600 * 1000) {
  const token = randomToken(32)
  res.cookie(CSRF_COOKIE, token, csrfCookieOptions(req, maxAge))
  return token
}

export function setSession(req, res, account, remember = false) {
  const jwtSecret = getJwtSecret()
  const maxAge = remember ? 30 * 24 * 3600 * 1000 : 8 * 3600 * 1000
  const token = jwt.sign(
    {
      sub: account.id,
      username: account.username,
      sv: sessionVersion(account.password_hash),
    },
    jwtSecret,
    { expiresIn: Math.floor(maxAge / 1000), issuer: 'valaxy-blog-cms' },
  )
  res.cookie(SESSION_COOKIE, token, cookieOptions(req, maxAge))
  const csrfToken = issueCsrf(req, res, maxAge)
  return { csrfToken, expiresIn: maxAge / 1000 }
}

export function clearSession(req, res) {
  res.clearCookie(SESSION_COOKIE, { path: '/', sameSite: 'lax', secure: !isDemo() && (req.secure || String(req.headers['x-forwarded-proto'] || '').startsWith('https')) })
  res.clearCookie(CSRF_COOKIE, { path: '/', sameSite: 'lax' })
}

export async function setupStatus(store) {
  const setupTokenRequired = !isDemo()
  let firstRun = true
  let dbReady = true
  let error = null
  try {
    firstRun = (await store.countAccounts()) === 0
  } catch (err) {
    dbReady = false
    firstRun = false
    error = err.message
  }
  let onboardingCompleted = false
  let repoConfigured = false
  if (dbReady) {
    try {
      const setting = await store.getSetting('onboarding')
      onboardingCompleted = Boolean(setting?.value?.completed)
      const repo = await store.getSetting('repository')
      repoConfigured = Boolean(repo?.value?.repo || (env('GITHUB_REPO') && env('GITHUB_TOKEN')))
    } catch {
      // 首次部署尚未执行迁移时，这些表可能还不存在。
    }
  }
  return { firstRun, dbReady, error, demo: isDemo(), setupTokenRequired, onboardingCompleted, repoConfigured }
}

export async function createOwner(req, res, { username, password, setupToken }) {
  const store = req.ctx.store
  if (!store) throw req.ctx.storeError || new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  // 不依赖 citext 扩展：统一转小写存储，登录时同样规范化，保持大小写不敏感。
  const normalizedUsername = String(username || '').trim().toLowerCase()
  if (!USERNAME_RE.test(normalizedUsername)) {
    throw new HttpError(422, 'USERNAME_INVALID', '登录名需为 3–32 位字母、数字、点、下划线或连字符')
  }
  if ((await store.countAccounts()) > 0) {
    throw new HttpError(409, 'ALREADY_INITIALIZED', '管理员已经存在，请直接登录')
  }
  if (!isDemo()) {
    const expected = env('SETUP_TOKEN')
    if (!expected) throw new HttpError(503, 'SETUP_TOKEN_MISSING', '服务端未配置 SETUP_TOKEN，无法创建管理员')
    if (!safeEqual(setupToken, expected)) throw new HttpError(403, 'SETUP_TOKEN_INVALID', '初始化口令不正确')
  }
  const passwordHash = await hashPassword(password)
  let account
  try {
    account = await store.createAccount({ username: normalizedUsername, passwordHash })
  } catch (error) {
    if (String(error.code || '').startsWith('23505')) {
      throw new HttpError(409, 'USERNAME_TAKEN', '登录名已被占用')
    }
    throw error
  }
  await store.addAudit(account.username, 'account.bootstrap', account.id, { username: account.username })
  const session = setSession(req, res, account, false)
  return { user: publicUser(account), ...session }
}

export async function login(req, res, { username, password, remember = false }) {
  const store = req.ctx.store
  if (!store) throw req.ctx.storeError || new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const name = String(username || '').trim().toLowerCase()
  if (!name || !password) throw new HttpError(422, 'CREDENTIALS_REQUIRED', '请输入登录名和密码')
  const ip = getClientIp(req)
  const since = new Date(Date.now() - WINDOW_MS).toISOString()
  const failures = await store.countRecentFailedLogins(ip, name.toLowerCase(), since).catch(() => 0)
  if (failures >= MAX_FAILURES) {
    throw new HttpError(429, 'LOGIN_THROTTLED', '登录失败次数过多，请 15 分钟后重试', { retryAfter: 900 })
  }
  const account = await store.getAccountByUsername(name)
  let valid = false
  if (account) {
    valid = await verifyPassword(password, account.password_hash)
  } else {
    // 保持响应时间接近，避免用户名枚举。
    await verifyPassword(password, await getDummyHash())
  }
  if (!account || !valid) {
    await store.insertLoginAttempt({ ip, username: name.toLowerCase(), success: false }).catch(() => {})
    const remaining = Math.max(0, MAX_FAILURES - failures - 1)
    await store.addAudit(name, 'auth.login_failed', name, { ip })
    throw new HttpError(401, 'INVALID_CREDENTIALS', '用户名或密码错误', { remaining })
  }
  await store.clearLoginAttempts(ip, name.toLowerCase()).catch(() => {})
  await store.insertLoginAttempt({ ip, username: name.toLowerCase(), success: true }).catch(() => {})
  await store.touchLogin(account.id).catch(() => {})
  const session = setSession(req, res, account, Boolean(remember))
  await store.addAudit(account.username, 'auth.login', account.id, { ip })
  return { user: publicUser(account), ...session }
}

export function authMiddleware(req, res, next) {
  const token = req.cookies?.[SESSION_COOKIE]
  if (!token) return res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: '请先登录' } })
  let payload
  try {
    payload = jwt.verify(token, getJwtSecret(), { issuer: 'valaxy-blog-cms' })
  } catch {
    return res.status(401).json({ error: { code: 'SESSION_INVALID', message: '登录状态已失效，请重新登录' } })
  }
  const store = req.ctx?.store
  if (!store) {
    return res.status(503).json({ error: { code: 'STORE_UNAVAILABLE', message: req.ctx?.storeError?.message || '数据存储不可用' } })
  }
  store
    .getAccountById(payload.sub)
    .then((account) => {
      if (!account) {
        return res.status(401).json({ error: { code: 'ACCOUNT_NOT_FOUND', message: '账号不存在，请重新登录' } })
      }
      if (sessionVersion(account.password_hash) !== payload.sv) {
        return res.status(401).json({ error: { code: 'SESSION_REVOKED', message: '密码已变更，旧登录态已失效，请重新登录' } })
      }
      req.account = account
      req.sessionPayload = payload
      next()
    })
    .catch((error) => {
      // 数据库暂时不可用时，不让已签名且未过期的会话直接丢失；具体业务接口会给出 503。
      req.account = { id: payload.sub, username: payload.username }
      req.sessionPayload = payload
      req.dbError = error
      next()
    })
}

export function requireCsrf(req, res, next) {
  const method = req.method.toUpperCase()
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return next()
  const cookieToken = req.cookies?.[CSRF_COOKIE]
  const headerToken = req.get('x-csrf-token')
  if (!cookieToken || !headerToken || !safeEqual(cookieToken, headerToken)) {
    return res.status(403).json({ error: { code: 'CSRF_FAILED', message: 'CSRF 校验失败，请刷新页面后重试' } })
  }
  return next()
}

export async function updateAccount(req, res, body) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const account = await store.getAccountById(req.account.id)
  if (!account) throw new HttpError(404, 'ACCOUNT_NOT_FOUND', '账号不存在')
  if (!body?.currentPassword) throw new HttpError(422, 'CURRENT_PASSWORD_REQUIRED', '修改账号信息需要验证原密码')
  if (!(await verifyPassword(body.currentPassword, account.password_hash))) {
    throw new HttpError(401, 'CURRENT_PASSWORD_INVALID', '原密码不正确')
  }
  const patch = {}
  if (body.username !== undefined) {
    const username = String(body.username || '').trim().toLowerCase()
    if (!USERNAME_RE.test(username)) throw new HttpError(422, 'USERNAME_INVALID', '登录名需为 3–32 位字母、数字、点、下划线或连字符')
    if (username !== account.username) patch.username = username
  }
  let passwordChanged = false
  if (body.newPassword) {
    patch.password_hash = await hashPassword(body.newPassword)
    passwordChanged = true
  }
  if (!Object.keys(patch).length) throw new HttpError(422, 'NO_ACCOUNT_CHANGES', '没有需要更新的内容')
  let updated
  try {
    updated = await store.updateAccount(account.id, patch)
  } catch (error) {
    if (String(error.code || '').startsWith('23505')) throw new HttpError(409, 'USERNAME_TAKEN', '登录名已被占用')
    throw error
  }
  await store.addAudit(updated.username, 'account.update', updated.id, {
    usernameChanged: Boolean(patch.username),
    passwordChanged,
  })
  // 密码变化会改变会话版本，旧 JWT 立即失效；这里为当前操作用户签发新的 Cookie。
  const session = setSession(req, res, updated, false)
  return { user: publicUser(updated), passwordChanged, ...session }
}

export function getSessionUser(req) {
  return req.account ? publicUser(req.account) : null
}
