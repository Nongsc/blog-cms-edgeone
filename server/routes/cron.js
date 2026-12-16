import { Router } from 'express'
import { env } from '../env.js'
import { HttpError, asyncRoute } from '../http.js'
import { safeEqual } from '../crypto.js'
import { rebuildProjection } from '../services/projection.js'

function providedSecret(req) {
  const header = req.get('x-cron-secret')
  if (header) return header
  const authorization = req.get('authorization')
  if (authorization?.toLowerCase().startsWith('bearer ')) return authorization.slice(7).trim()
  return typeof req.body?.cron_secret === 'string' ? req.body.cron_secret : ''
}

/**
 * 供外部定时器/EdgeOne schedule 使用，不依赖管理员会话。
 * EdgeOne 的 schedules 目前没有环境变量插值能力，若把密钥写进 edgeone.json
 * 会进入 Git 仓库；因此默认不在 edgeone.json 里启用定时任务。
 * 推荐外部 scheduler 通过 x-cron-secret（或 Bearer）注入 CRON_SECRET。
 */
export function createCronRouter() {
  const router = Router()

  router.post('/cron/projection/rebuild', asyncRoute(async (req, res) => {
    const expected = env('CRON_SECRET')
    if (!expected) throw new HttpError(503, 'CRON_SECRET_MISSING', '未配置 CRON_SECRET，定时重建不可用')
    if (!safeEqual(providedSecret(req), expected)) {
      throw new HttpError(401, 'CRON_SECRET_INVALID', '定时任务凭证无效')
    }
    const result = await rebuildProjection(req)
    try {
      await req.ctx.store?.addAudit?.('cron', 'projection.cron_rebuild', 'post_index', {
        writtenRows: result.writtenRows,
        readFiles: result.readFiles,
      })
    } catch {
      // 审计失败不回滚已经完成的投影重建。
    }
    res.json({ data: { rebuilt: true, ...result } })
  }))

  return router
}
