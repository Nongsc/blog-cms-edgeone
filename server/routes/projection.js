import { Router } from 'express'
import { asyncRoute } from '../http.js'
import { projectionStateView, rebuildProjection } from '../services/projection.js'
import { markIndexed } from '../services/onboarding.js'

export function createProjectionRouter() {
  const router = Router()
  router.get('/projection/state', asyncRoute(async (req, res) => {
    res.json({ data: await projectionStateView(req) })
  }))
  router.post('/projection/rebuild', asyncRoute(async (req, res) => {
    const result = await rebuildProjection(req)
    try {
      await markIndexed(req, { ...result, total: result.writtenRows })
    } catch {
      // 索引已成功，onboarding 进度写入失败不改变结果。
    }
    const state = await projectionStateView(req)
    res.json({ data: { ...result, total: state.total, state } })
  }))
  return router
}
