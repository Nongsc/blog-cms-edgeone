import crypto from 'node:crypto'
import { createDemoSeed } from '../seed/demo.js'
import { asStringList } from '../services/schema.js'

const clone = (value) => (value === undefined ? undefined : structuredClone(value))

function nowIso() {
  return new Date().toISOString()
}

function webhookStatus(eventType) {
  const type = String(eventType || '')
  if (type.endsWith('deployment.created')) return 'building'
  if (type.endsWith('deployment.succeeded')) return 'succeeded'
  if (type.endsWith('deployment.failed')) return 'failed'
  return null
}

function webhookNote(payload) {
  const detail = payload?.deployment || payload?.data?.deployment || payload?.data || payload || {}
  return (
    detail.error_message ||
    detail.errorMessage ||
    detail.error?.message ||
    detail.message ||
    payload?.note ||
    null
  )
}

/**
 * 本地演示存储：仅在 DEMO_MODE=true 下使用。所有数据都在进程内存里。
 */
export class DemoStore {
  constructor() {
    this.mode = 'demo'
    const seed = createDemoSeed()
    this.settings = new Map()
    for (const [key, value] of Object.entries(seed.settings)) {
      this.settings.set(key, { ...clone(value), updated_at: nowIso() })
    }
    this.accounts = new Map()
    this.loginAttempts = []
    this.changeset = {
      id: 1,
      title: '当前改动',
      status: 'open',
      commit_sha: null,
      updated_at: nowIso(),
    }
    this.changesetItems = new Map()
    this.media = new Map(seed.mediaRows.map((row) => [row.id, clone(row)]))
    this.posts = new Map(seed.indexRows.map((row) => [row.repo_path, clone(row)]))
    this.pushLogs = seed.pushLogs.map((row) => clone(row))
    this.webhookEvents = new Map()
    this.auditLogs = []
    this.pushId = Math.max(0, ...this.pushLogs.map((row) => Number(row.id) || 0))
    this.projectionState = clone(seed.projectionState)
    this.contract = seed.contract
    this.seed = seed
  }

  // ---------- settings & accounts ----------
  async getSetting(key) {
    const row = this.settings.get(key)
    return row ? clone(row) : null
  }

  async putSetting(key, value, secret) {
    const row = { key, value: clone(value ?? {}), secret: clone(secret ?? null), updated_at: nowIso() }
    this.settings.set(key, row)
    return clone(row)
  }

  async countAccounts() {
    return this.accounts.size
  }

  async getAccountByUsername(username) {
    const lowered = String(username || '').toLowerCase()
    return clone([...this.accounts.values()].find((row) => row.username.toLowerCase() === lowered) || null)
  }

  async getAccountById(id) {
    return clone(this.accounts.get(id) || null)
  }

  async createAccount({ username, passwordHash }) {
    const row = {
      id: crypto.randomUUID(),
      username,
      password_hash: passwordHash,
      created_at: nowIso(),
      last_login_at: null,
    }
    this.accounts.set(row.id, row)
    return clone(row)
  }

  async updateAccount(id, patch) {
    const row = this.accounts.get(id)
    if (!row) return null
    for (const key of ['username', 'password_hash', 'last_login_at']) {
      if (patch[key] !== undefined) row[key] = patch[key]
    }
    return clone(row)
  }

  async touchLogin(id) {
    const row = this.accounts.get(id)
    if (row) row.last_login_at = nowIso()
  }

  async insertLoginAttempt({ ip, username, success }) {
    this.loginAttempts.push({ ip, username, success: Boolean(success), at: nowIso() })
    if (this.loginAttempts.length > 2000) this.loginAttempts.splice(0, this.loginAttempts.length - 1000)
  }

  async countRecentFailedLogins(ip, username, sinceIso) {
    const since = new Date(sinceIso).getTime()
    return this.loginAttempts.filter(
      (row) => row.ip === ip && row.username === username && !row.success && new Date(row.at).getTime() >= since,
    ).length
  }

  async clearLoginAttempts(ip, username) {
    this.loginAttempts = this.loginAttempts.filter((row) => !(row.ip === ip && row.username === username))
  }

  // ---------- changeset ----------
  async getChangeset() {
    return clone(this.changeset)
  }

  async listChangesetItems() {
    return [...this.changesetItems.values()]
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
      .map(clone)
  }

  async getChangesetItemByPath(path) {
    return clone([...this.changesetItems.values()].find((row) => row.repo_path === path) || null)
  }

  async saveChangesetItem(item) {
    let id = item.id
    if (!id) id = [...this.changesetItems.values()].find((row) => row.repo_path === item.repo_path)?.id
    if (!id) id = crypto.randomUUID()
    const row = {
      id,
      repo_path: item.repo_path,
      change_type: item.change_type,
      base_sha: item.base_sha ?? null,
      base_content: item.base_content ?? null,
      content: item.content ?? '',
      diff: item.diff ?? null,
      validation: item.validation ?? null,
      updated_at: nowIso(),
    }
    this.changesetItems.set(id, row)
    this.changeset.updated_at = row.updated_at
    return clone(row)
  }

  async deleteChangesetItem(id) {
    this.changesetItems.delete(id)
    this.changeset.updated_at = nowIso()
  }

  async clearChangeset(actor = 'owner') {
    const count = this.changesetItems.size
    this.changesetItems.clear()
    this.changeset.updated_at = nowIso()
    await this.addAudit(actor, 'changeset.discard', 'changeset:1', { count })
    return { cleared: count }
  }

  async commitChangeset({ sha, message, files, actor = 'owner' }) {
    this.changesetItems.clear()
    this.changeset.commit_sha = sha
    this.changeset.updated_at = nowIso()
    const row = {
      id: ++this.pushId,
      commit_sha: sha,
      message,
      files,
      pushed_at: nowIso(),
      deploy_status: 'queued',
      deployment_id: null,
      deploy_event_at: null,
      deploy_note: null,
      reverted: false,
    }
    this.pushLogs.unshift(row)
    await this.addAudit(actor, 'changeset.commit', sha, { message, fileCount: Array.isArray(files) ? files.length : 0 })
    return clone(row)
  }

  // ---------- push log / webhook ----------
  async addPushLog(row) {
    const record = {
      id: ++this.pushId,
      pushed_at: nowIso(),
      deploy_status: 'queued',
      deployment_id: null,
      deploy_event_at: null,
      deploy_note: null,
      reverted: false,
      ...clone(row),
    }
    this.pushLogs.unshift(record)
    return clone(record)
  }

  async listPushLogs(limit = 100) {
    return this.pushLogs
      .slice()
      .sort((a, b) => String(b.pushed_at).localeCompare(String(a.pushed_at)))
      .slice(0, limit)
      .map(clone)
  }

  async getPushLog(sha) {
    return clone(this.pushLogs.find((row) => row.commit_sha === sha) || null)
  }

  async getPushLogByDeploymentId(deploymentId) {
    if (!deploymentId) return null
    return clone(this.pushLogs.find((row) => row.deployment_id === deploymentId) || null)
  }

  async getPushLogByCommitPrefix(prefix) {
    if (!prefix) return null
    const matches = this.pushLogs.filter((row) => String(row.commit_sha || '').startsWith(prefix))
    return matches.length === 1 ? clone(matches[0]) : null
  }

  async applyWebhook({ eventId, eventType, sha, payload }) {
    if (this.webhookEvents.has(eventId)) {
      return { duplicate: true, eventId, applied: false }
    }
    const status = webhookStatus(eventType)
    const deployment = payload?.deployment || payload?.data?.deployment || payload?.data || payload || {}
    const deploymentId = deployment.id || deployment.deployment_id || payload?.deploymentId || payload?.deployment_id || null
    const note = webhookNote(payload)
    const event = {
      event_id: eventId,
      event_type: eventType,
      commit_sha: sha || null,
      received_at: nowIso(),
      payload,
      processed: true,
    }
    this.webhookEvents.set(eventId, event)

    if (!status || !sha) return { duplicate: false, eventId, applied: false, status: null }

    const row = this.pushLogs.find((item) => item.commit_sha === sha)
    if (!row) return { duplicate: false, eventId, applied: false, status: null, reason: 'commit_not_found' }
    const terminal = row.deploy_status === 'succeeded' || row.deploy_status === 'failed'
    if (terminal && status !== row.deploy_status) {
      return { duplicate: false, eventId, applied: false, status: row.deploy_status, reason: 'terminal_state' }
    }
    row.deploy_status = status
    row.deployment_id = deploymentId || row.deployment_id
    row.deploy_event_at = nowIso()
    row.deploy_note = note || row.deploy_note
    return { duplicate: false, eventId, applied: true, status, commitSha: sha }
  }

  async markReverted(sha) {
    const row = this.pushLogs.find((item) => item.commit_sha === sha)
    if (row) row.reverted = true
    return clone(row || null)
  }

  async getWebhookEvent(eventId) {
    return clone(this.webhookEvents.get(eventId) || null)
  }

  // ---------- media ----------
  async listMediaRaw() {
    return [...this.media.values()].filter((row) => row.status === 'active').map(clone)
  }

  async listMediaAll() {
    return [...this.media.values()].map(clone)
  }

  async getMedia(id) {
    return clone(this.media.get(id) || null)
  }

  async addMedia(row) {
    const record = {
      id: crypto.randomUUID(),
      ref_count: 0,
      status: 'active',
      uploaded_at: nowIso(),
      ...clone(row),
    }
    this.media.set(record.id, record)
    return clone(record)
  }

  async markMediaDeleted(id) {
    const row = this.media.get(id)
    if (!row) return null
    row.status = 'deleted'
    return clone(row)
  }

  async refreshMediaRefs() {
    const texts = [...this.posts.values()].map(
      (row) => `${row.body_md || ''}\n${JSON.stringify(row.frontmatter || {})}`,
    )
    let updated = 0
    for (const row of this.media.values()) {
      if (row.status !== 'active') continue
      const count = texts.reduce((total, text) => total + (row.public_url ? text.split(row.public_url).length - 1 : 0), 0)
      if (row.ref_count !== count) updated++
      row.ref_count = count
    }
    return { updated }
  }

  // ---------- projection ----------
  async searchPosts({ collection, status, tag, q, from, to, page, pageSize, sort }) {
    const query = String(q || '').trim().toLowerCase()
    const fromTime = from ? new Date(from).getTime() : null
    const toTime = to ? new Date(to).getTime() : null
    let rows = [...this.posts.values()]
    if (collection) rows = rows.filter((row) => row.collection === collection)
    if (status) rows = rows.filter((row) => row.status === status)
    if (tag) {
      rows = rows.filter((row) => {
        const frontmatter = row.frontmatter || {}
        const tags = asStringList(frontmatter.tags)
        const categories = [...asStringList(frontmatter.categories), ...asStringList(frontmatter.category)]
        return tags.includes(tag) || categories.includes(tag)
      })
    }
    if (query) {
      rows = rows.filter((row) =>
        String(row.title || '').toLowerCase().includes(query) ||
        String(row.body_md || '').toLowerCase().includes(query) ||
        String(row.slug || '').toLowerCase().includes(query),
      )
    }
    if (fromTime !== null) rows = rows.filter((row) => new Date(row.pub_date).getTime() >= fromTime)
    if (toTime !== null) rows = rows.filter((row) => new Date(row.pub_date).getTime() <= toTime)
    const order = sort || 'pub_date_desc'
    rows.sort((a, b) => {
      if (order === 'pub_date_asc') return String(a.pub_date).localeCompare(String(b.pub_date)) || String(a.repo_path).localeCompare(String(b.repo_path))
      if (order === 'title_asc') return String(a.title).localeCompare(String(b.title), 'zh-CN') || String(a.repo_path).localeCompare(String(b.repo_path))
      if (order === 'title_desc') return String(b.title).localeCompare(String(a.title), 'zh-CN') || String(a.repo_path).localeCompare(String(b.repo_path))
      return String(b.pub_date).localeCompare(String(a.pub_date)) || String(a.repo_path).localeCompare(String(b.repo_path))
    })
    const total = rows.length
    const pageNumber = Math.max(1, Number(page) || 1)
    const size = Math.min(100, Math.max(1, Number(pageSize) || 20))
    const start = (pageNumber - 1) * size
    return { total, items: rows.slice(start, start + size).map(clone) }
  }

  async getPostByPath(path) {
    return clone(this.posts.get(path) || null)
  }

  async listAllPosts() {
    return [...this.posts.values()].map(clone)
  }

  async upsertProjection(rows) {
    for (const row of rows) {
      const existing = this.posts.get(row.repo_path)
      this.posts.set(row.repo_path, {
        ...clone(row),
        id: existing?.id || row.id || crypto.randomUUID(),
      })
    }
  }

  async finishProjection(paths, headCommit) {
    const keep = new Set(paths || [])
    let removed = 0
    for (const path of [...this.posts.keys()]) {
      if (!keep.has(path)) {
        this.posts.delete(path)
        removed++
      }
    }
    if (headCommit) {
      this.projectionState.indexed_commit = headCommit
    }
    return { removed }
  }

  async getProjectionState() {
    return clone(this.projectionState)
  }

  async setProjectionState(state) {
    this.projectionState = { ...this.projectionState, ...clone(state) }
    return clone(this.projectionState)
  }

  // ---------- audit ----------
  async addAudit(actor, action, target, detail) {
    this.auditLogs.push({ id: this.auditLogs.length + 1, actor, action, target, detail, at: nowIso() })
    if (this.auditLogs.length > 5000) this.auditLogs.splice(0, 1000)
  }
}
