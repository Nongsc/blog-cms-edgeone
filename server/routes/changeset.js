import { Router } from 'express'
import { asyncRoute, HttpError } from '../http.js'
import {
  commitChangeset,
  discardChangeset,
  getChangesetDiff,
  getChangesetOverview,
  removeChangesetItem,
  resolveConflict,
} from '../services/changeset.js'
import { syncProjection } from '../services/projection.js'
import { getRepoForRequest } from '../services/context.js'

export function createChangesetRouter() {
  const router = Router()
  router.get('/changeset', asyncRoute(async (req, res) => {
    const overview = await getChangesetOverview(req)
    try {
      const repo = await getRepoForRequest(req)
      overview.branch = repo.branch || overview.branch
      overview.repo = repo.repo || null
    } catch {
      // 仓库暂不可用时仍返回草稿清单。
    }
    res.json({ data: overview })
  }))
  router.delete('/changeset', asyncRoute(async (req, res) => {
    res.json({ data: await discardChangeset(req) })
  }))
  router.delete('/changeset/item', asyncRoute(async (req, res) => {
    const path = req.query.path
    if (!path || typeof path !== 'string') throw new HttpError(422, 'PATH_REQUIRED', '缺少 path 参数')
    res.json({ data: await removeChangesetItem(req, path) })
  }))
  router.get('/changeset/diff', asyncRoute(async (req, res) => {
    const path = req.query.path
    if (!path || typeof path !== 'string') throw new HttpError(422, 'PATH_REQUIRED', '缺少 path 参数')
    res.json({ data: await getChangesetDiff(req, path) })
  }))
  router.post('/changeset/resolve', asyncRoute(async (req, res) => {
    const { path, strategy, content } = req.body || {}
    if (!path) throw new HttpError(422, 'PATH_REQUIRED', '缺少 path 参数')
    res.json({ data: await resolveConflict(req, { path, strategy, content }) })
  }))
  router.post('/changeset/commit', asyncRoute(async (req, res) => {
    const result = await commitChangeset(req, { message: req.body?.message })
    res.status(201).json({ data: result })
  }))
  return router
}
