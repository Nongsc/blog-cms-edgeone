import { isDemo } from '../env.js'
import { HttpError } from '../http.js'
import { getRepoForRequest } from './context.js'
import { saveConfig } from './content.js'
import {
  analyzeValaxyConfig,
  setAddonEnabledInConfig,
  setThemeInConfig,
} from './valaxy-config-source.js'
import {
  NPMRC_PATH,
  PACKAGE_JSON_PATH,
  ensureNonFrozenInstall,
  isExtensionVersion,
  listInstalledExtensions,
  normalizeExtensionName,
  parsePackageJson,
  removeExtensionDependency,
  themeShortName,
  upsertExtensionDependency,
  validateManagedPackageJsonChange,
} from './managed-package.js'

const CONFIG_PATH = 'valaxy.config.ts'

async function readManagedFile(req, path) {
  const store = req.ctx?.store
  let draft = null
  if (store?.getChangesetItemByPath) {
    try {
      draft = await store.getChangesetItemByPath(path)
    } catch {
      draft = null
    }
  }
  if (draft) {
    return {
      path,
      content: draft.content,
      baseContent: draft.base_content,
      baseSha: draft.base_sha,
      hasDraft: true,
      item: draft,
    }
  }
  const repo = await getRepoForRequest(req)
  try {
    const file = await repo.getFile(path)
    return { path, content: file.content, baseContent: file.content, baseSha: file.sha, hasDraft: false, item: null }
  } catch (error) {
    if (error.status === 404) return null
    throw error
  }
}

function invalidate(req) {
  if (req._fileCache) req._fileCache.clear()
}

/** 将内容写入草稿集（与 base 相同则移除已有草稿）。 */
async function saveManagedDraft(req, path, effective, content) {
  const store = req.ctx.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const baseContent = effective?.baseContent ?? null
  if (baseContent !== null && baseContent !== undefined && content === baseContent) {
    if (effective?.item?.id) await store.deleteChangesetItem(effective.item.id)
    invalidate(req)
    return null
  }
  if (effective?.hasDraft && effective.item && content === effective.content) return effective.item
  const item = await store.saveChangesetItem({
    repo_path: path,
    change_type: effective?.baseSha ? 'update' : 'create',
    base_sha: effective?.baseSha || null,
    base_content: baseContent,
    content,
    validation: { errors: [], warnings: [] },
  })
  invalidate(req)
  return item
}

function configAnalysis(cfgFile) {
  if (!cfgFile) return { found: false, theme: null, addons: [], themeEditable: false, addonsEditable: false }
  try {
    return analyzeValaxyConfig(cfgFile.content)
  } catch (error) {
    return { found: false, theme: null, addons: [], themeEditable: false, addonsEditable: false, error: error.message }
  }
}

function buildView(req, pkgFile, cfgFile, npmrcFile) {
  let pkg = null
  let packageError = null
  if (pkgFile) {
    try {
      pkg = parsePackageJson(pkgFile.content)
    } catch (error) {
      packageError = error.message
    }
  }
  const info = configAnalysis(cfgFile)
  const installed = pkg ? listInstalledExtensions(pkg) : []
  const installedThemes = installed
    .filter((item) => item.kind === 'theme')
    .map((item) => ({
      packageName: item.name,
      name: themeShortName(item.name),
      version: item.version,
      field: item.field,
      active: info.theme === themeShortName(item.name),
    }))
  const installedAddons = installed
    .filter((item) => item.kind === 'addon')
    .map((item) => ({
      packageName: item.name,
      version: item.version,
      field: item.field,
      enabled: (info.addons || []).some((addon) => addon.name === item.name),
    }))
  const enabledAddons = (info.addons || []).map((addon) => addon.name)
  const missingAddons = enabledAddons.filter(
    (name) => !installedAddons.some((addon) => addon.packageName === name),
  )
  return {
    ok: Boolean(pkgFile && cfgFile),
    packagePath: PACKAGE_JSON_PATH,
    configPath: CONFIG_PATH,
    hasPackageJson: Boolean(pkgFile),
    hasConfig: Boolean(cfgFile),
    packageError,
    configError: info.error || null,
    configFound: Boolean(info.found),
    themeEditable: Boolean(info.themeEditable),
    addonsEditable: Boolean(info.addonsEditable),
    activeTheme: info.theme || '',
    coreVersion: pkg?.dependencies?.valaxy || pkg?.devDependencies?.valaxy || '',
    installedThemes,
    installedAddons,
    enabledAddons,
    missingAddons,
    npmrcPath: NPMRC_PATH,
    // 仓库 .npmrc 是否已允许 CI 在 package.json 新增依赖时重新解析并安装（frozen-lockfile=false）。
    // CMS 会在首次安装 / 卸载主题或插件时自动写入这一设置，因此不需要在本地运行 pnpm install。
    nonFrozenInstall: Boolean(npmrcFile) && !ensureNonFrozenInstall(npmrcFile.content || '').changed,
    draftFiles: [
      pkgFile?.hasDraft ? PACKAGE_JSON_PATH : null,
      cfgFile?.hasDraft ? CONFIG_PATH : null,
      npmrcFile?.hasDraft ? NPMRC_PATH : null,
    ].filter(Boolean),
    hasDraft: Boolean(pkgFile?.hasDraft || cfgFile?.hasDraft || npmrcFile?.hasDraft),
    demo: isDemo(),
    note: '切换主题 / 启用插件修改 valaxy.config.ts；安装 / 卸载同时修改 package.json 的 valaxy-theme-* / valaxy-addon-* 依赖，并确保 .npmrc 中 frozen-lockfile=false。所有改动都通过 GitHub API 进入草稿集，提交并推送后由构建平台重新安装依赖并构建，不需要本地仓库。',
  }
}

export async function getExtensionsView(req) {
  const store = req.ctx?.store
  if (!store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const [pkgFile, cfgFile, npmrcFile] = await Promise.all([
    readManagedFile(req, PACKAGE_JSON_PATH),
    readManagedFile(req, CONFIG_PATH),
    readManagedFile(req, NPMRC_PATH),
  ])
  return buildView(req, pkgFile, cfgFile, npmrcFile)
}

/**
 * 解析要安装的版本：显式版本 > 与 valaxy 核心同版本（仅主题，且 npm 上存在）> dist-tags.latest。
 * 通过 npm registry 的元数据（不安装、不执行任何代码）。
 */
export async function resolveExtensionVersion({ kind, packageName, coreVersion = '', version = '', fetchImpl = globalThis.fetch } = {}) {
  const requested = String(version || '').trim()
  if (requested) {
    if (!isExtensionVersion(requested)) {
      throw new HttpError(422, 'EXTENSION_VERSION_INVALID', '版本号必须形如 1.0.0 或 1.0.0-rc.16（不要使用 ^ / latest / git / 本地路径）')
    }
    return requested
  }
  let response
  try {
    response = await fetchImpl(`https://registry.npmjs.org/${encodeURIComponent(packageName)}`, {
      headers: { Accept: 'application/vnd.npm.install-v1+json' },
      signal: AbortSignal.timeout(12000),
    })
  } catch (error) {
    throw new HttpError(502, 'NPM_REGISTRY_UNAVAILABLE', `无法连接 npm registry 查询 ${packageName} 的版本：${error.message}。可手动填写版本号后重试。`)
  }
  if (response.status === 404) {
    throw new HttpError(404, 'NPM_PACKAGE_NOT_FOUND', `npm 上不存在包 ${packageName}`)
  }
  if (!response.ok) {
    throw new HttpError(502, 'NPM_REGISTRY_ERROR', `npm registry 返回 HTTP ${response.status}，请稍后重试或手动填写版本号`)
  }
  let meta
  try {
    meta = await response.json()
  } catch {
    throw new HttpError(502, 'NPM_REGISTRY_ERROR', 'npm registry 返回了无法解析的数据')
  }
  const versions = meta?.versions && typeof meta.versions === 'object' ? meta.versions : {}
  let chosen = ''
  if (kind === 'theme' && coreVersion) {
    const core = String(coreVersion).replace(/^[~^]/, '')
    if (versions[core]) chosen = core
  }
  if (!chosen) chosen = typeof meta?.['dist-tags']?.latest === 'string' ? meta['dist-tags'].latest : ''
  if (!chosen || !versions[chosen]) {
    throw new HttpError(422, 'NPM_VERSION_NOT_FOUND', `无法从 npm 获取 ${packageName} 的可用版本，请手动填写版本号后重试`)
  }
  return chosen
}

async function readContext(req) {
  if (!req.ctx?.store) throw new HttpError(503, 'STORE_UNAVAILABLE', '数据存储不可用')
  const [pkgFile, cfgFile] = await Promise.all([
    readManagedFile(req, PACKAGE_JSON_PATH),
    readManagedFile(req, CONFIG_PATH),
  ])
  if (!pkgFile) throw new HttpError(412, 'PACKAGE_JSON_MISSING', '仓库根目录缺少 package.json，无法管理主题与插件依赖')
  return { pkgFile, cfgFile, pkg: parsePackageJson(pkgFile.content) }
}

function assertPackageChangeAllowed(pkgFile, content) {
  const errors = validateManagedPackageJsonChange(pkgFile.baseContent, content)
  if (errors.length) {
    throw new HttpError(422, 'PACKAGE_JSON_CHANGE_INVALID', errors.join('；'), { errors })
  }
}

/** 把某个文件恢复到操作前的草稿状态（用于多文件写入失败时回滚）。 */
async function restoreManaged(req, path, file) {
  try {
    if (file) {
      await saveManagedDraft(req, path, file, file.content)
    } else {
      const draft = await req.ctx.store.getChangesetItemByPath(path).catch(() => null)
      if (draft?.id) await req.ctx.store.deleteChangesetItem(draft.id)
    }
  } catch {
    // 回滚失败时仍抛出原始错误；用户可在草稿集手动丢弃对应草稿。
  }
}

/**
 * 保存配置（若变化）、.npmrc（若变化）与 package.json（若变化）。
 * 先做完所有校验再写入；任一步写入失败会把先前写入的草稿回滚到操作前的内容。
 */
async function persistChanges(req, { pkgFile, cfgFile, npmrcFile, nextPkgContent, nextCfgContent, nextNpmrcContent }) {
  const cfgChanged = nextCfgContent !== undefined && nextCfgContent !== cfgFile?.content
  const pkgChanged = nextPkgContent !== undefined && nextPkgContent !== pkgFile?.content
  const npmrcChanged = nextNpmrcContent !== undefined && nextNpmrcContent !== (npmrcFile?.content || '')
  if (cfgChanged && !cfgFile) throw new HttpError(412, 'CONFIG_MISSING', '仓库根目录缺少 valaxy.config.ts，无法修改主题 / 插件配置')
  if (pkgChanged) assertPackageChangeAllowed(pkgFile, nextPkgContent)

  const rollbacks = []
  try {
    if (cfgChanged) {
      await saveConfig(req, CONFIG_PATH, nextCfgContent)
      rollbacks.push(() => restoreManaged(req, CONFIG_PATH, cfgFile))
    }
    if (npmrcChanged) {
      // .npmrc 是普通文本文件，直接写入草稿集（提交时由 validateManagedNpmrcChange 校验）。
      await saveManagedDraft(req, NPMRC_PATH, npmrcFile, nextNpmrcContent)
      rollbacks.push(() => restoreManaged(req, NPMRC_PATH, npmrcFile))
    }
    if (pkgChanged) {
      await saveManagedDraft(req, PACKAGE_JSON_PATH, pkgFile, nextPkgContent)
      rollbacks.push(() => restoreManaged(req, PACKAGE_JSON_PATH, pkgFile))
    }
  } catch (error) {
    for (const rollback of rollbacks.reverse()) await rollback()
    throw error
  }
  invalidate(req)
}

export async function installExtension(req, input = {}) {
  const kind = input.kind === 'theme' || input.kind === 'addon' ? input.kind : null
  if (!kind) throw new HttpError(422, 'EXTENSION_KIND_INVALID', 'kind 必须是 theme 或 addon')
  const packageName = normalizeExtensionName(kind, input.name)
  const { pkgFile, cfgFile, pkg } = await readContext(req)

  const installed = listInstalledExtensions(pkg).find((item) => item.name === packageName)
  let version = installed?.version || ''
  const requestedVersion = String(input.version || '').trim()
  if (requestedVersion) {
    version = requestedVersion
    if (!isExtensionVersion(version)) {
      throw new HttpError(422, 'EXTENSION_VERSION_INVALID', '版本号必须形如 1.0.0 或 1.0.0-rc.16（不要使用 ^ / latest / git / 本地路径）')
    }
  } else if (!version) {
    version = await resolveExtensionVersion({
      kind,
      packageName,
      coreVersion: pkg?.dependencies?.valaxy || pkg?.devDependencies?.valaxy || '',
    })
  }

  const pkgResult = version === (installed?.version || '')
    ? { content: pkgFile.content, changed: false }
    : upsertExtensionDependency(pkgFile.content, packageName, version)

  const activate = input.activate !== false
  let nextCfgContent
  if (activate) {
    if (!cfgFile) throw new HttpError(412, 'CONFIG_MISSING', '仓库根目录缺少 valaxy.config.ts，无法启用主题 / 插件')
    const edit = kind === 'theme'
      ? setThemeInConfig(cfgFile.content, themeShortName(packageName))
      : setAddonEnabledInConfig(cfgFile.content, packageName, true)
    nextCfgContent = edit.content
  }

  // 依赖发生变化时确保 .npmrc 允许 CI 环境解析新依赖（frozen-lockfile=false）：
  // 构建平台只拿到 GitHub 仓库，不能要求本地执行 pnpm install 更新 lockfile。
  let npmrcFile = null
  let nextNpmrcContent
  if (pkgResult.changed) {
    npmrcFile = await readManagedFile(req, NPMRC_PATH)
    const ensured = ensureNonFrozenInstall(npmrcFile?.content || '')
    if (ensured.changed) nextNpmrcContent = ensured.content
  }

  await persistChanges(req, { pkgFile, cfgFile, npmrcFile, nextPkgContent: pkgResult.content, nextCfgContent, nextNpmrcContent })
  const view = await getExtensionsView(req)
  const activated = activate && (kind === 'theme'
    ? view.activeTheme === themeShortName(packageName)
    : view.enabledAddons.includes(packageName))
  await req.ctx.store.addAudit(req.account?.username || 'owner', 'extensions.install', packageName, { kind, version, activated })
  return { ...view, result: { installed: packageName, kind, version, activated } }
}

export async function setTheme(req, input = {}) {
  const raw = String(input.theme || '').trim()
  if (!raw) throw new HttpError(422, 'THEME_REQUIRED', '请选择要切换的主题')
  const packageName = normalizeExtensionName('theme', raw)
  const { pkgFile, cfgFile, pkg } = await readContext(req)
  const installed = listInstalledExtensions(pkg).some((item) => item.name === packageName)
  if (!installed) {
    throw new HttpError(412, 'THEME_NOT_INSTALLED', `主题 ${packageName} 尚未安装。请先在“安装主题”中安装，再切换。`)
  }
  if (!cfgFile) throw new HttpError(412, 'CONFIG_MISSING', '仓库根目录缺少 valaxy.config.ts，无法切换主题')
  const edit = setThemeInConfig(cfgFile.content, themeShortName(packageName))
  await persistChanges(req, { pkgFile, cfgFile, nextCfgContent: edit.content })
  await req.ctx.store.addAudit(req.account?.username || 'owner', 'extensions.theme.switch', packageName, { changed: edit.changed })
  const view = await getExtensionsView(req)
  return { ...view, result: { theme: themeShortName(packageName), changed: edit.changed } }
}

export async function setAddonEnabled(req, input = {}) {
  const packageName = normalizeExtensionName('addon', input.name)
  const enabled = input.enabled === true
  const { pkgFile, cfgFile, pkg } = await readContext(req)
  if (enabled) {
    const installed = listInstalledExtensions(pkg).some((item) => item.name === packageName)
    if (!installed) {
      throw new HttpError(412, 'ADDON_NOT_INSTALLED', `插件 ${packageName} 尚未安装。请先在“安装插件”中安装，再启用。`)
    }
  }
  if (!cfgFile) throw new HttpError(412, 'CONFIG_MISSING', '仓库根目录缺少 valaxy.config.ts，无法修改插件配置')
  const edit = setAddonEnabledInConfig(cfgFile.content, packageName, enabled)
  await persistChanges(req, { pkgFile, cfgFile, nextCfgContent: edit.content })
  await req.ctx.store.addAudit(
    req.account?.username || 'owner',
    enabled ? 'extensions.addon.enable' : 'extensions.addon.disable',
    packageName,
    { changed: edit.changed },
  )
  const view = await getExtensionsView(req)
  return { ...view, result: { addon: packageName, enabled, changed: edit.changed } }
}

export async function uninstallExtension(req, input = {}) {
  const kind = input.kind === 'theme' || input.kind === 'addon' ? input.kind : null
  if (!kind) throw new HttpError(422, 'EXTENSION_KIND_INVALID', 'kind 必须是 theme 或 addon')
  const packageName = normalizeExtensionName(kind, input.name)
  const { pkgFile, cfgFile, pkg } = await readContext(req)
  const installed = listInstalledExtensions(pkg).some((item) => item.name === packageName)
  if (!installed) throw new HttpError(404, 'EXTENSION_NOT_INSTALLED', `${packageName} 尚未安装`)

  let nextCfgContent
  if (kind === 'theme') {
    const info = configAnalysis(cfgFile)
    if (info.theme === themeShortName(packageName)) {
      throw new HttpError(409, 'THEME_IN_USE', '当前正在使用该主题，请先切换到其它主题后再卸载')
    }
  } else if (cfgFile) {
    const edit = setAddonEnabledInConfig(cfgFile.content, packageName, false)
    if (edit.changed) nextCfgContent = edit.content
  }

  const pkgResult = removeExtensionDependency(pkgFile.content, packageName)
  let npmrcFile = null
  let nextNpmrcContent
  if (pkgResult.changed) {
    npmrcFile = await readManagedFile(req, NPMRC_PATH)
    const ensured = ensureNonFrozenInstall(npmrcFile?.content || '')
    if (ensured.changed) nextNpmrcContent = ensured.content
  }
  await persistChanges(req, { pkgFile, cfgFile, npmrcFile, nextPkgContent: pkgResult.content, nextCfgContent, nextNpmrcContent })
  await req.ctx.store.addAudit(req.account?.username || 'owner', 'extensions.uninstall', packageName, { kind })
  const view = await getExtensionsView(req)
  return { ...view, result: { removed: packageName, kind } }
}
