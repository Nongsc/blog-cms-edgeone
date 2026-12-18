import crypto from 'node:crypto'
import { HttpError } from '../http.js'
import {
  applyFrontmatterUpdates,
  buildPostSource,
  countWords,
  findLikelySecrets,
  parseYamlToValue,
  readPost,
  replaceBody,
  tsSyntaxDiagnostics,
  updateYamlSource,
  yamlDiagnostics,
} from './file-engine.js'
import {
  asStringList,
  contractToPublic,
  contractToYaml,
  coverToUrl,
  dateToIso,
  defaultContract,
  inferStatus,
  isKnownField,
  normalizeFrontmatterCover,
  parseContract,
  validateFrontmatter,
} from './schema.js'
import { getRepoForRequest } from './context.js'

export const CONFIG_PATHS = ['valaxy.config.ts', 'site.config.ts']
export const CONTRACT_PATH = 'schema/frontmatter.yaml'
export const TAXONOMY_PATH = 'schema/taxonomy.yaml'

function cleanSegment(segment) {
  return Boolean(segment) && segment !== '.' && segment !== '..' && !segment.startsWith('.')
}

export function normalizeRepoPath(path) {
  const value = String(path ?? '').trim().replace(/\\/g, '/')
  if (!value || value.startsWith('/') || value.includes('\0')) {
    throw new HttpError(422, 'PATH_INVALID', '文件路径不合法')
  }
  const segments = value.split('/')
  if (segments.some((segment) => !cleanSegment(segment)) || value.includes('//')) {
    throw new HttpError(422, 'PATH_INVALID', '文件路径包含非法片段')
  }
  return segments.join('/')
}

export function assertAllowedPath(path) {
  const normalized = normalizeRepoPath(path)
  const config = CONFIG_PATHS.includes(normalized)
  const page = normalized.startsWith('pages/') && normalized.endsWith('.md') && normalized.length > 'pages/'.length + 2
  const schema = /^schema\/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.ya?ml$/.test(normalized)
  if (!config && !page && !schema) {
    throw new HttpError(403, 'PATH_FORBIDDEN', '该路径不在可编辑白名单内（pages/*.md、schema/*.yaml、valaxy.config.ts、site.config.ts）')
  }
  return normalized
}

export function isConfigPath(path) {
  return CONFIG_PATHS.includes(path)
}

export function collectionForPath(path) {
  return String(path || '').startsWith('pages/posts/') ? 'posts' : 'pages'
}

export function slugifyTitle(title) {
  return String(title || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
}

function nowDateString() {
  const now = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
}

function currentHead(req) {
  return getRepoForRequest(req).then((repo) => repo.getHead())
}

async function tryDraft(req, path) {
  const store = req.ctx?.store
  if (!store) return null
  try {
    return await store.getChangesetItemByPath(path)
  } catch {
    return null
  }
}

/**
 * 读取“当前生效”的文件内容：优先草稿集，再读仓库。返回来源信息。
 */
export async function getEffectiveFile(req, path) {
  const normalized = assertAllowedPath(path)
  const cacheKey = `file:${normalized}`
  if (req._fileCache?.has(cacheKey)) return req._fileCache.get(cacheKey)
  const repo = await getRepoForRequest(req)
  const draft = await tryDraft(req, normalized)
  let result
  if (draft) {
    result = {
      path: normalized,
      content: draft.content,
      baseContent: draft.base_content,
      baseSha: draft.base_sha,
      changeType: draft.change_type,
      hasDraft: true,
      source: 'changeset',
      item: draft,
    }
  } else {
    try {
      const file = await repo.getFile(normalized)
      result = {
        path: normalized,
        content: file.content,
        baseContent: file.content,
        baseSha: file.sha,
        changeType: null,
        hasDraft: false,
        source: 'repo',
        item: null,
      }
    } catch (error) {
      if (error.status === 404) result = null
      else throw error
    }
  }
  if (!req._fileCache) req._fileCache = new Map()
  req._fileCache.set(cacheKey, result)
  return result
}

function invalidateFileCache(req) {
  if (req._fileCache) req._fileCache.clear()
}

export async function loadContract(req) {
  if (req._contract) return req._contract
  let contract
  let source = ''
  let found = false
  let file = null
  try {
    file = await getEffectiveFile(req, CONTRACT_PATH)
  } catch (error) {
    if (error.status !== 404 && error.status !== 412) throw error
  }
  if (file?.content) {
    source = file.content
    found = true
    try {
      contract = parseContract(source)
    } catch (error) {
      throw new HttpError(422, 'SCHEMA_INVALID', `schema/frontmatter.yaml 无效：${error.message}`, error.details)
    }
  } else {
    source = contractToYaml(defaultContract())
    contract = defaultContract()
    found = false
  }
  req._contract = { contract, source, found, file }
  return req._contract
}

export async function loadTaxonomy(req) {
  if (req._taxonomy) return req._taxonomy
  let file = null
  try {
    file = await getEffectiveFile(req, TAXONOMY_PATH)
  } catch (error) {
    if (error.status !== 404 && error.status !== 412) throw error
  }
  let tags = []
  let categories = []
  let found = false
  if (file?.content) {
    found = true
    let parsed
    try {
      parsed = parseYamlToValue(file.content, 'taxonomy.yaml') || {}
    } catch (error) {
      throw new HttpError(422, 'TAXONOMY_INVALID', `schema/taxonomy.yaml 无效：${error.message}`)
    }
    tags = Array.isArray(parsed.tags) ? parsed.tags.map(String).map((item) => item.trim()).filter(Boolean) : []
    categories = Array.isArray(parsed.categories) ? parsed.categories.map(String).map((item) => item.trim()).filter(Boolean) : []
  }
  const result = { tags: [...new Set(tags)], categories: [...new Set(categories)], found, file }
  req._taxonomy = result
  return result
}

function safeParseFrontmatter(content) {
  try {
    return { parsed: readPost(content), error: null }
  } catch (error) {
    return { parsed: null, error }
  }
}

export function buildIndexRow({ path, content, sha, sourceCommit }) {
  const parsed = readPost(content)
  const data = parsed.data || {}
  const slug = String(data.slug || path.split('/').pop().replace(/\.md$/i, ''))
  return {
    collection: collectionForPath(path),
    repo_path: path,
    slug,
    title: String(data.title || slug),
    status: inferStatus(data),
    pub_date: dateToIso(data.date) || new Date().toISOString(),
    upd_date: null,
    body_md: parsed.body,
    // 投影里也统一存 cover 字符串，避免旧对象在列表/媒体引用等读取路径中继续扩散。
    frontmatter: normalizeFrontmatterCover(data),
    content_sha: sha,
    source_commit: sourceCommit || '',
    indexed_at: new Date().toISOString(),
  }
}

export function toPostListItem(row, extra = {}) {
  const fm = row.frontmatter && typeof row.frontmatter === 'object' ? row.frontmatter : {}
  return {
    id: row.id,
    path: row.repo_path,
    collection: row.collection,
    slug: row.slug,
    title: row.title,
    status: row.status,
    date: fm.date ?? row.pub_date,
    pubDate: row.pub_date,
    updatedAt: row.upd_date,
    tags: asStringList(fm.tags),
    categories: [...asStringList(fm.categories), ...asStringList(fm.category)],
    description: typeof fm.description === 'string' ? fm.description : '',
    // Valaxy 1.0 的 cover 是单个图片 URL 字符串（旧对象写法也取 src 归一化）。
    cover: coverToUrl(fm.cover) || null,
    wordCount: countWords(row.body_md),
    pending: Boolean(extra.pending),
    changeType: extra.changeType || null,
    sourceCommit: row.source_commit,
  }
}

const POST_SORTS = ['pub_date_desc', 'pub_date_asc', 'title_asc', 'title_desc']

function normalizeSort(value) {
  return POST_SORTS.includes(String(value || '')) ? String(value) : 'pub_date_desc'
}

function dateBoundary(value, endOfDay = false) {
  const text = String(value || '').trim()
  if (!text) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return `${text}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`
  return text
}

function compareRows(a, b, sort) {
  if (sort === 'pub_date_asc') return String(a.pub_date).localeCompare(String(b.pub_date)) || String(a.repo_path).localeCompare(String(b.repo_path))
  if (sort === 'title_asc') return String(a.title).localeCompare(String(b.title), 'zh-CN') || String(a.repo_path).localeCompare(String(b.repo_path))
  if (sort === 'title_desc') return String(b.title).localeCompare(String(a.title), 'zh-CN') || String(a.repo_path).localeCompare(String(b.repo_path))
  return String(b.pub_date).localeCompare(String(a.pub_date)) || String(a.repo_path).localeCompare(String(b.repo_path))
}

function compareListItems(a, b, sort) {
  if (sort === 'pub_date_asc') return String(a.pubDate).localeCompare(String(b.pubDate)) || String(a.path).localeCompare(String(b.path))
  if (sort === 'title_asc') return String(a.title).localeCompare(String(b.title), 'zh-CN') || String(a.path).localeCompare(String(b.path))
  if (sort === 'title_desc') return String(b.title).localeCompare(String(a.title), 'zh-CN') || String(a.path).localeCompare(String(b.path))
  return String(b.pubDate).localeCompare(String(a.pubDate)) || String(a.path).localeCompare(String(b.path))
}

function frontmatterMatchesFilters(fm, { q, status, tag, from, to }, body = '', slug = '') {
  const term = String(q || '').trim().toLowerCase()
  if (term) {
    const haystack = [fm.title, fm.description, slug, body].map((value) => String(value || '').toLowerCase()).join('\n')
    if (!haystack.includes(term)) return false
  }
  if (status && inferStatus(fm) !== status) return false
  if (tag) {
    const tags = asStringList(fm.tags)
    const categories = [...asStringList(fm.categories), ...asStringList(fm.category)]
    if (!tags.includes(tag) && !categories.includes(tag)) return false
  }
  const time = dateToIso(fm.date)
  if (from && (!time || new Date(time).getTime() < new Date(from).getTime())) return false
  if (to && (!time || new Date(time).getTime() > new Date(to).getTime())) return false
  return true
}

async function fallbackListFromRepo(req, params) {
  const repo = await getRepoForRequest(req)
  const tree = await repo.getTree()
  const head = await repo.getHead()
  const candidates = tree.filter((entry) => entry.path.startsWith('pages/') && entry.path.endsWith('.md'))
  const rows = []
  let cursor = 0
  async function worker() {
    while (cursor < candidates.length) {
      const entry = candidates[cursor++]
      try {
        const file = await repo.getFile(entry.path)
        rows.push(buildIndexRow({ path: entry.path, content: file.content, sha: file.sha, sourceCommit: head }))
      } catch (error) {
        console.error(`[posts.fallback] skip ${entry.path}: ${error.message}`)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, Math.max(1, candidates.length)) }, () => worker()))
  const filtered = rows
    .filter((row) => !params.collection || row.collection === params.collection)
    .filter((row) => frontmatterMatchesFilters(row.frontmatter, params, row.body_md, row.slug))
    .sort((a, b) => compareRows(a, b, params.sort))
  const page = Math.max(1, Number(params.page) || 1)
  const pageSize = Math.min(100, Math.max(1, Number(params.pageSize) || 20))
  return {
    total: filtered.length,
    rawItems: filtered.slice((page - 1) * pageSize, page * pageSize),
    page,
    pageSize,
    source: 'repo',
  }
}

export async function listPosts(req) {
  const params = {
    collection: String(req.query.collection || ''),
    status: String(req.query.status || ''),
    tag: String(req.query.tag || ''),
    q: String(req.query.q || ''),
    from: dateBoundary(req.query.from, false),
    to: dateBoundary(req.query.to, true),
    sort: normalizeSort(req.query.sort),
    page: Math.max(1, Number(req.query.page) || 1),
    pageSize: Math.min(100, Math.max(1, Number(req.query.pageSize) || 20)),
  }
  const store = req.ctx?.store
  let result
  let source = 'projection'
  let note = null
  if (!store) {
    result = null
  } else {
    try {
      const data = await store.searchPosts(params)
      result = {
        total: data.total,
        rawItems: data.items,
        page: params.page,
        pageSize: params.pageSize,
        source: 'projection',
      }
    } catch (error) {
      console.error(`[posts.list] projection failed, falling back to repo: ${error.message}`)
      result = null
    }
  }
  if (!result) {
    source = 'repo'
    result = await fallbackListFromRepo(req, params)
    note = 'PostgreSQL 投影不可用，已回落到 GitHub 仓库读取'
  }
  const rows = result.rawItems
  const drafts = store ? await store.listChangesetItems().catch(() => []) : []
  const draftByPath = new Map(drafts.map((item) => [item.repo_path, item]))
  const pagePaths = new Set(rows.map((row) => row.repo_path))
  let total = result.total
  const items = rows.map((row) =>
    toPostListItem(row, {
      pending: draftByPath.has(row.repo_path),
      changeType: draftByPath.get(row.repo_path)?.change_type,
    }),
  )

  // 把尚未提交的新建文章叠加到第一页；这让“新建后立刻回列表”有反馈。
  if (params.page === 1) {
    for (const item of drafts) {
      if (item.change_type !== 'create' || pagePaths.has(item.repo_path)) continue
      try {
        const parsed = readPost(item.content)
        if (!frontmatterMatchesFilters(parsed.data, params, parsed.body, item.repo_path)) continue
        const row = buildIndexRow({ path: item.repo_path, content: item.content, sha: null, sourceCommit: null })
        const listItem = toPostListItem(row, { pending: true, changeType: 'create' })
        listItem.wordCount = countWords(parsed.body)
        items.push(listItem)
        total += 1
      } catch {
        // 草稿内容解析失败时不影响列表，由编辑页给出错误。
      }
    }
    items.sort((a, b) => compareListItems(a, b, params.sort))
  }
  return {
    items,
    total,
    page: result.page,
    pageSize: result.pageSize,
    source,
    note,
  }
}

export function postEditorPayload(effective, contract, extra = {}) {
  const { parsed, error } = safeParseFrontmatter(effective.content)
  if (error) {
    throw new HttpError(422, 'POST_PARSE_ERROR', `文章解析失败：${error.message}`)
  }
  const known = new Set(Object.keys(contract.fields))
  // 旧版 CMS 写入的对象 cover 在编辑时即归一化为单个 URL 字符串，
  // 这样之后任意一次保存都会把 legacy 对象写回为 Valaxy 1.0 要求的字符串。
  const frontmatter = normalizeFrontmatterCover(parsed.data)
  const unknownFields = Object.keys(frontmatter || {}).filter((key) => !known.has(key))
  const validation = validateFrontmatter(frontmatter, contract)
  return {
    path: effective.path,
    content: effective.content,
    frontmatter,
    body: parsed.body,
    baseSha: effective.baseSha,
    baseContent: effective.baseContent,
    changeType: effective.changeType || extra.changeType || null,
    hasDraft: Boolean(effective.hasDraft),
    source: effective.source,
    itemId: effective.item?.id || null,
    validation,
    unknownFields,
    ...extra,
  }
}

export async function getPostForEdit(req, path) {
  const normalized = assertAllowedPath(path)
  if (!normalized.endsWith('.md')) throw new HttpError(422, 'NOT_A_POST', '该路径不是 Markdown 文章')
  const effective = await getEffectiveFile(req, normalized)
  if (!effective) throw new HttpError(404, 'POST_NOT_FOUND', `文章不存在：${normalized}`)
  const { contract } = await loadContract(req)
  return postEditorPayload(effective, contract)
}

export async function getConfigForEdit(req, key) {
  const path = assertAllowedPath(key)
  if (!isConfigPath(path)) throw new HttpError(422, 'NOT_A_CONFIG', '仅支持 valaxy.config.ts / site.config.ts')
  const effective = await getEffectiveFile(req, path)
  if (!effective) throw new HttpError(404, 'CONFIG_NOT_FOUND', `配置不存在：${path}`)
  const diagnostics = mergeConfigDiagnostics(tsSyntaxDiagnostics(effective.content, path), effective.item?.validation)
  return {
    path,
    content: effective.content,
    baseContent: effective.baseContent,
    baseSha: effective.baseSha,
    hasDraft: Boolean(effective.hasDraft),
    changeType: effective.changeType,
    source: effective.source,
    itemId: effective.item?.id || null,
    diagnostics,
    valid: diagnostics.every((item) => item.severity !== 8),
    message: '语法检查通过不等于 Valaxy 构建成功，最终以部署结果为准',
  }
}

export async function createPost(req, input) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const { contract } = await loadContract(req)
  const incoming = input?.frontmatter && typeof input.frontmatter === 'object' ? input.frontmatter : {}
  const title = String(incoming.title ?? input?.title ?? '').trim()
  if (!title) throw new HttpError(422, 'TITLE_REQUIRED', '标题为必填项')
  let slug = String(incoming.slug ?? input?.slug ?? '').trim()
  if (!slug) slug = slugifyTitle(title) || `post-${Date.now()}`
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new HttpError(422, 'SLUG_INVALID', 'slug 仅允许小写字母、数字和连字符')
  }
  let path = input?.path ? assertAllowedPath(input.path) : `pages/posts/${slug}.md`
  if (!path.endsWith('.md')) throw new HttpError(422, 'PATH_INVALID', '文章路径必须以 .md 结尾')
  const repo = await getRepoForRequest(req)
  const existingDraft = await tryDraft(req, path)
  if (existingDraft) throw new HttpError(409, 'PATH_EXISTS_IN_CHANGESET', '该路径已在草稿集中，请打开对应文章编辑')
  try {
    await repo.getFile(path)
    throw new HttpError(409, 'PATH_EXISTS', '仓库中已存在同名文件，请更换 slug')
  } catch (error) {
    if (error.status !== 404) throw error
  }

  const frontmatter = {}
  for (const [name, field] of Object.entries(contract.fields)) {
    if (incoming[name] !== undefined) frontmatter[name] = incoming[name]
  }
  frontmatter.title = title
  frontmatter.slug = slug
  if (!frontmatter.date) frontmatter.date = nowDateString()
  if (!frontmatter.status) frontmatter.status = 'draft'
  // cover 只能是单个图片 URL 字符串：接受旧对象写法时取 src 归一化。
  if (frontmatter.cover !== undefined) {
    const cover = coverToUrl(frontmatter.cover)
    if (cover) frontmatter.cover = cover
    else delete frontmatter.cover
  }
  const validation = validateFrontmatter(frontmatter, contract)
  if (validation.errors.length) {
    throw new HttpError(422, 'FRONTMATTER_INVALID', 'frontmatter 校验未通过', { errors: validation.errors, warnings: validation.warnings })
  }
  const body = typeof input?.body === 'string' ? input.body : `\n# ${title}\n\n`
  const content = buildPostSource(frontmatter, body)
  const item = await store.saveChangesetItem({
    repo_path: path,
    change_type: 'create',
    base_sha: null,
    base_content: null,
    content,
    validation: { warnings: validation.warnings, errors: [] },
  })
  invalidateFileCache(req)
  await store.addAudit(req.account?.username || 'owner', 'post.create', path, { title })
  return { item, path, frontmatter, body, content, validation }
}

function normalizeFrontmatterUpdates(input, contract) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {}
  const updates = {}
  for (const [key, field] of Object.entries(contract.fields)) {
    if (!Object.prototype.hasOwnProperty.call(input, key)) continue
    let value = input[key]
    if (value === undefined) continue
    if (value === null) {
      updates[key] = null
      continue
    }
    // cover 固定为单个图片 URL 字符串（旧版 { src, width, height, alt } 对象自动取 src）。
    if (key === 'cover') {
      const cover = coverToUrl(value)
      updates[key] = cover || null
      continue
    }
    if (field.type === 'string[]') {
      // 保留 Valaxy 的标量写法（categories: Valaxy 笔记）。只有用户在 UI 的
      // TagInput 里实际修改后才会提交数组；不要因为标题改动就重写分类类型。
      if (typeof value === 'string') {
        updates[key] = value.trim() ? value : field.required ? [] : null
        continue
      }
      if (!Array.isArray(value)) {
        updates[key] = value
        continue
      }
      value = [...new Set(value.map((item) => String(item).trim()).filter(Boolean))]
      updates[key] = value.length ? value : field.required ? [] : null
    } else if (field.type === 'string' || field.type === 'text') {
      if (typeof value === 'string' && !field.required && value.trim() === '') {
        updates[key] = null
      } else {
        updates[key] = typeof value === 'string' ? value : value
      }
    } else if (field.type === 'object') {
      if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) value = null
      updates[key] = value
    } else {
      updates[key] = value
    }
  }
  return updates
}

function assertContentSize(content) {
  if (Buffer.byteLength(content) > 4 * 1024 * 1024) {
    throw new HttpError(413, 'CONTENT_TOO_LARGE', '文件超过 4MB，请拆分或改用更小的文章')
  }
}

async function saveDraftContent(req, { path, content, baseContent, baseSha, changeType, validation, bodyDiff = null }) {
  const store = req.ctx.store
  if (content === baseContent) {
    const draft = await tryDraft(req, path)
    if (draft) await store.deleteChangesetItem(draft.id)
    invalidateFileCache(req)
    return null
  }
  const item = await store.saveChangesetItem({
    repo_path: path,
    change_type: changeType,
    base_sha: baseSha,
    base_content: baseContent,
    content,
    validation,
  })
  invalidateFileCache(req)
  req._contract = null
  req._taxonomy = null
  return item
}

export async function updatePost(req, input) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const path = assertAllowedPath(input?.path)
  if (!path.endsWith('.md')) throw new HttpError(422, 'NOT_A_POST', '该路径不是 Markdown 文章')
  const effective = await getEffectiveFile(req, path)
  if (!effective) throw new HttpError(404, 'POST_NOT_FOUND', `文章不存在：${path}`)
  const { contract } = await loadContract(req)
  const working = effective.content
  const updates = normalizeFrontmatterUpdates(input?.frontmatter, contract)
  let next = working
  try {
    // 兼容旧数据：如果当前草稿/仓库里还是对象 cover，就算这次没改 cover 也顺手归一化成 src 字符串，
    // 保证下一次保存不会再延续会导致 Valaxy 构建失败的 cover 对象格式。
    const currentParsed = safeParseFrontmatter(next)
    if (currentParsed.parsed && currentParsed.parsed.data) {
      const normalized = normalizeFrontmatterCover(currentParsed.parsed.data)
      if (normalized !== currentParsed.parsed.data) next = applyFrontmatterUpdates(next, { cover: normalized.cover })
    }
    if (Object.keys(updates).length) {
      next = applyFrontmatterUpdates(next, updates)
    }
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(422, 'FRONTMATTER_PARSE_ERROR', `frontmatter 无法解析：${error.message}`)
  }
  if (typeof input?.body === 'string') next = replaceBody(next, input.body)
  assertContentSize(next)
  const parsed = safeParseFrontmatter(next)
  if (parsed.error) {
    throw new HttpError(422, 'POST_PARSE_ERROR', `保存后文章无法解析：${parsed.error.message}`)
  }
  const validation = validateFrontmatter(parsed.parsed.data, contract)
  if (validation.errors.length) {
    throw new HttpError(422, 'FRONTMATTER_INVALID', 'frontmatter 校验未通过', {
      errors: validation.errors,
      warnings: validation.warnings,
    })
  }
  const changeType = effective.baseSha ? 'update' : 'create'
  const item = await saveDraftContent(req, {
    path,
    content: next,
    baseContent: effective.baseContent,
    baseSha: effective.baseSha,
    changeType,
    validation: { errors: [], warnings: validation.warnings },
  })
  await store.addAudit(req.account?.username || 'owner', 'post.save_draft', path, { changeType })
  return {
    item,
    path,
    content: next,
    frontmatter: parsed.parsed.data,
    body: parsed.parsed.body,
    baseSha: effective.baseSha,
    hasDraft: Boolean(item),
    changeType: item ? changeType : null,
    validation,
    unknownFields: Object.keys(parsed.parsed.data || {}).filter((key) => !isKnownField(contract, key)),
  }
}

export async function deletePost(req, path) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const normalized = assertAllowedPath(path)
  if (!normalized.endsWith('.md')) throw new HttpError(422, 'NOT_A_POST', '该路径不是 Markdown 文章')
  const draft = await tryDraft(req, normalized)
  const repo = await getRepoForRequest(req)
  let remote = null
  try {
    remote = await repo.getFile(normalized)
  } catch (error) {
    if (error.status !== 404) throw error
  }
  if (draft?.change_type === 'create' && !remote) {
    await store.deleteChangesetItem(draft.id)
    invalidateFileCache(req)
    await store.addAudit(req.account?.username || 'owner', 'post.delete_draft', normalized, {})
    return { removed: true, path: normalized, staged: false }
  }
  if (!remote) {
    if (draft) {
      await store.deleteChangesetItem(draft.id)
      invalidateFileCache(req)
      return { removed: true, path: normalized, staged: false }
    }
    throw new HttpError(404, 'POST_NOT_FOUND', `文章不存在：${normalized}`)
  }
  const item = await store.saveChangesetItem({
    repo_path: normalized,
    change_type: 'delete',
    base_sha: remote.sha,
    base_content: remote.content,
    content: '',
    validation: { errors: [], warnings: [] },
  })
  invalidateFileCache(req)
  await store.addAudit(req.account?.username || 'owner', 'post.delete_staged', normalized, {})
  return { removed: false, path: normalized, staged: true, item }
}

function mergeConfigDiagnostics(syntaxDiagnostics, storedValidation) {
  const output = []
  const seen = new Set()
  const add = (line, column, message, code, severity) => {
    const key = `${line}:${column}:${message}`
    if (seen.has(key)) return
    seen.add(key)
    output.push({ line, column, message, code, severity })
  }
  for (const item of syntaxDiagnostics || []) add(item.line, item.column, item.message, item.code, 8)
  for (const item of storedValidation?.errors || []) {
    if (item?.message) add(item.line || 1, item.column || 1, item.message, item.code || 'L-11', 8)
  }
  for (const item of storedValidation?.warnings || []) {
    if (item?.message) add(item.line || 1, item.column || 1, item.message, item.code || 'TS', 4)
  }
  return output
}

function normalizeClientDiagnostics(input) {
  const list = Array.isArray(input) ? input.slice(0, 200) : []
  const errors = []
  const warnings = []
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue
    const message = String(raw.message || '').trim().slice(0, 500)
    if (!message) continue
    const line = Math.min(1000000, Math.max(1, Number(raw.line) || 1))
    const column = Math.min(1000000, Math.max(1, Number(raw.column) || 1))
    const code = String(raw.code || 'TS').slice(0, 40)
    const item = { code, line, column, message, source: 'monaco' }
    if (raw.severity === 'warning' || raw.severity === 4 || raw.category === 0) warnings.push(item)
    else errors.push(item)
  }
  return { errors, warnings }
}

export async function saveConfig(req, key, content, clientDiagnosticsInput) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const path = assertAllowedPath(key)
  if (!isConfigPath(path)) throw new HttpError(422, 'NOT_A_CONFIG', '仅支持 valaxy.config.ts / site.config.ts')
  if (typeof content !== 'string') throw new HttpError(422, 'CONTENT_REQUIRED', 'content 必须是字符串')
  assertContentSize(content)
  const effective = await getEffectiveFile(req, path)
  if (!effective) throw new HttpError(404, 'CONFIG_NOT_FOUND', `配置不存在：${path}`)
  const suspicious = findLikelySecrets(content)
  if (suspicious.length) {
    throw new HttpError(422, 'SECRET_IN_REPO_CONFIG', `配置中疑似包含凭证（${suspicious.join('、')}）。凭证只能存后台数据库，不能进入内容仓库。`)
  }

  // 服务端这道只做语法解析；类型级诊断由浏览器 Monaco 对同一份内容运行，
  // 并随草稿一并持久化（请求体 diagnostics），供 L-11 提交门禁使用。
  const syntaxDiagnostics = tsSyntaxDiagnostics(content, path)
  const clientDiagnostics = normalizeClientDiagnostics(clientDiagnosticsInput)
  const errors = []
  const warnings = [...clientDiagnostics.warnings]
  const seen = new Set()
  for (const item of syntaxDiagnostics) {
    const entry = { code: 'L-11', line: item.line, column: item.column, message: item.message, source: 'server-syntax' }
    const keyValue = `${entry.line}:${entry.column}:${entry.message}`
    if (seen.has(keyValue)) continue
    seen.add(keyValue)
    errors.push(entry)
  }
  for (const item of clientDiagnostics.errors) {
    const entry = { code: 'L-11', line: item.line, column: item.column, message: item.message, source: 'monaco' }
    const keyValue = `${entry.line}:${entry.column}:${entry.message}`
    if (seen.has(keyValue)) continue
    seen.add(keyValue)
    errors.push(entry)
  }
  const validation = { errors, warnings }
  const diagnostics = [
    ...errors.map((item) => ({ line: item.line, column: item.column, message: item.message, code: item.code, severity: 8 })),
    ...warnings.map((item) => ({ line: item.line, column: item.column, message: item.message, code: item.code, severity: 4 })),
  ]
  const item = await saveDraftContent(req, {
    path,
    content,
    baseContent: effective.baseContent,
    baseSha: effective.baseSha,
    changeType: effective.baseSha ? 'update' : 'create',
    validation,
  })
  await store.addAudit(req.account?.username || 'owner', 'config.save_draft', path, { errors: errors.length })
  return {
    item,
    path,
    content,
    diagnostics,
    valid: errors.length === 0,
    hasDraft: Boolean(item),
    validation,
    message: '语法检查通过不等于 Valaxy 构建成功，最终以部署结果为准',
  }
}

export async function configDiagnostics(req, key) {
  const path = assertAllowedPath(key)
  if (!isConfigPath(path)) throw new HttpError(422, 'NOT_A_CONFIG', '仅支持 valaxy.config.ts / site.config.ts')
  const effective = await getEffectiveFile(req, path)
  if (!effective) throw new HttpError(404, 'CONFIG_NOT_FOUND', `配置不存在：${path}`)
  const diagnostics = mergeConfigDiagnostics(tsSyntaxDiagnostics(effective.content, path), effective.item?.validation)
  return { path, diagnostics, valid: diagnostics.every((item) => item.severity !== 8) }
}

function validateRawFile(path, content) {
  if (path === CONTRACT_PATH) {
    const contract = parseContract(content)
    return { errors: [], warnings: [], contract }
  }
  if (path === TAXONOMY_PATH) {
    const parsed = parseYamlToValue(content, 'taxonomy.yaml') || {}
    if ((parsed.tags !== undefined && !Array.isArray(parsed.tags)) || (parsed.categories !== undefined && !Array.isArray(parsed.categories))) {
      throw new HttpError(422, 'TAXONOMY_INVALID', 'taxonomy.yaml 的 tags 和 categories 必须是数组')
    }
    return { errors: [], warnings: [] }
  }
  const errors = yamlDiagnostics(content, path)
  if (errors.length) throw new HttpError(422, 'YAML_SYNTAX_ERROR', 'YAML 语法错误', { errors })
  return { errors: [], warnings: [] }
}

export async function getRawFileForEdit(req, path) {
  const normalized = assertAllowedPath(path)
  const effective = await getEffectiveFile(req, normalized)
  if (!effective) throw new HttpError(404, 'FILE_NOT_FOUND', `文件不存在：${normalized}`)
  return {
    path: normalized,
    content: effective.content,
    baseContent: effective.baseContent,
    baseSha: effective.baseSha,
    hasDraft: Boolean(effective.hasDraft),
    changeType: effective.changeType,
    source: effective.source,
    itemId: effective.item?.id || null,
  }
}

export async function saveRawFile(req, path, content) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const normalized = assertAllowedPath(path)
  if (typeof content !== 'string') throw new HttpError(422, 'CONTENT_REQUIRED', 'content 必须是字符串')
  assertContentSize(content)
  const suspicious = findLikelySecrets(content)
  if (suspicious.length) {
    throw new HttpError(422, 'SECRET_IN_REPO_CONFIG', `文件中疑似包含凭证（${suspicious.join('、')}）。凭证不能进入内容仓库。`)
  }
  const validation = validateRawFile(normalized, content)
  const effective = await getEffectiveFile(req, normalized)
  const baseContent = effective?.baseContent ?? null
  const baseSha = effective?.baseSha ?? null
  if (normalized === TAXONOMY_PATH) {
    const parsed = parseYamlToValue(content, 'taxonomy.yaml') || {}
    validation.warnings = []
    if (!parsed.tags && !parsed.categories) {
      throw new HttpError(422, 'TAXONOMY_EMPTY', 'taxonomy.yaml 至少需要 tags 或 categories')
    }
  }
  const item = await saveDraftContent(req, {
    path: normalized,
    content,
    baseContent,
    baseSha,
    changeType: baseSha ? 'update' : 'create',
    validation: { errors: validation.errors, warnings: validation.warnings },
  })
  await store.addAudit(req.account?.username || 'owner', 'file.save_draft', normalized, {})
  return {
    item,
    path: normalized,
    content,
    baseSha,
    baseContent,
    hasDraft: Boolean(item),
    validation,
    source: effective?.source || 'new',
  }
}

export async function schemaPayload(req) {
  const { contract, source, found, file } = await loadContract(req)
  const discoveredMap = new Map()
  if (req.ctx?.store) {
    try {
      const posts = await req.ctx.store.listAllPosts()
      for (const post of posts) {
        for (const key of Object.keys(post.frontmatter || {})) {
          if (!isKnownField(contract, key)) discoveredMap.set(key, (discoveredMap.get(key) || 0) + 1)
        }
      }
    } catch {
      // 投影不可用时字段表仍可编辑。
    }
  }
  return {
    path: CONTRACT_PATH,
    found,
    source,
    contract: contractToPublic(contract),
    discovered: [...discoveredMap.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    baseSha: file?.baseSha || null,
    baseContent: file?.baseContent ?? null,
    hasDraft: Boolean(file?.hasDraft),
  }
}

export function taxonomyCounts(posts, vocabulary) {
  const counts = new Map()
  for (const post of posts) {
    const fm = post.frontmatter || {}
    for (const kind of ['tags', 'categories']) {
      const list = kind === 'categories'
        ? [...asStringList(fm.categories), ...asStringList(fm.category)]
        : asStringList(fm.tags)
      for (const raw of list) {
        const name = String(raw).trim()
        if (!name) continue
        if (!counts.has(name)) counts.set(name, { name, count: 0, tags: 0, categories: 0 })
        const entry = counts.get(name)
        entry.count += 1
        if (kind === 'tags') entry.tags += 1
        else entry.categories += 1
      }
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}

export async function taxonomyPayload(req) {
  const store = req.ctx.store
  const taxonomy = await loadTaxonomy(req)
  const posts = store ? await store.listAllPosts().catch(() => []) : []
  const counts = taxonomyCounts(posts, taxonomy)
  const knownTags = new Set(taxonomy.tags)
  const knownCategories = new Set(taxonomy.categories)
  const entryMap = new Map(counts.map((entry) => [entry.name, { ...entry }]))
  for (const name of taxonomy.tags) {
    if (!entryMap.has(name)) entryMap.set(name, { name, count: 0, tags: 0, categories: 0 })
  }
  for (const name of taxonomy.categories) {
    if (!entryMap.has(name)) entryMap.set(name, { name, count: 0, tags: 0, categories: 0 })
  }
  const entries = [...entryMap.values()]
    .map((entry) => ({
      ...entry,
      inTags: knownTags.has(entry.name),
      inCategories: knownCategories.has(entry.name),
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  return {
    path: TAXONOMY_PATH,
    found: taxonomy.found,
    tags: taxonomy.tags,
    categories: taxonomy.categories,
    entries,
    unresolved: taxonomy.found
      ? entries.filter((entry) => (entry.tags > 0 && !entry.inTags) || (entry.categories > 0 && !entry.inCategories))
      : [],
    source: taxonomy.file?.content || '',
    baseSha: taxonomy.file?.baseSha || null,
    hasDraft: Boolean(taxonomy.file?.hasDraft),
    postCount: posts.length,
  }
}

function tabName(kind) {
  if (kind === 'tags') return 'tags'
  if (kind === 'categories') return 'categories'
  throw new HttpError(422, 'TAXONOMY_KIND', 'kind 必须是 tags 或 categories')
}

function validateTaxonomyName(name) {
  const value = String(name ?? '').trim()
  if (!value || value.length > 80) throw new HttpError(422, 'TAXONOMY_NAME', '词条名称需为 1–80 个字符')
  if (/[\r\n\t]/.test(value)) throw new HttpError(422, 'TAXONOMY_NAME', '词条名称不能包含控制字符')
  return value
}

async function effectiveTaxonomySource(req) {
  const taxonomy = await loadTaxonomy(req)
  if (taxonomy.file?.content) return taxonomy.file.content
  return 'tags: []\ncategories: []\n'
}

export async function addTaxonomyItem(req, kind, name) {
  const field = tabName(kind)
  const value = validateTaxonomyName(name)
  const taxonomy = await loadTaxonomy(req)
  const list = taxonomy[kind]
  if (list.includes(value)) throw new HttpError(409, 'TAXONOMY_EXISTS', `${value} 已在词表中`)
  const source = updateYamlSource(await effectiveTaxonomySource(req), { [field]: [...list, value] }, 'taxonomy.yaml')
  return saveRawFile(req, TAXONOMY_PATH, source)
}

export async function removeTaxonomyItem(req, kind, name) {
  const field = tabName(kind)
  const value = validateTaxonomyName(name)
  const taxonomy = await loadTaxonomy(req)
  const list = taxonomy[kind]
  if (!list.includes(value)) throw new HttpError(404, 'TAXONOMY_NOT_FOUND', `${value} 不在词表中`)
  const posts = req.ctx.store ? await req.ctx.store.listAllPosts().catch(() => []) : []
  const counts = taxonomyCounts(posts, taxonomy)
  const entry = counts.find((item) => item.name === value)
  if (entry && entry[field] > 0) {
    throw new HttpError(409, 'TAXONOMY_IN_USE', `${value} 正在被 ${entry[field]} 篇文章使用，不能删除`)
  }
  const source = updateYamlSource(await effectiveTaxonomySource(req), { [field]: list.filter((item) => item !== value) }, 'taxonomy.yaml')
  return saveRawFile(req, TAXONOMY_PATH, source)
}

export async function renameTaxonomyItem(req, kind, oldName, newName) {
  const field = tabName(kind)
  const from = validateTaxonomyName(oldName)
  const to = validateTaxonomyName(newName)
  if (from === to) return { renamed: 0, changedFiles: 0, same: true }
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const taxonomy = await loadTaxonomy(req)
  if (!taxonomy[kind].includes(from)) throw new HttpError(404, 'TAXONOMY_NOT_FOUND', `${from} 不在词表中`)
  const posts = await store.listAllPosts()
  const affected = posts.filter((post) => {
    const fm = post.frontmatter || {}
    const list = kind === 'categories'
      ? [...asStringList(fm.categories), ...asStringList(fm.category)]
      : asStringList(fm.tags)
    return list.includes(from)
  })
  if (affected.length > 300) {
    throw new HttpError(422, 'TAXONOMY_TOO_MANY', `本次重命名将影响 ${affected.length} 篇文章（上限 300），请分步处理`)
  }
  const prepared = []
  for (const post of affected) {
    const effective = await getEffectiveFile(req, post.repo_path)
    if (!effective) continue
    let parsed
    try {
      parsed = readPost(effective.content)
    } catch {
      continue
    }
    const current = asStringList(parsed.data[kind])
    if (!current.includes(from)) continue
    const nextList = current.map((item) => (item === from ? to : item))
    const nextContent = applyFrontmatterUpdates(effective.content, { [kind]: [...new Set(nextList)] })
    prepared.push({ effective, content: nextContent, path: post.repo_path })
  }
  const nextTags = kind === 'tags' ? taxonomy.tags : taxonomy.categories
  const nextList = [...new Set(nextTags.map((item) => (item === from ? to : item)))]
  let source = await effectiveTaxonomySource(req)
  source = updateYamlSource(source, { [field]: nextList }, 'taxonomy.yaml')

  // 先保存词表，再保存受影响文章；整个操作只写草稿集，不直接改仓库。
  await saveRawFile(req, TAXONOMY_PATH, source)
  for (const entry of prepared) {
    await saveDraftContent(req, {
      path: entry.path,
      content: entry.content,
      baseContent: entry.effective.baseContent,
      baseSha: entry.effective.baseSha,
      changeType: entry.effective.baseSha ? 'update' : 'create',
      validation: null,
    })
  }
  await store.addAudit(req.account?.username || 'owner', 'taxonomy.rename', `${kind}:${from}->${to}`, { count: prepared.length })
  return { renamed: prepared.length, changedFiles: prepared.length + 1 }
}

export function currentConfigPaths() {
  return CONFIG_PATHS.slice()
}

export function defaultPostDate() {
  return nowDateString()
}

export function newPostId() {
  return crypto.randomUUID()
}

export const postServiceInternals = {
  nowDateString,
  invalidateFileCache,
  assertContentSize,
}
