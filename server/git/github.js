import { HttpError } from '../http.js'

const API = 'https://api.github.com'

function splitRepo(repo) {
  const match = String(repo || '').trim().match(/^(?:https?:\/\/github\.com\/)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/)
  if (!match) throw new HttpError(400, 'REPO_FORMAT', '仓库格式应为 owner/repo')
  return { owner: match[1], name: match[2] }
}

function encodePath(path) {
  return String(path).split('/').map(encodeURIComponent).join('/')
}

function encodeRef(ref) {
  return String(ref).split('/').map(encodeURIComponent).join('/')
}

export class GitHubRepo {
  constructor({ repo, branch, token, fetchImpl = fetch }) {
    const parsed = splitRepo(repo)
    this.mode = 'github'
    this.owner = parsed.owner
    this.name = parsed.name
    this.repo = `${parsed.owner}/${parsed.name}`
    this.branch = branch || 'main'
    this.token = token
    this.fetch = fetchImpl
  }

  async request(path, { method = 'GET', body, accept = 'application/vnd.github+json', raw = false } = {}) {
    if (!this.token) throw new HttpError(503, 'GITHUB_TOKEN_MISSING', 'GitHub Token 未配置')
    let response
    try {
      response = await this.fetch(`${API}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: accept,
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'valaxy-blog-cms-edgeone',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      })
    } catch (error) {
      throw new HttpError(502, 'GITHUB_UNAVAILABLE', `无法连接 GitHub：${error.message}`)
    }
    if (response.status === 204) return null
    if (raw && response.ok) return response.text()
    const text = await response.text()
    let data = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = null
    }
    if (response.ok) return data
    const message = data?.message || text || response.statusText
    if (response.status === 401) throw new HttpError(401, 'GITHUB_TOKEN_INVALID', 'GitHub Token 无效或已过期')
    if (response.status === 403) {
      if (response.headers.get('x-ratelimit-remaining') === '0') {
        throw new HttpError(429, 'GITHUB_RATE_LIMIT', 'GitHub API 速率限制，请稍后重试或检查 Token 配额')
      }
      throw new HttpError(403, 'GITHUB_FORBIDDEN', `GitHub 拒绝访问：${message}`)
    }
    if (response.status === 404) throw new HttpError(404, 'GITHUB_NOT_FOUND', `GitHub 资源不存在：${message}`)
    if (response.status === 409 || response.status === 422) {
      throw new HttpError(409, 'GITHUB_CONFLICT', `GitHub 拒绝了这次写入：${message}`)
    }
    throw new HttpError(502, 'GITHUB_ERROR', `GitHub 请求失败（${response.status}）：${message}`)
  }

  async verify() {
    const info = await this.request(`/repos/${this.owner}/${this.name}`)
    const branchInfo = await this.request(`/repos/${this.owner}/${this.name}/branches/${encodeRef(this.branch)}`)
    const permissions = info.permissions || {}
    if (permissions.push === false) {
      throw new HttpError(403, 'REPO_NO_WRITE', 'Token 可以读取仓库，但没有写权限（permissions.push=false）')
    }
    const defaultBranch = info.default_branch || this.branch
    return {
      repo: this.repo,
      branch: this.branch,
      defaultBranch,
      isDefaultBranch: this.branch === defaultBranch,
      private: Boolean(info.private),
      permissions: {
        pull: permissions.pull !== false,
        push: permissions.push !== false,
        admin: Boolean(permissions.admin),
      },
      branchSha: branchInfo?.commit?.sha || null,
      htmlUrl: info.html_url || `https://github.com/${this.repo}`,
    }
  }

  async getDefaultBranch() {
    const info = await this.request(`/repos/${this.owner}/${this.name}`)
    return info.default_branch || 'main'
  }

  async getBranches() {
    const branches = await this.request(`/repos/${this.owner}/${this.name}/branches?per_page=100`)
    return (branches || []).map((item) => item.name)
  }

  async getHead() {
    const ref = await this.request(`/repos/${this.owner}/${this.name}/git/ref/heads/${encodeRef(this.branch)}`)
    return ref.object.sha
  }

  async getTree(ref = this.branch) {
    const tree = await this.request(
      `/repos/${this.owner}/${this.name}/git/trees/${encodeRef(ref)}?recursive=1`,
    )
    if (tree?.truncated) {
      throw new HttpError(502, 'GITHUB_TREE_TRUNCATED', '仓库文件树被 GitHub 截断，无法全量索引；请缩小仓库或改用增量同步')
    }
    return (tree?.tree || [])
      .filter((item) => item.type === 'blob')
      .map((item) => ({ path: item.path, sha: item.sha, size: item.size, type: 'blob' }))
  }

  async getFile(path, ref = this.branch) {
    const encoded = encodePath(path)
    let data
    try {
      data = await this.request(`/repos/${this.owner}/${this.name}/contents/${encoded}?ref=${encodeURIComponent(ref)}`)
    } catch (error) {
      if (error.status === 404) throw new HttpError(404, 'FILE_NOT_FOUND', `仓库中不存在文件：${path}`)
      throw error
    }
    if (Array.isArray(data)) throw new HttpError(400, 'PATH_IS_DIRECTORY', `${path} 是目录，不是文件`)
    if (!data || data.type !== 'file') throw new HttpError(404, 'FILE_NOT_FOUND', `仓库中不存在文件：${path}`)

    let content = ''
    if (data.content && data.encoding === 'base64') {
      content = Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf8')
    } else if (data.size > 0) {
      // Contents API 对大于 1MB 的文件不返回内容，改用 Blob API。
      const blob = await this.request(`/repos/${this.owner}/${this.name}/git/blobs/${data.sha}`, {
        raw: true,
        accept: 'application/vnd.github.raw+json',
      })
      content = typeof blob === 'string' ? blob : ''
    } else {
      content = ''
    }
    return { path, sha: data.sha, content, size: data.size, htmlUrl: data.html_url }
  }

  async writeCommit({ message, changes, expectedHead = null }) {
    const headRef = await this.request(
      `/repos/${this.owner}/${this.name}/git/ref/heads/${encodeRef(this.branch)}`,
    )
    const headSha = headRef.object.sha
    if (expectedHead && headSha !== expectedHead) {
      throw new HttpError(409, 'GITHUB_REF_CONFLICT', '目标分支在复核后发生更新，本次提交整体未生效')
    }
    const headCommit = await this.request(`/repos/${this.owner}/${this.name}/git/commits/${headSha}`)

    const treeEntries = []
    for (const change of changes) {
      if (change.delete) {
        treeEntries.push({ path: change.path, mode: '100644', type: 'blob', sha: null })
        continue
      }
      const blob = await this.request(`/repos/${this.owner}/${this.name}/git/blobs`, {
        method: 'POST',
        body: {
          content: Buffer.from(String(change.content ?? ''), 'utf8').toString('base64'),
          encoding: 'base64',
        },
      })
      treeEntries.push({ path: change.path, mode: '100644', type: 'blob', sha: blob.sha })
    }

    const tree = await this.request(`/repos/${this.owner}/${this.name}/git/trees`, {
      method: 'POST',
      body: { base_tree: headCommit.tree.sha, tree: treeEntries },
    })
    const commit = await this.request(`/repos/${this.owner}/${this.name}/git/commits`, {
      method: 'POST',
      body: { message, tree: tree.sha, parents: [headSha] },
    })
    try {
      await this.request(`/repos/${this.owner}/${this.name}/git/refs/heads/${encodeRef(this.branch)}`, {
        method: 'PATCH',
        body: { sha: commit.sha, force: false },
      })
    } catch (error) {
      if (error.status === 409 || error.status === 422) {
        throw new HttpError(409, 'GITHUB_REF_CONFLICT', '目标分支在提交过程中被更新，本次提交整体未应用')
      }
      throw error
    }
    return {
      sha: commit.sha,
      parentSha: headSha,
      files: changes.map((change) => change.path),
      message,
      date: new Date().toISOString(),
    }
  }

  async getCommit(sha) {
    return this.request(`/repos/${this.owner}/${this.name}/commits/${sha}`)
  }

  async revertCommit(sha) {
    const target = await this.getCommit(sha)
    const parentSha = target?.parents?.[0]?.sha
    if (!parentSha) throw new HttpError(409, 'REVERT_ROOT', '初始提交无法回滚')
    const headSha = await this.getHead()
    if (headSha === sha) {
      // 目标就是 HEAD，直接恢复父提交中的文件。
    } else {
      const compare = await this.request(
        `/repos/${this.owner}/${this.name}/compare/${sha}...${encodeRef(this.branch)}`,
      )
      const laterFiles = new Set((compare?.files || []).map((file) => file.filename))
      const targetFiles = new Set((target.files || []).map((file) => file.filename))
      for (const file of target.files || []) {
        if (file.previous_filename) targetFiles.add(file.previous_filename)
      }
      const overlap = [...laterFiles].filter((file) => targetFiles.has(file))
      if (overlap.length) {
        throw new HttpError(
          409,
          'REVERT_CONFLICT',
          `该提交之后的提交也修改了 ${overlap.join('、')}，请手动解决冲突后再回滚`,
        )
      }
    }

    const changes = new Map()
    const restore = async (path) => {
      try {
        const file = await this.getFile(path, parentSha)
        changes.set(path, { path, content: file.content })
      } catch (error) {
        if (error.status === 404) changes.set(path, { path, delete: true })
        else throw error
      }
    }

    for (const file of target.files || []) {
      if (file.status === 'added') {
        changes.set(file.filename, { path: file.filename, delete: true })
      } else if (file.status === 'removed') {
        await restore(file.filename)
      } else if (file.status === 'renamed') {
        if (file.previous_filename) await restore(file.previous_filename)
        changes.set(file.filename, { path: file.filename, delete: true })
      } else if (file.status === 'modified' || file.status === 'changed') {
        await restore(file.filename)
      } else {
        await restore(file.filename)
      }
    }
    if (!changes.size) throw new HttpError(409, 'REVERT_EMPTY', '该 commit 没有可回滚的文件变更')
    return this.writeCommit({
      message: `Revert "${target.commit?.message?.split('\n')[0] || sha}"`,
      changes: [...changes.values()],
      expectedHead: headSha,
    })
  }
}
