import crypto from 'node:crypto'
import { promisify } from 'node:util'
import { env, isDemo } from './env.js'
import { HttpError } from './http.js'

const scryptAsync = promisify(crypto.scrypt)
const SCRYPT_N = 16384
const SCRYPT_R = 8
const SCRYPT_P = 1
const KEY_LEN = 64

let ephemeralJwtSecret = ''
let ephemeralMasterKey = ''

function getJwtSecret() {
  const configured = env('JWT_SECRET')
  if (configured) {
    if (configured.length < 32) {
      throw new HttpError(503, 'JWT_SECRET_WEAK', 'JWT_SECRET 至少需要 32 个字符')
    }
    return configured
  }
  if (!isDemo()) throw new HttpError(503, 'JWT_SECRET_MISSING', '服务端未配置 JWT_SECRET')
  if (!ephemeralJwtSecret) ephemeralJwtSecret = crypto.randomBytes(48).toString('base64url')
  return ephemeralJwtSecret
}

function getMasterKey() {
  const configured = env('MASTER_KEY')
  if (configured) {
    const decoded = Buffer.from(configured, 'base64')
    if (decoded.length === 32) return decoded
    // 允许直接配置高熵字符串，但以 sha256 规范化到 32 字节。
    if (configured.length >= 32) return crypto.createHash('sha256').update(configured).digest()
    throw new HttpError(503, 'MASTER_KEY_WEAK', 'MASTER_KEY 需要 32 字节的 base64 或至少 32 字符的随机串')
  }
  if (!isDemo()) throw new HttpError(503, 'MASTER_KEY_MISSING', '服务端未配置 MASTER_KEY')
  if (!ephemeralMasterKey) ephemeralMasterKey = crypto.randomBytes(32).toString('base64')
  return Buffer.from(ephemeralMasterKey, 'base64')
}

export function validatePassword(password) {
  const issues = []
  if (typeof password !== 'string' || password.length < 12) issues.push('密码至少 12 位')
  if (!/[a-z]/.test(password || '')) issues.push('至少包含一个小写字母')
  if (!/[A-Z]/.test(password || '')) issues.push('至少包含一个大写字母')
  if (!/\d/.test(password || '')) issues.push('至少包含一个数字')
  if ((password || '').length > 128) issues.push('密码不能超过 128 位')
  return issues
}

export async function hashPassword(password) {
  const issues = validatePassword(password)
  if (issues.length) throw new HttpError(400, 'PASSWORD_POLICY', issues.join('；'), { issues })
  const salt = crypto.randomBytes(16)
  const derived = await scryptAsync(password, salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: 64 * 1024 * 1024 })
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${derived.toString('base64')}`
}

export async function verifyPassword(password, stored) {
  try {
    const [scheme, n, r, p, saltB64, hashB64] = String(stored || '').split('$')
    if (scheme !== 'scrypt') return false
    const expected = Buffer.from(hashB64, 'base64')
    const actual = await scryptAsync(password, Buffer.from(saltB64, 'base64'), expected.length, {
      N: Number(n), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024,
    })
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}

export function sessionVersion(passwordHash) {
  return crypto.createHash('sha256').update(String(passwordHash)).digest('hex').slice(0, 16)
}

export { getJwtSecret }

export function encryptSecret(plain) {
  if (plain === undefined || plain === null || plain === '') return null
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', getMasterKey(), iv)
  cipher.setAAD(Buffer.from('valaxy-blog-cms:secret:v1'))
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()])
  return {
    enc: enc.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
  }
}

export function decryptSecret(envelope) {
  if (!envelope?.enc || !envelope?.iv || !envelope?.tag) return ''
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', getMasterKey(), Buffer.from(envelope.iv, 'base64'))
    decipher.setAAD(Buffer.from('valaxy-blog-cms:secret:v1'))
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'))
    return Buffer.concat([decipher.update(Buffer.from(envelope.enc, 'base64')), decipher.final()]).toString('utf8')
  } catch {
    throw new HttpError(500, 'SECRET_DECRYPT_FAILED', '密钥解密失败，请检查 MASTER_KEY 是否被更换')
  }
}

export function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex')
}

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url')
}

export function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''))
  const right = Buffer.from(String(b || ''))
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right)
}

export function hmacSha256Hex(secret, data) {
  return crypto.createHmac('sha256', secret).update(data).digest('hex')
}
