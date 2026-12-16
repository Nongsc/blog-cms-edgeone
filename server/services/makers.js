import { env } from '../env.js'

let makersClientPromise = null

export function makersApiConfigured() {
  return Boolean(env('MAKERS_API_TOKEN'))
}

function getMakersClient() {
  if (!makersApiConfigured()) return null
  if (!makersClientPromise) {
    makersClientPromise = import('@edgeone/makers-sdk')
      .then(({ Makers }) => {
        const region = env('MAKERS_API_REGION')
        const options = {
          token: env('MAKERS_API_TOKEN'),
          timeout: 8,
          retries: 1,
        }
        if (region === 'china' || region === 'global') options.region = region
        return new Makers(options)
      })
      .catch((error) => {
        makersClientPromise = null
        throw error
      })
  }
  return makersClientPromise
}

/**
 * EdgeOne Makers 的 deployment.* Webhook 载荷只有 deploymentId/projectId，
 * 没有 commit SHA。用 Makers API 反查 RepoCommitHash，才能把真实构建状态
 * 精确写回 push_log；返回 null 时调用方必须保持“未知”，不能猜测为成功。
 */
export async function resolveMakersDeployment({ projectId, deploymentId }) {
  if (!makersApiConfigured() || !projectId || !deploymentId) return null
  try {
    const client = await getMakersClient()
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
    // 不打印 token；失败时交回上层记录 unknown，交由后续事件或人工处理。
    console.warn(`[makers] deployment lookup failed: ${error?.message || error}`)
    return null
  }
}
