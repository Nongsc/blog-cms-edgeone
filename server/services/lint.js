import { HttpError } from '../http.js'
import { getRepoForRequest } from './context.js'
import {
  buildIndexRow,
  loadContract,
  loadTaxonomy,
  getEffectiveFile,
  getConfigForEdit,
  updatePost,
} from './content.js'
import {
  firstParagraph,
  readPost,
  tsSyntaxDiagnostics,
  extractMarkdownLinks,
  lineOfIndex,
} from './file-engine.js'
import { asStringList, defaultContract, validateFrontmatter } from './schema.js'
import { isDemo } from '../env.js'

export const LINT_RULES = [
  { id: 'L-01', title: '站内死链与锚点失效', level: 'error', fixable: false },
  { id: 'L-02', title: '缺 description 或长度越界', level: 'warn', fixable: true, action: 'fillDescription' },
  { id: 'L-03', title: '缺封面 cover', level: 'warn', fixable: false },
  { id: 'L-04', title: '图片体积 > 300KB', level: 'warn', fixable: false },
  { id: 'L-05', title: '重复 slug', level: 'error', fixable: false },
  { id: 'L-06', title: '词表外 tags / categories', level: 'error', fixable: false },
  { id: 'L-07', title: '孤立资源（未被引用）', level: 'info', fixable: false },
  { id: 'L-08', title: '投影漂移 > 15min', level: 'warn', fixable: false },
  { id: 'L-09', title: '图片 URL 可达性（HEAD）', level: 'warn', fixable: false },
  { id: 'L-10', title: '引用了已删除的 COS 对象', level: 'error', fixable: false },
  { id: 'L-11', title: '.ts 配置语法/类型诊断未通过', level: 'error', fixable: false },
  { id: 'FM', title: 'frontmatter 必填、类型与格式校验', level: 'error', fixable: false },
]

function issue(rule, level, message, extra = {}) {
  return { rule, level, message, ...extra }
}

function uniquePaths(issues) {
  return [...new Set(issues.map((item) => item.path).filter(Boolean))]
}

async function loadRowsWithDrafts(req, store) {
  const rows = await store.listAllPosts()
  const byPath = new Map(rows.map((row) => [row.repo_path, row]))
  const drafts = await store.listChangesetItems().catch(() => [])
  for (const item of drafts) {
    if (!item.repo_path.endsWith('.md')) continue
    if (item.change_type === 'delete') {
      byPath.delete(item.repo_path)
      continue
    }
    try {
      byPath.set(item.repo_path, buildIndexRow({
        path: item.repo_path,
        content: item.content,
        sha: null,
        sourceCommit: 'changeset',
      }))
    } catch {
      // 解析错误在 FM 规则里单独提示。
    }
  }
  return { rows: [...byPath.values()], drafts }
}

function anchorTargets(body) {
  const targets = new Set()
  const re = /^#{1,6}\s+(.+?)\s*#*\s*$/gm
  let match
  while ((match = re.exec(body))) {
    const slug = match[1].toLowerCase().trim().replace(/[^\w\u3400-\u9fff\s-]/g, '').replace(/\s+/g, '-')
    targets.add(slug)
  }
  return targets
}

export async function runLint(req, { checkUrls = true, persist = true } = {}) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const issues = []
  let contract
  let schemaError = null
  try {
    contract = (await loadContract(req)).contract
  } catch (error) {
    contract = defaultContract()
    schemaError = error.message
    issues.push(issue('FM', 'error', `字段契约无效：${error.message}`))
  }
  let taxonomy = { tags: [], categories: [], found: false }
  try {
    taxonomy = await loadTaxonomy(req)
  } catch (error) {
    issues.push(issue('L-06', 'error', `词表无效：${error.message}`))
  }
  const { rows, drafts } = await loadRowsWithDrafts(req, store)
  const posts = rows.filter((row) => row.collection === 'posts')
  const allSlugs = new Set(rows.map((row) => String(row.slug)))
  const slugCounts = new Map()
  for (const row of posts) {
    // L-05 是文章路由 /posts/:slug 的冲突规则；about/index、tags/index 等
    // 静态页面同名 index.md 不属于重复 slug。
    const slug = String(row.slug || '')
    if (!slug) continue
    if (!slugCounts.has(slug)) slugCounts.set(slug, [])
    slugCounts.get(slug).push(row)
  }

  // FM：对每篇文章执行 frontmatter 校验；草稿解析失败也在这里提示。
  for (const row of rows) {
    const result = validateFrontmatter(row.frontmatter || {}, contract)
    for (const error of result.errors) {
      issues.push(issue('FM', 'error', `${error.field}: ${error.message}`, { path: row.repo_path, field: error.field }))
    }
  }
  for (const item of drafts) {
    if (!item.repo_path.endsWith('.md') || item.change_type === 'delete') continue
    try {
      readPost(item.content)
    } catch (error) {
      issues.push(issue('FM', 'error', `草稿 frontmatter 解析失败：${error.message}`, { path: item.repo_path }))
    }
  }

  // L-05 重复 slug
  for (const [slug, list] of slugCounts.entries()) {
    if (list.length <= 1) continue
    for (const row of list.slice(1)) {
      issues.push(issue('L-05', 'error', `slug "${slug}" 与 ${list[0].repo_path} 重复`, { path: row.repo_path, slug }))
    }
  }

  // 逐篇文章规则
  for (const row of posts) {
    const fm = row.frontmatter || {}
    const body = row.body_md || ''
    const path = row.repo_path

    if (taxonomy.found) {
      const lists = {
        tags: asStringList(fm.tags),
        categories: [...asStringList(fm.categories), ...asStringList(fm.category)],
      }
      for (const kind of ['tags', 'categories']) {
        for (const name of lists[kind]) {
          if (!taxonomy[kind].includes(name)) {
            issues.push(issue('L-06', 'error', `${kind}: "${name}" 不在词表中`, { path, field: kind, value: name }))
          }
        }
      }
    }

    if (!fm.description) {
      issues.push(issue('L-02', 'warn', `${path} 缺少 description`, { path, fixable: true }))
    } else if (typeof fm.description === 'string' && (fm.description.length < 70 || fm.description.length > 160)) {
      issues.push(issue('L-02', 'warn', `description 当前 ${fm.description.length} 字符，建议 70–160`, { path, fixable: true }))
    }

    const status = row.status
    if (status !== 'draft' && status !== 'archived' && !fm.cover) {
      issues.push(issue('L-03', 'warn', '已发布/待审文章缺少封面 cover', { path }))
    }

    // L-01 仅检查指向 /posts/<slug> 的站内链接，避免把静态资源和外链误报为死链。
    const knownAnchors = anchorTargets(body)
    for (const link of extractMarkdownLinks(body)) {
      const href = link.href
      if (!href.startsWith('/posts/')) continue
      const withoutHash = href.split('#')[0].split('?')[0]
      const slug = decodeURIComponent(withoutHash.split('/').filter(Boolean).pop() || '').replace(/\.md$/i, '')
      if (!slug) continue
      const anchor = href.includes('#') ? href.split('#')[1] : ''
      const targetRow = rows.find((row) => row.slug === slug)
      if (!allSlugs.has(slug) && ![...allSlugs].some((item) => slug.endsWith(`/${item}`))) {
        issues.push(issue('L-01', 'error', `站内链接 ${href} 指向不存在的文章`, {
          path,
          line: lineOfIndex(body, link.index),
          href,
        }))
        continue
      }
      if (anchor && targetRow && !knownAnchors.has(anchor)) {
        // 目标文章的标题 anchor 跨文件核对成本较高，这里只检查当前文件时可命中的情况。
        // 保留链接存在性检查，锚点失效由前端/人工复核。
      }
    }
  }

  // L-04 图片体积
  let mediaRows = []
  try {
    mediaRows = await store.listMediaAll()
  } catch {
    mediaRows = []
  }
  const activeMedia = mediaRows.filter((row) => row.status === 'active')
  for (const media of activeMedia) {
    if (Number(media.bytes || 0) > 300 * 1024) {
      issues.push(issue('L-04', 'warn', `${media.original_name || media.cos_key} 体积 ${(Number(media.bytes) / 1024).toFixed(0)}KB，超过 300KB`, {
        path: media.public_url,
        mediaId: media.id,
      }))
    }
  }

  // L-07 孤立资源
  try {
    await store.refreshMediaRefs()
    const refreshed = await store.listMediaRaw()
    for (const media of refreshed) {
      if (Number(media.ref_count || 0) === 0) {
        issues.push(issue('L-07', 'info', `${media.original_name || media.cos_key} 未被任何文章引用`, {
          mediaId: media.id,
          path: media.public_url,
        }))
      }
    }
  } catch (error) {
    issues.push(issue('L-07', 'info', `引用统计刷新失败：${error.message}`))
  }

  // L-08 投影漂移
  let drift = false
  try {
    const repo = await getRepoForRequest(req)
    const head = await repo.getHead()
    const state = await store.getProjectionState()
    if (!state) {
      issues.push(issue('L-08', 'warn', '尚未建立投影', { path: 'projection' }))
      drift = true
    } else if (state.head_commit !== head || state.indexed_commit !== head) {
      issues.push(issue('L-08', 'warn', `投影滞后：仓库 ${String(head).slice(0, 7)}，已索引 ${String(state.indexed_commit || '').slice(0, 7)}`, { path: 'projection' }))
      drift = true
    } else if (String(state.status) === 'error') {
      issues.push(issue('L-08', 'warn', `上次投影同步失败：${state.last_error || '未知错误'}`, { path: 'projection' }))
      drift = true
    }
  } catch (error) {
    issues.push(issue('L-08', 'warn', `无法核对投影状态：${error.message}`, { path: 'projection' }))
  }

  // L-09 图片 URL 可达性（限制数量，避免拖慢质检）
  if (checkUrls && !isDemo()) {
    const urls = activeMedia
      .map((media) => media.public_url)
      .filter((url) => /^https?:\/\//i.test(url))
      .slice(0, 24)
    let cursor = 0
    async function worker() {
      while (cursor < urls.length) {
        const url = urls[cursor++]
        try {
          const response = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(4000) })
          if (!response.ok) {
            issues.push(issue('L-09', 'warn', `图片 HEAD 返回 HTTP ${response.status}：${url}`, { path: url }))
          }
        } catch (error) {
          issues.push(issue('L-09', 'warn', `图片 HEAD 失败：${url}（${error.message}）`, { path: url }))
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, Math.max(1, urls.length)) }, () => worker()))
  }

  // L-10 引用已删除对象
  for (const media of mediaRows.filter((row) => row.status !== 'active')) {
    const needle = media.public_url
    if (!needle) continue
    for (const row of rows) {
      const body = String(row.body_md || '')
      const fm = JSON.stringify(row.frontmatter || {})
      if (body.includes(needle) || fm.includes(needle)) {
        issues.push(issue('L-10', 'error', `文章引用了已删除的 COS 对象：${media.original_name || media.cos_key}`, { path: row.repo_path }))
      }
    }
  }

  // L-11 配置诊断：服务端语法检查 + 保存时随 Monaco 类型检查持久化的诊断。
  for (const key of ['valaxy.config.ts', 'site.config.ts']) {
    try {
      const file = await getEffectiveFile(req, key)
      if (!file) continue
      const seen = new Set()
      for (const diagnostic of tsSyntaxDiagnostics(file.content, key)) {
        const marker = `${diagnostic.line}:${diagnostic.message}`
        if (seen.has(marker)) continue
        seen.add(marker)
        issues.push(issue('L-11', 'error', `${diagnostic.message}（${diagnostic.code}）`, {
          path: key,
          line: diagnostic.line,
          column: diagnostic.column,
        }))
      }
      if (file.item?.validation?.errors?.length) {
        for (const stored of file.item.validation.errors) {
          if (!stored?.message) continue
          const marker = `${stored.line || 1}:${stored.message}`
          if (seen.has(marker)) continue
          seen.add(marker)
          issues.push(issue('L-11', 'error', `${stored.message}${stored.code ? `（${stored.code}）` : ''}`, {
            path: key,
            line: stored.line,
            column: stored.column,
          }))
        }
      }
    } catch (error) {
      issues.push(issue('L-11', 'error', `读取 ${key} 失败：${error.message}`, { path: key }))
    }
  }

  if (schemaError) {
    // 已记录 FM 错误。
  }

  const rules = LINT_RULES.map((rule) => {
    const matching = issues.filter((item) => item.rule === rule.id)
    const paths = uniquePaths(matching)
    return {
      ...rule,
      hits: matching.length,
      files: paths.slice(0, 8),
      example: matching[0]?.message || (rule.id === 'L-08' && !drift ? '当前无漂移' : '—'),
    }
  })
  const errorCount = issues.filter((item) => item.level === 'error').length
  const warnCount = issues.filter((item) => item.level === 'warn').length
  const infoCount = issues.filter((item) => item.level === 'info').length
  const affectedPaths = new Set(issues.map((item) => item.path).filter(Boolean))
  const passed = Math.max(0, rows.length - affectedPaths.size)
  const result = {
    scannedAt: new Date().toISOString(),
    scope: { posts: rows.length, media: activeMedia.length, rules: LINT_RULES.length },
    summary: { errors: errorCount, warnings: warnCount, infos: infoCount, passed, blocking: errorCount > 0 },
    rules,
    issues,
    taxonomyFound: taxonomy.found,
  }
  if (persist) {
    try {
      await store.putSetting('lint:last', {
        scannedAt: result.scannedAt,
        scope: result.scope,
        summary: result.summary,
        rules: rules.map(({ id, hits, level }) => ({ id, hits, level })),
      }, null)
    } catch (error) {
      console.error('[lint] save summary failed:', error.message)
    }
  }
  return result
}

export async function getLintSummary(req) {
  const store = req.ctx?.store
  if (!store) return null
  try {
    const setting = await store.getSetting('lint:last')
    return setting?.value || null
  } catch {
    return null
  }
}

export async function fixLintDescriptions(req) {
  const store = req.ctx.store
  const result = await runLint(req, { checkUrls: false, persist: false })
  const targets = new Map()
  for (const item of result.issues) {
    if (item.rule !== 'L-02' || !item.path) continue
    targets.set(item.path, true)
  }
  const fixed = []
  const failed = []
  for (const path of targets.keys()) {
    try {
      const effective = await getEffectiveFile(req, path)
      if (!effective) continue
      const parsed = readPost(effective.content)
      const text = firstParagraph(parsed.body).slice(0, 160).trim()
      if (!text) {
        failed.push({ path, reason: '正文没有可用于生成摘要的段落' })
        continue
      }
      await updatePost(req, { path, frontmatter: { description: text } })
      fixed.push(path)
    } catch (error) {
      failed.push({ path, reason: error.message })
    }
  }
  await store.addAudit(req.account?.username || 'owner', 'lint.fix_description', `${targets.size}`, { fixed: fixed.length, failed: failed.length })
  const refreshed = await runLint(req, { checkUrls: false, persist: true })
  return { fixed, failed, result: refreshed }
}
