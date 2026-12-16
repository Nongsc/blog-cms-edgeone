import crypto from 'node:crypto'
import COS from 'cos-nodejs-sdk-v5'
import STS from 'qcloud-cos-sts'
import { HttpError, getOrigin } from '../http.js'
import { encryptSecret, decryptSecret } from '../crypto.js'
import { isDemo } from '../env.js'

const DEFAULT_ALLOWED = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
const MIME_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
}
const ALLOWED_ACTIONS = [
  'name/cos:PutObject',
  'name/cos:PostObject',
  'name/cos:InitiateMultipartUpload',
  'name/cos:ListMultipartUploads',
  'name/cos:ListParts',
  'name/cos:UploadPart',
  'name/cos:CompleteMultipartUpload',
]

function normalizeDomain(domain) {
  let value = String(domain || '').trim()
  if (!value) return ''
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`
  let parsed
  try {
    parsed = new URL(value)
  } catch {
    throw new HttpError(422, 'STORAGE_DOMAIN_INVALID', '自定义访问域名格式不合法')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new HttpError(422, 'STORAGE_DOMAIN_INVALID', '自定义访问域名只支持 http/https')
  }
  if (parsed.search || parsed.hash) throw new HttpError(422, 'STORAGE_DOMAIN_INVALID', '自定义访问域名不能带查询参数')
  return `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, '')}`
}

function normalizePrefix(prefix) {
  let value = String(prefix || '').trim().replace(/^\/+/, '')
  if (!value) value = 'blog/'
  if (!/^[A-Za-z0-9_\-/]+$/.test(value)) {
    throw new HttpError(422, 'STORAGE_PREFIX_INVALID', '路径前缀只允许字母、数字、连字符、下划线和 /')
  }
  if (value.includes('..')) throw new HttpError(422, 'STORAGE_PREFIX_INVALID', '路径前缀不能包含 ..')
  if (!value.endsWith('/')) value += '/'
  if (value.length > 120) throw new HttpError(422, 'STORAGE_PREFIX_INVALID', '路径前缀过长')
  return value
}

function maskSecretId(value) {
  const text = String(value || '')
  if (!text) return ''
  return text.length <= 8 ? '****' : `${text.slice(0, 4)}****${text.slice(-4)}`
}

function asMediaSetting(setting) {
  const value = setting?.value || {}
  const secretKey = setting?.secret ? decryptSecret(setting.secret) : ''
  return {
    demo: Boolean(value.demo) || isDemo(),
    secretId: String(value.secretId || ''),
    secretKey,
    hasSecretKey: Boolean(secretKey),
    bucket: String(value.bucket || ''),
    region: String(value.region || 'ap-guangzhou'),
    customDomain: String(value.customDomain || ''),
    prefix: normalizePrefix(value.prefix || 'blog/'),
    acl: String(value.acl || 'public-read'),
    maxSizeMb: Number(value.maxSizeMb || 10),
    allowedTypes: Array.isArray(value.allowedTypes) && value.allowedTypes.length ? value.allowedTypes.map(String) : DEFAULT_ALLOWED,
  }
}

export async function getMediaSetting(store) {
  let setting = null
  try {
    setting = await store.getSetting('storage')
  } catch {
    setting = null
  }
  return asMediaSetting(setting)
}

export function mediaSettingView(setting) {
  return {
    demo: Boolean(setting.demo),
    configured: Boolean(setting.demo || (setting.bucket && setting.secretId && setting.hasSecretKey && setting.customDomain)),
    secretIdHint: maskSecretId(setting.secretId),
    hasSecretKey: Boolean(setting.hasSecretKey),
    bucket: setting.bucket,
    region: setting.region,
    customDomain: setting.customDomain,
    prefix: setting.prefix,
    acl: setting.acl,
    maxSizeMb: setting.maxSizeMb,
    allowedTypes: setting.allowedTypes,
  }
}

export async function saveMediaSetting(store, input) {
  let rawSetting = null
  try {
    rawSetting = await store.getSetting('storage')
  } catch {
    rawSetting = null
  }
  const existing = asMediaSetting(rawSetting)
  const merged = {
    demo: existing.demo,
    secretId: input.secretId !== undefined && String(input.secretId).trim() ? String(input.secretId).trim() : existing.secretId,
    bucket: input.bucket !== undefined ? String(input.bucket).trim() : existing.bucket,
    region: input.region !== undefined ? String(input.region).trim() : existing.region,
    customDomain: input.customDomain !== undefined ? normalizeDomain(input.customDomain) : existing.customDomain,
    prefix: input.prefix !== undefined ? normalizePrefix(input.prefix) : existing.prefix,
    acl: input.acl === 'private' ? 'private' : 'public-read',
    maxSizeMb: input.maxSizeMb !== undefined ? Number(input.maxSizeMb) : existing.maxSizeMb,
    allowedTypes: Array.isArray(input.allowedTypes) ? input.allowedTypes.map(String) : existing.allowedTypes,
  }
  if (!Number.isFinite(merged.maxSizeMb) || merged.maxSizeMb < 1 || merged.maxSizeMb > 50) {
    throw new HttpError(422, 'STORAGE_MAX_SIZE', '单文件大小上限需在 1–50 MB 之间')
  }
  const allowed = merged.allowedTypes.filter((type) => DEFAULT_ALLOWED.includes(type))
  if (!allowed.length) throw new HttpError(422, 'STORAGE_TYPES', '至少允许一种图片类型（png/jpeg/webp/gif）')
  merged.allowedTypes = allowed
  if (merged.region && !/^[a-z0-9-]+$/.test(merged.region)) throw new HttpError(422, 'STORAGE_REGION', 'Region 格式不合法')
  if (merged.bucket && !/^[a-z0-9][a-z0-9-]*-[0-9]+$/.test(merged.bucket)) {
    throw new HttpError(422, 'STORAGE_BUCKET', 'Bucket 格式应为 name-appid，例如 my-blog-1250000000')
  }
  if (!isDemo() && !settingHasDemoBypass(existing)) {
    const missing = []
    if (!merged.secretId) missing.push('SecretId')
    if (!existing.hasSecretKey && !input.secretKey) missing.push('SecretKey')
    if (!merged.bucket) missing.push('Bucket')
    if (!merged.customDomain) missing.push('自定义访问域名（必填）')
    if (missing.length) throw new HttpError(422, 'STORAGE_INCOMPLETE', `缺少必填项：${missing.join('、')}`)
  }
  let secret = null
  if (input.secretKey) {
    secret = encryptSecret(String(input.secretKey).trim())
  } else if (rawSetting?.secret && !isDemo()) {
    secret = rawSetting.secret
  }
  const value = {
    demo: Boolean(input.demo ?? existing.demo),
    secretId: merged.secretId,
    bucket: merged.bucket,
    region: merged.region,
    customDomain: merged.customDomain,
    prefix: merged.prefix,
    acl: merged.acl,
    maxSizeMb: merged.maxSizeMb,
    allowedTypes: merged.allowedTypes,
  }
  if (isDemo()) {
    secret = null
    value.demo = true
  }
  await store.putSetting('storage', value, secret)
  return asMediaSetting({ value, secret })
}

function settingHasDemoBypass(setting) {
  return Boolean(setting?.demo)
}

function cosClient(setting) {
  if (!setting.secretId || !setting.secretKey) {
    throw new HttpError(412, 'COS_NOT_CONFIGURED', 'COS 尚未配置 SecretId / SecretKey')
  }
  return new COS({ SecretId: setting.secretId, SecretKey: setting.secretKey })
}

function cosCall(client, method, params) {
  return new Promise((resolve, reject) => {
    client[method](params, (error, data) => {
      if (error) {
        const message = error.message || error.error || 'COS 请求失败'
        const code = error.code || error.Code || 'COS_ERROR'
        reject(new HttpError(502, 'COS_ERROR', `COS ${method} 失败（${code}）：${message}`, { cosCode: code }))
      } else {
        resolve(data)
      }
    })
  })
}

function getStsCredential({ secretId, secretKey, region, policy, durationSeconds }) {
  return new Promise((resolve, reject) => {
    STS.getCredential(
      {
        secretId,
        secretKey,
        region,
        durationSeconds,
        policy,
      },
      (error, result) => {
        if (error) {
          reject(new HttpError(502, 'STS_ERROR', `申请 STS 临时密钥失败：${error.message || error.code || '未知错误'}`))
        } else if (!result?.credentials?.tmpSecretId) {
          reject(new HttpError(502, 'STS_ERROR', 'STS 未返回临时密钥'))
        } else {
          resolve(result)
        }
      },
    )
  })
}

export function validateUploadMeta(setting, { filename, size, bytes: byteCount, contentType }) {
  const type = String(contentType || '').toLowerCase()
  if (!setting.allowedTypes.includes(type)) {
    throw new HttpError(415, 'UPLOAD_TYPE_NOT_ALLOWED', `不支持的文件类型：${type || '未知'}。允许：${setting.allowedTypes.join(', ')}`)
  }
  if (type === 'image/svg+xml') throw new HttpError(415, 'UPLOAD_TYPE_NOT_ALLOWED', 'SVG 已禁用，避免 XSS')
  const bytes = Number(size ?? byteCount)
  if (!Number.isFinite(bytes) || bytes <= 0) throw new HttpError(422, 'UPLOAD_SIZE', '文件大小不合法')
  if (bytes > setting.maxSizeMb * 1024 * 1024) {
    throw new HttpError(413, 'UPLOAD_TOO_LARGE', `文件超过 ${setting.maxSizeMb}MB 限制`)
  }
  return { type, bytes, ext: MIME_EXT[type] || '.bin', name: String(filename || 'image').slice(0, 160) }
}

export function makeCosKey(setting, ext) {
  const now = new Date()
  const yyyy = now.getUTCFullYear()
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0')
  const rand = crypto.randomUUID().replace(/-/g, '')
  return `${setting.prefix}${yyyy}/${mm}/${yyyy}${mm}${String(now.getUTCDate()).padStart(2, '0')}-${rand}${ext}`
}

export function bucketHost(setting) {
  return `${setting.bucket}.cos.${setting.region}.myqcloud.com`
}

export function publicUrlFor(setting, key) {
  const domain = normalizeDomain(setting.customDomain)
  if (!domain) return `/${key}`
  return `${domain}/${key.split('/').map(encodeURIComponent).join('/')}`
}

export function uploadUrlFor(setting, key) {
  return `https://${bucketHost(setting)}/${key.split('/').map(encodeURIComponent).join('/')}`
}

export async function presignUpload(store, payload) {
  const setting = await getMediaSetting(store)
  const meta = validateUploadMeta(setting, payload)
  if (isDemo() || setting.demo) {
    return {
      mode: 'demo',
      cosKey: `demo/${crypto.randomUUID()}${meta.ext}`,
      publicUrl: `/demo-media/uploads/${crypto.randomUUID()}${meta.ext}`,
      uploadUrl: '',
      headers: {},
      expiresAt: null,
      demo: true,
    }
  }
  if (!setting.secretId || !setting.secretKey) throw new HttpError(412, 'COS_NOT_CONFIGURED', 'COS 尚未配置')
  if (!setting.customDomain) throw new HttpError(422, 'COS_DOMAIN_REQUIRED', '自定义访问域名未配置，图片将无法在浏览器显示')
  const cosKey = makeCosKey(setting, meta.ext)
  const appId = setting.bucket.split('-').pop()
  const resource = `qcs::cos:${setting.region}:uid/${appId}:${setting.bucket}/${setting.prefix}*`
  const policy = {
    version: '2.0',
    statement: [
      {
        action: ALLOWED_ACTIONS,
        effect: 'allow',
        resource: [resource],
        condition: {
          numeric_less_than_equal: { 'cos:content-length': setting.maxSizeMb * 1024 * 1024 },
          string_like: { 'cos:content-type': 'image/*' },
        },
      },
    ],
  }
  const credential = await getStsCredential({
    secretId: setting.secretId,
    secretKey: setting.secretKey,
    region: setting.region,
    policy,
    durationSeconds: 1800,
  })
  const temp = {
    TmpSecretId: credential.credentials.tmpSecretId,
    TmpSecretKey: credential.credentials.tmpSecretKey,
    SecurityToken: credential.credentials.sessionToken || credential.credentials.token,
    StartTime: credential.startTime,
    ExpiredTime: credential.expiredTime,
  }
  const headersForAuth = {
    'Content-Type': meta.type,
    'x-cos-security-token': temp.SecurityToken || '',
  }
  let authorization
  try {
    authorization = COS.getAuthorization({
      SecretId: temp.TmpSecretId,
      SecretKey: temp.TmpSecretKey,
      Bucket: setting.bucket,
      Region: setting.region,
      Method: 'PUT',
      Key: cosKey,
      Query: {},
      Headers: headersForAuth,
      Expires: 900,
      SystemClockOffset: 0,
    })
  } catch (error) {
    throw new HttpError(502, 'COS_SIGN_ERROR', `生成上传签名失败：${error.message}`)
  }
  return {
    mode: 'cos',
    cosKey,
    publicUrl: publicUrlFor(setting, cosKey),
    uploadUrl: uploadUrlFor(setting, cosKey),
    headers: {
      Authorization: authorization,
      'Content-Type': meta.type,
      'x-cos-security-token': temp.SecurityToken || '',
    },
    expiresAt: credential.expiredTime ? new Date(credential.expiredTime * 1000).toISOString() : null,
    maxSizeBytes: setting.maxSizeMb * 1024 * 1024,
  }
}

export async function confirmUpload(store, payload) {
  const setting = await getMediaSetting(store)
  if (isDemo() || setting.demo) {
    const meta = validateUploadMeta(setting, payload)
    return store.addMedia({
      cos_key: String(payload.cosKey || `demo/${crypto.randomUUID()}${meta.ext}`),
      public_url: String(payload.publicUrl || payload.dataUrl || ''),
      original_name: meta.name,
      mime: meta.type,
      bytes: meta.bytes,
      width: Number.isFinite(Number(payload.width)) ? Number(payload.width) : null,
      height: Number.isFinite(Number(payload.height)) ? Number(payload.height) : null,
      alt: String(payload.alt || meta.name.replace(/\.[^.]+$/, '')).slice(0, 200),
    })
  }
  if (!payload.cosKey || !String(payload.cosKey).startsWith(setting.prefix)) {
    throw new HttpError(422, 'UPLOAD_KEY_INVALID', 'cosKey 不属于已配置的路径前缀')
  }
  const meta = validateUploadMeta(setting, payload)
  const client = cosClient(setting)
  try {
    await cosCall(client, 'headObject', { Bucket: setting.bucket, Region: setting.region, Key: payload.cosKey })
  } catch {
    throw new HttpError(422, 'UPLOAD_NOT_FOUND', 'COS 中未找到刚上传的对象，请重试上传')
  }
  return store.addMedia({
    cos_key: payload.cosKey,
    public_url: publicUrlFor(setting, payload.cosKey),
    original_name: meta.name,
    mime: meta.type,
    bytes: meta.bytes,
    width: Number.isFinite(Number(payload.width)) ? Number(payload.width) : null,
    height: Number.isFinite(Number(payload.height)) ? Number(payload.height) : null,
    alt: String(payload.alt || meta.name.replace(/\.[^.]+$/, '')).slice(0, 200),
  })
}

export async function deleteCosObject(store, cosKey) {
  const setting = await getMediaSetting(store)
  if (isDemo() || setting.demo) return { deleted: true, demo: true }
  if (!String(cosKey).startsWith(setting.prefix)) throw new HttpError(422, 'UPLOAD_KEY_INVALID', '对象路径不在配置前缀下')
  const client = cosClient(setting)
  await cosCall(client, 'deleteObject', { Bucket: setting.bucket, Region: setting.region, Key: cosKey })
  return { deleted: true }
}

function mediaUrl(req, record, setting) {
  const value = record.public_url || record.publicUrl || ''
  if (/^https?:\/\//i.test(value) || value.startsWith('data:')) return value
  if (isDemo() || setting.demo) return `${getOrigin(req)}${value}`
  return setting.customDomain ? `${setting.customDomain}/${String(value).replace(/^\/+/, '')}` : value
}

export function mediaLinks(req, record, setting, requestedAlt) {
  const url = mediaUrl(req, record, setting)
  const alt = String(requestedAlt || record.alt || record.original_name?.replace(/\.[^.]+$/, '') || 'image').replace(/[\[\]"]/g, '')
  const width = record.width || ''
  const height = record.height || ''
  return {
    markdown: `![${alt}](${url})`,
    html: `<img src="${url}" alt="${alt}" />`,
    url,
    widthHeight: `<img src="${url}" alt="${alt}" width="${width}" height="${height}" />`,
  }
}

export async function findMediaRefs(store, record) {
  const url = record.public_url || record.publicUrl
  if (!url) return []
  const posts = await store.listAllPosts()
  const refs = []
  for (const post of posts) {
    const body = String(post.body_md || '')
    let index = body.indexOf(url)
    let line = 0
    while (index !== -1) {
      line = body.slice(0, index).split('\n').length
      refs.push({ path: post.repo_path, title: post.title, kind: 'body', line })
      index = body.indexOf(url, index + url.length)
    }
    const frontmatter = post.frontmatter || {}
    if (JSON.stringify(frontmatter).includes(url)) {
      refs.push({ path: post.repo_path, title: post.title, kind: 'frontmatter' })
    }
  }
  return refs
}

export async function getMediaRefs(req, record) {
  const store = await req.ctx.store
  return findMediaRefs(store, record)
}

function decodeDataUrl(dataUrl) {
  const match = String(dataUrl || '').match(/^data:image\/(png|jpeg|webp|gif);base64,(.+)$/i)
  if (!match) throw new HttpError(422, 'DEMO_IMAGE_INVALID', '演示模式仅支持 png/jpeg/webp/gif 的 base64 上传')
  const buffer = Buffer.from(match[2], 'base64')
  return { mime: `image/${match[1].toLowerCase() === 'jpeg' ? 'jpeg' : match[1].toLowerCase()}`, bytes: buffer.length }
}

function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export async function buildMediaLedgerCsv(store) {
  const rows = await store.listMediaAll()
  const header = ['id', 'status', 'cos_key', 'public_url', 'original_name', 'mime', 'bytes', 'width', 'height', 'alt', 'ref_count', 'uploaded_at']
  const lines = [header.join(',')]
  for (const row of rows) {
    lines.push(
      [
        row.id,
        row.status,
        row.cos_key,
        row.public_url,
        row.original_name,
        row.mime,
        row.bytes,
        row.width,
        row.height,
        row.alt,
        row.ref_count,
        row.uploaded_at,
      ].map(csvCell).join(','),
    )
  }
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '')
  return { csv: `\uFEFF${lines.join('\r\n')}\r\n`, filename: `media-ledger-${stamp}.csv`, count: rows.length }
}

export async function listMediaView(req) {
  const store = req.ctx.store
  const setting = await getMediaSetting(store)
  const query = String(req.query.q || '').trim().toLowerCase()
  const unused = String(req.query.unused || '') === 'true'
  const page = Math.max(1, Number(req.query.page) || 1)
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 24))
  let rows = await store.listMediaRaw()
  if (query) {
    rows = rows.filter(
      (row) =>
        String(row.original_name || '').toLowerCase().includes(query) ||
        String(row.alt || '').toLowerCase().includes(query) ||
        String(row.cos_key || '').toLowerCase().includes(query),
    )
  }
  if (unused) rows = rows.filter((row) => Number(row.ref_count || 0) === 0)
  rows.sort((a, b) => String(b.uploaded_at).localeCompare(String(a.uploaded_at)))
  const total = rows.length
  const start = (page - 1) * pageSize
  const items = rows.slice(start, start + pageSize).map((row) => ({
    id: row.id,
    cosKey: row.cos_key,
    publicUrl: mediaUrl(req, row, setting),
    originalName: row.original_name,
    mime: row.mime,
    bytes: Number(row.bytes || 0),
    width: row.width,
    height: row.height,
    alt: row.alt,
    refCount: Number(row.ref_count || 0),
    uploadedAt: row.uploaded_at,
    links: mediaLinks(req, row, setting),
  }))
  return {
    items,
    total,
    page,
    pageSize,
    unusedCount: (await store.listMediaRaw()).filter((row) => Number(row.ref_count || 0) === 0).length,
    usage: {
      count: (await store.listMediaRaw()).length,
      bytes: (await store.listMediaRaw()).reduce((sum, row) => sum + Number(row.bytes || 0), 0),
    },
    config: mediaSettingView(setting),
  }
}

export async function testStorage(store) {
  const setting = await getMediaSetting(store)
  if (isDemo() || setting.demo) {
    return {
      demo: true,
      steps: [
        { key: 'bucket', label: 'Bucket 访问', ok: true, detail: '演示模式跳过真实网络请求' },
        { key: 'upload', label: '探针上传', ok: true, detail: '演示模式跳过真实网络请求' },
        { key: 'domain', label: '自定义域名回读', ok: true, detail: '演示模式跳过真实网络请求' },
      ],
    }
  }
  const client = cosClient(setting)
  if (!setting.customDomain) throw new HttpError(422, 'COS_DOMAIN_REQUIRED', '自定义访问域名未配置')
  const steps = []
  const probeKey = `${setting.prefix}_healthcheck/${crypto.randomUUID()}.txt`
  let uploaded = false
  try {
    try {
      await cosCall(client, 'headBucket', { Bucket: setting.bucket, Region: setting.region })
      steps.push({ key: 'bucket', label: 'HeadBucket', ok: true, detail: '存储桶可访问' })
    } catch (error) {
      steps.push({ key: 'bucket', label: 'HeadBucket', ok: false, detail: error.message })
      return { ok: false, steps }
    }
    try {
      await cosCall(client, 'putObject', {
        Bucket: setting.bucket,
        Region: setting.region,
        Key: probeKey,
        Body: `valaxy-blog-cms healthcheck ${new Date().toISOString()}`,
        ContentType: 'text/plain',
      })
      uploaded = true
      steps.push({ key: 'upload', label: '探针上传', ok: true, detail: 'PutObject 成功，服务端确定对象 Key' })
    } catch (error) {
      steps.push({ key: 'upload', label: '探针上传', ok: false, detail: error.message })
      return { ok: false, steps }
    }
    const url = `${normalizeDomain(setting.customDomain)}/${probeKey.split('/').map(encodeURIComponent).join('/')}`
    let lastError = ''
    let readOk = false
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetch(url, { method: 'GET' })
        if (response.ok) {
          readOk = true
          break
        }
        lastError = `HTTP ${response.status}`
      } catch (error) {
        lastError = error.message
      }
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)))
    }
    steps.push({
      key: 'domain',
      label: '自定义域名回读',
      ok: readOk,
      detail: readOk ? '通过自定义域名成功读回对象' : `回读失败：${lastError || '未知错误'}（检查自定义域名、CORS、CDN 缓存）`,
    })
    return { ok: readOk, steps }
  } finally {
    if (uploaded) {
      try {
        await cosCall(client, 'deleteObject', { Bucket: setting.bucket, Region: setting.region, Key: probeKey })
      } catch (error) {
        console.error('[storage.test] probe cleanup failed:', error.message)
      }
    }
  }
}

// 将前端拿到的预签名信息用于 XHR/fetch PUT 时，确保有可用的 Content-Type。
export function uploadHeadersForBrowser(presign) {
  return { ...presign.headers }
}

export function resolveDataUrl(store, payload) {
  const meta = decodeDataUrl(payload.dataUrl)
  return { ...payload, ...meta }
}

export function mediaContentType(media) {
  return media?.mime || 'application/octet-stream'
}
