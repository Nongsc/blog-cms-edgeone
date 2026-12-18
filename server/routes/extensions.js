import { Router } from 'express'
import { asyncRoute } from '../http.js'
import {
  getExtensionsView,
  installExtension,
  setAddonEnabled,
  setTheme,
  uninstallExtension,
} from '../services/extensions.js'

/**
 * 主题与插件（Valaxy themes / addons）管理。
 *
 * 与普通内容文件不同，这里允许在受控范围内修改 package.json 的
 * valaxy-theme-* / valaxy-addon-* 依赖，并同步改写 valaxy.config.ts 的
 * theme / addons 字段。所有改动仍先进入草稿集，经人工提交推送后由 Makers 构建生效。
 */
export function createExtensionsRouter() {
  const router = Router()
  router.get('/extensions', asyncRoute(async (req, res) => {
    res.json({ data: await getExtensionsView(req) })
  }))
  router.post('/extensions/install', asyncRoute(async (req, res) => {
    res.json({ data: await installExtension(req, req.body || {}) })
  }))
  router.post('/extensions/theme', asyncRoute(async (req, res) => {
    res.json({ data: await setTheme(req, req.body || {}) })
  }))
  router.post('/extensions/addons', asyncRoute(async (req, res) => {
    res.json({ data: await setAddonEnabled(req, req.body || {}) })
  }))
  router.post('/extensions/uninstall', asyncRoute(async (req, res) => {
    res.json({ data: await uninstallExtension(req, req.body || {}) })
  }))
  return router
}
