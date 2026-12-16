import { Router } from 'express'
import { asyncRoute, HttpError } from '../http.js'
import {
  authenticateWebhook,
  deploySummary,
  getPushLog,
  getWebhookInfo,
  listPushLogs,
  processWebhookEvent,
  revertDeployment,
  sendTestWebhookEvent,
  syncDeployments,
  triggerDeploymentHook,
} from '../services/deploy.js'
import { getWebhookSettings, saveWebhookSettings } from '../services/webhook-config.js'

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
  router.post('/deploy/sync', asyncRoute(async (req, res) => {
    res.json({ data: await syncDeployments(req, { force: true }) })
  }))
  router.put('/deploy/webhook/config', asyncRoute(async (req, res) => {
    await saveWebhookSettings(req, req.body || {})
    res.json({ data: { webhook: await getWebhookInfo(req) } })
  }))
  router.get('/deploy/:sha', asyncRoute(async (req, res) => {
    res.json({ data: await getPushLog(req, req.params.sha) })
  }))
  router.post('/deploy/webhook/selftest', asyncRoute(async (req, res) => {
    const eventType = String(req.body?.eventType || 'deployment.created')
    if (!['deployment.created', 'deployment.succeeded', 'deployment.failed'].includes(eventType)) {
      throw new HttpError(422, 'EVENT_TYPE_INVALID', 'eventType 必须是 deployment.created / succeeded / failed')
    }
    const result = await sendTestWebhookEvent(req, { eventType, commitSha: req.body?.commitSha })
    res.json({ data: result })
  }))
  router.post('/deploy/:sha/revert', asyncRoute(async (req, res) => {
    res.json({ data: await revertDeployment(req, req.params.sha) })
  }))
  router.post('/deploy/trigger', asyncRoute(async (req, res) => {
    res.json({ data: await triggerDeploymentHook(req) })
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
