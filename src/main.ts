import App from './App.vue'
import router from './router'
import { setupStore } from '@/store'
import { getPlatformConfig } from './config'
import { MotionPlugin } from '@vueuse/motion'
import { createApp, type Directive } from 'vue'
import { useElementPlus } from '@/plugins/elementPlus'
import { injectResponsiveStorage } from '@/utils/responsive'

import Table from '@pureadmin/table'

// vue-pure-admin 样式：重置、公共样式、Tailwind、Element Plus
import './style/reset.scss'
import './style/index.scss'
import './style/tailwind.css'
import 'element-plus/dist/index.css'
// Element Plus 暗色 CSS 变量使用预编译 CSS，不再编译其 SCSS 源码（避免 color.alpha() 弃用警告）
import 'element-plus/theme-chalk/dark/css-vars.css'
// CMS 页面骨架工具类（卡片/表格/表单/弹窗等一律使用 Element Plus 与 vue-pure-admin 组件）
import './styles/cms.css'
// 字体图标
import './assets/iconfont/iconfont.js'
import './assets/iconfont/iconfont.css'

const app = createApp(App)

// 自定义指令（vue-pure-admin: copy / auth / perms / longpress / ripple / optimize）
import * as directives from '@/directives'
Object.keys(directives).forEach(key => {
  app.directive(key, (directives as { [key: string]: Directive })[key])
})

// 全局注册 @iconify/vue 图标库
import { IconifyIconOffline, IconifyIconOnline, FontIcon } from './components/ReIcon'
app.component('IconifyIconOffline', IconifyIconOffline)
app.component('IconifyIconOnline', IconifyIconOnline)
app.component('FontIcon', FontIcon)

// 全局注册按钮级别权限组件
import { Auth } from '@/components/ReAuth'
import { Perms } from '@/components/RePerms'
app.component('Auth', Auth)
app.component('Perms', Perms)

// 全局注册 vue-tippy
import 'tippy.js/dist/tippy.css'
import 'tippy.js/themes/light.css'
import VueTippy from 'vue-tippy'
app.use(VueTippy)

getPlatformConfig(app).then(async config => {
  setupStore(app)
  app.use(router)
  await router.isReady()
  injectResponsiveStorage(app, config)
  app.use(MotionPlugin).use(useElementPlus).use(Table)
  app.mount('#app')
})
