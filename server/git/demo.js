import crypto from 'node:crypto'
import { HttpError } from '../http.js'
import { gitBlobSha, DEMO_HEAD } from '../seed/demo.js'

function cloneFiles(files) {
  return new Map(files instanceof Map ? files.entries() : Object.entries(files || {}))
}

function commitSha(parent, message, changed) {
  return crypto
    .createHash('sha1')
    .update(`${parent || 'root'}\n${message}\n${changed.map((item) => `${item.path}:${item.delete ? '-' : gitBlobSha(item.content)}`).sort().join('\n')}`)
    .digest('hex')
}

/**
 * 本地演示仓库：仅在 DEMO_MODE=true 下使用。
 * 对外暴露的方法与 GitHubRepo 保持一致，便于服务层复用。
 */
export class DemoRepo {
  constructor(seed) {
    this.mode = 'demo'
    this.repo = seed.settings.repository.value.repo
    this.branch = seed.settings.repository.value.branch
    this.files = cloneFiles(seed.files)
    this.headSha = DEMO_HEAD
    this.snapshots = new Map([[DEMO_HEAD, cloneFiles(seed.files)]])
    this.commits = new Map([
      [
        DEMO_HEAD,
        {
          sha: DEMO_HEAD,
          parent: null,
          message: 'chore(seed): 初始化演示仓库',
          files: [...seed.files.keys()],
          changes: [],
          date: new Date(Date.now() - 24 * 3600 * 1000).toISOString(),
        },
      ],
    ])
    this.head = DEMO_HEAD
  }

  async verify() {
    return {
      repo: this.repo,
      branch: this.branch,
      defaultBranch: 'main',
      private: false,
      permissions: { push: true, admin: true },
      isDefaultBranch: true,
    }
  }

  async getHead() {
    return this.headSha
  }

  async getDefaultBranch() {
    return 'main'
  }

  async getBranches() {
    return ['main']
  }

  async getTree(ref = this.headSha) {
    const snapshot = this.snapshots.get(ref) || (ref === this.branch ? this.snapshots.get(this.headSha) : null) || this.files
    return [...snapshot.entries()].map(([path, content]) => ({
      path,
      sha: gitBlobSha(content),
      type: 'blob',
      size: Buffer.byteLength(content),
    }))
  }

  async getFile(path, ref = this.headSha) {
    const snapshot = this.snapshots.get(ref) || (ref === this.branch ? this.snapshots.get(this.headSha) : null) || this.files
    if (!snapshot.has(path)) {
      const error = new HttpError(404, 'FILE_NOT_FOUND', `仓库中不存在文件：${path}`)
      error.notFound = true
      throw error
    }
    const content = snapshot.get(path)
    return { path, sha: gitBlobSha(content), content, size: Buffer.byteLength(content) }
  }

  async writeCommit({ message, changes, expectedHead = null }) {
    if (expectedHead && this.headSha !== expectedHead) {
      throw new HttpError(409, 'GITHUB_REF_CONFLICT', '目标分支在复核后发生更新，本次提交整体未生效')
    }
    const now = new Date().toISOString()
    const nextFiles = cloneFiles(this.files)
    const applied = []
    for (const change of changes) {
      if (change.delete) {
        nextFiles.delete(change.path)
      } else {
        nextFiles.set(change.path, change.content)
      }
      applied.push({ path: change.path, delete: Boolean(change.delete), content: change.content })
    }
    const parentSha = this.headSha
    const sha = commitSha(parentSha, message, applied)
    this.headSha = sha
    this.head = sha
    this.files = nextFiles
    this.snapshots.set(sha, cloneFiles(nextFiles))
    this.commits.set(sha, {
      sha,
      parent: parentSha,
      message,
      files: applied.map((item) => item.path),
      changes: applied,
      date: now,
    })
    return {
      sha,
      parentSha,
      files: applied.map((item) => item.path),
      message,
      date: now,
    }
  }

  async getCommit(sha) {
    const commit = this.commits.get(sha)
    if (!commit) throw new HttpError(404, 'COMMIT_NOT_FOUND', `未找到 commit ${sha}`)
    return commit
  }

  async revertCommit(sha) {
    const target = this.commits.get(sha)
    if (!target) throw new HttpError(404, 'COMMIT_NOT_FOUND', `未找到 commit ${sha}`)
    if (!target.parent) throw new HttpError(409, 'REVERT_ROOT', '初始提交无法回滚')
    const parentSnapshot = this.snapshots.get(target.parent)
    if (!parentSnapshot) throw new HttpError(409, 'REVERT_UNAVAILABLE', '缺少父提交快照，无法回滚')

    // 如果目标提交之后的提交也改了同一个文件，则拒绝一键回滚，避免覆盖后续改动。
    const later = []
    let cursor = this.headSha
    while (cursor && cursor !== sha) {
      const commit = this.commits.get(cursor)
      if (!commit) break
      later.push(commit)
      cursor = commit.parent
    }
    const targetFiles = new Set((target.files || []).concat((target.changes || []).map((c) => c.path)))
    for (const commit of later) {
      const overlap = (commit.files || []).filter((path) => targetFiles.has(path))
      if (overlap.length) {
        throw new HttpError(409, 'REVERT_CONFLICT', `提交 ${sha.slice(0, 7)} 之后的提交也修改了 ${overlap.join('、')}，请手动解决冲突`)
      }
    }

    const changes = []
    for (const change of target.changes || []) {
      if (parentSnapshot.has(change.path)) {
        changes.push({ path: change.path, content: parentSnapshot.get(change.path) })
      } else {
        changes.push({ path: change.path, delete: true })
      }
    }
    if (!changes.length) throw new HttpError(409, 'REVERT_EMPTY', '该 commit 没有可回滚的文件变更')
    return this.writeCommit({ message: `Revert "${target.message || target.sha}"`, changes })
  }
}

export function createEmptyDemoRepo() {
  return new DemoRepo({ files: new Map(), settings: { repository: { value: { repo: 'demo/valaxy-blog', branch: 'main' } } } })
}
