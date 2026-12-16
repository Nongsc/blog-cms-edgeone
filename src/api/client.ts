export const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) || '/api'

export class ApiError extends Error {
  status: number
  code: string
  details: unknown

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

type QueryValue = string | number | boolean | null | undefined

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  query?: Record<string, QueryValue>
  signal?: AbortSignal
}

function readCookie(name: string): string {
  if (typeof document === 'undefined') return ''
  const prefix = `${name}=`
  for (const part of document.cookie.split(';')) {
    const item = part.trim()
    if (item.startsWith(prefix)) return decodeURIComponent(item.slice(prefix.length))
  }
  return ''
}

function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  const base = path.startsWith('http') ? path : `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`
  if (!query) return base
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `${base}${base.includes('?') ? '&' : '?'}${text}` : base
}

export async function api<T = any>(path: string, options: ApiOptions = {}): Promise<T> {
  const method = options.method || 'GET'
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrf = readCookie('cms_csrf')
    if (csrf) headers['x-csrf-token'] = csrf
  }
  let response: Response
  try {
    response = await fetch(buildUrl(path, options.query), {
      method,
      headers,
      credentials: 'same-origin',
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new ApiError(0, 'NETWORK_ERROR', '无法连接后台 API，请检查网络或服务部署状态')
  }
  const text = await response.text()
  let payload: any = null
  try {
    payload = text ? JSON.parse(text) : null
  } catch {
    payload = null
  }
  if (!response.ok) {
    const info = payload?.error || {}
    // Vite 代理在本地 API 进程退出时会返回非 JSON 的 500；不要只显示一个
    // 无从下手的数字，明确告诉用户是后台服务不可达。数据操作的成败仍以
    // 服务端是否写入 PG / GitHub 为准，重启后应刷新页面确认。
    const gatewayUnavailable = !payload && response.status >= 500
    const apiError = new ApiError(
      response.status,
      info.code || `HTTP_${response.status}`,
      info.message || (gatewayUnavailable
        ? '后台 API 服务暂时不可用（HTTP 500）。请检查本地 API 进程是否仍在运行，再刷新重试。'
        : response.status === 404 ? '请求的资源不存在' : `请求失败（HTTP ${response.status}）`),
      info.details,
    )
    if (response.status === 401 && !path.startsWith('/auth/login') && !path.startsWith('/setup/')) {
      window.dispatchEvent(new CustomEvent('cms:unauthorized'))
    }
    throw apiError
  }
  return (payload?.data ?? payload ?? {}) as T
}

export async function uploadToCos(
  uploadUrl: string,
  headers: Record<string, string>,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', uploadUrl, true)
    for (const [key, value] of Object.entries(headers || {})) {
      if (value !== undefined && value !== null) xhr.setRequestHeader(key, value)
    }
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) onProgress(Math.round((event.loaded / event.total) * 100))
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve()
      else reject(new ApiError(xhr.status, 'COS_UPLOAD_FAILED', `COS 上传失败（HTTP ${xhr.status}）`))
    }
    xhr.onerror = () => reject(new ApiError(0, 'COS_UPLOAD_FAILED', 'COS 上传网络错误，请检查存储桶 CORS 配置'))
    xhr.ontimeout = () => reject(new ApiError(0, 'COS_UPLOAD_TIMEOUT', 'COS 上传超时'))
    xhr.send(file)
  })
}

export function fileNameWithoutExt(name: string): string {
  return name.replace(/\.[^.]+$/, '')
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function formatDate(value?: string | number | Date | null, withTime = false): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  const pad = (n: number) => String(n).padStart(2, '0')
  const base = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  return withTime ? `${base} ${pad(date.getHours())}:${pad(date.getMinutes())}` : base
}

export function relativeTime(value?: string | number | Date | null): string {
  if (!value) return '—'
  const time = new Date(value).getTime()
  if (!Number.isFinite(time)) return String(value)
  const diff = Date.now() - time
  if (diff < 0) return formatDate(value, true)
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days} 天前`
  return formatDate(value)
}
