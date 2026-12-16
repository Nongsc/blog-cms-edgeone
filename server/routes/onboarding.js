import { Router } from 'express'
import { asyncRoute } from '../http.js'
import {
  completeOnboarding,
  confirmFramework,
  detectFramework,
  getOnboardingState,
  saveOnboardingStep,
  verifyAndSaveRepo,
} from '../services/onboarding.js'
import { resetOnboarding } from '../services/settings.js'

export function createOnboardingRouter() {
  const router = Router()
  router.get('/onboarding/state', asyncRoute(async (req, res) => {
    res.json({ data: await getOnboardingState(req) })
  }))
  router.post('/onboarding/step', asyncRoute(async (req, res) => {
    res.json({ data: await saveOnboardingStep(req, req.body?.step) })
  }))
  router.post('/onboarding/verify-repo', asyncRoute(async (req, res) => {
    res.json({ data: await verifyAndSaveRepo(req, req.body || {}) })
  }))
  router.post('/onboarding/detect-framework', asyncRoute(async (req, res) => {
    res.json({ data: await detectFramework(req) })
  }))
  router.post('/onboarding/confirm-framework', asyncRoute(async (req, res) => {
    res.json({ data: await confirmFramework(req, req.body || {}) })
  }))
  router.post('/onboarding/complete', asyncRoute(async (req, res) => {
    res.json({ data: await completeOnboarding(req) })
  }))
  router.post('/onboarding/reset', asyncRoute(async (req, res) => {
    res.json({ data: await resetOnboarding(req) })
  }))
  return router
}
