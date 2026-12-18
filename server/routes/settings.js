import { Router } from 'express'
import { asyncRoute } from '../http.js'
import {
  getRepositoryView,
  getSiteView,
  getStorageView,
  getWebhookSettingsView,
  saveRepositorySettings,
  saveSiteSettings,
  saveStorageSettings,
  saveWebhookSettingsFromSettings,
  testStorageConnection,
} from '../services/settings.js'

export function createSettingsRouter() {
  const router = Router()
  router.get('/settings/repository', asyncRoute(async (req, res) => {
    res.json({ data: await getRepositoryView(req) })
  }))
  router.put('/settings/repository', asyncRoute(async (req, res) => {
    res.json({ data: await saveRepositorySettings(req, req.body || {}) })
  }))
  router.get('/settings/site', asyncRoute(async (req, res) => {
    res.json({ data: await getSiteView(req) })
  }))
  router.put('/settings/site', asyncRoute(async (req, res) => {
    res.json({ data: await saveSiteSettings(req, req.body || {}) })
  }))
  router.get('/settings/storage', asyncRoute(async (req, res) => {
    res.json({ data: await getStorageView(req) })
  }))
  router.put('/settings/storage', asyncRoute(async (req, res) => {
    res.json({ data: await saveStorageSettings(req, req.body || {}) })
  }))
  router.post('/settings/storage/test', asyncRoute(async (req, res) => {
    res.json({ data: await testStorageConnection(req) })
  }))
  // Webhook（Makers API Token / 项目 ID / 区域 / 验签密钥）只在系统设置中配置。
  router.get('/settings/webhook', asyncRoute(async (req, res) => {
    res.json({ data: await getWebhookSettingsView(req) })
  }))
  router.put('/settings/webhook', asyncRoute(async (req, res) => {
    res.json({ data: await saveWebhookSettingsFromSettings(req, req.body || {}) })
  }))
  return router
}
