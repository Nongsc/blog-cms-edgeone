import crypto from 'node:crypto'
import { env, isDemo } from '../env.js'
import { HttpError, getOrigin } from '../http.js'
import { hmacSha256Hex, safeEqual, sha256Hex } from '../crypto.js'
import { getRepoForRequest } from './context.js'
import { syncProjection } from './projection.js'
import { resolveMakersDeployment } from './makers.js'

const TERMINAL = new Set(['succeeded', 'failed'])

function normalizeString(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function deepFindString(value, keys, depth = 0, seen = new Set()) {
  if (!value || typeof value !== 'object' || depth > 6 || seen.has(value)) return null
  seen.add(value)
  for (const key of keys) {
    if (typeof value[key] === 'string' && value[key]) return value[key]
  }
  for (const child of Object.values(value)) {
    const found = deepFindString(child, keys, depth + 1, seen)
    if (found) return found
  }
  return null
}

function deepFindSha(value, depth = 0, seen = new Set(), preferred = false) {
  if (!value || typeof value !== 'object' || depth > 6 || seen.has(value)) return null
  seen.add(value)
  const candidates = []
  for (const [key, child] of Object.entries(value)) {
    if (typeof child === 'string') {
      if (/sha/i.test(key)) candidates.push({ value: child, preferred: true })
      else if (/commit/i.test(key) && /^[0-9a-f]{7,64}$/i.test(child)) candidates.push({ value: child, preferred: false })
    } else if (child && typeof child === 'object') {
      if (/commit|deployment|source|head/i.test(key)) {
        const nested = deepFindSha(child, depth + 1, seen, true)
        if (nested) candidates.push({ value: nested, preferred: true })
      }
    }
  }
  const sorted = candidates.sort((a, b) => Number(b.preferred) - Number(a.preferred) && b.value.length - a.value.length)
  return sorted[0]?.value || null
}

function deepFindEventId(payload) {
  if (!payload || typeof payload !== 'object') return null
  for (const key of ['event_id', 'eventId', 'delivery_id', 'deliveryId', 'webhook_id', 'webhookId', 'id']) {
    if (typeof payload[key] === 'string' || typeof payload[key] === 'number') return String(payload[key])
  }
  return null
}

export function extractWebhookEvent(payload, rawBody) {
  const typeCandidates = [
    payload?.event,
    payload?.type,
    payload?.event_type,
    payload?.eventType,
    payload?.action,
    payload?.data?.event,
    payload?.data?.type,
  ].map(normalizeString).filter(Boolean)
  let eventType = typeCandidates.find((value) => /deployment\.(created|succeeded|failed)/i.test(value)) || ''
  if (!eventType) {
    const match = String(rawBody || '').match(/deployment\.(?:created|succeeded|failed)/)
    if (match) eventType = match[0]
  }
  eventType = eventType ? eventType.replace(/^.*(deployment\.(?:created|succeeded|failed)).*$/i, '$1').toLowerCase() : ''
  const sha = deepFindSha(payload) || null
  const deployment = payload?.deployment || payload?.data?.deployment || payload?.data || payload || {}
  const deploymentId =
    deployment?.id ||
    deployment?.deployment_id ||
    payload?.deploymentId ||
    payload?.deployment_id ||
    payload?.data?.deploymentId ||
    payload?.data?.deployment_id ||
    null
  const projectId =
    payload?.projectId ||
    payload?.project_id ||
    payload?.data?.projectId ||
    payload?.data?.project_id ||
    null
  // 新版本 Makers Webhook 没有 event_id；用 projectId/deploymentId/eventType
  // 生成稳定去重键。即便平台重试且换了 timestamp 也不会重复改状态。
  const eventId =
    deepFindEventId(payload) ||
    (deploymentId && eventType ? `${projectId || 'project'}:${deploymentId}:${eventType}` : null) ||
    sha256Hex(String(rawBody || JSON.stringify(payload || {})))
  return {
    eventType,
    eventId,
    commitSha: sha,
    deploymentId,
    projectId,
    note:
      deployment?.error_message ||
      deployment?.errorMessage ||
      deployment?.error?.message ||
      deployment?.message ||
      payload?.message ||
      null,
    payload,
  }
}

function verifyHmac(req, rawBody) {
  const secret = env('WEBHOOK_SECRET')
  if (!secret) return { configured: false, ok: false, reason: 'WEBHOOK_SECRET 未配置' }
  const signatureHeaders = ['x-makers-signature', 'x-webhook-signature', 'x-hub-signature-256', 'x-signature']
  const signature = signatureHeaders.map((name) => req.get(name)).find(Boolean)
  if (!signature) return { configured: true, ok: false, reason: '缺少签名请求头' }
  const timestamp = req.get('x-makers-timestamp') || req.get('x-webhook-timestamp') || req.get('x-timestamp') || ''
  if (timestamp) {
    const seconds = Number(timestamp)
    if (!Number.isFinite(seconds) || Math.abs(Date.now() / 1000 - seconds) > 300) {
      return { configured: true, ok: false, reason: '时间戳超出 ±5 分钟窗口' }
    }
  }
  const provided = signature.replace(/^sha256=/i, '')
  const candidates = [
    { data: rawBody, label: 'body' },
    ...(timestamp ? [{ data: `${timestamp}.${rawBody}`, label: 'timestamp.body' }] : []),
  ]
  for (const candidate of candidates) {
    const digest = crypto.createHmac('sha256', secret).update(candidate.data).digest()
    if (safeEqual(provided, digest.toString('hex')) || safeEqual(provided, digest.toString('base64'))) {
      return { configured: true, ok: true, method: `HMAC-SHA256(${candidate.label})` }
    }
  }
  return { configured: true, ok: false, reason: 'HMAC 签名不匹配' }
}

function verifyToken(req) {
  const secret = env('WEBHOOK_SECRET')
  if (!secret) return false
  const supplied = String(req.query.token || '')
  return safeEqual(supplied, sha256Hex(secret).slice(0, 32)) || safeEqual(supplied, secret)
}

function verifyBearer(req) {
  const secret = env('WEBHOOK_SECRET')
  if (!secret) return false
  const authorization = req.get('authorization') || ''
  const match = String(authorization).match(/^Bearer\s+(.+)$/i)
  return match ? safeEqual(match[1].trim(), secret) : false
}

export async function processWebhookEvent(req, rawBody, payload) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const parsed = extractWebhookEvent(payload, rawBody)
  if (!parsed.eventType) {
    return { accepted: true, ignored: true, reason: '非 deployment.* 事件，已忽略', eventId: parsed.eventId }
  }
  const expectedProject = env('MAKERS_PROJECT_ID')
  if (expectedProject && parsed.projectId && parsed.projectId !== expectedProject) {
    return {
      accepted: true,
      ignored: true,
      reason: 'Webhook projectId 与 MAKERS_PROJECT_ID 不匹配，已忽略',
      eventId: parsed.eventId,
      projectId: parsed.projectId,
    }
  }

  let commitSha = parsed.commitSha
  let commitResolution = parsed.commitSha ? 'payload' : null
  if (!commitSha && parsed.deploymentId && typeof store.getPushLogByDeploymentId === 'function') {
    try {
      const mapped = await store.getPushLogByDeploymentId(parsed.deploymentId)
      if (mapped?.commit_sha) {
        commitSha = mapped.commit_sha
        commitResolution = 'push_log.deployment_id'
      }
    } catch {
      // 映射查询失败不阻止记录 event_id；后续由 Makers API 或下一次事件处理。
    }
  }
  if (!commitSha && parsed.deploymentId) {
    const lookup = await resolveMakersDeployment({
      projectId: parsed.projectId || expectedProject || null,
      deploymentId: parsed.deploymentId,
    })
    if (lookup?.commitSha) {
      commitSha = lookup.commitSha
      commitResolution = 'makers-api'
    }
  }
  // Makers API 示例中的 RepoCommitHash 可能是短 SHA；push_log 保存的是完整 SHA。
  // 只有在前缀唯一匹配时才替换，避免把状态写到错误的提交上。
  if (commitSha && commitSha.length < 40 && typeof store.getPushLogByCommitPrefix === 'function') {
    try {
      const matched = await store.getPushLogByCommitPrefix(commitSha)
      if (matched?.commit_sha) commitSha = matched.commit_sha
    } catch {
      // 前缀查询失败时保留原值，由 store 返回 commit_not_found。
    }
  }
  const result = await store.applyWebhook({
    eventId: parsed.eventId,
    eventType: parsed.eventType,
    sha: commitSha || null,
    payload,
  })
  return {
    accepted: true,
    ...parsed,
    commitSha: commitSha || null,
    commitResolution,
    ...(result || {}),
  }
}

export async function authenticateWebhook(req) {
  const rawBody = typeof req.rawBody === 'string' ? req.rawBody : Buffer.isBuffer(req.rawBody) ? req.rawBody.toString('utf8') : JSON.stringify(req.body || {})
  const secret = env('WEBHOOK_SECRET')
  if (!secret) throw new HttpError(503, 'WEBHOOK_SECRET_MISSING', '服务端未配置 WEBHOOK_SECRET，Webhook 端点不可用')
  const hmac = verifyHmac(req, rawBody)
  if (hmac.ok) return { method: hmac.method, rawBody }
  if (verifyBearer(req)) return { method: 'Bearer token', rawBody }
  const tokenOk = verifyToken(req)
  if (tokenOk) return { method: 'URL token', rawBody }
  throw new HttpError(401, 'WEBHOOK_UNAUTHORIZED', `Webhook 认证失败：${hmac.reason || '签名或 URL Token 无效'}`)
}

function derivedStatus(row) {
  if (!row) return 'unknown'
  const status = row.deploy_status || 'unknown'
  if ((status === 'building' || status === 'queued') && !TERMINAL.has(status)) {
    const when = new Date(row.deploy_event_at || row.pushed_at || 0).getTime()
    if (when && Date.now() - when > 15 * 60 * 1000) return 'stale'
  }
  return status
}

export function pushLogView(row) {
  const status = derivedStatus(row)
  const files = Array.isArray(row.files) ? row.files : []
  return {
    id: row.id,
    commitSha: row.commit_sha,
    shortSha: String(row.commit_sha || '').slice(0, 7),
    message: row.message,
    files,
    fileCount: files.length,
    pushedAt: row.pushed_at,
    status,
    deploymentStatus: row.deploy_status,
    deploymentId: row.deployment_id,
    deployEventAt: row.deploy_event_at,
    note: row.deploy_note,
    reverted: Boolean(row.reverted),
    stale: status === 'stale',
  }
}

export async function listPushLogs(req) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const rows = await store.listPushLogs(100)
  return rows.map(pushLogView)
}

export async function getPushLog(req, sha) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const row = await store.getPushLog(sha)
  if (!row) throw new HttpError(404, 'PUSH_NOT_FOUND', '未找到对应的提交记录')
  return pushLogView(row)
}

export async function deploySummary(req) {
  const store = req.ctx?.store
  if (!store) return { available: false, failed: [], building: [], total: 0 }
  try {
    const rows = (await store.listPushLogs(30)).map(pushLogView)
    return {
      available: true,
      failed: rows.filter((row) => row.status === 'failed').slice(0, 5),
      building: rows.filter((row) => ['building', 'queued', 'stale', 'unknown'].includes(row.status)).slice(0, 5),
      total: rows.length,
      latest: rows[0] || null,
    }
  } catch (error) {
    return { available: false, error: error.message, failed: [], building: [], total: 0 }
  }
}

export async function revertDeployment(req, sha) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const row = await store.getPushLog(sha)
  if (!row) throw new HttpError(404, 'PUSH_NOT_FOUND', '未找到对应的提交记录')
  if (row.reverted) throw new HttpError(409, 'ALREADY_REVERTED', '该提交已经回滚过')
  if (row.deploy_status !== 'failed') {
    throw new HttpError(409, 'REVERT_NOT_ALLOWED', '仅失败部署支持一键回滚')
  }
  const repo = await getRepoForRequest(req)
  let revertResult
  try {
    revertResult = await repo.revertCommit(sha)
  } catch (error) {
    if (error.status === 409) throw error
    throw error
  }
  let warning = null
  try {
    await store.markReverted(sha)
    await store.addPushLog({
      commit_sha: revertResult.sha,
      message: `revert: 回滚 ${String(sha).slice(0, 7)}（${String(row.message || '').slice(0, 80)}）`,
      files: revertResult.files,
      deploy_status: 'queued',
      deployment_id: null,
      deploy_event_at: null,
      deploy_note: `本提交用于回滚 ${sha}`,
      reverted: false,
    })
  } catch (error) {
    warning = `revert commit 已推送（${revertResult.sha.slice(0, 7)}），但提交记录写入失败：${error.message}`
  }
  try {
    await syncProjection(req, { store, repo, force: false, source: 'revert' })
  } catch (error) {
    warning = [warning, `投影同步失败：${error.message}`].filter(Boolean).join('；')
  }
  await store.addAudit(req.account?.username || 'owner', 'deploy.revert', sha, { revertSha: revertResult.sha })
  return {
    reverted: true,
    sourceSha: sha,
    commitSha: revertResult.sha,
    message: revertResult.message,
    warning,
  }
}

export async function getWebhookInfo(req) {
  const origin = getOrigin(req)
  return {
    path: '/api/webhook/makers',
    url: `${origin}/api/webhook/makers`,
    urlWithTokenHint: `${origin}/api/webhook/makers?token=<WEBHOOK_SECRET>`,
    events: ['deployment.created', 'deployment.succeeded', 'deployment.failed'],
    webhookSecretConfigured: Boolean(env('WEBHOOK_SECRET')),
    signatureSupported: true,
    bearerSupported: true,
    verification:
      'Makers Webhook 使用 Authorization: Bearer <WEBHOOK_SECRET>；也兼容 X-Makers-Signature 等 HMAC 头和 ?token 兜底。',
    makersApiLookupConfigured: Boolean(env('MAKERS_API_TOKEN')),
    makersApiRequired: true,
    dependency:
      'EdgeOne Makers 的 deployment Webhook 不带 commit SHA。未配置 MAKERS_API_TOKEN 时后台无法反查提交，部署状态会保持未知（不会误报成功）。',
    demo: isDemo(),
  }
}

export async function sendTestWebhookEvent(req, { eventType = 'deployment.created', commitSha } = {}) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const rows = await store.listPushLogs(1)
  const sha = commitSha || rows[0]?.commit_sha || null
  const payload = {
    id: `selftest-${crypto.randomUUID()}`,
    event: eventType,
    deployment: {
      id: `selftest-deployment-${crypto.randomUUID().slice(0, 8)}`,
      commit_sha: sha,
      message: eventType.endsWith('failed') ? 'Self-test failure event' : 'Self-test webhook event',
    },
  }
  const event = await processWebhookEvent(req, JSON.stringify(payload), payload)
  return { ...event, test: true, commitSha: sha }
}

export async function triggerDeploymentHook(req) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const setting = await store.getSetting('deploy')
  if (!setting?.secret) throw new HttpError(412, 'DEPLOY_HOOK_NOT_CONFIGURED', '未配置部署钩子 URL')
  const { decryptSecret } = await import('../crypto.js')
  const hookUrl = decryptSecret(setting.secret)
  if (!/^https?:\/\//i.test(hookUrl)) throw new HttpError(422, 'DEPLOY_HOOK_INVALID', '部署钩子 URL 格式不合法')
  try {
    const response = await fetch(hookUrl, { method: 'POST', signal: AbortSignal.timeout(10000) })
    await store.addAudit(req.account?.username || 'owner', 'deploy.trigger', setting.value?.name || 'deploy-hook', { status: response.status })
    if (!response.ok) throw new HttpError(502, 'DEPLOY_TRIGGER_FAILED', `部署钩子返回 HTTP ${response.status}`)
    return { triggered: true, status: response.status }
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(502, 'DEPLOY_TRIGGER_FAILED', `触发部署失败：${error.message}`)
  }
}

export async function getDeployHookSetting(store) {
  try {
    const setting = await store.getSetting('deploy')
    return { configured: Boolean(setting?.secret), name: setting?.value?.name || 'Makers 部署钩子' }
  } catch {
    return { configured: false, name: 'Makers 部署钩子' }
  }
}

export async function saveDeployHook(store, { url, name }) {
  const existing = await store.getSetting('deploy').catch(() => null)
  const { encryptSecret } = await import('../crypto.js')
  let secret = existing?.secret || null
  if (url !== undefined && url !== '') {
    if (!/^https?:\/\//i.test(String(url))) throw new HttpError(422, 'DEPLOY_HOOK_INVALID', '部署钩子 URL 必须以 http(s) 开头')
    secret = encryptSecret(String(url))
  }
  if (url === null) secret = null
  await store.putSetting('deploy', { name: name || existing?.value?.name || 'Makers 部署钩子' }, secret)
  return { configured: Boolean(secret) }
}

export function webhookSignatureExample(secret, rawBody) {
  return hmacSha256Hex(secret, rawBody)
}
