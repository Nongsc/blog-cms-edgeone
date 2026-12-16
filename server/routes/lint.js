import { Router } from 'express'
import { asyncRoute } from '../http.js'
import { fixLintDescriptions, getLintSummary, runLint } from '../services/lint.js'

export function createLintRouter() {
  const router = Router()
  router.get('/lint', asyncRoute(async (req, res) => {
    res.json({ data: await runLint(req, { checkUrls: String(req.query.checkUrls || 'true') !== 'false' }) })
  }))
  router.get('/lint/summary', asyncRoute(async (req, res) => {
    res.json({ data: await getLintSummary(req) })
  }))
  router.post('/lint/fix', asyncRoute(async (req, res) => {
    res.json({ data: await fixLintDescriptions(req) })
  }))
  return router
}
