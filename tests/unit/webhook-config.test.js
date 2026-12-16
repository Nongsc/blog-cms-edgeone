import test from 'node:test'
import assert from 'node:assert/strict'
import { getWebhookSettings, saveWebhookSettings, WEBHOOK_SETTING_KEY } from '../../server/services/webhook-config.js'

class MemorySettingsStore {
  constructor() {
    this.settings = new Map()
    this.audits = []
  }
  async getSetting(key) {
    return this.settings.get(key) || null
  }
  async putSetting(key, value, secret) {
    const row = { value, secret, updated_at: new Date().toISOString() }
    this.settings.set(key, row)
    return row
  }
  async addAudit(...args) {
    this.audits.push(args)
  }
}

const envKeys = ['MASTER_KEY', 'WEBHOOK_SECRET', 'MAKERS_API_TOKEN', 'MAKERS_API_REGION', 'MAKERS_PROJECT_ID']
function snapshotEnv() {
  return Object.fromEntries(envKeys.map((key) => [key, process.env[key]]))
}
function restoreEnv(previous) {
  for (const key of envKeys) {
    if (previous[key] === undefined) delete process.env[key]
    else process.env[key] = previous[key]
  }
}

test('Webhook 配置保存到加密数据库设置，保存后不再依赖环境变量', async () => {
  const previous = snapshotEnv()
  try {
    process.env.MASTER_KEY = Buffer.alloc(32, 7).toString('base64')
    process.env.WEBHOOK_SECRET = 'env-webhook-secret-0123456789'
    process.env.MAKERS_API_TOKEN = 'env-makers-token-0123456789'
    process.env.MAKERS_API_REGION = 'china'
    process.env.MAKERS_PROJECT_ID = 'makers-env-blog'
    const store = new MemorySettingsStore()
    const req = { ctx: { store }, account: { username: 'owner' } }

    const fromEnv = await getWebhookSettings(store)
    assert.equal(fromEnv.source, 'env')
    assert.equal(fromEnv.webhookSecret, 'env-webhook-secret-0123456789')

    // 页面首次保存时留空密钥：保留当前 env 值并复制进数据库，此后 DB 是权威来源。
    await saveWebhookSettings(req, {
      makersProjectId: 'makers-page-blog',
      makersApiRegion: 'china',
    })
    const stored = await store.getSetting(WEBHOOK_SETTING_KEY)
    assert.equal(JSON.stringify(stored.value).includes('env-webhook-secret'), false)
    assert.equal(JSON.stringify(stored.secret).includes('env-webhook-secret'), false)
    const fromDb = await getWebhookSettings(store)
    assert.equal(fromDb.source, 'database')
    assert.equal(fromDb.webhookSecret, 'env-webhook-secret-0123456789')
    assert.equal(fromDb.makersApiToken, 'env-makers-token-0123456789')
    assert.equal(fromDb.makersProjectId, 'makers-page-blog')

    // 删除 env 值后仍可从数据库解密并读取。
    delete process.env.WEBHOOK_SECRET
    delete process.env.MAKERS_API_TOKEN
    delete process.env.MAKERS_PROJECT_ID
    delete process.env.MAKERS_API_REGION
    const stillThere = await getWebhookSettings(store)
    assert.equal(stillThere.webhookSecret, 'env-webhook-secret-0123456789')
    assert.equal(stillThere.makersApiToken, 'env-makers-token-0123456789')

    await saveWebhookSettings(req, {
      webhookSecret: 'page-webhook-secret-0123456789',
      makersApiToken: 'page-makers-token-0123456789',
      makersProjectId: 'makers-page-blog',
      makersApiRegion: 'china',
    })
    const saved = await getWebhookSettings(store)
    assert.equal(saved.webhookSecret, 'page-webhook-secret-0123456789')
    assert.equal(saved.makersApiToken, 'page-makers-token-0123456789')
    assert.equal(store.audits.length, 2)

    // 留空保持；显式清除后即使 env 仍有值也不再回落。
    process.env.WEBHOOK_SECRET = 'env-must-not-reappear'
    await saveWebhookSettings(req, { webhookSecret: '', makersApiToken: '', clearWebhookSecret: true, clearMakersApiToken: true })
    const cleared = await getWebhookSettings(store)
    assert.equal(cleared.webhookSecret, '')
    assert.equal(cleared.makersApiToken, '')
    assert.equal(cleared.stored, true)
  } finally {
    restoreEnv(previous)
  }
})

test('Webhook 页面配置校验不合法区域与过短的密钥/Token', async () => {
  const previous = snapshotEnv()
  try {
    process.env.MASTER_KEY = Buffer.alloc(32, 7).toString('base64')
    delete process.env.WEBHOOK_SECRET
    delete process.env.MAKERS_API_TOKEN
    const store = new MemorySettingsStore()
    const req = { ctx: { store }, account: { username: 'owner' } }
    await assert.rejects(saveWebhookSettings(req, { webhookSecret: 'short' }), (error) => error.code === 'WEBHOOK_SECRET_WEAK')
    await assert.rejects(saveWebhookSettings(req, { makersApiToken: 'short' }), (error) => error.code === 'MAKERS_TOKEN_INVALID')
    await assert.rejects(saveWebhookSettings(req, { makersApiRegion: 'mars' }), (error) => error.code === 'MAKERS_REGION_INVALID')
    await assert.rejects(saveWebhookSettings(req, { makersProjectId: '../bad' }), (error) => error.code === 'MAKERS_PROJECT_INVALID')
  } finally {
    restoreEnv(previous)
  }
})
