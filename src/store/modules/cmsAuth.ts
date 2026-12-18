import { defineStore } from 'pinia'
import { api } from '@/api/client'

export interface AuthUser {
  id: string
  username: string
}

export interface SiteSettings {
  name: string
  themeColor: string
  layout: string
  logo: string
  favicon: string
}

interface MeResponse {
  user: AuthUser
  csrfToken: string
  site: SiteSettings
  demo: boolean
  origin: string
}

export const useAuthStore = defineStore('auth', {
  state: () => ({
    user: null as AuthUser | null,
    csrfToken: '',
    demo: false,
    site: {
      name: '博客内容管理后台',
      themeColor: '#415fff',
      layout: 'classic',
      logo: '',
      favicon: '/favicon.svg',
    } as SiteSettings,
    ready: false,
    busy: false,
  }),
  getters: {
    isAuthenticated: (state) => Boolean(state.user),
    initials: (state) => (state.user?.username || 'O').slice(0, 1).toUpperCase(),
  },
  actions: {
    applySite(site: SiteSettings) {
      this.site = site
      const color = site.themeColor || '#415fff'
      document.documentElement.style.setProperty('--theme', color)
      document.documentElement.style.setProperty('--theme-light', `${color}16`)
      document.documentElement.style.setProperty('--theme-hover', color)
      // vue-pure-admin / Element Plus 的主题色跟随站点设置
      document.documentElement.style.setProperty('--el-color-primary', color)
      for (let i = 1; i <= 9; i++) {
        document.documentElement.style.setProperty(
          `--el-color-primary-light-${i}`,
          `color-mix(in srgb, ${color} ${Math.max(5, 100 - i * 9)}%, #ffffff)`,
        )
      }
      document.documentElement.style.setProperty('--el-color-primary-dark-2', `color-mix(in srgb, ${color} 80%, #000000)`)
      if (site.name) {
        document.title = site.name
      }
      if (site.favicon) {
        let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
        if (!link) {
          link = document.createElement('link')
          link.rel = 'icon'
          document.head.appendChild(link)
        }
        link.href = site.favicon
      }
    },
    async fetchMe(force = false): Promise<AuthUser | null> {
      if (this.ready && !force && this.user) return this.user
      this.busy = true
      try {
        const data = await api<MeResponse>('/me')
        this.user = data.user
        this.csrfToken = data.csrfToken
        this.demo = data.demo
        this.applySite(data.site)
        return this.user
      } catch {
        this.user = null
        return null
      } finally {
        this.ready = true
        this.busy = false
      }
    },
    async login(username: string, password: string, remember = false): Promise<AuthUser> {
      const data = await api<{ user: AuthUser; csrfToken: string }>('/auth/login', {
        method: 'POST',
        body: { username, password, remember },
      })
      this.user = data.user
      this.csrfToken = data.csrfToken
      await this.fetchMe(true)
      return data.user
    },
    async setupOwner(username: string, password: string, setupToken: string): Promise<AuthUser> {
      const data = await api<{ user: AuthUser; csrfToken: string }>('/setup/owner', {
        method: 'POST',
        body: { username, password, setupToken },
      })
      this.user = data.user
      this.csrfToken = data.csrfToken
      await this.fetchMe(true)
      return data.user
    },
    async logout() {
      try {
        await api('/auth/logout', { method: 'POST' })
      } catch {
        // 即使会话已失效也清空本地状态。
      }
      this.reset()
    },
    reset() {
      this.user = null
      this.csrfToken = ''
      this.ready = false
    },
  },
})
