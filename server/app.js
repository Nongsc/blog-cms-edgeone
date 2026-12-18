import express from 'express'
import cookieParser from 'cookie-parser'
import { attachContext } from './services/context.js'
import { authMiddleware, requireCsrf } from './services/auth.js'
import { HttpError, errorHandler } from './http.js'
import { createPublicAuthRouter, createAccountRouter } from './routes/auth.js'
import { createOnboardingRouter } from './routes/onboarding.js'
import { createSettingsRouter } from './routes/settings.js'
import { createContentRouter } from './routes/content.js'
import { createExtensionsRouter } from './routes/extensions.js'
import { createChangesetRouter } from './routes/changeset.js'
import { createMediaRouter } from './routes/media.js'
import { createDeployRouter, createWebhookRouter } from './routes/deploy.js'
import { createLintRouter } from './routes/lint.js'
import { createProjectionRouter } from './routes/projection.js'
import { createPublicMiscRouter, createWorkspaceRouter } from './routes/misc.js'
import { createCronRouter } from './routes/cron.js'

const WEBHOOK_RAW_LIMIT = 6 * 1024 * 1024

function webhookRawBody(req, res, next) {
  if (req.method !== 'POST' || !/\/webhook\/makers\/?$/.test(req.path)) return next()
  const chunks = []
  let size = 0
  let finished = false
  req.on('data', (chunk) => {
    if (finished) return
    size += chunk.length
    if (size > WEBHOOK_RAW_LIMIT) {
      finished = true
      res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Webhook 请求体过大' } })
      req.destroy()
      return
    }
    chunks.push(chunk)
  })
  req.on('end', () => {
    if (finished) return
    finished = true
    const raw = Buffer.concat(chunks)
    req.rawBody = raw
    req._body = true
    if (!raw.length) {
      req.body = {}
      next()
      return
    }
    try {
      req.body = JSON.parse(raw.toString('utf8'))
      next()
    } catch {
      next(new HttpError(400, 'INVALID_JSON', 'Webhook 请求体不是合法的 JSON'))
    }
  })
  req.on('error', (error) => {
    if (finished) return
    finished = true
    next(error)
  })
}

export function createApiApp() {
  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', 1)

  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff')
    res.set('X-Frame-Options', 'DENY')
    res.set('Referrer-Policy', 'same-origin')
    res.set('Permissions-Policy', 'geolocation=(), microphone=(), camera=()')
    res.set('Cross-Origin-Resource-Policy', 'same-site')
    if (req.path.startsWith('/api') || !req.path.startsWith('/assets')) {
      res.set('Cache-Control', 'no-store')
    }
    next()
  })

  app.use(webhookRawBody)
  app.use(express.json({
    limit: '6mb',
    verify(req, _res, buffer) {
      if (!req.rawBody) req.rawBody = Buffer.from(buffer)
    },
  }))
  app.use(cookieParser())
  app.use(attachContext)

  const api = express.Router()

  // ---- 公开路由（不要求登录）----
  api.use(createPublicAuthRouter())
  api.use(createPublicMiscRouter())
  api.use(createWebhookRouter())
  api.use(createCronRouter())

  // ---- 以下全部要求有效会话（HttpOnly Cookie）----
  api.use(authMiddleware)
  api.use(requireCsrf)

  api.use(createAccountRouter())
  api.use(createOnboardingRouter())
  api.use(createSettingsRouter())
  api.use(createWorkspaceRouter())
  api.use(createContentRouter())
  api.use(createExtensionsRouter())
  api.use(createChangesetRouter())
  api.use(createMediaRouter())
  api.use(createDeployRouter())
  api.use(createLintRouter())
  api.use(createProjectionRouter())

  api.use((req, _res, next) => {
    next(new HttpError(404, 'NOT_FOUND', `接口不存在：${req.method} ${req.originalUrl}`))
  })
  api.use(errorHandler)

  // EdgeOne Cloud Functions 会剥离函数目录前缀（/api），本地/兼容模式则保留前缀。
  app.use('/api', api)
  app.use('/', api)

  app.use((req, _res, next) => {
    next(new HttpError(404, 'NOT_FOUND', `接口不存在：${req.method} ${req.originalUrl}`))
  })
  app.use(errorHandler)

  return app
}

const app = createApiApp()
export default app
