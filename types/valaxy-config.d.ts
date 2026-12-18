/**
 * 本地打包的 Valaxy 配置类型，供 Monaco addExtraLib 注入。
 * 覆盖 Valaxy 核心与常见 Yun 主题配置键；刻意不为 theme config 添加索引签名，
 * 这样拼写错误（如 searchProvder）会触发 TS2353/TS2561 诊断。
 */
interface ImportMetaEnv {
  readonly [key: string]: string | boolean | undefined
  readonly MODE: string
  readonly DEV: boolean
  readonly PROD: boolean
  readonly SSR: boolean
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare const process: {
  env: Record<string, string | undefined>
  cwd(): string
  platform: string
  version: string
  argv: string[]
  [key: string]: unknown
}

declare module 'node:path' {
  const path: any
  export default path
  export function resolve(...parts: string[]): string
  export function join(...parts: string[]): string
  export function dirname(value: string): string
}

declare module 'path' {
  export * from 'node:path'
  export { default } from 'node:path'
}

declare module 'valaxy' {
  export interface ValaxyNavigationItem {
    text: string
    path: string
    icon?: string
    target?: string
    activeMatch?: string
  }

  export interface ValaxyRuntimeConfig {
    nav?: ValaxyNavigationItem[]
    featuredPostCount?: number
    searchProvider?: 'pagefind' | 'minisearch' | false
    preservePath?: boolean
    pages?: unknown
    footer?: unknown
    socialLinks?: unknown
    author?: unknown
    comment?: unknown
    statistics?: unknown
    sponsor?: unknown
    lastUpdated?: boolean
    outline?: unknown
    postList?: unknown
    article?: unknown
    pagination?: unknown
    reward?: unknown
    valaxy?: unknown
  }

  export interface ValaxyThemeConfig {
    config?: ValaxyRuntimeConfig
    pkg?: Record<string, unknown>
    [key: string]: unknown
  }

  export interface ValaxyAuthor {
    name?: string
    email?: string
    link?: string
    avatar?: string
    [key: string]: unknown
  }

  export interface SiteConfig {
    title?: string
    subtitle?: string
    author?: string | ValaxyAuthor
    url?: string
    description?: string
    lang?: string
    languages?: string[]
    theme?: string
    mode?: 'light' | 'dark' | 'auto'
    timezone?: string
    keywords?: string[]
    social?: unknown[]
    search?: unknown
    sponsor?: unknown
    [key: string]: unknown
  }

  export interface ValaxyConfig<TThemeConfig = ValaxyThemeConfig> {
    devtools?: boolean
    siteConfig?: SiteConfig
    config?: ValaxyRuntimeConfig
    theme?: string | Record<string, unknown> | ((...args: never[]) => unknown)
    themeConfig?: TThemeConfig
    runtimeConfig?: Record<string, unknown>
    /** 插件：字符串简写 / [包名, options] / addonXxx(options) 调用结果 */
    addons?: unknown[] | Record<string, unknown>
    modules?: unknown[] | Record<string, unknown>
    markdown?: Record<string, unknown>
    vite?: Record<string, unknown>
    build?: Record<string, unknown>
    vue?: Record<string, unknown>
    hooks?: Record<string, unknown>
    unocss?: Record<string, unknown>
    define?: Record<string, unknown>
    [key: string]: unknown
  }

  export function defineConfig(config: ValaxyConfig | (() => ValaxyConfig)): ValaxyConfig
  export function defineValaxyConfig<TThemeConfig = ValaxyThemeConfig>(
    config: ValaxyConfig<TThemeConfig> | (() => ValaxyConfig<TThemeConfig>),
  ): ValaxyConfig<TThemeConfig>
  export function defineSiteConfig(config: SiteConfig): SiteConfig
}

declare module '@valaxyjs/theme-yun' {
  import type { ValaxyRuntimeConfig, ValaxyThemeConfig, ValaxyNavigationItem } from 'valaxy'
  export interface ValaxyThemeYunOptions {
    config?: ValaxyRuntimeConfig
    [key: string]: unknown
  }
  /** Valaxy 1.x 的 `defineValaxyConfig<UserThemeConfig>({ theme: 'yun', themeConfig })` 形态。 */
  export interface UserThemeConfig extends ValaxyThemeConfig {
    banner?: {
      enable?: boolean
      title?: string
      subtitle?: string
      [key: string]: unknown
    }
    pages?: Array<{
      name: string
      url: string
      icon?: string
      color?: string
      [key: string]: unknown
    }>
    footer?: {
      since?: number
      beian?: {
        enable?: boolean
        icp?: string
        police?: string
        [key: string]: unknown
      }
      [key: string]: unknown
    }
    nav?: ValaxyNavigationItem[]
    [key: string]: unknown
  }
  export function ValaxyThemeYun(options?: ValaxyThemeYunOptions): Record<string, unknown>
  export default ValaxyThemeYun
}

declare module '@valaxyjs/theme-yun/client' {
  export * from '@valaxyjs/theme-yun'
}

declare module '@valaxyjs/theme-yun/types' {
  export * from '@valaxyjs/theme-yun'
}

declare module 'valaxy/client' {
  export * from 'valaxy'
}

declare module 'valaxy-theme-yun' {
  export * from '@valaxyjs/theme-yun'
  export { default } from '@valaxyjs/theme-yun'
}
