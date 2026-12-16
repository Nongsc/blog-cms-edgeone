import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import dotenv from 'dotenv'

test('.env.development 只包含 Vite 公共变量，不放服务端凭据', () => {
  const keys = Object.keys(dotenv.parse(fs.readFileSync('.env.development', 'utf8')))
  const unsafe = keys.filter((key) => !key.startsWith('VITE_'))
  assert.deepEqual(unsafe, [], `把服务端变量移到 .env.local：${unsafe.join(', ')}`)
})

test('.env.example 的必需密钥字段保持空值（不放真实凭据）', () => {
  const values = dotenv.parse(fs.readFileSync('.env.example', 'utf8'))
  for (const key of ['MY_PG_URL', 'MY_PG_SECRET_KEY', 'MASTER_KEY', 'JWT_SECRET', 'WEBHOOK_SECRET', 'SETUP_TOKEN', 'MAKERS_API_TOKEN', 'GITHUB_TOKEN', 'CRON_SECRET']) {
    assert.equal(values[key], '', `${key} should stay empty in .env.example`)
  }
})
