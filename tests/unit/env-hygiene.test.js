import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import dotenv from 'dotenv'

const INTEGRATION_ENV_KEYS = [
  'WEBHOOK_SECRET',
  'MAKERS_API_TOKEN',
  'MAKERS_API_REGION',
  'MAKERS_PROJECT_ID',
  'GITHUB_TOKEN',
  'GITHUB_REPO',
  'GITHUB_BRANCH',
  'COS_SECRET_ID',
  'COS_SECRET_KEY',
]

test('.env.development 只包含 Vite 公共变量，不放服务端凭据', () => {
  const keys = Object.keys(dotenv.parse(fs.readFileSync('.env.development', 'utf8')))
  const unsafe = keys.filter((key) => !key.startsWith('VITE_'))
  assert.deepEqual(unsafe, [], `把服务端变量移到 .env.local：${unsafe.join(', ')}`)
})

test('getOrigin 优先使用 PUBLIC_BASE_URL，避免泄漏 EdgeOne 内部函数域名', async () => {
  const { getOrigin } = await import('../../server/http.js')
  const internalReq = {
    headers: { 'x-forwarded-host': 'pages-pro-52-3e62.pages-scf-gz-pro.qcloudteo.com', 'x-forwarded-proto': 'http' },
    protocol: 'http',
  }
  const previous = process.env.PUBLIC_BASE_URL
  try {
    process.env.PUBLIC_BASE_URL = 'https://cms.livejourney.cn/'
    assert.equal(getOrigin(internalReq), 'https://cms.livejourney.cn')
    delete process.env.PUBLIC_BASE_URL
    assert.equal(getOrigin(internalReq), 'http://pages-pro-52-3e62.pages-scf-gz-pro.qcloudteo.com')
  } finally {
    if (previous === undefined) delete process.env.PUBLIC_BASE_URL
    else process.env.PUBLIC_BASE_URL = previous
  }
})

test('.env.example 的必需密钥字段保持空值（不放真实凭据）', () => {
  const values = dotenv.parse(fs.readFileSync('.env.example', 'utf8'))
  for (const key of ['MY_PG_URL', 'MY_PG_SECRET_KEY', 'MASTER_KEY', 'JWT_SECRET', 'SETUP_TOKEN', 'CRON_SECRET']) {
    assert.equal(values[key], '', `${key} should stay empty in .env.example`)
  }
})

test('.env.example 不再包含 GitHub / COS / Webhook 集成配置', () => {
  const values = dotenv.parse(fs.readFileSync('.env.example', 'utf8'))
  const present = INTEGRATION_ENV_KEYS.filter((key) => Object.prototype.hasOwnProperty.call(values, key))
  assert.deepEqual(present, [], `这些配置应放在“系统设置”：${present.join(', ')}`)
})

test('服务端源码不再用环境变量读取 GitHub / COS / Webhook 配置', () => {
  const files = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = `${dir}/${entry.name}`
      if (entry.isDirectory()) walk(full)
      else if (entry.name.endsWith('.js')) files.push(full)
    }
  }
  walk('server')
  walk('cloud-functions')
  const violations = []
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8')
    for (const key of INTEGRATION_ENV_KEYS) {
      if (new RegExp(`env\\(['"]${key}['"]|process\\.env\\.${key}\\b`).test(text)) violations.push(`${file}: ${key}`)
    }
  }
  assert.deepEqual(violations, [])
})
