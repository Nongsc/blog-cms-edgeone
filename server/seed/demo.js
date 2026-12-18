import crypto from 'node:crypto'
import { readPost } from '../services/file-engine.js'
import { dateToIso, inferStatus, parseContract } from '../services/schema.js'

export const DEMO_HEAD = '8f3a2c1d4e5f60718293a4b5c6d7e8f901234567'

export function gitBlobSha(content) {
  return crypto.createHash('sha1').update(`blob ${Buffer.byteLength(content)}\0${content}`).digest('hex')
}

export function shortSha(sha) {
  return String(sha || '').slice(0, 7)
}

const demoMedia = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    cosKey: 'blog/2026/12/monaco-worker-split.png',
    publicUrl: '/demo-media/monaco-worker-split.png',
    originalName: 'monaco-worker-split.png',
    mime: 'image/png',
    bytes: 101788,
    width: 1440,
    height: 900,
    alt: 'Monaco worker 分包示意图',
    uploadedAt: '2026-12-13T08:20:00.000Z',
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    cosKey: 'blog/2026/12/hexo2valaxy-cover.png',
    publicUrl: '/demo-media/hexo2valaxy-cover.png',
    originalName: 'hexo2valaxy-cover.png',
    mime: 'image/png',
    bytes: 49285,
    width: 1280,
    height: 720,
    alt: '从 Hexo 迁移到 Valaxy',
    uploadedAt: '2026-12-14T12:10:00.000Z',
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    cosKey: 'blog/2026/12/makers-node-version.png',
    publicUrl: '/demo-media/makers-node-version.png',
    originalName: 'makers-node-version.png',
    mime: 'image/png',
    bytes: 42462,
    width: 1024,
    height: 640,
    alt: 'EdgeOne Makers Node 版本',
    uploadedAt: '2026-12-15T03:05:00.000Z',
  },
  {
    id: '44444444-4444-4444-8444-444444444444',
    cosKey: 'blog/2026/12/cos-sts-flow.png',
    publicUrl: '/demo-media/cos-sts-flow.png',
    originalName: 'cos-sts-flow.png',
    mime: 'image/png',
    bytes: 89863,
    width: 1600,
    height: 900,
    alt: 'COS STS 直传流程',
    uploadedAt: '2026-12-15T09:12:00.000Z',
  },
  {
    id: '55555555-5555-4555-8555-555555555555',
    cosKey: 'blog/2026/12/banner-2026-12.png',
    publicUrl: '/demo-media/banner-2026-12.png',
    originalName: 'banner-2026-12.png',
    mime: 'image/png',
    bytes: 164823,
    width: 1920,
    height: 1080,
    alt: '十二月写作计划',
    uploadedAt: '2026-12-16T01:40:00.000Z',
  },
  {
    id: '66666666-6666-4666-8666-666666666666',
    cosKey: 'blog/2026/12/daily-1215.png',
    publicUrl: '/demo-media/daily-1215.png',
    originalName: 'daily-1215.png',
    mime: 'image/png',
    bytes: 64145,
    width: 1080,
    height: 1440,
    alt: '日常记录',
    uploadedAt: '2026-12-15T14:00:00.000Z',
  },
]

function post({
  path, title, slug, date, status, tags, categories, description, cover, body, draft = false, extra = '',
}) {
  // Valaxy 1.0 的 cover 是单个图片 URL 字符串；这里兼容传入对象元数据时只取 src。
  const coverUrl = typeof cover === 'string' ? cover : cover?.src
  return {
    path,
    content: `---\ntitle: ${JSON.stringify(title)}\nslug: ${JSON.stringify(slug)}\ndate: ${date}\nstatus: ${status}\ntags:\n${tags.map((tag) => `  - ${JSON.stringify(tag)}`).join('\n')}\ncategories:\n${categories.map((category) => `  - ${JSON.stringify(category)}`).join('\n')}\ndescription: ${JSON.stringify(description)}\ncover: ${JSON.stringify(coverUrl)}\ndraft: ${draft}\npin: false\ncomment: true\n${extra}---\n${body}`,
  }
}

function createFiles() {
  const posts = [
    post({
      path: 'pages/posts/monaco-vue3.md',
      title: 'Monaco Editor 在 Vue3 中的按需加载',
      slug: 'monaco-vue3',
      date: '2026-12-15 09:30',
      status: 'published',
      tags: ['Vue3', 'Monaco'],
      categories: ['技术/前端'],
      description: '把约 4MB 的 Monaco Editor 从首屏剥离：路由懒加载、按需引入 API、worker 独立分包，以及 Vue3 中的组件封装实践。',
      cover: { src: '/demo-media/monaco-worker-split.png', width: 1440, height: 900, alt: 'Monaco worker 分包示意图' },
      body: `\n# Monaco Editor 在 Vue3 中的按需加载\n\n博客后台的编辑页不需要和登录页抢首屏。Monaco 全量引入约 4MB，因此我们把它拆成三件事：路由级懒加载、只引入 \`editor.api\`、worker 独立 bundle。\n\n## 为什么不用全量引入\n\n全量 \`monaco-editor\` 会带上上百种语言贡献，而这里只用到 TypeScript、YAML、Markdown 和 JSON。\n\n![Monaco worker 分包示意图](/demo-media/monaco-worker-split.png)\n\n\`\`\`ts\nimport * as monaco from 'monaco-editor/esm/vs/editor/editor.api'\nimport EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'\nimport TsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker'\n\`\`\`\n\n## 诊断不等于构建成功\n\n编辑器内的类型检查是本地第一道防线；配置真正能不能构建，仍然要以 Makers Webhook 回传的部署结果为准。\n\n| 阶段 | 能发现什么 |\n| --- | --- |\n| Monaco 诊断 | 语法错误、类型错误 |\n| Makers 构建 | 配置组合与依赖问题 |\n| Webhook | 最终的 succeeded / failed |\n`,
    }),
    post({
      path: 'pages/posts/hexo2valaxy.md',
      title: '从 Hexo 迁移到 Valaxy 的完整记录',
      slug: 'hexo2valaxy',
      date: '2026-12-14 21:30',
      status: 'draft',
      tags: ['Valaxy', '迁移'],
      categories: ['技术/前端'],
      description: '迁移前我纠结了两周，真正麻烦的不是主题生态，而是静态资源路径与 frontmatter 字段名差异。',
      cover: { src: '/demo-media/hexo2valaxy-cover.png', width: 1280, height: 720, alt: '从 Hexo 迁移到 Valaxy' },
      draft: true,
      extra: 'starter: true\n',
      body: `\n# 从 Hexo 迁移到 Valaxy 的完整记录\n\n迁移前我纠结了两周，主要是怕主题生态对不上。实际做完发现真正麻烦的是**静态资源路径**，而不是主题。frontmatter 的字段名差异才是隐形成本。\n\n## 为什么迁移\n\n- Hexo 的构建速度在 300 篇以后开始明显变慢\n- 我想在文章里直接写 Vue 组件\n- Valaxy 的配置热更新对写作体验帮助很大\n\n## 目录对照\n\n| 原路径 | 新路径 |\n| --- | --- |\n| source/_posts | pages/posts |\n| _config.yml | valaxy.config.ts |\n\n> 本文仍在草稿中，等迁移全部完成后再发布。\n`,
    }),
    post({
      path: 'pages/posts/makers-node.md',
      title: 'EdgeOne Makers 部署踩坑：Node 版本',
      slug: 'makers-node',
      date: '2026-12-16 10:00',
      status: 'pending',
      tags: ['Makers', '部署'],
      categories: ['技术/运维'],
      description: 'Makers 预装 Node 版本有固定清单。构建机与本地版本不一致时，失败信息往往发生在构建结束前，排查成本很高。',
      cover: { src: '/demo-media/makers-node-version.png', width: 1024, height: 640, alt: 'EdgeOne Makers Node 版本' },
      body: `\n# EdgeOne Makers 部署踩坑：Node 版本\n\n把 \`edgeone.json\` 的 \`nodeVersion\` 锁到平台预装列表里，比追着本地版本跑要省心得多。\n\n![EdgeOne Makers Node 版本](/demo-media/makers-node-version.png)\n\n## 排查线索\n\n1. 构建日志里先看 Node 版本\n2. 检查 \`engines\` 与 pnpm 版本\n3. 最后才怀疑依赖\n\n等待审稿。\n`,
    }),
    post({
      path: 'pages/posts/cos-sts.md',
      title: 'COS 服务端签名与前端直传',
      slug: 'cos-sts',
      date: '2026-12-10 08:00',
      status: 'published',
      tags: ['COS', '部署', 'Vue3'],
      categories: ['技术/运维'],
      description: '图片不再经云函数中转：服务端生成随机 Key 与最小权限 STS 临时密钥，浏览器直传腾讯云 COS，并做引用保护删除。',
      cover: { src: '/demo-media/cos-sts-flow.png', width: 1600, height: 900, alt: 'COS STS 直传流程' },
      body: `\n# COS 服务端签名与前端直传\n\n图片上传最大的风险不是文件大，而是路径由客户端决定。由服务端生成随机 Key，再把 PutObject 权限缩到一个前缀下，才能避免覆盖已有对象。\n\n![COS STS 直传流程](/demo-media/cos-sts-flow.png)\n\n## 三步测试\n\n1. HeadBucket 确认存储桶可访问\n2. 试传探针对象，验证密钥具备写入权限\n3. 通过自定义域名把对象读回来\n\n> 自定义域名是必填项。2024-01-01 之后创建的桶不支持默认域名浏览器预览。\n`,
    }),
    {
      path: 'pages/about.md',
      content: `---\ntitle: "关于我"\nslug: about\ndate: 2026-08-02 12:00\nstatus: published\ntags: []\ncategories: []\ndescription: "写代码，也写过程。这里记录 Vue、Valaxy、边缘部署与一些不务正业的折腾。"\ndraft: false\n---\n\n# 关于我\n\n你好，我是这个博客的作者。这里记录前端、边缘部署和一些日常折腾。\n\n- GitHub：yourname\n- 站点：example.com\n`,
    },
  ]

  const files = new Map()
  for (const item of posts) files.set(item.path, item.content)

  files.set(
    'valaxy.config.ts',
    `import type { UserThemeConfig } from 'valaxy-theme-yun'\nimport { defineValaxyConfig } from 'valaxy'\n\nexport default defineValaxyConfig<UserThemeConfig>({\n  theme: 'yun',\n  themeConfig: {\n    banner: {\n      enable: true,\n      title: '云上笔记',\n    },\n    nav: [\n      { text: '首页', path: '/' },\n      { text: '文章', path: '/posts/' },\n      { text: '图集', path: '/gallery/' },\n    ],\n    featuredPostCount: 6,\n    searchProvider: 'pagefind',\n  },\n})\n`,
  )
  // 与真实博客仓库一致的 .npmrc（主题 / 插件管理会在需要时追加 frozen-lockfile=false）。
  files.set('.npmrc', 'shamefully-hoist=true\nstrict-peer-dependencies=false\n')
  // 主题与插件管理会读取 package.json 的依赖，并只允许修改 valaxy-theme-* / valaxy-addon-*。
  files.set(
    'package.json',
    `${JSON.stringify({
      name: 'demo-valaxy-blog',
      type: 'module',
      version: '0.0.0',
      private: true,
      scripts: {
        build: 'valaxy build --ssg',
        dev: 'valaxy',
        serve: 'vite preview',
      },
      dependencies: {
        valaxy: '1.0.0-rc.16',
        'valaxy-theme-yun': '1.0.0-rc.16',
      },
      devDependencies: {
        typescript: '^5.9.3',
      },
    }, null, 2)}\n`,
  )
  files.set(
    'site.config.ts',
    `import { defineSiteConfig } from 'valaxy'\n\nexport default defineSiteConfig({\n  title: '云上笔记',\n  subtitle: 'Vue · Valaxy · EdgeOne',\n  author: 'Owner',\n  url: 'https://blog.example.com',\n  description: '记录前端、Valaxy 与边缘部署。',\n  lang: 'zh-CN',\n  theme: 'yun',\n})\n`,
  )
  files.set(
    'schema/frontmatter.yaml',
    `version: 1\nfields:\n  title:\n    label: 标题\n    type: string\n    required: true\n    min: 1\n    max: 120\n  slug:\n    label: slug\n    type: string\n    pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$'\n    hint: 小写字母、数字与连字符\n  date:\n    label: 发布日期\n    type: datetime\n    required: true\n  status:\n    label: 状态\n    type: enum\n    default: draft\n    values: [draft, pending, published, archived]\n  categories:\n    label: 分类\n    type: string[]\n  tags:\n    label: 标签\n    type: string[]\n  description:\n    label: 摘要\n    type: string\n    max: 160\n  cover:\n    label: 封面\n    type: string\n  draft:\n    label: 草稿\n    type: boolean\n  pin:\n    label: 置顶\n    type: boolean\n  comment:\n    label: 评论\n    type: boolean\n`,
  )
  files.set(
    'schema/taxonomy.yaml',
    `tags:\n  - Valaxy\n  - Monaco\n  - Makers\n  - COS\n  - 部署\n  - 迁移\ncategories:\n  - 技术/前端\n  - 技术/运维\n  - 随笔\n  - 阅读\n`,
  )
  return { files, posts }
}

export function createDemoSeed() {
  const now = Date.now()
  const { files, posts } = createFiles()
  const fileShas = new Map()
  for (const [path, content] of files) fileShas.set(path, gitBlobSha(content))

  const contract = parseContract(files.get('schema/frontmatter.yaml'))
  const indexRows = []
  for (const item of posts) {
    const path = item.path
    const parsed = readPost(item.content)
    const data = parsed.data
    const slug = String(data.slug || path.split('/').pop().replace(/\.md$/, ''))
    indexRows.push({
      id: crypto.randomUUID(),
      collection: path.startsWith('pages/posts/') ? 'posts' : 'pages',
      repo_path: path,
      slug,
      title: String(data.title || slug),
      status: inferStatus(data),
      pub_date: dateToIso(data.date) || new Date(now).toISOString(),
      upd_date: null,
      body_md: parsed.body,
      frontmatter: data,
      content_sha: fileShas.get(path),
      source_commit: DEMO_HEAD,
      indexed_at: new Date(now).toISOString(),
    })
  }

  const repoConfigPath = 'schema/taxonomy.yaml'
  const mediaRows = demoMedia.map((item, index) => ({
    id: item.id,
    cos_key: item.cosKey,
    public_url: item.publicUrl,
    original_name: item.originalName,
    mime: item.mime,
    bytes: item.bytes,
    width: item.width,
    height: item.height,
    alt: item.alt,
    ref_count: [2, 1, 1, 1, 0, 0][index] ?? 0,
    status: 'active',
    uploaded_at: item.uploadedAt,
  }))

  const hoursAgo = (value) => new Date(now - value * 3600 * 1000).toISOString()
  const pushLogs = [
    {
      id: 1,
      commit_sha: DEMO_HEAD,
      message: 'feat(post): 新增 Monaco 按需加载实践',
      files: ['pages/posts/monaco-vue3.md', 'pages/posts/hexo2valaxy.md', 'valaxy.config.ts'],
      pushed_at: hoursAgo(0.2),
      deploy_status: 'succeeded',
      deployment_id: 'demo-deploy-1001',
      deploy_event_at: hoursAgo(0.2),
      deploy_note: '构建成功，已上线',
      reverted: false,
    },
    {
      id: 2,
      commit_sha: 'e1c47b9d0a2f4c6e8b1d3f5a7c9e0b2d4f6a8c1e',
      message: 'fix(media): 修正图片 alt 缺失',
      files: ['pages/posts/cos-sts.md'],
      pushed_at: hoursAgo(0.05),
      deploy_status: 'building',
      deployment_id: 'demo-deploy-1002',
      deploy_event_at: hoursAgo(0.05),
      deploy_note: '已收到 deployment.created，等待终态事件',
      reverted: false,
    },
    {
      id: 3,
      commit_sha: 'b71d90e6f8a0b2c4d6e8f0a2b4c6d8e0f2a4b6c8',
      message: 'chore(config): 调整插件顺序',
      files: ['valaxy.config.ts'],
      pushed_at: hoursAgo(26),
      deploy_status: 'failed',
      deployment_id: 'demo-deploy-1000',
      deploy_event_at: hoursAgo(26),
      deploy_note: 'Unknown option "searchProvder"',
      reverted: false,
    },
    {
      id: 4,
      commit_sha: '4c22ea7b9d1f3a5c7e9b0d2f4a6c8e0b1d3f5a7c',
      message: 'fix(post): 修正分类拼写 categories',
      files: ['pages/posts/mono-vue3.md'],
      pushed_at: hoursAgo(50),
      deploy_status: 'succeeded',
      deployment_id: 'demo-deploy-0998',
      deploy_event_at: hoursAgo(50),
      deploy_note: '构建成功，已上线',
      reverted: false,
    },
    {
      id: 5,
      commit_sha: '90af3d2c4e6f8a0b2d4f6a8c0e2b4d6f8a0c2e4b',
      message: 'docs: 补录 taxonomy 词表',
      files: ['schema/taxonomy.yaml'],
      pushed_at: hoursAgo(120),
      deploy_status: 'unknown',
      deployment_id: null,
      deploy_event_at: null,
      deploy_note: '未收到 Webhook 回调，请到 Makers 控制台确认',
      reverted: false,
    },
  ]

  return {
    files,
    fileShas,
    indexRows,
    mediaRows,
    pushLogs,
    contract,
    repoPath: repoConfigPath,
    settings: {
      repository: {
        key: 'repository',
        value: {
          platform: 'github',
          repo: 'demo/valaxy-blog',
          branch: 'main',
          framework: 'valaxy',
          demo: true,
        },
        secret: null,
      },
      storage: {
        key: 'storage',
        value: {
          demo: true,
          bucket: 'demo-1250000000',
          region: 'ap-guangzhou',
          customDomain: '',
          prefix: 'blog/',
          acl: 'public-read',
          maxSizeMb: 10,
          allowedTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
        },
        secret: null,
      },
      site: {
        key: 'site',
        value: {
          name: '博客内容管理后台',
          themeColor: '#415fff',
          layout: 'classic',
          logo: '',
          favicon: '/favicon.svg',
        },
        secret: null,
      },
      onboarding: {
        key: 'onboarding',
        value: {
          platform: 'github',
          step: 4,
          repoVerified: true,
          frameworkConfirmed: true,
          detectedFramework: 'valaxy',
          frameworkConfidence: 0.92,
          evidence: ['valaxy.config.ts', 'site.config.ts', 'pages/posts/', 'package.json · valaxy'],
          completed: true,
          completedAt: new Date(now).toISOString(),
          indexedAt: new Date(now - 3 * 60 * 1000).toISOString(),
          firstIndexSummary: { readFiles: 6, writtenRows: 5, total: 5 },
        },
        secret: null,
      },
    },
    projectionState: {
      repo: 'demo/valaxy-blog',
      branch: 'main',
      head_commit: DEMO_HEAD,
      indexed_commit: DEMO_HEAD,
      lag_seconds: 0,
      status: 'ready',
      last_run_at: new Date(now - 3 * 60 * 1000).toISOString(),
      last_error: null,
    },
  }
}
