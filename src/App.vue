<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import ToastHost from '@/components/ToastHost.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { api } from '@/api/client'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()
const router = useRouter()

function onUnauthorized() {
  auth.reset()
  redirectToLogin()
}

async function redirectToLogin() {
  const current = router.currentRoute.value
  if (current.name !== 'login') {
    await router.push({ name: 'login' })
  }
}

async function loadPublicSite() {
  try {
    const site = await api('/site')
    auth.applySite(site)
  } catch {
    // 登录页仍可用默认品牌。
  }
}

onMounted(() => {
  window.addEventListener('cms:unauthorized', onUnauthorized)
  loadPublicSite()
})

onBeforeUnmount(() => {
  window.removeEventListener('cms:unauthorized', onUnauthorized)
})
</script>

<template>
  <RouterView />
  <ToastHost />
  <ConfirmDialog />
</template>
