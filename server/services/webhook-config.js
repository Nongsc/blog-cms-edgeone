import { env } from '../env.js'
import { decryptSecret, encryptSecret } from '../crypto.js'
import { HttpError } from '../http.js'

export const WEBHOOK_SETTING_KEY = 'webhook'
const REGIONS = new Set(['', 'china', 'global'])
const PROJECT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/

function fromEnv() {
  return {
    webhookSecret: env('WEBHOOK_SECRET'),
    makersApiToken: env('MAKERS_API_TOKEN'),
    makersProjectId: env('MAKERS_PROJECT_ID'),
    makersApiRegion: env('MAKERS_API_REGION'),
    source: 'env',
    stored: false,
    updatedAt: null,
  }
}

function fromStored(setting) {
  let secrets = {}
  if (setting?.secret) {
    try {
      secrets = JSON.parse(decryptSecret(setting.secret)) || {}
    } catch {
      // 密文损坏或 MASTER_KEY 变动时当作未配置，由页面重新录入；
      // 不回显底层错误，避免把密钥材料带进 API 响应。
      secrets = {}
    }
  }
  const value = setting?.value || {}
  return {
    webhookSecret: typeof secrets.webhookSecret === 'string' ? secrets.webhookSecret : '',
    makersApiToken: typeof secrets.makersApiToken === 'string' ? secrets.makersApiToken : '',
    makersProjectId: typeof value.makersProjectId === 'string' ? value.makersProjectId : '',
    makersApiRegion: typeof value.makersApiRegion === 'string' ? value.makersApiRegion : '',
    source: 'database',
    stored: true,
    updatedAt: setting?.updated_at || null,
  }
}

/**
 * 页面设置（system_config.key = 'webhook'）是权威来源。
 * 只有数据库里还没有这份设置时，才回落到环境变量以兼容旧部署/本地引导。
 */
export async function getWebhookSettings(store) {
  if (store && typeof store.getSetting === 'function') {
    try {
      const setting = await store.getSetting(WEBHOOK_SETTING_KEY)
      if (setting) return fromStored(setting)
    } catch {
      // 数据库异常时保留 env 回落，Webhook 本身仍会因无法落库而失败。
    }
  }
  return fromEnv()
}

export function webhookConfigView(settings) {
  return {
    webhookSecretConfigured: Boolean(settings.webhookSecret),
    makersApiLookupConfigured: Boolean(settings.makersApiToken),
    makersProjectId: settings.makersProjectId || '',
    makersApiRegion: settings.makersApiRegion || '',
    configSource: settings.source,
    configStored: Boolean(settings.stored),
    configUpdatedAt: settings.updatedAt || null,
  }
}

export async function saveWebhookSettings(req, input = {}) {
  const store = req.ctx?.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const existing = await getWebhookSettings(store)
  let webhookSecret = existing.webhookSecret
  let makersApiToken = existing.makersApiToken
  if (input.clearWebhookSecret === true) webhookSecret = ''
  else if (typeof input.webhookSecret === 'string' && input.webhookSecret.trim()) webhookSecret = input.webhookSecret.trim()
  if (input.clearMakersApiToken === true) makersApiToken = ''
  else if (typeof input.makersApiToken === 'string' && input.makersApiToken.trim()) makersApiToken = input.makersApiToken.trim()
  const makersProjectId = input.makersProjectId !== undefined ? String(input.makersProjectId || '').trim() : existing.makersProjectId
  const makersApiRegion = input.makersApiRegion !== undefined ? String(input.makersApiRegion || '').trim().toLowerCase() : existing.makersApiRegion
  if (webhookSecret && webhookSecret.length < 16) {
    throw new HttpError(422, 'WEBHOOK_SECRET_WEAK', 'Webhook 密钥令牌至少需要 16 个字符')
  }
  if (makersApiToken && makersApiToken.length < 8) {
    throw new HttpError(422, 'MAKERS_TOKEN_INVALID', 'Makers API Token 格式不正确')
  }
  if (!REGIONS.has(makersApiRegion)) {
    throw new HttpError(422, 'MAKERS_REGION_INVALID', 'Makers API 区域只能是 china、global 或留空')
  }
  if (makersProjectId && !PROJECT_ID_RE.test(makersProjectId)) {
    throw new HttpError(422, 'MAKERS_PROJECT_INVALID', 'Makers 项目 ID 格式不正确')
  }
  const hasSecrets = Boolean(webhookSecret || makersApiToken)
  const secret = hasSecrets ? encryptSecret(JSON.stringify({ webhookSecret, makersApiToken })) : null
  await store.putSetting(WEBHOOK_SETTING_KEY, { version: 1, makersProjectId, makersApiRegion }, secret)
  if (typeof store.addAudit === 'function') {
    await store.addAudit(req.account?.username || 'owner', 'webhook.save', WEBHOOK_SETTING_KEY, {
      webhookSecretConfigured: Boolean(webhookSecret),
      makersApiLookupConfigured: Boolean(makersApiToken),
      makersProjectId,
      makersApiRegion,
    })
  }
  return { saved: true }
}
