import fs from 'node:fs'
import dotenv from 'dotenv'
import app from './app.js'
import { env, isDemo } from './env.js'

// 依次读取 .env.local 与 .env；已存在的 shell 环境变量优先（dotenv 默认不覆盖）。
dotenv.config({ path: ['.env.local', '.env'], quiet: true })

const crashLog = '.local-api-errors.log'
// uncaughtExceptionMonitor 只记录、不改变 Node 的退出行为。Windows 下 node --watch
// 曾在子进程退出时只显示 "Failed running" 而丢失错误上下文，因此本地额外落一份日志。
process.on('uncaughtExceptionMonitor', (error, origin) => {
  try {
    fs.appendFileSync(
      crashLog,
      `\n[${new Date().toISOString()}] ${origin}\n${error?.stack || error}\n`,
      'utf8',
    )
  } catch {
    // 本地日志失败不影响默认的进程退出/控制台输出。
  }
})

const port = Number(env('PORT', '8787'))
const host = env('HOST', '127.0.0.1')

// 本地开发允许两种访问方式：Vite 代理 /api -> 本服务；或直接访问本服务。
const server = app.listen(port, host, () => {
  const mode = isDemo() ? 'DEMO（内存数据库 + 示例仓库，数据重启即清空）' : 'PRODUCTION'
  console.log(`[api] listening on http://${host}:${port}  mode=${mode}`)
  if (isDemo()) {
    console.log('[api] 首次访问请在登录页创建管理员账号；演示模式不提供默认口令。')
  }
})

server.on('error', (error) => {
  console.error('[api] failed to start:', error.message)
  process.exitCode = 1
})
