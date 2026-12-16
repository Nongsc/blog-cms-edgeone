import crypto from 'node:crypto'
import { createClient } from '@edgeone/makers-pg'
import { StoreError } from './errors.js'

function wrapError(error) {
  const code = error?.code || 'DATABASE_ERROR'
  const message = error?.message || '数据库请求失败'
  return new StoreError(code, message, error)
}

async function unwrap(query) {
  let result
  try {
    result = await query
  } catch (error) {
    throw wrapError(error)
  }
  if (result && result.error) throw wrapError(result.error)
  return result?.data
}

export class PgStore {
  constructor({ url, key }) {
    if (!url || !key) throw new StoreError('PG_NOT_CONFIGURED', '未配置 MY_PG_URL / MY_PG_SECRET_KEY')
    this.mode = 'pg'
    this.db = createClient(url, key)
  }

  // ---------- settings & accounts ----------
  async getSetting(key) {
    const data = await unwrap(
      this.db.from('system_config').select('key,value,secret_enc,secret_iv,secret_tag,updated_at').eq('key', key).maybeSingle(),
    )
    if (!data) return null
    return {
      key: data.key,
      value: data.value,
      secret: data.secret_enc
        ? { enc: data.secret_enc, iv: data.secret_iv, tag: data.secret_tag }
        : null,
      updated_at: data.updated_at,
    }
  }

  async putSetting(key, value, secret) {
    const row = {
      key,
      value: value ?? {},
      secret_enc: secret?.enc ?? null,
      secret_iv: secret?.iv ?? null,
      secret_tag: secret?.tag ?? null,
      updated_at: new Date().toISOString(),
    }
    return unwrap(this.db.from('system_config').upsert(row).select('key,value,secret_enc,secret_iv,secret_tag,updated_at').single())
  }

  async countAccounts() {
    const rows = await unwrap(this.db.from('account').select('id').limit(2))
    return Array.isArray(rows) ? rows.length : 0
  }

  async getAccountByUsername(username) {
    const normalized = String(username || '').trim().toLowerCase()
    return unwrap(this.db.from('account').select('*').eq('username', normalized).maybeSingle())
  }

  async getAccountById(id) {
    return unwrap(this.db.from('account').select('*').eq('id', id).maybeSingle())
  }

  async createAccount({ username, passwordHash }) {
    const id = crypto.randomUUID()
    return unwrap(
      this.db.from('account').insert({ id, username: String(username).trim().toLowerCase(), password_hash: passwordHash }).select('*').single(),
    )
  }

  async updateAccount(id, patch) {
    const allowed = ['username', 'password_hash', 'last_login_at']
    const body = {}
    for (const key of allowed) if (patch[key] !== undefined) body[key] = patch[key]
    return unwrap(this.db.from('account').update(body).eq('id', id).select('*').single())
  }

  async touchLogin(id) {
    await unwrap(this.db.from('account').update({ last_login_at: new Date().toISOString() }).eq('id', id))
  }

  async insertLoginAttempt({ ip, username, success }) {
    await unwrap(this.db.from('login_attempt').insert({ ip, username, success }))
  }

  async countRecentFailedLogins(ip, username, sinceIso) {
    const rows = await unwrap(
      this.db.from('login_attempt').select('id').eq('ip', ip).eq('username', username).eq('success', false).gte('at', sinceIso).limit(50),
    )
    return Array.isArray(rows) ? rows.length : 0
  }

  async clearLoginAttempts(ip, username) {
    await unwrap(this.db.from('login_attempt').delete().eq('ip', ip).eq('username', username))
  }

  // ---------- changeset ----------
  async getChangeset() {
    let row = await unwrap(this.db.from('changeset').select('*').eq('id', 1).maybeSingle())
    if (!row) {
      await unwrap(this.db.from('changeset').insert({ id: 1, title: '当前改动', status: 'open' }))
      row = await unwrap(this.db.from('changeset').select('*').eq('id', 1).maybeSingle())
    }
    return row
  }

  async listChangesetItems() {
    return unwrap(this.db.from('changeset_item').select('*').order('updated_at', { ascending: false }))
  }

  async getChangesetItemByPath(path) {
    return unwrap(this.db.from('changeset_item').select('*').eq('repo_path', path).maybeSingle())
  }

  async saveChangesetItem(item) {
    let id = item.id
    if (!id) {
      const existing = await this.getChangesetItemByPath(item.repo_path)
      id = existing?.id
    }
    const payload = {
      id: id || crypto.randomUUID(),
      repo_path: item.repo_path,
      change_type: item.change_type,
      base_sha: item.base_sha ?? null,
      base_content: item.base_content ?? null,
      content: item.content ?? '',
      diff: item.diff ?? null,
      validation: item.validation ?? null,
      updated_at: new Date().toISOString(),
    }
    if (id) {
      const { id: _id, ...updatePayload } = payload
      return unwrap(this.db.from('changeset_item').update(updatePayload).eq('id', id).select('*').single())
    }
    return unwrap(this.db.from('changeset_item').insert(payload).select('*').single())
  }

  async deleteChangesetItem(id) {
    await unwrap(this.db.from('changeset_item').delete().eq('id', id))
  }

  async clearChangeset(actor = 'owner') {
    const data = await unwrap(this.db.rpc('fn_discard_changeset', { p_actor: actor }))
    return Array.isArray(data) ? data[0] : data
  }

  async commitChangeset({ sha, message, files, actor = 'owner' }) {
    const data = await unwrap(
      this.db.rpc('fn_commit_changeset', {
        p_sha: sha,
        p_message: message,
        p_files: files,
        p_actor: actor,
      }),
    )
    return Array.isArray(data) ? data[0] : data
  }

  // ---------- push log / webhook ----------
  async addPushLog(row) {
    // push_log.id 是 bigint identity，由数据库生成。
    const payload = { ...row }
    delete payload.id
    return unwrap(this.db.from('push_log').insert(payload).select('*').single())
  }

  async listPushLogs(limit = 100) {
    return unwrap(this.db.from('push_log').select('*').order('pushed_at', { ascending: false }).limit(limit))
  }

  async getPushLog(sha) {
    return unwrap(this.db.from('push_log').select('*').eq('commit_sha', sha).maybeSingle())
  }

  async getPushLogByDeploymentId(deploymentId) {
    if (!deploymentId) return null
    return unwrap(this.db.from('push_log').select('*').eq('deployment_id', deploymentId).maybeSingle())
  }

  async getPushLogByCommitPrefix(prefix) {
    if (!prefix) return null
    const rows = await unwrap(this.db.from('push_log').select('*').like('commit_sha', `${prefix}%`).limit(2))
    return Array.isArray(rows) && rows.length === 1 ? rows[0] : null
  }

  async applyWebhook({ eventId, eventType, sha, payload }) {
    const data = await unwrap(
      this.db.rpc('fn_apply_webhook', {
        p_event_id: eventId,
        p_event_type: eventType,
        p_commit_sha: sha || null,
        p_payload: payload,
      }),
    )
    return Array.isArray(data) ? data[0] : data
  }

  async markReverted(sha) {
    return unwrap(this.db.from('push_log').update({ reverted: true }).eq('commit_sha', sha).select('*').single())
  }

  async getWebhookEvent(eventId) {
    return unwrap(this.db.from('webhook_event').select('*').eq('event_id', eventId).maybeSingle())
  }

  // ---------- media ----------
  async listMediaRaw() {
    return unwrap(this.db.from('media').select('*').eq('status', 'active').order('uploaded_at', { ascending: false }).limit(2000))
  }

  async listMediaAll() {
    return unwrap(this.db.from('media').select('*').order('uploaded_at', { ascending: false }).limit(2000))
  }

  async getMedia(id) {
    return unwrap(this.db.from('media').select('*').eq('id', id).maybeSingle())
  }

  async addMedia(row) {
    const payload = {
      id: crypto.randomUUID(),
      ref_count: 0,
      status: 'active',
      ...row,
    }
    return unwrap(this.db.from('media').insert(payload).select('*').single())
  }

  async markMediaDeleted(id) {
    return unwrap(this.db.from('media').update({ status: 'deleted' }).eq('id', id).select('*').single())
  }

  async refreshMediaRefs() {
    return unwrap(this.db.rpc('fn_refresh_media_refs', {}))
  }

  // ---------- projection ----------
  async searchPosts({ collection, status, tag, q, from, to, page, pageSize, sort }) {
    const result = await unwrap(
      this.db.rpc('fn_search_posts', {
        p_collection: collection || null,
        p_status: status || null,
        p_tag: tag || null,
        p_q: q || null,
        p_from: from || null,
        p_to: to || null,
        p_page: page || 1,
        p_page_size: pageSize || 20,
        p_sort: sort || 'pub_date_desc',
      }),
    )
    const first = Array.isArray(result) ? result[0]?.fn_search_posts ?? result[0] : result
    const parsed = typeof first === 'string' ? JSON.parse(first) : first
    return { total: Number(parsed?.total || 0), items: Array.isArray(parsed?.items) ? parsed.items : [] }
  }

  async getPostByPath(path) {
    return unwrap(this.db.from('post_index').select('*').eq('repo_path', path).maybeSingle())
  }

  async listAllPosts() {
    const all = []
    const pageSize = 1000
    for (let start = 0; start < 10000; start += pageSize) {
      const rows = await unwrap(
        this.db.from('post_index').select('*').order('pub_date', { ascending: false }).range(start, start + pageSize - 1),
      )
      if (!Array.isArray(rows) || !rows.length) break
      all.push(...rows)
      if (rows.length < pageSize) break
    }
    return all
  }

  async upsertProjection(rows) {
    if (!rows?.length) return
    const mapped = rows.map((row) => ({
      collection: row.collection,
      repo_path: row.repo_path,
      slug: row.slug,
      title: row.title,
      status: row.status,
      pub_date: row.pub_date,
      upd_date: row.upd_date,
      body_md: row.body_md,
      frontmatter: row.frontmatter,
      search: null,
      content_sha: row.content_sha,
      source_commit: row.source_commit,
      indexed_at: row.indexed_at || new Date().toISOString(),
    }))
    return unwrap(this.db.rpc('fn_upsert_projection_batch', { p_rows: mapped }))
  }

  async finishProjection(paths, headCommit) {
    return unwrap(this.db.rpc('fn_prune_projection', { p_paths: paths, p_head: headCommit }))
  }

  async getProjectionState() {
    return unwrap(this.db.from('projection_state').select('*').order('last_run_at', { ascending: false }).limit(1).maybeSingle())
  }

  async setProjectionState(state) {
    const payload = {
      repo: state.repo,
      branch: state.branch,
      head_commit: state.head_commit,
      indexed_commit: state.indexed_commit,
      lag_seconds: state.lag_seconds ?? 0,
      status: state.status || 'ready',
      last_run_at: state.last_run_at || new Date().toISOString(),
      last_error: state.last_error ?? null,
    }
    return unwrap(this.db.from('projection_state').upsert(payload).select('*').single())
  }

  // ---------- audit ----------
  async addAudit(actor, action, target, detail) {
    try {
      await unwrap(this.db.from('audit_log').insert({ actor: actor || 'owner', action, target, detail: detail ?? null }))
    } catch (error) {
      console.error('[audit] failed:', error.message)
    }
  }
}
