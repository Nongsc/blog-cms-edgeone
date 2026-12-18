import { Router } from 'express'
import { asyncRoute } from '../http.js'
import {
  authenticateWebhook,
  deploySummary,
  getPushLog,
  getWebhookInfo,
  listPushLogs,
  processWebhookEvent,
} from '../services/deploy.js'
import { getWebhookSettings } from '../services/webhook-config.js'

export function createDeployRouter() {
  const router = Router()
  router.get('/push-log', asyncRoute(async (req, res) => {
    res.json({ data: await listPushLogs(req) })
  }))
  router.get('/deploy/info', asyncRoute(async (req, res) => {
    res.json({ data: { webhook: await getWebhookInfo(req) } })
  }))
  router.get('/deploy/summary', asyncRoute(async (req, res) => {
    res.json({ data: await deploySummary(req) })
  }))
  // 部署由 EdgeOne Makers 控制：系统只读状态（GET /deploy/info、/push-log、/deploy/:sha）
  // 并接收回调（POST /webhook/makers）。不提供回滚、触发、配置、自检或手动同步接口；
  // 需要在 Makers 控制台查看/处理部署。Webhook 配置入口在“系统设置”(/settings/webhook)。
  router.get('/deploy/:sha', asyncRoute(async (req, res) => {
    res.json({ data: await getPushLog(req, req.params.sha) })
  }))
  return router
}

export function createWebhookRouter() {
  const router = Router()
  router.post('/webhook/makers', asyncRoute(async (req, res) => {
    const settings = await getWebhookSettings(req.ctx?.store)
    const { method, rawBody } = await authenticateWebhook(req, settings)
    const result = await processWebhookEvent(req, rawBody, req.body || {}, settings)
    const safe = {
      received: true,
      accepted: result.accepted,
      ignored: result.ignored || false,
      duplicate: result.duplicate || false,
      eventId: result.eventId || null,
      eventType: result.eventType || null,
      commitSha: result.commitSha || null,
      status: result.status || null,
      applied: result.applied ?? null,
      reason: result.reason || null,
      auth: method,
      deploymentId: result.deploymentId || null,
      projectId: result.projectId || null,
      commitResolution: result.commitResolution || null,
    }
    res.json({ data: safe })
  }))
  return router
}
