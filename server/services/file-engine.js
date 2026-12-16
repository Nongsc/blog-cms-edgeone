import { isDeepStrictEqual } from 'node:util'
import { parse as parseWithBabel } from '@babel/parser'
import { parseDocument, isMap, isSeq, isScalar, isPair, stringify } from 'yaml'
import { HttpError } from '../http.js'

const FM_RE = /^(\uFEFF?)---\r?\n([\s\S]*?)\r?\n(---|\.\.\.)[ \t]*(?:\r?\n|$)/

function yamlError(message, error) {
  const linePos = error?.linePos?.[0]
  return {
    line: linePos?.line || error?.linePos?.[0]?.line || 1,
    column: linePos?.col || 1,
    message: String(error?.message || message).split('\n')[0],
    code: error?.code || 'YAML_ERROR',
  }
}

export function splitFrontmatter(source) {
  const text = String(source ?? '')
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  if (!/^\uFEFF?---\r?\n/.test(text)) {
    return { hasFrontmatter: false, frontmatterRaw: '', body: text, eol, delimiter: '---' }
  }
  const match = text.match(FM_RE)
  if (!match) {
    throw new HttpError(422, 'FRONTMATTER_UNCLOSED', 'frontmatter 起始 --- 存在，但未找到结束 ---')
  }
  return {
    hasFrontmatter: true,
    frontmatterRaw: match[2],
    body: text.slice(match[0].length),
    eol,
    delimiter: match[3],
    bom: match[1] || '',
  }
}

export function parseYamlDocument(raw, label = 'YAML') {
  const doc = parseDocument(String(raw ?? ''), { uniqueKeys: false })
  const errors = doc.errors || []
  if (errors.length) {
    throw new HttpError(422, 'YAML_SYNTAX_ERROR', `${label} 解析失败：${errors[0].message.split('\n')[0]}`, {
      errors: errors.map((error) => yamlError(label, error)),
    })
  }
  return doc
}

export function parseYamlToValue(raw, label = 'YAML') {
  const doc = parseYamlDocument(raw, label)
  return doc.toJS()
}

export function readPost(source) {
  const parts = splitFrontmatter(source)
  let data = {}
  if (parts.hasFrontmatter && parts.frontmatterRaw.trim()) {
    const doc = parseYamlDocument(parts.frontmatterRaw, 'frontmatter')
    data = doc.toJS() || {}
    if (typeof data !== 'object' || Array.isArray(data)) {
      throw new HttpError(422, 'FRONTMATTER_NOT_MAP', 'frontmatter 必须是键值对对象')
    }
  }
  return { ...parts, data }
}

function normalizeStringForNode(oldValue, newValue) {
  if (typeof oldValue === 'string' && typeof newValue === 'string' && oldValue.endsWith('\n') && !newValue.endsWith('\n')) {
    return `${newValue}\n`
  }
  return newValue
}

function toPlain(value, doc) {
  if (value && typeof value === 'object' && typeof value.toJS === 'function') return value.toJS(doc)
  return value
}

function updateNode(doc, node, newValue, oldValue) {
  if (isDeepStrictEqual(oldValue, newValue)) return node

  if (isSeq(node) && Array.isArray(newValue)) {
    const oldItems = Array.isArray(oldValue) ? oldValue : toPlain(node.toJS(doc), doc) || []
    const common = Math.min(node.items.length, newValue.length)
    for (let i = 0; i < common; i++) {
      if (!isDeepStrictEqual(oldItems[i], newValue[i])) {
        node.items[i] = updateNode(doc, node.items[i], newValue[i], oldItems[i])
      }
    }
    if (newValue.length < node.items.length) node.items.splice(newValue.length)
    for (let i = node.items.length; i < newValue.length; i++) node.items.push(doc.createNode(newValue[i]))
    return node
  }

  if (isMap(node) && newValue && typeof newValue === 'object' && !Array.isArray(newValue) && !(newValue instanceof Date)) {
    const oldObj = oldValue && typeof oldValue === 'object' && !Array.isArray(oldValue) && typeof oldValue.toJS !== 'function'
      ? oldValue
      : node.toJS(doc) || {}
    for (const key of Object.keys(oldObj)) {
      if (!Object.prototype.hasOwnProperty.call(newValue, key)) node.delete(key)
    }
    for (const [key, value] of Object.entries(newValue)) {
      if (value === undefined) continue
      if (node.has(key)) {
        if (!isDeepStrictEqual(oldObj[key], value)) {
          const child = node.get(key, true)
          const next = updateNode(doc, child, value, oldObj[key])
          if (next !== child) node.set(key, next)
        }
      } else {
        node.set(key, doc.createNode(value))
      }
    }
    return node
  }

  if (isScalar(node)) {
    const normalized = normalizeStringForNode(oldValue, newValue)
    if (isDeepStrictEqual(node.value, normalized)) {
      // 字符串值相同，但旧值带块标量换行时需要保留样式。
      if (typeof node.value === 'string' && node.value.endsWith('\n') && !String(newValue).endsWith('\n')) {
        node.value = normalized
      }
    } else {
      node.value = normalized
    }
    return node
  }

  return doc.createNode(newValue)
}

/**
 * 按字段更新 YAML AST。未出现的字段、注释、引号风格、字段顺序和未知字段都不动。
 * updates 中 undefined 表示跳过，null 表示删除该键。
 */
function applyUpdatesToDocument(doc, updates) {
  let changed = false
  for (const [key, newValue] of Object.entries(updates)) {
    if (newValue === undefined) continue
    const exists = doc.has(key)
    if (newValue === null) {
      if (exists) {
        doc.delete(key)
        changed = true
      }
      continue
    }
    if (!exists) {
      doc.set(key, doc.createNode(newValue))
      changed = true
      continue
    }
    const oldValue = toPlain(doc.get(key), doc)
    if (isDeepStrictEqual(oldValue, newValue)) continue
    const node = doc.get(key, true)
    const next = updateNode(doc, node, newValue, oldValue)
    if (next !== node) doc.set(key, next)
    changed = true
  }
  return changed
}

export function updateYamlSource(source, updates, label = 'YAML') {
  const raw = String(source ?? '')
  const doc = parseYamlDocument(raw, label)
  const changed = applyUpdatesToDocument(doc, updates)
  if (!changed) return raw
  const text = doc.toString({ lineWidth: 0 })
  return text.endsWith('\n') ? text : `${text}\n`
}

export function applyFrontmatterUpdates(source, updates) {
  const parts = splitFrontmatter(source)
  if (!parts.hasFrontmatter) {
    const defined = Object.fromEntries(Object.entries(updates).filter(([, value]) => value !== undefined && value !== null))
    const yaml = stringify(defined, { lineWidth: 0 })
    const fm = (yaml.endsWith('\n') ? yaml : `${yaml}\n`).replace(/\n/g, parts.eol)
    const body = parts.body
    return `---${parts.eol}${fm}---${parts.eol}${body}`
  }
  if (!parts.frontmatterRaw.trim()) {
    const defined = Object.fromEntries(Object.entries(updates).filter(([, value]) => value !== undefined && value !== null))
    const yaml = stringify(defined, { lineWidth: 0 })
    const fm = (yaml.endsWith('\n') ? yaml : `${yaml}\n`).replace(/\n/g, parts.eol)
    return `---${parts.eol}${fm}---${parts.eol}${parts.body}`
  }
  const doc = parseYamlDocument(parts.frontmatterRaw, 'frontmatter')
  const changed = applyUpdatesToDocument(doc, updates)
  if (!changed) return String(source)
  let fm = doc.toString({ lineWidth: 0 })
  if (fm.endsWith('\n')) fm = fm.slice(0, -1)
  fm = fm.replace(/\n/g, parts.eol)
  return `---${parts.eol}${fm}${parts.eol}${parts.delimiter}${parts.eol}${parts.body}`
}

export function replaceBody(source, body) {
  const parts = splitFrontmatter(source)
  if (!parts.hasFrontmatter) return String(body ?? '')
  return String(source).slice(0, String(source).length - parts.body.length) + String(body ?? '')
}

export function buildPostSource(frontmatter, body) {
  const yaml = stringify(frontmatter || {}, { lineWidth: 0 })
  return `---\n${yaml.endsWith('\n') ? yaml : `${yaml}\n`}---\n${body || ''}`
}

export function createPostSkeleton(frontmatter) {
  const title = String(frontmatter.title || '未命名文章').replace(/\r?\n/g, ' ')
  return buildPostSource(frontmatter, `\n# ${title}\n\n`)
}

/**
 * 服务端第二道防线：只做 TypeScript/JavaScript 语法解析，不依赖前端 Monaco。
 * 类型级检查由浏览器内的 Monaco TypeScript worker 完成；真正的构建结果由 Webhook 回传。
 */
export function tsSyntaxDiagnostics(source, _fileName = 'config.ts') {
  try {
    parseWithBabel(String(source ?? ''), {
      sourceType: 'module',
      allowAwaitOutsideFunction: true,
      allowReturnOutsideFunction: false,
      plugins: ['typescript', 'decorators-legacy', 'importAttributes'],
    })
    return []
  } catch (error) {
    const firstLine = String(error?.message || 'TypeScript 语法错误').split('\n')[0].replace(/\s*\(\d+:\d+\)\s*$/, '')
    return [
      {
        line: error?.loc?.line || 1,
        column: (error?.loc?.column || 0) + 1,
        message: firstLine,
        code: error?.code || 'BABEL_SYNTAX_ERROR',
      },
    ]
  }
}

export function yamlDiagnostics(source, label = 'YAML') {
  try {
    parseYamlDocument(source, label)
    return []
  } catch (error) {
    return (error.details?.errors || [{ line: 1, column: 1, message: error.message, code: 'YAML_ERROR' }]).map((item) => ({
      line: item.line || 1,
      column: item.column || 1,
      message: item.message,
      code: item.code || 'YAML_ERROR',
    }))
  }
}

export function countWords(markdown) {
  const stripped = String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/[#>*_\-|~]/g, ' ')
  const cjk = (stripped.match(/[\u3400-\u9fff]/g) || []).length
  const words = (stripped.replace(/[\u3400-\u9fff]/g, ' ').match(/[A-Za-z0-9]+/g) || []).length
  return cjk + words
}

export function firstParagraph(markdown) {
  const blocks = String(markdown || '')
    .replace(/^---[\s\S]*?---/, '')
    .split(/\n\s*\n/)
    .map((part) => part.trim())
  for (const block of blocks) {
    if (!block) continue
    if (/^(#|```|>|[-*+]\s|\d+\.\s|\|)/.test(block)) continue
    const text = block
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_~`]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (text) return text
  }
  return ''
}

export function extractMarkdownLinks(markdown) {
  const links = []
  const re = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
  let match
  while ((match = re.exec(String(markdown || '')))) {
    links.push({ href: match[1], index: match.index })
  }
  return links
}

export function lineOfIndex(text, index) {
  return String(text || '').slice(0, index).split(/\r?\n/).length
}

const SECRET_PATTERNS = [
  { name: 'GitHub Token', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/ },
  { name: '腾讯云 SecretId', pattern: /\bAKID[A-Za-z0-9]{20,}\b/ },
  { name: '私钥 PEM', pattern: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/ },
]

/** 高置信凭证模式；用于阻止把明显密钥写进会进入 Git 的 A 类配置文件。 */
export function findLikelySecrets(content) {
  const text = String(content ?? '')
  return SECRET_PATTERNS.filter((item) => item.pattern.test(text)).map((item) => item.name)
}

export function normalizeLineEndings(text, eol = '\n') {
  return String(text ?? '').replace(/\r\n/g, '\n').replace(/\n/g, eol)
}

// 测试/工具用：解析后生成纯 YAML 节点（非文档）以便检查。
export function nodeKind(value) {
  if (isPair(value)) return 'pair'
  if (isMap(value)) return 'map'
  if (isSeq(value)) return 'seq'
  if (isScalar(value)) return 'scalar'
  return 'unknown'
}
