import { Router } from 'express'
import { asyncRoute, HttpError } from '../http.js'
import {
  addTaxonomyItem,
  configDiagnostics,
  createPost,
  deletePost,
  getConfigForEdit,
  getPostForEdit,
  getRawFileForEdit,
  listPosts,
  loadTaxonomy,
  removeTaxonomyItem,
  renameTaxonomyItem,
  saveConfig,
  saveRawFile,
  schemaPayload,
  taxonomyPayload,
  updatePost,
  isConfigPath,
  assertAllowedPath,
} from '../services/content.js'

function queryPath(req) {
  const path = req.query.path
  if (!path || typeof path !== 'string') throw new HttpError(422, 'PATH_REQUIRED', '缺少 path 参数')
  return path
}

export function createContentRouter() {
  const router = Router()

  router.get('/posts', asyncRoute(async (req, res) => {
    res.json({ data: await listPosts(req) })
  }))
  router.post('/posts', asyncRoute(async (req, res) => {
    const result = await createPost(req, req.body || {})
    res.status(201).json({ data: result })
  }))
  router.get('/posts/item', asyncRoute(async (req, res) => {
    res.json({ data: await getPostForEdit(req, queryPath(req)) })
  }))
  router.put('/posts/item', asyncRoute(async (req, res) => {
    res.json({ data: await updatePost(req, req.body || {}) })
  }))
  router.delete('/posts/item', asyncRoute(async (req, res) => {
    res.json({ data: await deletePost(req, queryPath(req)) })
  }))

  router.get('/config/:key/diagnostics', asyncRoute(async (req, res) => {
    const key = assertAllowedPath(req.params.key)
    if (!isConfigPath(key)) throw new HttpError(422, 'NOT_A_CONFIG', '仅支持 valaxy.config.ts / site.config.ts')
    res.json({ data: await configDiagnostics(req, key) })
  }))
  router.get('/config/:key', asyncRoute(async (req, res) => {
    const key = assertAllowedPath(req.params.key)
    if (!isConfigPath(key)) throw new HttpError(422, 'NOT_A_CONFIG', '仅支持 valaxy.config.ts / site.config.ts')
    res.json({ data: await getConfigForEdit(req, key) })
  }))
  router.put('/config/:key', asyncRoute(async (req, res) => {
    const key = assertAllowedPath(req.params.key)
    res.json({ data: await saveConfig(req, key, req.body?.content, req.body?.diagnostics) })
  }))

  router.get('/files', asyncRoute(async (req, res) => {
    res.json({ data: await getRawFileForEdit(req, queryPath(req)) })
  }))
  router.put('/files', asyncRoute(async (req, res) => {
    res.json({ data: await saveRawFile(req, req.body?.path, req.body?.content) })
  }))

  router.get('/schema', asyncRoute(async (req, res) => {
    res.json({ data: await schemaPayload(req) })
  }))
  router.get('/taxonomy', asyncRoute(async (req, res) => {
    res.json({ data: await taxonomyPayload(req) })
  }))
  router.post('/taxonomy/add', asyncRoute(async (req, res) => {
    res.status(201).json({ data: await addTaxonomyItem(req, req.body?.kind, req.body?.name) })
  }))
  router.post('/taxonomy/remove', asyncRoute(async (req, res) => {
    res.json({ data: await removeTaxonomyItem(req, req.body?.kind, req.body?.name) })
  }))
  router.post('/taxonomy/rename', asyncRoute(async (req, res) => {
    res.json({ data: await renameTaxonomyItem(req, req.body?.kind, req.body?.oldName, req.body?.newName) })
  }))
  return router
}
