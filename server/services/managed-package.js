import { isDeepStrictEqual } from 'node:util'
import { HttpError } from '../http.js'

/**
 * 主题 / 插件（Valaxy theme & addon）依赖管理。
 *
 * 设计约束（见设计文档“禁改 package.json”的安全边界）：
 * 普通文件编辑仍然不允许访问 package.json。只有“主题与插件”管理服务可以写入它，
 * 且允许的变更被严格限制为：dependencies / devDependencies 中
 * `valaxy-theme-*` 与 `valaxy-addon-*` 包的增删与版本号变更，其它字段一律不可改。
 */

export const PACKAGE_JSON_PATH = 'package.json'
export const NPMRC_PATH = '.npmrc'
export const THEME_PACKAGE_PREFIX = 'valaxy-theme-'
export const ADDON_PACKAGE_PREFIX = 'valaxy-addon-'

const EXTENSION_PACKAGE_RE = /^valaxy-(?:theme|addon)-[a-z0-9][a-z0-9._-]*$/
const EXTENSION_VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

export function extensionKindOfPackage(name) {
  const value = String(name || '')
  if (value.startsWith(THEME_PACKAGE_PREFIX)) return 'theme'
  if (value.startsWith(ADDON_PACKAGE_PREFIX)) return 'addon'
  return null
}

export function isExtensionPackageName(name) {
  const value = String(name || '')
  return value.length <= 214 && EXTENSION_PACKAGE_RE.test(value)
}

export function isExtensionVersion(value) {
  return typeof value === 'string' && value.length <= 80 && EXTENSION_VERSION_RE.test(value)
}

export function themeShortName(packageName) {
  return String(packageName || '').startsWith(THEME_PACKAGE_PREFIX)
    ? String(packageName).slice(THEME_PACKAGE_PREFIX.length)
    : ''
}

/**
 * 接受短名（yun）或完整包名（valaxy-theme-yun），统一为完整包名。
 */
export function normalizeExtensionName(kind, raw) {
  if (kind !== 'theme' && kind !== 'addon') throw new HttpError(422, 'EXTENSION_KIND_INVALID', 'kind 必须是 theme 或 addon')
  let name = String(raw || '').trim().toLowerCase()
  if (!name) throw new HttpError(422, 'EXTENSION_NAME_REQUIRED', '请输入主题 / 插件包名')
  if (kind === 'theme' && !name.startsWith(THEME_PACKAGE_PREFIX)) {
    if (/^[a-z0-9][a-z0-9-]*$/.test(name)) name = `${THEME_PACKAGE_PREFIX}${name}`
  }
  if (!name.startsWith(kind === 'theme' ? THEME_PACKAGE_PREFIX : ADDON_PACKAGE_PREFIX) || !isExtensionPackageName(name)) {
    throw new HttpError(
      422,
      'EXTENSION_NAME_INVALID',
      kind === 'theme'
        ? '主题包名必须以 valaxy-theme- 开头（例如 valaxy-theme-yun）'
        : '插件包名必须以 valaxy-addon- 开头（例如 valaxy-addon-meting）',
    )
  }
  return name
}

export function parsePackageJson(content) {
  let value
  try {
    value = JSON.parse(String(content ?? ''))
  } catch (error) {
    throw new HttpError(422, 'PACKAGE_JSON_INVALID', `package.json 不是合法 JSON：${error.message}`)
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(422, 'PACKAGE_JSON_INVALID', 'package.json 顶层必须是对象')
  }
  return value
}

function dependencyField(pkg, name) {
  if (pkg?.dependencies && Object.prototype.hasOwnProperty.call(pkg.dependencies, name)) return 'dependencies'
  if (pkg?.devDependencies && Object.prototype.hasOwnProperty.call(pkg.devDependencies, name)) return 'devDependencies'
  return null
}

/** 读取 package.json 里已安装的主题 / 插件（含版本与所在字段）。 */
export function listInstalledExtensions(pkg) {
  const result = []
  for (const field of ['dependencies', 'devDependencies']) {
    for (const [name, version] of Object.entries(pkg?.[field] || {})) {
      const kind = extensionKindOfPackage(name)
      if (!kind || typeof version !== 'string') continue
      result.push({ name, kind, version, field })
    }
  }
  return result
}

export function serializePackageJson(pkg) {
  return `${JSON.stringify(pkg, null, 2)}\n`
}

function sortObjectKeys(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]))
}

/** 添加 / 更新一个主题或插件依赖（保持其余字段与原有依赖不动）。 */
export function upsertExtensionDependency(content, name, version) {
  if (!isExtensionPackageName(name)) throw new HttpError(422, 'EXTENSION_NAME_INVALID', `不是允许的主题 / 插件包名：${name}`)
  if (!isExtensionVersion(version)) {
    throw new HttpError(422, 'EXTENSION_VERSION_INVALID', '版本号必须形如 1.0.0 或 1.0.0-rc.16（不要使用 ^ / latest / git / 本地路径）')
  }
  const pkg = parsePackageJson(content)
  const field = dependencyField(pkg, name) || 'dependencies'
  const dependencies = { ...(pkg[field] || {}) }
  if (dependencies[name] === version) return { content, changed: false }
  dependencies[name] = version
  const next = { ...pkg, [field]: sortObjectKeys(dependencies) }
  return { content: serializePackageJson(next), changed: true }
}

/** 卸载一个主题或插件依赖（dependencies / devDependencies 同时清理）。 */
export function removeExtensionDependency(content, name) {
  if (!isExtensionPackageName(name)) throw new HttpError(422, 'EXTENSION_NAME_INVALID', `不是允许的主题 / 插件包名：${name}`)
  const pkg = parsePackageJson(content)
  const next = { ...pkg }
  let changed = false
  for (const field of ['dependencies', 'devDependencies']) {
    if (next[field] && Object.prototype.hasOwnProperty.call(next[field], name)) {
      const dependencies = { ...next[field] }
      delete dependencies[name]
      if (Object.keys(dependencies).length) next[field] = sortObjectKeys(dependencies)
      else delete next[field]
      changed = true
    }
  }
  if (!changed) return { content, changed: false }
  return { content: serializePackageJson(next), changed: true }
}

/**
 * 主题 / 插件安装需要平台构建时的 `pnpm install` 能解析新增依赖。
 * Makers 等 CI 环境里 pnpm 默认 frozen-lockfile=true；我们在仓库 .npmrc 中显式设为 false，
 * 这样 CMS 只通过 GitHub API 更新 package.json + valaxy.config.ts 后，平台构建即可自动安装，
 * 不需要在本地执行 pnpm install（pnpm-lock.yaml 由 CI 的 pnpm install 在构建环境内解析）。
 */
export function ensureNonFrozenInstall(content) {
  const raw = typeof content === 'string' ? content : ''
  const eol = raw.includes('\r\n') ? '\r\n' : '\n'
  if (!raw.trim()) {
    return { content: `frozen-lockfile=false${eol}`, changed: raw !== `frozen-lockfile=false${eol}` }
  }
  const hasTrailingEol = raw.endsWith('\n')
  const lines = raw.split(/\r?\n/)
  if (hasTrailingEol) lines.pop()
  const output = []
  let found = false
  let changed = false
  for (const line of lines) {
    if (/^\s*frozen-lockfile\s*=/i.test(line)) {
      found = true
      if (line.trim() === 'frozen-lockfile=false') output.push(line)
      else {
        output.push('frozen-lockfile=false')
        changed = true
      }
    } else {
      output.push(line)
    }
  }
  if (!found) {
    output.push('frozen-lockfile=false')
    changed = true
  }
  if (!changed) return { content: raw, changed: false }
  return { content: `${output.join(eol)}${eol}`, changed: true }
}

/**
 * 提交前校验 .npmrc：只允许主题 / 插件管理修改 frozen-lockfile 设置（必须为 false），
 * 其它 .npmrc 内容（shamefully-hoist 等）必须保持原样。
 */
export function validateManagedNpmrcChange(baseContent, content) {
  const errors = []
  if (typeof content !== 'string') return ['.npmrc 内容必须是字符串']
  const isFrozenLine = (line) => /^\s*frozen-lockfile\s*=/i.test(line)
  const normalize = (value) => {
    const lines = String(value || '').split(/\r?\n/).filter((line) => !isFrozenLine(line))
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop()
    return lines
  }
  if (JSON.stringify(normalize(baseContent)) !== JSON.stringify(normalize(content))) {
    errors.push('只允许主题 / 插件管理修改 .npmrc 的 frozen-lockfile 设置，其它内容不能改动')
  }
  const frozenLines = String(content).split(/\r?\n/).filter(isFrozenLine)
  if (!frozenLines.some((line) => line.trim() === 'frozen-lockfile=false')) {
    errors.push('.npmrc 的 frozen-lockfile 必须设为 false（这样平台构建的 pnpm install 才能安装新增主题 / 插件依赖）')
  }
  return errors
}

/**
 * 提交前校验：只有 valaxy-theme-* / valaxy-addon-* 依赖的增删或版本号改动是允许的。
 * 返回错误信息数组（空数组表示通过）。
 */
export function validateManagedPackageJsonChange(baseContent, content) {
  const errors = []
  if (typeof baseContent !== 'string' || !baseContent.trim()) return ['package.json 缺少基线内容，无法校验变更']
  let base
  let next
  try {
    base = JSON.parse(baseContent)
  } catch {
    return ['package.json 基线不是合法 JSON']
  }
  try {
    next = JSON.parse(String(content ?? ''))
  } catch {
    return ['package.json 不是合法 JSON']
  }
  if (!base || typeof base !== 'object' || Array.isArray(base) || !next || typeof next !== 'object' || Array.isArray(next)) {
    return ['package.json 顶层必须是对象']
  }

  const dependencyFields = new Set(['dependencies', 'devDependencies'])
  for (const key of new Set([...Object.keys(base), ...Object.keys(next)])) {
    if (dependencyFields.has(key)) continue
    if (!isDeepStrictEqual(base[key], next[key])) {
      errors.push(`只允许修改主题 / 插件依赖，不允许修改 package.json 的 ${key} 字段`)
    }
  }

  for (const field of dependencyFields) {
    const baseDeps = base[field] && typeof base[field] === 'object' ? base[field] : {}
    const nextDeps = next[field] && typeof next[field] === 'object' ? next[field] : {}
    for (const name of new Set([...Object.keys(baseDeps), ...Object.keys(nextDeps)])) {
      const before = baseDeps[name]
      const after = nextDeps[name]
      if (before === after) continue
      if (!isExtensionPackageName(name)) {
        errors.push(`不允许修改依赖 ${name}：只允许通过主题与插件管理修改 valaxy-theme-* / valaxy-addon-* 包`)
        continue
      }
      if (after !== undefined && !isExtensionVersion(after)) {
        errors.push(`依赖 ${name} 的版本必须是明确版本号（例如 1.0.0 或 1.0.0-rc.16）`)
      }
    }
  }
  return errors
}
