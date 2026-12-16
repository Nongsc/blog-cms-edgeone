import { Router } from 'express'
import { asyncRoute, HttpError } from '../http.js'
import { env, isDemo } from '../env.js'
import { getRepositorySetting, getSiteSetting } from '../services/context.js'
import { deploySummary } from '../services/deploy.js'
import { getLintSummary } from '../services/lint.js'
import { getProjectionSummary } from '../services/projection.js'
import { getMediaSetting } from '../services/media.js'
import { getWebhookSettings } from '../services/webhook-config.js'

export function createPublicMiscRouter() {
  const router = Router()

  router.get('/health', asyncRoute(async (req, res) => {
    const webhookSettings = await getWebhookSettings(req.ctx?.store).catch(() => ({}))
    res.json({
      data: {
        ok: true,
        version: '2.2.0',
        demo: isDemo(),
        time: new Date().toISOString(),
        runtime: 'edgeone-makers',
        store: req.ctx?.store?.mode || 'unavailable',
        env: {
          pg: Boolean(env('MY_PG_URL') && env('MY_PG_SECRET_KEY')),
          jwt: Boolean(env('JWT_SECRET')),
          masterKey: Boolean(env('MASTER_KEY')),
          webhook: Boolean(webhookSettings.webhookSecret),
          makersApi: Boolean(webhookSettings.makersApiToken),
        },
      },
    })
  }))

  router.get('/site', asyncRoute(async (req, res) => {
    let site = {
      name: '博客内容管理后台',
      themeColor: '#415fff',
      layout: 'classic',
      logo: '',
      favicon: '/favicon.svg',
    }
    try {
      site = await getSiteSetting()
    } catch {
      // 登录页在数据库暂时不可用时仍可渲染默认品牌。
    }
    res.json({ data: site })
  }))

  return router
}

export function createWorkspaceRouter() {
  const router = Router()
  router.get('/workspace/summary', asyncRoute(async (req, res) => {
    const store = req.ctx.store
    if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
    let changesetCount = 0
    let changesetUpdatedAt = null
    let validationErrors = 0
    try {
      const items = await store.listChangesetItems()
      changesetCount = items.length
      validationErrors = items.filter((item) => item.validation?.errors?.length).length
      changesetUpdatedAt = items.reduce((latest, item) => {
        return !latest || String(item.updated_at) > latest ? item.updated_at : latest
      }, null)
      const changeset = await store.getChangeset()
      changesetUpdatedAt = changeset?.updated_at || changesetUpdatedAt
    } catch {
      // 投影/草稿不可用时返回可用部分。
    }
    const [projection, deploy, lint, mediaSetting] = await Promise.all([
      getProjectionSummary(req),
      deploySummary(req),
      getLintSummary(req),
      getMediaSetting(store).catch(() => null),
    ])
    let mediaCount = 0
    let mediaBytes = 0
    let mediaUnused = 0
    try {
      const rows = await store.listMediaRaw()
      mediaCount = rows.length
      mediaBytes = rows.reduce((sum, row) => sum + Number(row.bytes || 0), 0)
      mediaUnused = rows.filter((row) => Number(row.ref_count || 0) === 0).length
    } catch {
      // ignore
    }
    let repo = null
    try {
      const setting = await getRepositorySetting()
      repo = { repo: setting.repo, branch: setting.branch, framework: setting.framework, hasToken: setting.hasToken }
    } catch {
      repo = null
    }
    res.json({
      data: {
        demo: isDemo(),
        changeset: { count: changesetCount, updatedAt: changesetUpdatedAt, validationErrors },
        projection,
        deploy,
        lint: lint ? { scannedAt: lint.scannedAt, summary: lint.summary, scope: lint.scope } : null,
        media: {
          count: mediaCount,
          bytes: mediaBytes,
          unused: mediaUnused,
          configured: Boolean(mediaSetting && (mediaSetting.demo || mediaSetting.customDomain)),
        },
        repo,
      },
    })
  }))
  return router
}
