import test from 'node:test'
import assert from 'node:assert/strict'
import { mapMakersDeploymentStatus, sendTestWebhookEvent, syncDeployments } from '../../server/services/deploy.js'

const commitA = 'a'.repeat(40)
const commitB = 'b'.repeat(40)
const commitC = 'c'.repeat(40)
const envKeys = ['WEBHOOK_SECRET', 'MAKERS_API_TOKEN', 'MAKERS_API_REGION', 'MAKERS_PROJECT_ID', 'DEMO_MODE']
function snapshotEnv() {
  return Object.fromEntries(envKeys.map((key) => [key, process.env[key]]))
}
function restoreEnv(previous) {
  for (const key of envKeys) {
    if (previous[key] === undefined) delete process.env[key]
    else process.env[key] = previous[key]
  }
}

test('Makers 部署状态映射覆盖成功、失败、失效、超时与进行中', () => {
  assert.equal(mapMakersDeploymentStatus('Success'), 'succeeded')
  assert.equal(mapMakersDeploymentStatus('Failed'), 'failed')
  assert.equal(mapMakersDeploymentStatus('Timeout'), 'failed')
  assert.equal(mapMakersDeploymentStatus('Cancelled'), 'failed')
  assert.equal(mapMakersDeploymentStatus('Invalid'), 'failed')
  assert.equal(mapMakersDeploymentStatus('Process'), 'building')
  assert.equal(mapMakersDeploymentStatus('something-new'), null)
})

test('未收到 Webhook 时按 Makers API 校准 queued/building，且不改终态记录', async () => {
  const previous = snapshotEnv()
  const originalFetch = globalThis.fetch
  try {
    process.env.WEBHOOK_SECRET = 'unit-webhook-secret'
    process.env.MAKERS_API_TOKEN = 'unit-makers-token'
    process.env.MAKERS_API_REGION = 'china'
    process.env.MAKERS_PROJECT_ID = 'project-456'
    delete process.env.DEMO_MODE
    globalThis.fetch = async () => new Response(JSON.stringify({
      Code: 0,
      Data: {
        Response: {
          Deployments: [
            { DeploymentId: 'deploy-b', ProjectId: 'project-456', Status: 'Process', RepoBranch: 'main', RepoCommitHash: commitB, CreatedOn: '2026-12-16T19:34:10.000Z' },
            { DeploymentId: 'deploy-a', ProjectId: 'project-456', Status: 'Failed', RepoBranch: 'main', RepoCommitHash: commitA, CreatedOn: '2026-12-16T19:00:27.000Z' },
          ],
        },
      },
    }), { status: 200, headers: { 'content-type': 'application/json' } })
    const applied = []
    const store = {
      async listPushLogs() {
        return [
          { commit_sha: commitB, deploy_status: 'queued', deployment_id: null },
          { commit_sha: commitA, deploy_status: 'building', deployment_id: 'selftest-deployment-old' },
          { commit_sha: commitC, deploy_status: 'succeeded', deployment_id: 'deploy-c' },
        ]
      },
      async applyWebhook(input) {
        applied.push(input)
        const status = input.eventType === 'deployment.succeeded' ? 'succeeded' : input.eventType === 'deployment.failed' ? 'failed' : 'building'
        return { duplicate: false, applied: true, status }
      },
    }
    const result = await syncDeployments({ ctx: { store } }, { force: true })
    assert.equal(result.available, true)
    assert.equal(result.updated.length, 2)
    assert.equal(applied.length, 2)
    const a = applied.find((item) => item.sha === commitA)
    const b = applied.find((item) => item.sha === commitB)
    assert.equal(a.eventType, 'deployment.failed')
    assert.equal(a.payload.source, 'makers-sync')
    assert.equal(a.payload.deploymentId, 'deploy-a')
    assert.equal(a.payload.message, 'Makers 部署失败')
    assert.equal(b.eventType, 'deployment.created')
    assert.equal(b.payload.deploymentId, 'deploy-b')
    assert.equal(b.payload.status, 'Process')
    assert.ok(applied.every((item) => item.eventId.startsWith('makers-sync:')))
    assert.ok(!applied.some((item) => item.sha === commitC), 'terminal rows must not be rewritten')
  } finally {
    globalThis.fetch = originalFetch
    restoreEnv(previous)
  }
})

test('自检 Webhook 只做映射和只读检查，绝不写真实部署记录', async () => {
  const previous = snapshotEnv()
  try {
    process.env.WEBHOOK_SECRET = 'unit-webhook-secret'
    delete process.env.MAKERS_API_TOKEN
    delete process.env.MAKERS_PROJECT_ID
    const store = {
      async applyWebhook() {
        throw new Error('selftest must not mutate push_log')
      },
    }
    const result = await sendTestWebhookEvent({ ctx: { store } }, { eventType: 'deployment.succeeded' })
    assert.equal(result.simulated, true)
    assert.equal(result.applied, false)
    assert.equal(result.status, 'succeeded')
    assert.equal(result.webhookSecretConfigured, true)
    assert.match(result.reason, /不会修改任何真实部署记录/)
  } finally {
    restoreEnv(previous)
  }
})
