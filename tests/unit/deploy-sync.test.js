import test from 'node:test'
import assert from 'node:assert/strict'
import { mapMakersDeploymentStatus, syncDeployments } from '../../server/services/deploy.js'
import { encryptSecret } from '../../server/crypto.js'
import { WEBHOOK_SETTING_KEY } from '../../server/services/webhook-config.js'
import { createDeployRouter } from '../../server/routes/deploy.js'
import { createSettingsRouter } from '../../server/routes/settings.js'

const commitA = 'a'.repeat(40)
const commitB = 'b'.repeat(40)
const commitC = 'c'.repeat(40)

function webhookStore() {
  // 模拟系统设置：Webhook 配置加密存在 system_config（key = 'webhook'）。
  const setting = {
    value: { version: 1, makersProjectId: 'project-456', makersApiRegion: 'china' },
    secret: encryptSecret(JSON.stringify({ webhookSecret: 'unit-webhook-secret', makersApiToken: 'unit-makers-token' })),
  }
  return {
    async getSetting(key) {
      return key === WEBHOOK_SETTING_KEY ? setting : null
    },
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
  const previousMasterKey = process.env.MASTER_KEY
  const previousDemo = process.env.DEMO_MODE
  const originalFetch = globalThis.fetch
  try {
    process.env.MASTER_KEY = Buffer.alloc(32, 9).toString('base64')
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
      ...webhookStore(),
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
    if (previousMasterKey === undefined) delete process.env.MASTER_KEY
    else process.env.MASTER_KEY = previousMasterKey
    if (previousDemo === undefined) delete process.env.DEMO_MODE
    else process.env.DEMO_MODE = previousDemo
  }
})

test('系统内 Webhook 只读：部署路由不暴露配置/自检/同步写接口，配置入口只在系统设置', () => {
  const routes = (router) => router.stack
    .filter((layer) => layer.route)
    .map((layer) => ({ path: layer.route.path, methods: Object.keys(layer.route.methods) }))
  const deployRoutes = routes(createDeployRouter())
  const forbidden = [
    ['/deploy/webhook/config', ['put']],
    ['/deploy/webhook/selftest', ['post']],
    ['/deploy/sync', ['post']],
    // 部署由 Makers 控制：系统不提供回滚，也不主动触发部署。
    ['/deploy/:sha/revert', ['post']],
    ['/deploy/trigger', ['post']],
  ]
  for (const [path, methods] of forbidden) {
    const found = deployRoutes.find((route) => route.path === path)
    assert.equal(found, undefined, `${path} 不应再暴露`)
    assert.ok(methods.length > 0)
  }
  assert.ok(deployRoutes.some((route) => route.path === '/deploy/info' && route.methods.includes('get')), '仍可只读查看 Webhook 状态')

  const settingsRoutes = routes(createSettingsRouter())
  assert.ok(settingsRoutes.some((route) => route.path === '/settings/webhook' && route.methods.includes('get')))
  assert.ok(settingsRoutes.some((route) => route.path === '/settings/webhook' && route.methods.includes('put')))
})

test('部署由 Makers 控制：服务与网关不再导出回滚/触发部署能力', async () => {
  const deployService = await import('../../server/services/deploy.js')
  assert.equal(deployService.revertDeployment, undefined)
  assert.equal(deployService.triggerDeploymentHook, undefined)
  assert.equal(deployService.saveDeployHook, undefined)
  const { GitHubRepo } = await import('../../server/git/github.js')
  const { DemoRepo } = await import('../../server/git/demo.js')
  assert.equal(GitHubRepo.prototype.revertCommit, undefined)
  assert.equal(DemoRepo.prototype.revertCommit, undefined)
  assert.equal(GitHubRepo.prototype.getCommit, undefined)
})
