import { parse } from '@babel/parser'
import { HttpError } from '../http.js'

/**
 * Valaxy 主题与插件（addons）的最小源码分析 / 改写工具。
 *
 * - 主题：valaxy.config.ts 中对象字面量的 `theme: 'yun'`（字符串）。
 * - 插件：`addons: ['valaxy-addon-x', ['valaxy-addon-y', {...}], addonWaline({...})]`
 *   （字符串简写、数组简写、从 valaxy-addon-* 导入的函数调用都识别）。
 *
 * 只做定位与文本替换，不执行用户配置，也不会重写无关代码。
 */

export const ADDON_PACKAGE_PREFIX = 'valaxy-addon-'
export const THEME_PACKAGE_PREFIX = 'valaxy-theme-'

const CONFIG_CALLS = new Set(['defineValaxyConfig', 'defineConfig'])
const UNWRAP_TYPES = new Set([
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'ParenthesizedExpression',
  'TSInstantiationExpression',
])

function parseConfigAst(source) {
  try {
    return parse(String(source ?? ''), {
      sourceType: 'module',
      allowAwaitOutsideFunction: true,
      allowReturnOutsideFunction: false,
      plugins: ['typescript', 'decorators-legacy', 'importAttributes'],
    })
  } catch (error) {
    const firstLine = String(error?.message || 'TypeScript 语法错误').split('\n')[0]
    throw new HttpError(422, 'CONFIG_PARSE_ERROR', `valaxy.config.ts 语法解析失败：${firstLine}`)
  }
}

function unwrapNode(node) {
  let current = node
  while (current && UNWRAP_TYPES.has(current.type)) current = current.expression
  return current
}

function callName(node) {
  const callee = node?.callee
  if (!callee) return ''
  if (callee.type === 'Identifier') return callee.name
  if (callee.type === 'MemberExpression' && !callee.computed && callee.property?.type === 'Identifier') return callee.property.name
  return ''
}

function findConfigObject(ast) {
  let found = null
  const visit = (node) => {
    if (!node || typeof node !== 'object' || found) return
    if (Array.isArray(node)) {
      for (const item of node) {
        visit(item)
        if (found) return
      }
      return
    }
    if (typeof node.type !== 'string') return
    if (node.type === 'CallExpression' && CONFIG_CALLS.has(callName(node)) && node.arguments?.length) {
      const argument = unwrapNode(node.arguments[0])
      if (argument?.type === 'ObjectExpression') {
        found = argument
        return
      }
    }
    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'start' || key === 'end' || key === 'extra' || key === 'type') continue
      if (key.endsWith('Comments')) continue
      const child = node[key]
      if (child && typeof child === 'object') {
        visit(child)
        if (found) return
      }
    }
  }
  visit(ast.program || ast)
  return found
}

function propertyName(property) {
  if (!property || property.computed) return ''
  const key = property.key
  if (!key) return ''
  if (key.type === 'Identifier') return key.name
  if (key.type === 'StringLiteral') return key.value
  return ''
}

function findProperty(objectNode, name) {
  return (objectNode.properties || []).find((property) => {
    if (property.type !== 'ObjectProperty') return false
    return propertyName(property) === name
  })
}

function collectAddonImports(ast) {
  const imports = {}
  for (const statement of ast.program?.body || []) {
    if (statement.type !== 'ImportDeclaration') continue
    const source = statement.source?.value
    if (typeof source !== 'string' || !source.startsWith(ADDON_PACKAGE_PREFIX)) continue
    for (const specifier of statement.specifiers || []) {
      if (specifier.local?.name) imports[specifier.local.name] = source
    }
  }
  return imports
}

function resolveAddonName(element, imports) {
  const node = unwrapNode(element)
  if (!node) return null
  if (node.type === 'StringLiteral') {
    return node.value.startsWith(ADDON_PACKAGE_PREFIX) ? node.value : null
  }
  if (node.type === 'ArrayExpression') {
    const first = unwrapNode(node.elements?.[0])
    if (first?.type === 'StringLiteral' && first.value.startsWith(ADDON_PACKAGE_PREFIX)) return first.value
    return null
  }
  if (node.type === 'CallExpression') {
    const callee = node.callee
    let local = null
    if (callee?.type === 'Identifier') local = callee.name
    else if (callee?.type === 'MemberExpression' && callee.object?.type === 'Identifier') local = callee.object.name
    if (local && imports[local]) return imports[local]
    return null
  }
  if (node.type === 'ObjectExpression') {
    const nameProperty = findProperty(node, 'name')
    if (nameProperty) {
      const value = unwrapNode(nameProperty.value)
      if (value?.type === 'StringLiteral' && value.value.startsWith(ADDON_PACKAGE_PREFIX)) return value.value
    }
  }
  return null
}

function literalThemeValue(valueNode) {
  const node = unwrapNode(valueNode)
  if (!node) return null
  if (node.type === 'StringLiteral') return node.value
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis.map((quasi) => quasi.value.cooked ?? quasi.value.raw).join('')
  }
  return null
}

/**
 * 返回配置中可读的主题 / 插件状态。
 * 无法定位 `defineValaxyConfig({...})`（或 `defineConfig({...})`）时 found=false。
 */
export function analyzeValaxyConfig(source) {
  const ast = parseConfigAst(source)
  const object = findConfigObject(ast)
  if (!object) {
    return {
      found: false,
      theme: null,
      themePropFound: false,
      themeEditable: false,
      addons: [],
      addonsPropFound: false,
      addonsEditable: false,
    }
  }
  const imports = collectAddonImports(ast)
  const themeProp = findProperty(object, 'theme')
  let theme = null
  let themeEditable = false
  if (themeProp) {
    const value = unwrapNode(themeProp.value)
    theme = literalThemeValue(value)
    themeEditable = theme !== null && (value?.type === 'StringLiteral' || value?.type === 'TemplateLiteral')
  }

  const addonsProp = findProperty(object, 'addons')
  const addons = []
  let addonsEditable = false
  if (addonsProp) {
    const value = unwrapNode(addonsProp.value)
    if (value?.type === 'ArrayExpression') {
      addonsEditable = true
      ;(value.elements || []).forEach((element, index) => {
        if (!element) return
        const name = resolveAddonName(element, imports)
        if (name) addons.push({ name, index })
      })
    }
  }

  return {
    found: true,
    theme,
    themePropFound: Boolean(themeProp),
    themeEditable,
    addons,
    addonsPropFound: Boolean(addonsProp),
    addonsEditable,
  }
}

function insertObjectProperty(source, objectNode, text) {
  // objectNode.start 指向 '{'，直接在它后面插入一行属性（保留原对象其余文本）。
  const position = objectNode.start + 1
  return `${source.slice(0, position)}\n  ${text}${source.slice(position)}`
}

/** 把 valaxy.config.ts 的 theme 字段改成字符串（短名，如 yun）。 */
export function setThemeInConfig(source, theme) {
  const normalized = String(theme || '').trim()
  if (!/^[a-z0-9][a-z0-9-]*$/.test(normalized)) {
    throw new HttpError(422, 'THEME_NAME_INVALID', '主题名只能是小写字母、数字和连字符')
  }
  const ast = parseConfigAst(source)
  const object = findConfigObject(ast)
  if (!object) throw new HttpError(422, 'CONFIG_SHAPE', '无法在 valaxy.config.ts 中定位 defineValaxyConfig({...}) 配置对象')
  const property = findProperty(object, 'theme')
  if (!property) {
    return { content: insertObjectProperty(source, object, `theme: ${JSON.stringify(normalized)},`), changed: true }
  }
  const value = unwrapNode(property.value)
  const current = literalThemeValue(value)
  if (current === null) {
    throw new HttpError(422, 'CONFIG_THEME_UNEDITABLE', '当前 valaxy.config.ts 的 theme 不是字符串字面量（旧式主题函数写法），请先在「站点配置」源码中手动调整')
  }
  if (current === normalized) return { content: source, changed: false }
  return {
    content: `${source.slice(0, value.start)}${JSON.stringify(normalized)}${source.slice(value.end)}`,
    changed: true,
  }
}

/**
 * 启用 / 停用插件。启用时写入字符串简写 `'valaxy-addon-xxx'`；
 * 停用时移除解析到该包的数组元素（字符串、数组简写或对应导入的函数调用）。
 */
export function setAddonEnabledInConfig(source, name, enabled) {
  const packageName = String(name || '').trim()
  if (!packageName.startsWith(ADDON_PACKAGE_PREFIX)) {
    throw new HttpError(422, 'ADDON_NAME_INVALID', `插件包名必须以 ${ADDON_PACKAGE_PREFIX} 开头`)
  }
  const ast = parseConfigAst(source)
  const object = findConfigObject(ast)
  if (!object) throw new HttpError(422, 'CONFIG_SHAPE', '无法在 valaxy.config.ts 中定位 defineValaxyConfig({...}) 配置对象')
  const property = findProperty(object, 'addons')
  if (!property) {
    if (!enabled) return { content: source, changed: false }
    return { content: insertObjectProperty(source, object, `addons: [${JSON.stringify(packageName)}],`), changed: true }
  }
  const array = unwrapNode(property.value)
  if (array?.type !== 'ArrayExpression') {
    throw new HttpError(422, 'CONFIG_ADDONS_UNEDITABLE', 'valaxy.config.ts 中的 addons 不是数组字面量，请先在源码中手动调整')
  }
  const imports = collectAddonImports(ast)
  const elements = (array.elements || []).filter(Boolean)
  const names = elements.map((element) => resolveAddonName(element, imports))
  const currentTexts = elements.map((element) => source.slice(element.start, element.end))

  let nextTexts
  if (enabled) {
    if (names.includes(packageName)) return { content: source, changed: false }
    nextTexts = [...currentTexts, JSON.stringify(packageName)]
  } else {
    if (!names.includes(packageName)) return { content: source, changed: false }
    nextTexts = currentTexts.filter((_, index) => names[index] !== packageName)
  }
  const nextArray = `[${nextTexts.join(', ')}]`
  return {
    content: `${source.slice(0, array.start)}${nextArray}${source.slice(array.end)}`,
    changed: true,
  }
}
