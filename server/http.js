import { env } from './env.js'

export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export function asyncRoute(handler) {
  return function wrapped(req, res, next) {
    Promise.resolve(handler(req, res, next)).catch(next)
  }
}

export function sendError(res, status, code, message, details) {
  res.status(status).json({ error: { code, message, ...(details === undefined ? {} : { details }) } })
}

export function errorHandler(err, req, res, _next) {
  if (res.headersSent) return
  if (err instanceof HttpError) {
    sendError(res, err.status, err.code, err.message, err.details)
    return
  }
  if (err?.name === 'StoreError') {
    const missingTable = ['42P01', 'PGRST205'].includes(err.code)
    sendError(
      res,
      503,
      missingTable ? 'DATABASE_NOT_INITIALIZED' : err.code || 'DATABASE_ERROR',
      missingTable
        ? '数据表尚未创建：请先在 EdgeOne Makers PostgreSQL 执行 db/migrations 下的迁移 SQL'
        : `数据存储暂不可用：${err.message}`,
    )
    return
  }
  if (err?.type === 'entity.too.large') {
    sendError(res, 413, 'PAYLOAD_TOO_LARGE', '请求体过大。图片请使用 COS 直传，不要经云函数。')
    return
  }
  if (err instanceof SyntaxError && 'body' in err) {
    sendError(res, 400, 'INVALID_JSON', '请求体不是合法的 JSON')
    return
  }
  const message = String(err?.message || err)
  const code = err?.code || 'INTERNAL_ERROR'
  // 绝不回显请求头、Token 或密钥。仅记录错误对象本身。
  console.error(`[api] ${req.method} ${req.originalUrl} -> ${code}: ${message}`)
  sendError(res, err?.status || 500, code, message || '服务器内部错误')
}

export function getClientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
  return forwarded || req.headers['cf-connecting-ip'] || req.headers['x-real-ip'] || req.ip || req.socket?.remoteAddress || 'unknown'
}

export function getOrigin(req) {
  // EdgeOne Makers Node Functions 收到的 Host 可能是内部 SCF 域名
  // （*.qcloudteo.com）。公网 Webhook URL 不能从该 Host 推导；部署时用
  // PUBLIC_BASE_URL 固定对外 origin。本地未配置时仍回落到请求头。
  const configured = env('PUBLIC_BASE_URL').trim()
  if (configured) {
    try {
      const url = new URL(configured)
      if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin
    } catch {
      // 忽略格式错误的配置，继续使用请求头回退。
    }
  }
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim()
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim()
  return host ? `${proto}://${host}` : ''
}
