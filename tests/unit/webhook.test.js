import test from 'node:test'
import assert from 'node:assert/strict'
import { hmacSha256Hex, sha256Hex } from '../../server/crypto.js'
import {
  authenticateWebhook,
  extractWebhookEvent,
  processWebhookEvent,
} from '../../server/services/deploy.js'
import { resolveMakersDeployment } from '../../server/services/makers.js'

const edgeonePayload = {
  eventType: 'deployment.succeeded',
  appId: 'app-123',
  projectId: 'project-456',
  deploymentId: 'deploy-789',
  projectName: 'blog-admin',
  repoBranch: 'main',
  repoUrl: 'https://github.com/example/blog',
  timestamp: '2026-01-13T12:34:56.789Z',
}
const edgeoneRaw = JSON.stringify(edgeonePayload)

function fakeRequest({ headers = {}, query = {}, rawBody = edgeoneRaw } = {}) {
  return {
    rawBody,
    query,
    body: JSON.parse(rawBody),
    get(name) {
      return headers[String(name).toLowerCase()] || ''
    },
  }
}

function setWebhookEnv() {
  process.env.WEBHOOK_SECRET = 'unit-webhook-secret'
  delete process.env.MAKERS_API_TOKEN
  delete process.env.MAKERS_PROJECT_ID
  delete process.env.CRON_SECRET
}

test('解析 EdgeOne deployment Webhook：无 commitSha 时生成稳定去重键', () => {
  setWebhookEnv()
  const parsed = extractWebhookEvent(edgeonePayload, edgeoneRaw)
  assert.equal(parsed.eventType, 'deployment.succeeded')
  assert.equal(parsed.projectId, 'project-456')
  assert.equal(parsed.deploymentId, 'deploy-789')
  assert.equal(parsed.commitSha, null)
  assert.equal(parsed.eventId, 'project-456:deploy-789:deployment.succeeded')
  // 相同事件体重复投递（包括平台重试）只有一个稳定 event_id。
  const again = extractWebhookEvent({ ...edgeonePayload }, edgeoneRaw)
  assert.equal(again.eventId, parsed.eventId)
})

test('兼容带 commit SHA 与 event_id 的 GitHub 风格载荷', () => {
  setWebhookEnv()
  const payload = {
    id: 'delivery-1',
    event: 'deployment.created',
    deployment: { id: 'dep-1', sha: 'a'.repeat(40) },
  }
  const raw = JSON.stringify(payload)
  const parsed = extractWebhookEvent(payload, raw)
  assert.equal(parsed.eventId, 'delivery-1')
  assert.equal(parsed.commitSha, 'a'.repeat(40))
  assert.equal(parsed.deploymentId, 'dep-1')
  assert.equal(parsed.eventType, 'deployment.created')
})

test('EdgeOne Webhook 的 Bearer 令牌通过认证', async () => {
  setWebhookEnv()
  const result = await authenticateWebhook(fakeRequest({ headers: { authorization: 'Bearer unit-webhook-secret' } }))
  assert.equal(result.method, 'Bearer token')
})

test('Bearer 错误、HMAC 错误、URL token 兜底与无凭证的认证行为', async () => {
  setWebhookEnv()
  await assert.rejects(
    authenticateWebhook(fakeRequest({ headers: { authorization: 'Bearer wrong' } })),
    (error) => error.status === 401,
  )
  const validHmac = await authenticateWebhook(
    fakeRequest({ headers: { 'x-makers-signature': hmacSha256Hex('unit-webhook-secret', edgeoneRaw) } }),
  )
  assert.match(validHmac.method, /HMAC-SHA256/)
  const validToken = await authenticateWebhook(
    fakeRequest({ query: { token: sha256Hex('unit-webhook-secret').slice(0, 32) } }),
  )
  assert.equal(validToken.method, 'URL token')
  await assert.rejects(authenticateWebhook(fakeRequest()), (error) => error.status === 401)
})

test('没有 commit 映射时记录事件但绝不猜测为成功', async () => {
  setWebhookEnv()
  let received = null
  const store = {
    async getPushLogByDeploymentId(deploymentId) {
      assert.equal(deploymentId, 'deploy-789')
      return null
    },
    async applyWebhook({ eventId, eventType, sha, payload }) {
      received = { eventId, eventType, sha, payload }
      return { duplicate: false, applied: false, status: null, reason: 'no_status_or_commit' }
    },
  }
  const result = await processWebhookEvent({ ctx: { store } }, edgeoneRaw, edgeonePayload)
  assert.equal(result.accepted, true)
  assert.equal(result.applied, false)
  assert.equal(result.commitSha, null)
  assert.equal(result.commitResolution, null)
  assert.equal(received.eventType, 'deployment.succeeded')
  assert.equal(received.sha, null)
})

test('已有 deploymentId 映射时优先复用，不重复依赖外部 API', async () => {
  setWebhookEnv()
  let received = null
  const store = {
    async getPushLogByDeploymentId() {
      return { commit_sha: 'b'.repeat(40) }
    },
    async applyWebhook({ eventId, eventType, sha, payload }) {
      received = { eventId, eventType, sha, payload }
      return { duplicate: false, applied: true, status: 'succeeded', commitSha: 'b'.repeat(40) }
    },
  }
  const result = await processWebhookEvent({ ctx: { store } }, edgeoneRaw, edgeonePayload)
  assert.equal(result.commitSha, 'b'.repeat(40))
  assert.equal(result.commitResolution, 'push_log.deployment_id')
  assert.equal(received.sha, 'b'.repeat(40))
})

test('配置 Makers API Token 时用 deployments.get 反查 RepoCommitHash', async () => {
  setWebhookEnv()
  process.env.MAKERS_API_TOKEN = 'unit-makers-token'
  process.env.MAKERS_API_REGION = 'china'
  const originalFetch = globalThis.fetch
  let requestedAction = null
  globalThis.fetch = async (_url, options) => {
    const parsedBody = JSON.parse(String(options?.body || '{}'))
    requestedAction = parsedBody.Action
    return new Response(
      JSON.stringify({
        Code: 0,
        Data: {
          Response: {
            Deployments: [{
              DeploymentId: 'deploy-789',
              ProjectId: 'project-456',
              Status: 'Success',
              RepoBranch: 'main',
              RepoCommitHash: 'c'.repeat(40),
              RepoCommitMsg: 'docs example',
            }],
          },
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  }
  try {
    const deployment = await resolveMakersDeployment({ projectId: 'project-456', deploymentId: 'deploy-789' })
    assert.equal(requestedAction, 'DescribePagesDeployments')
    assert.equal(deployment.commitSha, 'c'.repeat(40))
    assert.equal(deployment.branch, 'main')
    assert.equal(deployment.status, 'Success')
  } finally {
    globalThis.fetch = originalFetch
    delete process.env.MAKERS_API_TOKEN
    delete process.env.MAKERS_API_REGION
  }
})
