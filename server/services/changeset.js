import { diffLines } from 'diff'
import { HttpError } from '../http.js'
import { getRepoForRequest } from './context.js'
import {
  applyFrontmatterUpdates,
  parseYamlToValue,
  readPost,
  tsSyntaxDiagnostics,
  yamlDiagnostics,
} from './file-engine.js'
import {
  CONTRACT_PATH,
  TAXONOMY_PATH,
  getEffectiveFile,
  isConfigPath,
  loadContract,
  loadTaxonomy,
} from './content.js'
import { asStringList, parseContract, validateFrontmatter } from './schema.js'
import { syncProjection } from './projection.js'
import {
  NPMRC_PATH,
  PACKAGE_JSON_PATH,
  validateManagedNpmrcChange,
  validateManagedPackageJsonChange,
} from './managed-package.js'

function lineCounts(value) {
  const lines = String(value ?? '').split('\n')
  return lines[lines.length - 1] === '' ? lines.length - 1 : lines.length
}

export function diffStats(base, current) {
  let added = 0
  let removed = 0
  let chunks
  try {
    chunks = diffLines(String(base ?? ''), String(current ?? ''), { newlineIsToken: false })
  } catch {
    return { added: 0, removed: 0, approximate: true }
  }
  for (const chunk of chunks) {
    const count = lineCounts(chunk.value)
    if (chunk.added) added += count
    else if (chunk.removed) removed += count
  }
  return { added, removed }
}

function conflictFor(item, remoteSha) {
  if (item.change_type === 'create') {
    return remoteSha ? '文件已在仓库中被创建' : null
  }
  if (item.change_type === 'delete') {
    if (!remoteSha) return '文件已在仓库中被删除'
    if (remoteSha !== item.base_sha) return '仓库中的 blob SHA 已变化'
    return null
  }
  if (!remoteSha) return '文件已在仓库中被删除'
  if (remoteSha !== item.base_sha) return '仓库中的 blob SHA 已变化'
  return null
}

async function treeMap(req) {
  try {
    const repo = await getRepoForRequest(req)
    const tree = await repo.getTree()
    return { map: new Map(tree.map((entry) => [entry.path, entry.sha])), error: null, repo }
  } catch (error) {
    return { map: null, error, repo: null }
  }
}

function summarizeItem(item, remoteSha, treeError) {
  const conflict = remoteSha !== undefined ? conflictFor(item, remoteSha) : treeError ? '无法核对仓库 SHA' : null
  return {
    id: item.id,
    path: item.repo_path,
    changeType: item.change_type,
    baseSha: item.base_sha,
    baseContent: item.base_content,
    content: item.content,
    updatedAt: item.updated_at,
    validation: item.validation || { errors: [], warnings: [] },
    stats: diffStats(item.base_content || '', item.content || ''),
    remoteSha: remoteSha ?? null,
    conflict,
    conflictReason: conflict,
    checkError: treeError ? treeError.message : null,
  }
}

export async function getChangesetOverview(req) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const changeset = await store.getChangeset()
  const items = await store.listChangesetItems()
  const { map, error } = await treeMap(req)
  const summarized = items.map((item) => summarizeItem(item, map ? map.get(item.repo_path) : undefined, error))
  return {
    changeset,
    items: summarized,
    count: summarized.length,
    conflicts: summarized.filter((item) => item.conflict).length,
    branch: req._branch || null,
    storedConflicts: items.filter((item) => item.validation?.errors?.length).length,
  }
}

async function getItemOrThrow(req, path) {
  const store = req.ctx.store
  const item = await store.getChangesetItemByPath(path)
  if (!item) throw new HttpError(404, 'CHANGESET_ITEM_NOT_FOUND', '草稿集中不存在该文件的改动')
  return { store, item }
}

export async function removeChangesetItem(req, path) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const item = await store.getChangesetItemByPath(path)
  if (!item) throw new HttpError(404, 'CHANGESET_ITEM_NOT_FOUND', '草稿集中不存在该文件的改动')
  await store.deleteChangesetItem(item.id)
  if (req._fileCache) req._fileCache.clear()
  await store.addAudit(req.account?.username || 'owner', 'changeset.remove', path, { changeType: item.change_type })
  return { removed: true, path }
}

export async function discardChangeset(req) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const result = await store.clearChangeset(req.account?.username || 'owner')
  if (req._fileCache) req._fileCache.clear()
  req._contract = null
  req._taxonomy = null
  return { discarded: true, result }
}

export async function getChangesetDiff(req, path) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const { item } = await getItemOrThrow(req, path)
  const repo = await getRepoForRequest(req)
  let remoteSha = null
  let remoteContent = null
  let remoteExists = false
  try {
    const file = await repo.getFile(path)
    remoteSha = file.sha
    remoteContent = file.content
    remoteExists = true
  } catch (error) {
    if (error.status !== 404) throw error
  }
  const conflict = conflictFor(item, remoteExists ? remoteSha : null)
  return {
    path,
    changeType: item.change_type,
    baseSha: item.base_sha,
    remoteSha,
    remoteExists,
    conflict,
    conflictReason: conflict,
    base: item.base_content ?? '',
    mine: item.content ?? '',
    theirs: remoteContent,
    baseContent: item.base_content,
    content: item.content,
    stats: diffStats(item.base_content || '', item.content || ''),
    validation: item.validation || { errors: [], warnings: [] },
  }
}

async function reloadRemote(req, path) {
  const repo = await getRepoForRequest(req)
  try {
    const file = await repo.getFile(path)
    return { exists: true, sha: file.sha, content: file.content }
  } catch (error) {
    if (error.status === 404) return { exists: false, sha: null, content: null }
    throw error
  }
}

function validateSchemaContentForPath(path, content) {
  if (path === CONTRACT_PATH) {
    parseContract(content)
    return { errors: [], warnings: [] }
  }
  if (path === TAXONOMY_PATH) {
    const parsed = parseYamlToValue(content, 'taxonomy.yaml') || {}
    if ((parsed.tags !== undefined && !Array.isArray(parsed.tags)) || (parsed.categories !== undefined && !Array.isArray(parsed.categories))) {
      throw new HttpError(422, 'TAXONOMY_INVALID', 'taxonomy.yaml 的 tags 和 categories 必须是数组')
    }
    return { errors: [], warnings: [] }
  }
  const errors = yamlDiagnostics(content, path)
  return { errors: errors.map((item) => ({ code: 'YAML_SYNTAX', ...item })), warnings: [] }
}

export async function resolveConflict(req, { path, strategy, content }) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const { item } = await getItemOrThrow(req, path)
  const remote = await reloadRemote(req, path)
  const conflict = conflictFor(item, remote.exists ? remote.sha : null)
  if (!conflict) throw new HttpError(409, 'NO_CONFLICT', '该文件当前没有并发冲突，无需解决')
  if (!['theirs', 'mine', 'merge'].includes(strategy)) {
    throw new HttpError(422, 'STRATEGY_INVALID', 'strategy 必须是 theirs / mine / merge')
  }
  if (strategy === 'theirs') {
    await store.deleteChangesetItem(item.id)
    if (req._fileCache) req._fileCache.clear()
    await store.addAudit(req.account?.username || 'owner', 'changeset.resolve_theirs', path, {})
    return { path, resolved: 'theirs', removed: true }
  }
  let nextContent = item.content
  let validation = { errors: [], warnings: [] }
  if (strategy === 'merge') {
    if (typeof content !== 'string') throw new HttpError(422, 'MERGE_CONTENT_REQUIRED', '逐字段/手动合并需要提供合并后的 content')
    nextContent = content
    if (path.endsWith('.md')) {
      const parsed = readPost(nextContent)
      const { contract } = await loadContract(req)
      const result = validateFrontmatter(parsed.data, contract)
      if (result.errors.length) {
        throw new HttpError(422, 'FRONTMATTER_INVALID', '合并结果未通过 frontmatter 校验', { errors: result.errors })
      }
      validation = { errors: [], warnings: result.warnings }
    } else if (isConfigPath(path)) {
      validation = {
        errors: tsSyntaxDiagnostics(nextContent, path).map((item) => ({ code: 'L-11', ...item })),
        warnings: [],
      }
    } else if (path.startsWith('schema/')) {
      try {
        validation = validateSchemaContentForPath(path, nextContent)
      } catch (error) {
        throw new HttpError(422, 'FILE_INVALID', error.message, error.details)
      }
    }
  }
  const changeType = remote.exists
    ? (item.change_type === 'delete' ? 'delete' : 'update')
    : (nextContent === '' ? 'create' : 'create')
  const updated = await store.saveChangesetItem({
    id: item.id,
    repo_path: path,
    change_type: changeType,
    base_sha: remote.exists ? remote.sha : null,
    base_content: remote.exists ? remote.content : null,
    content: nextContent,
    validation,
  })
  if (req._fileCache) req._fileCache.clear()
  await store.addAudit(req.account?.username || 'owner', `changeset.resolve_${strategy}`, path, {})
  return { path, resolved: strategy, item: updated, removed: false }
}

async function validateDraftForCommit({ req, item, contract, taxonomy, allPosts, otherSlugByPath }) {
  const path = item.repo_path
  const errors = []
  let parsed = null
  if (item.change_type === 'delete') {
    if (path === PACKAGE_JSON_PATH) errors.push({ rule: 'PACKAGE_JSON', message: 'package.json 不能被删除' })
    if (path === NPMRC_PATH) errors.push({ rule: 'NPMRC', message: '.npmrc 不能被删除' })
    return { errors, parsed }
  }
  if (path.endsWith('.md')) {
    try {
      parsed = readPost(item.content)
    } catch (error) {
      errors.push({ rule: 'FRONTMATTER_PARSE', message: error.message })
      return { errors, parsed }
    }
    const result = validateFrontmatter(parsed.data, contract)
    for (const error of result.errors) errors.push({ rule: 'FRONTMATTER', field: error.field, message: error.message })
    const fm = parsed.data || {}
    // 没有 schema/taxonomy.yaml 时是“未启用受控词表”，不是“空词表”；
    // 不能因为真实 Valaxy 模板没有词表文件就阻断所有带标签的文章提交。
    if (taxonomy.found) {
      const lists = {
        tags: asStringList(fm.tags),
        categories: [...asStringList(fm.categories), ...asStringList(fm.category)],
      }
      for (const kind of ['tags', 'categories']) {
        for (const name of lists[kind]) {
          if (!taxonomy[kind].includes(name)) {
            errors.push({
              rule: 'L-06',
              field: kind,
              message: `${kind} "${name}" 不在受控词表中，请先补录词表或修改文章`,
            })
          }
        }
      }
    }
    // L-05 只约束 pages/posts/ 下的文章；静态页面可以使用各自的 index.md。
    if (path.startsWith('pages/posts/')) {
      const slug = String(fm.slug || path.split('/').pop().replace(/\.md$/i, ''))
      const duplicates = (allPosts || []).filter(
        (post) => post.repo_path !== path && post.collection === 'posts' && String(post.slug) === slug,
      )
      if (duplicates.length) {
        errors.push({ rule: 'L-05', message: `slug "${slug}" 与 ${duplicates.map((post) => post.repo_path).join('、')} 重复` })
      }
      if (otherSlugByPath.has(slug)) {
        errors.push({ rule: 'L-05', message: `slug "${slug}" 与草稿集中的 ${otherSlugByPath.get(slug)} 重复` })
      }
    }
  } else if (isConfigPath(path)) {
    const diagnostics = tsSyntaxDiagnostics(item.content, path)
    const seen = new Set()
    for (const diagnostic of diagnostics) {
      const key = `${diagnostic.line}:${diagnostic.column}:${diagnostic.message}`
      if (seen.has(key)) continue
      seen.add(key)
      errors.push({ rule: 'L-11', source: 'server-syntax', ...diagnostic })
    }
    // TypeScript 的类型级诊断来自 Monaco（随保存请求一并写入 validation.errors）。
    // 服务端没有可解析的主题/插件类型环境，但会把这些诊断作为 L-11 门禁的一部分。
    for (const stored of item.validation?.errors || []) {
      if (!stored?.message) continue
      const key = `${stored.line || 1}:${stored.column || 1}:${stored.message}`
      if (seen.has(key)) continue
      seen.add(key)
      errors.push({
        rule: 'L-11',
        source: stored.source || 'monaco',
        line: stored.line,
        column: stored.column,
        code: stored.code,
        message: stored.message,
      })
    }
  } else if (path.startsWith('schema/')) {
    try {
      const result = validateSchemaContentForPath(path, item.content)
      for (const error of result.errors || []) errors.push({ rule: 'SCHEMA', ...error })
    } catch (error) {
      errors.push({ rule: 'SCHEMA', message: error.message })
    }
  } else if (path === PACKAGE_JSON_PATH) {
    // 仅允许通过“主题与插件”管理写入 package.json：改动必须局限于
    // valaxy-theme-* / valaxy-addon-* 依赖的增删与版本号。
    for (const message of validateManagedPackageJsonChange(item.base_content || '', item.content)) {
      errors.push({ rule: 'PACKAGE_JSON', message })
    }
  } else if (path === NPMRC_PATH) {
    // 主题 / 插件安装需要平台 CI 能解析新增依赖：只允许把 frozen-lockfile 设为 false。
    for (const message of validateManagedNpmrcChange(item.base_content || '', item.content)) {
      errors.push({ rule: 'NPMRC', message })
    }
  }
  return { errors, parsed }
}

export async function commitChangeset(req, { message }) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const items = await store.listChangesetItems()
  if (!items.length) throw new HttpError(400, 'CHANGESET_EMPTY', '草稿集为空，没有可提交的改动')
  const commitMessage = String(message || '').trim() || `chore(cms): 更新 ${items.length} 个文件`
  if (commitMessage.length > 200) throw new HttpError(422, 'COMMIT_MESSAGE_TOO_LONG', '提交说明不能超过 200 个字符')
  const repo = await getRepoForRequest(req)
  const expectedHead = await repo.getHead()
  const tree = await repo.getTree()
  const remoteMap = new Map(tree.map((entry) => [entry.path, entry.sha]))
  const conflicts = []
  for (const item of items) {
    const reason = conflictFor(item, remoteMap.get(item.repo_path))
    if (reason) conflicts.push({ path: item.repo_path, baseSha: item.base_sha, remoteSha: remoteMap.get(item.repo_path) || null, reason })
  }
  if (conflicts.length) {
    throw new HttpError(409, 'COMMIT_CONFLICT', '提交前复核发现冲突，本次所有文件均未提交', { conflicts, committed: false })
  }

  const { contract } = await loadContract(req)
  const taxonomy = await loadTaxonomy(req)
  let allPosts = []
  if (store) {
    try {
      allPosts = await store.listAllPosts()
    } catch {
      allPosts = []
    }
  }
  const otherSlugByPath = new Map()
  const postItems = items.filter((item) =>
    item.repo_path.startsWith('pages/posts/') && item.repo_path.endsWith('.md') && item.change_type !== 'delete',
  )
  for (const item of postItems) {
    try {
      const parsed = readPost(item.content)
      const slug = String(parsed.data.slug || item.repo_path.split('/').pop().replace(/\.md$/i, ''))
      if (otherSlugByPath.has(slug)) {
        // 同一批草稿内重复 slug 会在逐个校验中报出；这里记录第一个用于提示。
        continue
      }
      otherSlugByPath.set(slug, item.repo_path)
    } catch {
      // 解析错误会在逐个校验中给出。
    }
  }
  const blocking = []
  for (const item of items) {
    const slugConflict = new Map()
    for (const other of postItems) {
      if (other.repo_path === item.repo_path) continue
      try {
        const parsedOther = readPost(other.content)
        const slug = String(parsedOther.data.slug || other.repo_path.split('/').pop().replace(/\.md$/i, ''))
        if (!slugConflict.has(slug)) slugConflict.set(slug, other.repo_path)
      } catch {
        // 忽略由另一个条目报出的解析错误。
      }
    }
    const check = await validateDraftForCommit({
      req,
      item,
      contract,
      taxonomy,
      allPosts,
      otherSlugByPath: slugConflict,
    })
    if (check.errors.length) blocking.push({ path: item.repo_path, errors: check.errors })
  }
  if (blocking.length) {
    throw new HttpError(422, 'COMMIT_BLOCKED', '存在阻断提交的校验错误，本次所有文件均未提交', { blocking, committed: false })
  }

  const changes = items.map((item) =>
    item.change_type === 'delete'
      ? { path: item.repo_path, delete: true }
      : { path: item.repo_path, content: item.content },
  )
  let commitResult
  try {
    commitResult = await repo.writeCommit({ message: commitMessage, changes, expectedHead })
  } catch (error) {
    if (error.code === 'GITHUB_REF_CONFLICT' || error.status === 409) {
      throw new HttpError(409, 'COMMIT_CONFLICT', '推送时远端分支已更新，本次提交整体未生效，请刷新后重试', { committed: false })
    }
    throw error
  }

  let warning = null
  let storeCommitted = false
  try {
    await store.commitChangeset({
      sha: commitResult.sha,
      message: commitMessage,
      files: items.map((item) => ({
        path: item.repo_path,
        changeType: item.change_type,
        baseSha: item.base_sha,
        sha: commitResult.sha,
      })),
      actor: req.account?.username || 'owner',
    })
    storeCommitted = true
  } catch (error) {
    warning = `Git commit 已推送（${commitResult.sha.slice(0, 7)}），但草稿集清理失败：${error.message}。刷新后请核对草稿，避免重复提交。`
    console.error('[commit] git succeeded but changeset cleanup failed:', error.message)
  }

  let projectionWarning = null
  try {
    await syncProjection(req, { store, repo, force: false, source: 'commit' })
  } catch (error) {
    projectionWarning = `Git 提交成功，但投影同步失败：${error.message}`
  }

  if (req._fileCache) req._fileCache.clear()
  req._contract = null
  req._taxonomy = null
  return {
    committed: true,
    commitSha: commitResult.sha,
    message: commitMessage,
    files: items.map((item) => ({ path: item.repo_path, changeType: item.change_type })),
    deploymentStatus: 'queued',
    storeCommitted,
    warning: [warning, projectionWarning].filter(Boolean).join(' ') || null,
  }
}

export async function changesetItemCount(req) {
  if (!req.ctx?.store) return 0
  try {
    return (await req.ctx.store.listChangesetItems()).length
  } catch {
    return 0
  }
}
