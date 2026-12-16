import { HttpError } from '../http.js'
import { getRepoForRequest } from './context.js'
import { buildIndexRow } from './content.js'

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function fetchChangedEntries(repo, entries, concurrency = 8) {
  const results = []
  const errors = []
  let cursor = 0
  async function worker() {
    while (cursor < entries.length) {
      const entry = entries[cursor++]
      try {
        const file = await repo.getFile(entry.path)
        results.push({ entry, content: file.content, sha: file.sha })
      } catch (error) {
        errors.push({ path: entry.path, message: error.message, code: error.code })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, entries.length)) }, () => worker()))
  return { results, errors }
}

/**
 * 把仓库里的 Markdown 投影到 Makers PG。未变化的文件通过 tree blob SHA 跳过。
 * 返回本次读取的文件数、写入行数和错误列表。
 */
export async function syncProjection(req, options = {}) {
  const store = options.store || req.ctx?.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const repo = options.repo || (await getRepoForRequest(req))
  const force = Boolean(options.force)
  const head = await repo.getHead()
  let previous = await store.getProjectionState()
  const log = []

  try {
    if (!force && previous?.indexed_commit === head) {
      const updated = await store.setProjectionState({
        repo: repo.repo || previous.repo,
        branch: repo.branch || previous.branch,
        head_commit: head,
        indexed_commit: previous.indexed_commit,
        lag_seconds: 0,
        status: previous.last_error ? 'degraded' : 'ready',
        last_run_at: new Date().toISOString(),
        last_error: previous.last_error || null,
      })
      return {
        skipped: true,
        headCommit: head,
        indexedCommit: previous.indexed_commit,
        readFiles: 0,
        writtenRows: 0,
        errors: [],
        state: updated,
      }
    }

    const tree = await repo.getTree()
    const pages = tree.filter((entry) => entry.path.startsWith('pages/') && entry.path.endsWith('.md'))
    const paths = pages.map((entry) => entry.path)
    const existing = new Map()
    if (!force) {
      const rows = await store.listAllPosts()
      for (const row of rows) existing.set(row.repo_path, row)
    }
    const entriesToFetch = force
      ? pages
      : pages.filter((entry) => existing.get(entry.path)?.content_sha !== entry.sha)

    const { results, errors } = await fetchChangedEntries(repo, entriesToFetch)
    const rows = []
    for (const item of results) {
      try {
        rows.push(buildIndexRow({
          path: item.entry.path,
          content: item.content,
          sha: item.sha,
          sourceCommit: head,
        }))
      } catch (error) {
        errors.push({ path: item.entry.path, message: error.message, code: error.code || 'PARSE_ERROR' })
      }
    }

    const batchSize = 80
    for (let offset = 0; offset < rows.length; offset += batchSize) {
      await store.upsertProjection(rows.slice(offset, offset + batchSize))
      log.push({ batch: offset / batchSize + 1, count: Math.min(batchSize, rows.length - offset) })
    }
    await store.finishProjection(paths, head)
    let mediaRefreshError = null
    try {
      await store.refreshMediaRefs()
    } catch (error) {
      mediaRefreshError = error.message
    }
    const state = await store.setProjectionState({
      repo: repo.repo || previous?.repo || 'unknown',
      branch: repo.branch || previous?.branch || 'main',
      head_commit: head,
      indexed_commit: head,
      lag_seconds: 0,
      status: errors.length || mediaRefreshError ? 'degraded' : 'ready',
      last_run_at: new Date().toISOString(),
      last_error: errors.length ? errors.slice(0, 5).map((item) => `${item.path}: ${item.message}`).join(' | ') : mediaRefreshError,
    })
    return {
      skipped: false,
      headCommit: head,
      indexedCommit: head,
      readFiles: results.length,
      writtenRows: rows.length,
      pruned: true,
      errors,
      batches: log,
      mediaRefreshError,
      state,
    }
  } catch (error) {
    try {
      await store.setProjectionState({
        repo: repo.repo || previous?.repo || 'unknown',
        branch: repo.branch || previous?.branch || 'main',
        head_commit: head,
        indexed_commit: previous?.indexed_commit || '',
        lag_seconds: previous?.lag_seconds || 0,
        status: 'error',
        last_run_at: new Date().toISOString(),
        last_error: error.message,
      })
    } catch {
      // 保留原始错误。
    }
    throw error
  }
}

export async function projectionStateView(req) {
  const store = req.ctx?.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  let state = await store.getProjectionState()
  let total = null
  try {
    const data = await store.searchPosts({ page: 1, pageSize: 1 })
    total = data.total
  } catch {
    total = null
  }
  if (!state) {
    return {
      configured: false,
      state: null,
      total,
      note: '尚未建立投影，请完成初始化向导中的首次索引',
    }
  }
  const lastRun = state.last_run_at ? new Date(state.last_run_at).getTime() : null
  return {
    configured: true,
    state: {
      repo: state.repo,
      branch: state.branch,
      headCommit: state.head_commit,
      indexedCommit: state.indexed_commit,
      lagSeconds: state.lag_seconds,
      status: state.status,
      lastRunAt: state.last_run_at,
      lastError: state.last_error,
    },
    total,
    ageSeconds: lastRun ? Math.max(0, Math.round((Date.now() - lastRun) / 1000)) : null,
  }
}

export async function rebuildProjection(req) {
  const result = await syncProjection(req, { force: true, source: 'manual' })
  return { rebuilt: !result.skipped, ...result }
}

export async function getProjectionSummary(req) {
  const store = req.ctx?.store
  if (!store) return { available: false, postCount: 0 }
  try {
    const [data, state] = await Promise.all([
      store.searchPosts({ page: 1, pageSize: 1 }),
      store.getProjectionState(),
    ])
    return {
      available: true,
      postCount: data.total,
      state: state
        ? {
            headCommit: state.head_commit,
            indexedCommit: state.indexed_commit,
            status: state.status,
            lastRunAt: state.last_run_at,
            lastError: state.last_error,
          }
        : null,
    }
  } catch (error) {
    return { available: false, postCount: 0, error: error.message }
  }
}
