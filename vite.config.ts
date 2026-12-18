import { fileURLToPath, URL } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueJsx from '@vitejs/plugin-vue-jsx'
import tailwindcss from '@tailwindcss/vite'
import Icons from 'unplugin-icons/vite'
import svgLoader from 'vite-svg-loader'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const port = Number(env.VITE_PORT || 5173)

  return {
    // vue-pure-admin 的布局、图标（~icons/*）与 Element Plus 主题样式
    plugins: [
      tailwindcss(),
      vue(),
      vueJsx(),
      svgLoader(),
      Icons({ compiler: 'vue3', scale: 1 }),
    ],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    server: {
      port,
      strictPort: true,
      proxy: {
        '/api': {
          target: 'http://127.0.0.1:8787',
          changeOrigin: false,
        },
      },
    },
    optimizeDeps: {
      include: [
        'qs',
        'mitt',
        'dayjs',
        'axios',
        'pinia',
        'vue-types',
        'js-cookie',
        'vue-tippy',
        'pinyin-pro',
        'sortablejs',
        '@vueuse/core',
        '@pureadmin/utils',
        'responsive-storage',
        'element-plus',
        '@pureadmin/table',
      ],
      exclude: ['monaco-editor'],
    },
    build: {
      target: 'es2022',
      sourcemap: false,
      // Monaco 主包约 4.1 MB（gzip ~1.1 MB），远低于 EdgeOne 单文件 25 MB 上限；
      // 它只通过编辑页/草稿页的异步 chunk 加载，不会进入入口 modulepreload（G11）。
      chunkSizeWarningLimit: 5000,
      rollupOptions: {
        output: {
          chunkFileNames: 'static/js/[name]-[hash].js',
          entryFileNames: 'static/js/[name]-[hash].js',
          assetFileNames: 'static/[ext]/[name]-[hash].[ext]',
          manualChunks(id) {
            if (id.includes('node_modules/monaco-editor')) return undefined
            if (id.includes('node_modules/marked') || id.includes('node_modules/dompurify')) return 'markdown'
            return undefined
          },
        },
      },
    },
  }
})
