import { Router } from 'express'
import { asyncRoute, getOrigin } from '../http.js'
import {
  clearSession,
  createOwner,
  issueCsrf,
  login,
  setupStatus,
  updateAccount,
  CSRF_COOKIE,
} from '../services/auth.js'
import { getSiteSetting } from '../services/context.js'

export function createPublicAuthRouter() {
  const router = Router()

  router.get('/setup/status', asyncRoute(async (req, res) => {
    const status = req.ctx?.store
      ? await setupStatus(req.ctx.store)
      : {
          firstRun: false,
          dbReady: false,
          error: req.ctx?.storeError?.message || '数据存储不可用',
          demo: false,
          setupTokenRequired: true,
          onboardingCompleted: false,
          repoConfigured: false,
        }
    res.json({ data: status })
  }))

  router.post('/setup/owner', asyncRoute(async (req, res) => {
    const result = await createOwner(req, res, req.body || {})
    res.status(201).json({ data: result })
  }))

  router.post('/auth/login', asyncRoute(async (req, res) => {
    const result = await login(req, res, req.body || {})
    res.json({ data: result })
  }))

  return router
}

export function createAccountRouter() {
  const router = Router()

  router.post('/auth/logout', asyncRoute(async (req, res) => {
    const store = req.ctx?.store
    if (store) await store.addAudit(req.account?.username || 'owner', 'auth.logout', req.account?.id || '', {})
    clearSession(req, res)
    res.json({ data: { loggedOut: true } })
  }))

  router.get('/me', asyncRoute(async (req, res) => {
    const site = await getSiteSetting()
    let csrfToken = req.cookies?.[CSRF_COOKIE]
    if (!csrfToken) csrfToken = issueCsrf(req, res)
    res.json({
      data: {
        user: { id: req.account.id, username: req.account.username },
        csrfToken,
        site,
        demo: Boolean(req.ctx?.store?.mode === 'demo'),
        origin: getOrigin(req),
      },
    })
  }))

  router.put('/settings/account', asyncRoute(async (req, res) => {
    const result = await updateAccount(req, res, req.body || {})
    res.json({ data: result })
  }))

  router.post('/auth/csrf', asyncRoute(async (req, res) => {
    const token = issueCsrf(req, res)
    res.json({ data: { csrfToken: token } })
  }))

  return router
}
