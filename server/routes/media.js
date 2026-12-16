import { Router } from 'express'
import { asyncRoute, HttpError } from '../http.js'
import {
  buildMediaLedgerCsv,
  confirmUpload,
  deleteCosObject,
  findMediaRefs,
  getMediaSetting,
  listMediaView,
  mediaLinks,
  presignUpload,
} from '../services/media.js'

export function createMediaRouter() {
  const router = Router()

  router.get('/media', asyncRoute(async (req, res) => {
    res.json({ data: await listMediaView(req) })
  }))

  router.get('/media/export', asyncRoute(async (req, res) => {
    const ledger = await buildMediaLedgerCsv(req.ctx.store)
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="${ledger.filename}"`)
    res.setHeader('X-Ledger-Count', String(ledger.count))
    await req.ctx.store.addAudit(req.account?.username || 'owner', 'media.export_ledger', ledger.filename, { count: ledger.count })
    res.send(ledger.csv)
  }))

  router.post('/media/presign', asyncRoute(async (req, res) => {
    res.json({ data: await presignUpload(req.ctx.store, req.body || {}) })
  }))

  router.post('/media/confirm', asyncRoute(async (req, res) => {
    const result = await confirmUpload(req.ctx.store, req.body || {})
    await req.ctx.store.addAudit(req.account?.username || 'owner', 'media.upload', result.id, {
      originalName: result.original_name,
      bytes: result.bytes,
    })
    res.status(201).json({ data: result })
  }))

  router.get('/media/:id/refs', asyncRoute(async (req, res) => {
    const record = await req.ctx.store.getMedia(req.params.id)
    if (!record) throw new HttpError(404, 'MEDIA_NOT_FOUND', '图片不存在')
    res.json({ data: { refs: await findMediaRefs(req.ctx.store, record), media: record } })
  }))

  router.get('/media/:id/links', asyncRoute(async (req, res) => {
    const record = await req.ctx.store.getMedia(req.params.id)
    if (!record) throw new HttpError(404, 'MEDIA_NOT_FOUND', '图片不存在')
    const setting = await getMediaSetting(req.ctx.store)
    res.json({
      data: {
        id: record.id,
        alt: req.query.alt || record.alt || record.original_name?.replace(/\.[^.]+$/, '') || '',
        links: mediaLinks(req, record, setting, req.query.alt),
      },
    })
  }))

  router.delete('/media/:id', asyncRoute(async (req, res) => {
    const store = req.ctx.store
    const record = await store.getMedia(req.params.id)
    if (!record || record.status !== 'active') throw new HttpError(404, 'MEDIA_NOT_FOUND', '图片不存在或已删除')
    const force = ['1', 'true', 'yes'].includes(String(req.query.force || '').toLowerCase())
    const refs = await findMediaRefs(store, record)
    if (refs.length && !force) {
      throw new HttpError(409, 'MEDIA_IN_USE', `该图片被 ${refs.length} 处引用，默认拒绝删除`, {
        refs,
        media: { id: record.id, originalName: record.original_name },
      })
    }
    await deleteCosObject(store, record.cos_key)
    const deleted = await store.markMediaDeleted(record.id)
    await store.addAudit(req.account?.username || 'owner', 'media.delete', record.id, {
      cosKey: record.cos_key,
      forced: refs.length > 0 && force,
      refs: refs.length,
    })
    res.json({ data: { deleted: true, forced: refs.length > 0 && force, media: deleted } })
  }))

  return router
}
