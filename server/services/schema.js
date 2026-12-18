import { stringify } from 'yaml'
import { HttpError } from '../http.js'
import { parseYamlToValue } from './file-engine.js'

export const DEFAULT_SCHEMA = {
  version: 1,
  fields: {
    // 默认契约用于没有 schema/frontmatter.yaml 的真实 Valaxy 仓库。其 pages/404、
    // tags/index 等系统页面没有 title；新建文章由 createPost 强制要求标题。
    title: { label: '标题', type: 'string', min: 1, max: 120, hint: '新建文章必填；系统页面可留空' },
    slug: { label: 'slug', type: 'string', pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$', hint: '小写字母、数字与连字符' },
    // 真实 Valaxy 仓库的 pages/*.md（about/links/404…）通常没有 date；默认契约不能
    // 因此阻止保存页面。新建文章仍由 createPost 强制补 date，演示契约也单独要求。
    date: { label: '发布日期', type: 'datetime', hint: 'ISO8601 或 YYYY-MM-DD HH:mm；新建文章自动填入' },
    status: {
      label: '状态', type: 'enum', default: 'draft',
      values: ['draft', 'pending', 'published', 'archived'],
    },
    categories: { label: '分类', type: 'string[]', hint: '受控词表，支持“技术/前端”层级写法' },
    tags: { label: '标签', type: 'string[]', hint: '每项须命中受控词表' },
    description: { label: '摘要', type: 'string', max: 160, hint: '建议 70–160 字符' },
    // Valaxy 1.0 的 cover 必须是单个图片 URL 字符串。写对象会让构建在
    // resolveSiteUrl() 里抛 TypeError: path.replace is not a function。
    cover: { label: '封面', type: 'string', hint: '单个图片 URL（字符串）；不要写成对象' },
    draft: { label: '草稿', type: 'boolean' },
    pin: { label: '置顶', type: 'boolean' },
    comment: { label: '评论', type: 'boolean' },
  },
}

export const DEFAULT_TAXONOMY = {
  tags: [],
  categories: [],
}

const BUILTIN_FIELDS = new Set(Object.keys(DEFAULT_SCHEMA.fields))
const VALID_TYPES = new Set(['string', 'text', 'number', 'boolean', 'datetime', 'date', 'enum', 'string[]', 'object'])

function fieldWords(name) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[-\s]+/g, '_')
    .toLowerCase()
    .split('_')
    .filter(Boolean)
}

/**
 * 两类配置隔离：字段契约只用于内容仓库，不允许出现凭证语义字段名。
 * 允许 keywords 这类单词，但不允许 key / token / secret / password 等词段。
 */
export function isSensitiveFieldName(name) {
  const blocked = new Set(['secret', 'secrets', 'token', 'tokens', 'password', 'passwd', 'key', 'apikey', 'accesskey', 'secretkey', 'credential', 'credentials'])
  return fieldWords(name).some((part) => blocked.has(part))
}

function normalizeField(name, raw) {
  let definition
  if (typeof raw === 'string') definition = { type: raw }
  else if (raw && typeof raw === 'object') definition = { ...raw }
  else definition = { type: 'string' }
  // cover 是 Valaxy 的保留字段：无论旧契约怎么写，CMS 都按“单个图片 URL 字符串”处理。
  const type = name === 'cover' ? 'string' : String(definition.type || 'string')
  if (!VALID_TYPES.has(type)) {
    throw new HttpError(422, 'SCHEMA_INVALID_TYPE', `字段 ${name} 使用了未知类型 ${type}`)
  }
  return {
    name,
    label: String(definition.label || name),
    type,
    required: Boolean(definition.required),
    min: definition.min,
    max: definition.max,
    pattern: definition.pattern ? String(definition.pattern) : undefined,
    values: Array.isArray(definition.values) ? definition.values.map(String) : undefined,
    default: definition.default,
    hint: name === 'cover' ? '单个图片 URL（字符串）；不要写成对象' : definition.hint ? String(definition.hint) : undefined,
    builtin: BUILTIN_FIELDS.has(name),
  }
}

export function parseContract(source) {
  let parsed
  try {
    parsed = parseYamlToValue(source, 'frontmatter.yaml')
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(422, 'SCHEMA_PARSE_ERROR', `字段契约解析失败：${error.message}`)
  }
  if (!parsed || typeof parsed !== 'object') throw new HttpError(422, 'SCHEMA_INVALID', '字段契约必须是 YAML 对象')
  const rawFields = parsed.fields
  if (!rawFields || typeof rawFields !== 'object' || Array.isArray(rawFields)) {
    throw new HttpError(422, 'SCHEMA_INVALID', '字段契约必须包含 fields 映射')
  }
  const fields = {}
  for (const [name, raw] of Object.entries(rawFields)) {
    if (!/^[A-Za-z_][\w-]*$/.test(name)) throw new HttpError(422, 'SCHEMA_INVALID_FIELD', `字段名不合法：${name}`)
    if (isSensitiveFieldName(name)) {
      throw new HttpError(422, 'SCHEMA_SENSITIVE_FIELD', `字段 ${name} 含凭证语义，禁止进入内容仓库契约`)
    }
    fields[name] = normalizeField(name, raw)
  }
  if (!Object.keys(fields).length) throw new HttpError(422, 'SCHEMA_EMPTY', '字段契约至少需要一个字段')
  return { version: Number(parsed.version || 1), fields }
}

export function contractToPublic(contract) {
  return {
    version: contract.version,
    fields: Object.values(contract.fields).map((field) => ({ ...field })),
  }
}

export function contractToYaml(contract) {
  const fields = {}
  for (const field of Object.values(contract.fields)) {
    fields[field.name] = {
      label: field.label,
      type: field.type,
      ...(field.required ? { required: true } : {}),
      ...(field.min !== undefined ? { min: field.min } : {}),
      ...(field.max !== undefined ? { max: field.max } : {}),
      ...(field.pattern ? { pattern: field.pattern } : {}),
      ...(field.values ? { values: field.values } : {}),
      ...(field.default !== undefined ? { default: field.default } : {}),
      ...(field.hint ? { hint: field.hint } : {}),
    }
  }
  // 用 YAML 库序列化完整对象，确保 fields 下的每个键与后续字段定义缩进正确。
  // 旧实现的逐行两空格缩进会生成 title: 顶格、label: 缩进的非法结构；
  // 演示种子“自带 schema 文件”掩盖了默认契约路径上的这个问题。
  return stringify({ version: Number(contract.version) || 1, fields }, { lineWidth: 0 }).trimEnd() + '\n'
}

export function defaultContract() {
  // DEFAULT_SCHEMA 是“字段名 -> 原始定义”的映射，不是已规范的 contract；
  // contractToYaml 需要每个字段带 name，因此这里先逐个 normalizeField。
  // 之前用 parseContract(contractToYaml(DEFAULT_SCHEMA)) 在没有 schema 文件的
  // 真实仓库会生成 undefined 字段并失败；演示数据恰好带 schema 文件而未暴露。
  const fields = {}
  for (const [name, raw] of Object.entries(DEFAULT_SCHEMA.fields)) {
    fields[name] = normalizeField(name, raw)
  }
  return { version: Number(DEFAULT_SCHEMA.version) || 1, fields }
}

export function isKnownField(contract, name) {
  return Boolean(contract.fields[name])
}

/** Valaxy 的 tags / categories 既可能是数组，也可能是单个字符串；读取侧统一成列表。 */
export function asStringList(value) {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean)
  if (typeof value === 'string' && value.trim()) return [value.trim()]
  return []
}

/**
 * Valaxy 1.0 的 cover 是单个图片 URL 字符串。
 * 旧版 CMS 曾把 cover 写成 { src, width, height, alt } 对象；读取/保存时统一取 src，
 * 避免旧对象在下次保存时被写回（Valaxy 构建会在 resolveSiteUrl() 调用 path.replace 时报错）。
 */
export function coverToUrl(value) {
  if (typeof value === 'string') return value.trim()
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const src = value.src ?? value.url ?? value.image
    if (typeof src === 'string') return src.trim()
  }
  return ''
}

/** 返回把 legacy cover 对象转换为 URL 字符串后的新 frontmatter；其它字段原样保留。 */
export function normalizeFrontmatterCover(frontmatter) {
  if (!frontmatter || typeof frontmatter !== 'object' || Array.isArray(frontmatter)) return frontmatter
  if (!Object.prototype.hasOwnProperty.call(frontmatter, 'cover')) return frontmatter
  const value = frontmatter.cover
  if (value === null || value === undefined || typeof value === 'string') return frontmatter
  return { ...frontmatter, cover: coverToUrl(value) || null }
}

export function validateDateString(value) {
  if (value instanceof Date) return !Number.isNaN(value.getTime())
  if (typeof value !== 'string') return false
  const text = value.trim()
  if (!text) return false
  if (!/^\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:[ T]\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/.test(text)) {
    return !Number.isNaN(Date.parse(text))
  }
  const normalized = text.replace(/\//g, '-').replace(' ', 'T')
  return !Number.isNaN(Date.parse(normalized))
}

export function dateToIso(value) {
  if (!value) return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString()
  const text = String(value).trim()
  if (!text) return null
  const normalized = text.replace(/\//g, '-').replace(' ', 'T')
  const date = new Date(normalized)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function shorten(value) {
  const text = String(value ?? '')
  return text.length > 80 ? `${text.slice(0, 77)}…` : text
}

export function validateFrontmatter(data, contract) {
  const errors = []
  const warnings = []
  const value = data && typeof data === 'object' && !Array.isArray(data) ? data : {}

  // cover 必须是单个图片 URL 字符串：对象写法会让 Valaxy 1.0 构建失败，直接阻断保存/提交。
  if (value.cover !== undefined && value.cover !== null && typeof value.cover !== 'string') {
    errors.push({
      field: 'cover',
      code: 'COVER_MUST_BE_URL_STRING',
      message: '封面 cover 必须是单个图片 URL 字符串（Valaxy 1.0 要求），不能是对象',
    })
  }

  for (const selected of Object.keys(value)) {
    if (!isKnownField(contract, selected)) {
      warnings.push({
        code: 'A-07_UNKNOWN_FIELD',
        field: selected,
        message: `字段 ${selected} 未在字段契约中声明，将原样保留`,
      })
    }
  }

  for (const field of Object.values(contract.fields)) {
    const current = value[field.name]
    const missing = current === undefined || current === null || current === ''
    if (field.required && (missing || (Array.isArray(current) && current.length === 0))) {
      errors.push({ field: field.name, code: 'REQUIRED', message: `${field.label}为必填项` })
      continue
    }
    if (missing) continue

    if (field.type === 'string' || field.type === 'text') {
      if (typeof current !== 'string') {
        // cover 的对象写法已在上方给出专门错误码，避免重复报错。
        if (field.name !== 'cover') {
          errors.push({ field: field.name, code: 'TYPE', message: `${field.label}必须是字符串` })
        }
        continue
      }
      if (field.min !== undefined && current.length < Number(field.min)) {
        errors.push({ field: field.name, code: 'MIN_LENGTH', message: `${field.label}至少 ${field.min} 个字符` })
      }
      if (field.max !== undefined && current.length > Number(field.max)) {
        errors.push({ field: field.name, code: 'MAX_LENGTH', message: `${field.label}不能超过 ${field.max} 个字符` })
      }
      if (field.pattern) {
        let pattern
        try {
          pattern = new RegExp(field.pattern)
        } catch {
          warnings.push({ field: field.name, code: 'SCHEMA_PATTERN_INVALID', message: `字段 ${field.name} 的校验正则无效，已跳过` })
        }
        if (pattern && !pattern.test(current)) {
          errors.push({ field: field.name, code: 'PATTERN', message: `${field.label}格式不合法` })
        }
      }
    } else if (field.type === 'number') {
      if (typeof current !== 'number' || Number.isNaN(current)) {
        errors.push({ field: field.name, code: 'TYPE', message: `${field.label}必须是数字` })
      }
    } else if (field.type === 'boolean') {
      if (typeof current !== 'boolean') {
        errors.push({ field: field.name, code: 'TYPE', message: `${field.label}必须是 true 或 false` })
      }
    } else if (field.type === 'datetime' || field.type === 'date') {
      if (!validateDateString(current)) {
        errors.push({ field: field.name, code: 'DATE', message: `${field.label}不是合法日期（ISO8601 或 YYYY-MM-DD HH:mm）` })
      }
    } else if (field.type === 'enum') {
      const allowed = field.values || []
      if (!allowed.includes(String(current))) {
        errors.push({ field: field.name, code: 'ENUM', message: `${field.label}必须是 ${allowed.join(' / ')} 之一` })
      }
    } else if (field.type === 'string[]') {
      // Valaxy 官方模板常写 `categories: Valaxy 笔记`（单个字符串），
      // 等价于一个元素的列表；只在编辑时改成数组，未改动不重写标量。
      const list = Array.isArray(current) ? current : typeof current === 'string' ? [current] : null
      if (!list || list.some((item) => typeof item !== 'string')) {
        errors.push({ field: field.name, code: 'TYPE', message: `${field.label}必须是字符串数组或单个字符串` })
      } else if (list.some((item) => !item.trim())) {
        errors.push({ field: field.name, code: 'EMPTY_ITEM', message: `${field.label}包含空项` })
      }
    } else if (field.type === 'object') {
      if (typeof current !== 'object' || Array.isArray(current)) {
        errors.push({ field: field.name, code: 'TYPE', message: `${field.label}必须是对象` })
      }
    }
  }

  // 常见字段的温和提示（不阻断保存）
  if (typeof value.description === 'string') {
    if (value.description.length && (value.description.length < 70 || value.description.length > 160)) {
      warnings.push({
        field: 'description',
        code: 'L-02_DESCRIPTION_LENGTH',
        message: `摘要当前 ${value.description.length} 字符，建议 70–160 字符`,
      })
    }
  }
  if (value.title && value.slug && typeof value.slug === 'string' && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.slug)) {
    warnings.push({ field: 'slug', code: 'SLUG_STYLE', message: 'slug 建议仅使用小写字母、数字和连字符' })
  }
  if (/^\s|\s$/.test(String(value.title || ''))) {
    warnings.push({ field: 'title', code: 'TITLE_WHITESPACE', message: `标题首尾含空格：${shorten(value.title)}` })
  }

  return { errors, warnings }
}

export function getDefaultFrontmatter(contract, current) {
  const result = { ...(current || {}) }
  for (const field of Object.values(contract.fields)) {
    if (result[field.name] === undefined && field.default !== undefined) result[field.name] = field.default
  }
  return result
}

export function inferStatus(frontmatter) {
  const data = frontmatter || {}
  if (typeof data.status === 'string') return data.status
  if (typeof data.draft === 'boolean') return data.draft ? 'draft' : 'published'
  // Valaxy 的既有文章/页面通常不写 status/draft，缺省是已发布。
  // 新建文章由 createPost 显式写入 draft/status=draft，不受此默认值影响。
  return 'published'
}
