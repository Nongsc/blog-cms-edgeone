import crypto from 'node:crypto'
import { env } from '../env.js'

let cachedClient = null
let cachedSignature = ''

function clientOptions(config = {}) {
  const stored = config?.stored === true
  const token = String((stored ? config.makersApiToken : (config.makersApiToken || config.token || env('MAKERS_API_TOKEN'))) || '')
  const region = String((stored ? config.makersApiRegion : (config.makersApiRegion || config.region || env('MAKERS_API_REGION'))) || '')
  return { token, region }
}

export function makersApiConfigured(config = {}) {
  return Boolean(clientOptions(config).token)
}

async function getMakersClient(config = {}) {
  const { token, region } = clientOptions(config)
  if (!token) return null
  // 不把 token 本身当作缓存键的一部分留在对象里。
  const signature = `${crypto.createHash('sha256').update(token).digest('hex')}|${region}`
  if (cachedClient && cachedSignature === signature) return cachedClient
  const { Makers } = await import('@edgeone/makers-sdk')
  const options = { token, timeout: 8, retries: 1 }
  if (region === 'china' || region === 'global') options.region = region
  cachedClient = new Makers(options)
  cachedSignature = signature
  return cachedClient
}

function normalizeRawDeployment(row, fallbackProjectId = '') {
  if (!row || typeof row !== 'object') return null
  const deploymentId = String(row.DeploymentId || row.DeploymentID || row.Id || '')
  if (!deploymentId) return null
  return {
    deploymentId,
    projectId: String(row.ProjectId || fallbackProjectId || ''),
    status: String(row.Status || ''),
    repoCommitHash: typeof row.RepoCommitHash === 'string' ? row.RepoCommitHash : null,
    repoBranch: typeof row.RepoBranch === 'string' ? row.RepoBranch : null,
    repoCommitMsg: typeof row.RepoCommitMsg === 'string' ? row.RepoCommitMsg : null,
    createdOn: row.CreatedOn || null,
    modifiedOn: row.ModifiedOn || null,
    env: row.Env || null,
    code: typeof row.Code === 'number' ? row.Code : null,
  }
}

/**
 * SDK 0.5.4 的 deployments.list 对 Pages 返回体做了额外过滤，实测 items 为空。
 * 这里使用 SDK 内部同一组 Pages 请求通道读取原始 Deployments，仍由 SDK 处理
 * 签名、区域、重试与密钥脱敏。返回是按创建时间倒序的最近部署。
 */
export async function listMakersDeployments({ projectId, config = {}, limit = 30 } = {}) {
  if (!projectId) return []
  const client = await getMakersClient(config)
  if (!client) return []
  const response = await client.requestPages('DescribePagesDeployments', {
    ProjectId: String(projectId),
    Offset: 0,
    Limit: Math.max(1, Math.min(100, Number(limit) || 30)),
  }, true)
  const rows = Array.isArray(response?.Deployments) ? response.Deployments : []
  return rows
    .map((row) => normalizeRawDeployment(row, projectId))
    .filter(Boolean)
    .sort((a, b) => Date.parse(b.createdOn || 0) - Date.parse(a.createdOn || 0))
}

/**
 * EdgeOne Makers 的 deployment.* Webhook 只有 projectId / deploymentId，不带 commit SHA。
 * 通过官方 deployments.get 反查 RepoCommitHash 才能写回正确的 push_log。
 */
export async function resolveMakersDeployment({ projectId, deploymentId, config = {} }) {
  const client = await getMakersClient(config)
  if (!client || !projectId || !deploymentId) return null
  try {
    const deployment = await client.deployments.get({
      projectId: String(projectId),
      deploymentId: String(deploymentId),
    })
    return {
      commitSha: deployment?.repoCommitHash || null,
      branch: deployment?.repoBranch || null,
      status: deployment?.status || null,
      message: deployment?.repoCommitMsg || null,
    }
  } catch (error) {
    // 不打印 token；失败时交回上层记录 unknown，交由后续事件或同步修正。
    console.warn(`[makers] deployment lookup failed: ${error?.message || error}`)
    return null
  }
}
