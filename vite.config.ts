import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: false,
      },
    },
  },
  optimizeDeps: {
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
        // 不手动把 monaco 归并成一个 chunk。Vite 会自动让只被懒加载路由引用的
        // Monaco 代码停留在异步 chunk 中，避免入口 import 把主包提前 modulepreload。
        manualChunks(id) {
          if (id.includes('node_modules/monaco-editor')) return undefined
          if (id.includes('node_modules/marked') || id.includes('node_modules/dompurify')) return 'markdown'
          if (id.includes('node_modules/lucide-vue-next')) return 'icons'
          return undefined
        },
      },
    },
  },
})
