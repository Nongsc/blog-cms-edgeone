# Valaxy 博客内容管理后台

基于 [需求文档](博客内容管理后台-设计文档-v2.2-Final.md) 与 [HTML 原型](prototype-blog-admin-v2.html) 实现的博客内容管理系统。前端使用 **vue-pure-admin（精简版）** 的布局与组件（Element Plus、@pureadmin/table、@pureadmin/utils、ReIcon / ReDialog / ReSegmented / PureTableBar 等）+ Pinia + Vue Router（hash 路由），视图全部以 Element Plus 组件重构；后端是一个可由 EdgeOne Makers 打包的 Express Node.js Function；数据层使用 Makers PostgreSQL，图片走腾讯云 COS，内容通过 GitHub Git Data API 提交。

> 本仓库包含完整源码、SQL 迁移、单元/引擎测试、EdgeOne 构建配置和 `cloud-functions/api/[[default]].js` 入口。`dist/` 由 `pnpm build` 生成、不入 Git；Makers Node.js Functions 入口必须提交，平台从仓库的 `cloud-functions/` 收集函数。`pnpm dev` 默认用普通 Node 启动本地 API，需要热重载时使用 `pnpm dev:watch`。**本地已完成真实 Makers PostgreSQL、GitHub 与 EdgeOne 部署联调；COS 与真实 Makers Webhook 回调尚待配置。** 部署步骤见 [部署与运维](docs/EDGEONE-DEPLOYMENT.md)。

![后台概览](docs/screenshots/dashboard.png)

## 已实现功能

- **安全**：首次运行时创建管理员，不提供默认账号；scrypt 口令、HttpOnly/Secure/SameSite JWT Cookie、CSRF 双提交 Cookie、登录限频、改密后旧 JWT 失效；密钥 AES-256-GCM 加密入库且 GET 不回显。
- **文章**：列表筛选（集合/状态/标签/关键词/日期）、排序、分页；新建/删除；frontmatter 由 `schema/frontmatter.yaml` 驱动；正文 Markdown 编辑、实时预览、JSON 摘要；未收录字段保留并在保存时给出 warning。
- **配置**：`valaxy.config.ts` / `site.config.ts` 源码编辑；Monaco 注入本地 Valaxy / Yun 类型；类型诊断随草稿保存，服务端再跑 Babel 语法校验；任一 L-11 错误阻断整个草稿集。
- **草稿集**：单草稿集、逐文件 diff、总 diff、冲突检测、用远端/用本地/整文件手动合并、提交前逐文件复核 baseSha、单 commit 原子提交。
- **部署回显（只读）**：提交后写 `push_log`；支持 EdgeOne Makers Webhook 的 Bearer 令牌认证、`event_id` 幂等、终态不回退、15 分钟 stale。**博客部署由 EdgeOne Makers 控制**：本系统只获取并展示状态，需要查看构建日志或处理时跳转 Makers 控制台；不提供任何回滚、主动触发部署或部署钩子操作。**系统内 Webhook 只读**：只接收回调、展示状态，配置在「系统设置 → Webhook」，订阅/密钥令牌/投递由 Makers 控制台管理，不提供配置、自检或手动同步操作。
- **图片**：服务端随机 COS Key、STS 临时密钥 + 仅上传权限策略、浏览器直传、上传白名单与大小限制、引用保护删除、四种复制格式、未引用筛选、CSV 台账导出。
- **主题与插件**：「站点配置 → 主题与插件」列出仓库已安装的主题（`valaxy-theme-*`）与插件（`valaxy-addon-*`），支持从 npm 安装 / 卸载、一键切换主题、启用 / 停用插件。安装会写入 `package.json` 对应依赖并同步更新 `valaxy.config.ts` 的 `theme` / `addons`；未填版本时主题优先匹配 `valaxy` 核心版本，插件使用 npm latest。所有改动都通过 GitHub API 写进远端仓库的草稿集，提交推送后由构建平台重新构建生效。安装 / 卸载依赖时系统会自动确保仓库 `.npmrc` 中 `frozen-lockfile=false`，这样平台的 `pnpm install` 会在 CI 内重新解析并安装新依赖——**不需要本地仓库，也不需要手动执行 pnpm install**；若平台显式强制 `--frozen-lockfile`，需在构建设置中去掉该参数。普通文件编辑仍不能访问 `package.json`，该管理入口只允许 `valaxy-theme-*` / `valaxy-addon-*` 依赖的增删与版本号变更，以及 `.npmrc` 中 `frozen-lockfile=false` 这一行的设置。
- **其他**：初始化向导、框架探测、文章/配置字段契约、分类标签、质检 L-01..L-11、投影增量同步/全量重建、公开站点信息、后台站点信息。
- **可降级读取**：PostgreSQL 查询失败时，文章列表可回落到 GitHub 仓库直读（见“已知边界”）。

![文章编辑](docs/screenshots/editor.png)

## 技术栈与关键决策

| 项目 | 实现 |
|---|---|
| 前端 | **vue-pure-admin（pure-admin-thin 精简版）** 布局与组件：Element Plus 2.14、@pureadmin/table、@pureadmin/utils、ReIcon / ReDialog / ReSegmented / PureTableBar、Tailwind 4；Pinia、Vue Router 4（hash 路由）、Vue 3.5 |
| 构建 | Vite 6（Node 22.11 兼容）、Monaco Editor 0.58（懒加载）、TypeScript + vue-tsc |
| 运行时 | Node 22.11.0；EdgeOne Cloud Functions（Express 应用，单个 esbuild 产物） |
| 数据库 | EdgeOne Makers PostgreSQL，`@edgeone/makers-pg` Data API；跨表写通过 `db.rpc()` / SQL 函数 |
| 内容仓库 | GitHub Contents/Trees/Git Data API；单 commit 写入，非强制更新 ref；禁止改 `.github/workflows`、`Dockerfile`。`package.json` 只允许“主题与插件”管理在受控范围内修改 `valaxy-theme-*` / `valaxy-addon-*` 依赖（提交前校验，其它字段不可改） |
| 图片 | 腾讯云 COS + STS；服务端签名，不向浏览器下发长期密钥 |
| 部署通知 | EdgeOne Makers Webhook（Bearer Token）；用 Makers API 反查 `RepoCommitHash` 后写入 `push_log` |

### UI 底座：vue-pure-admin

前端壳采用了 [vue-pure-admin](https://github.com/pure-admin/vue-pure-admin) 的精简版（pure-admin-thin）结构，并按本项目的约束做了裁剪：

- `src/layout`（侧边栏、导航栏、多标签页、主题设置）、`src/components` 下的 ReIcon / ReDialog / ReSegmented / RePureTableBar / ReAuth / RePerms / ReText / ReCol、`src/store` 的 app / settings / epTheme / multiTags / permission、`src/utils`、`src/style` 与 `src/directives` 来自 vue-pure-admin（MIT，许可证见 `LICENSE-pure-admin`）。
- **没有引入示例数据、mock、默认账号或动态路由接口**：菜单由 `src/router/modules/*.ts` 静态定义（`home` / `content` / `site` / `publish` / `assets` / `system`），`src/api/routes.ts` 恒返回空列表。
- 登录会话仍是本项目的服务端口令 + HttpOnly Cookie + CSRF（`src/store/modules/cmsAuth.ts`），vue-pure-admin 的 user store 只做展示层桥接；没有 `admin/admin123` 之类的默认凭据。
- 所有业务视图（Dashboard、Posts、Taxonomy、Config、Schema、Changeset、Deploy、Media、Lint、Settings、Onboarding、PostEditor、Login）已用 Element Plus 组件重构（el-card / el-table / pure-table / el-form / el-dialog / el-tag / el-alert / el-descriptions / el-pagination …），页面骨架样式在 `src/styles/cms.css`；旧版自建组件样式 `base.css` 已随重构移除。
- 工具链保持在 **Node 22.11 + pnpm 10.28.2 + Vite 6**；图标只用本地 `@iconify-json/ep` / `@iconify-json/ri` 字体图标集（不依赖在线图标接口）。

## 本地启动

要求：Node `22.11.0`、pnpm `10.28.2`（`packageManager` 已锁定）。

```bash
pnpm install --frozen-lockfile

# 方式 A：演示模式（内存数据库 + 示例内容，不连接 PG/GitHub/COS）
pnpm dev:demo
# 浏览器打开 http://localhost:5173，首次访问自行创建管理员

# 方式 B：真实服务端配置
cp .env.example .env.local      # 只需基础设施变量（PG / MASTER_KEY / JWT_SECRET 等），不要提交；.env.development 只放 VITE_* 公共变量
pnpm db:migrate --makers-token=<Makers 平台 Token>   # 首次把 db/migrations 应用到 Makers PG（一次性 CLI 参数，不写入 env）
# GitHub / COS / Webhook 全部在登录后的“系统设置”里配置（加密存 PG，不读环境变量）
pnpm dev
```

演示模式数据在 API 重启后清空；没有预设用户名或密码。Vite 将 `/api` 代理到 `http://127.0.0.1:8787`。

本地 `pnpm dev` / `pnpm dev:demo` 默认用**普通 Node 进程**启动 API，不使用 `node --watch`：Windows 下曾出现 watch 子进程无声退出，随后 Vite 代理对 `/api/*` 返回 500。需要改服务端代码自动重载时可单独用 `pnpm dev:watch`（或 `pnpm dev:api:watch`）；本地未捕获异常会追加写入 `.local-api-errors.log`（已 gitignore）。如果界面提示“后台 API 服务暂时不可用”，刷新前先确认 API 进程仍在运行。

### 测试与检查

```bash
pnpm typecheck
pnpm test          # Node 内置测试 + PGlite 运行真实 PostgreSQL 语法/函数测试
pnpm check         # typecheck + test + production build
```

已覆盖（当前 56 项测试）：

- YAML 最小 diff、注释/引号/未知字段保留、日期边界、语法诊断。
- scrypt 密码、AES-256-GCM、哈希与校验。
- PGlite 加载并**两次执行**全部迁移，验证 `fn_search_posts`、`fn_commit_changeset`、`fn_apply_webhook`、`fn_upsert_projection_batch`、`fn_refresh_media_refs`、`fn_prune_projection`、`fn_discard_changeset`。
- EdgeOne Makers 实际 Webhook 载荷（无 commit SHA）、Bearer/HMAC/URL Token 认证、稳定 event_id、不把未知映射误报成功、用 Makers SDK 反查 `RepoCommitHash`。
- 集成配置只来自系统设置：Webhook / Makers API / GitHub / COS 的环境变量被忽略；Webhook 写接口（配置、自检、手动同步）已移除，配置入口只在 `/settings/webhook`。
- 主题与插件：`valaxy.config.ts` 的 theme / addons（字符串、数组、导入函数调用）解析与改写；`package.json` 只允许 `valaxy-theme-*` / `valaxy-addon-*` 依赖变更（scripts / 其它依赖 / 其它字段改动会被校验拒绝）；npm 版本解析规则；demo 环境的安装 → 切换 → 启停 → 卸载 → 草稿集提交流程。
- 真实 Valaxy 模板兼容：默认契约、标量 `categories`、无 date/title 的系统页面、published 默认状态、Makers 迁移 SQL 拆分与幂等。
- **真实联调已通过**：Makers PostgreSQL 执行全部迁移；真实 GitHub 仓库验证、初始投影（8 个页面）、文章/配置读取、草稿保存与丢弃；GitHub 写入路径在临时分支验证后已删除该分支，main 未改动。尚未联调 COS / 真实 Webhook / EdgeOne 构建。

## EdgeOne 部署

最短路径：

1. 将本仓库导入 EdgeOne Makers（GitHub），项目使用仓库里的 [`edgeone.json`](edgeone.json)。它会锁定 Node 22.11、打包前端 `dist/`、由平台从 `cloud-functions/api/[[default]].js` 入口打包 Node.js Function，并让 CI 自动执行 `db/migrations/*.sql`。
2. 申请并向项目绑定 Makers PostgreSQL（控制台“存储”）。绑定后平台注入 `MY_PG_URL` / `MY_PG_SECRET_KEY`；改绑定后需要重新部署。
3. 配置基础设施环境变量（见下表）：PG 绑定、`MASTER_KEY`、`JWT_SECRET`、`SETUP_TOKEN`、`PUBLIC_BASE_URL` 等。GitHub / COS / Webhook 不在此列，见第 7 步。
4. 绑定自定义域名。EdgeOne 的预览域名有 3 小时访问限制，不适合作为长期后台入口。
5. 首次访问用 `SETUP_TOKEN` 创建管理员；不要把它留在生产环境里。
6. 在初始化向导中验证 GitHub 仓库、确认 Valaxy，并建立投影。
7. 在“系统设置 → Webhook（Makers）”填写 Webhook 验签密钥令牌、Makers API Token、博客项目 ID 与 API 区域；再在 Makers 控制台配置 Webhook，地址 `https://<你的域名>/api/webhook/makers`，密钥令牌与系统设置中相同，订阅 `deployment.created` / `deployment.succeeded` / `deployment.failed`。系统页的「部署记录」只读展示状态。
8. 在“系统设置”配置 COS 与 GitHub；创建 COS 桶、自定义访问域名、CORS，并导出一次媒体台账。

完整的权限、CORS、GitHub PAT、Webhook、运维与排错步骤见 [docs/EDGEONE-DEPLOYMENT.md](docs/EDGEONE-DEPLOYMENT.md)。

### 必需 / 可选环境变量

这里只列“基础设施”变量；取值和本地配置请见 [.env.example](.env.example) 与部署文档。

| 变量 | 用途 |
|---|---|
| `MY_PG_URL` / `MY_PG_SECRET_KEY` | Makers PostgreSQL 连接，绑定后由平台注入 |
| `MASTER_KEY` | 32 字节随机值的 base64，加密系统设置里的 GitHub Token / COS SecretKey / Webhook 密钥；**丢失会无法解密已有密钥** |
| `JWT_SECRET` | 会话签名密钥，至少 32 字符 |
| `SETUP_TOKEN` | 首次创建管理员的口令；初始化后可从环境移除 |
| `PUBLIC_BASE_URL` | 生产推荐，CMS 对外公开的 origin（如 `https://cms.example.com`）；Webhook URL 不能从 EdgeOne 内部函数 Host 推导 |
| `CRON_SECRET` | 可选，外部定时调用 `POST /api/cron/projection/rebuild` 的凭证 |
| `DEMO_MODE` | 仅本地/演示；生产必须为 `false` 或不设置 |

> GitHub 仓库、COS、Webhook（验签密钥 / Makers API Token / 项目 ID / 区域）**不在环境变量中配置**，全部在登录后的「系统设置」页面填写并加密存入 Makers PostgreSQL。`WEBHOOK_SECRET`、`MAKERS_API_TOKEN`、`MAKERS_API_REGION`、`MAKERS_PROJECT_ID`、`GITHUB_TOKEN`、`GITHUB_REPO`、`GITHUB_BRANCH`、`COS_*` 已不再读取。`pnpm db:migrate` 的 Makers 平台 Token 是一次性 CLI 参数 `--makers-token=<token>`，不写入 env。

生成随机值可用：

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"   # MASTER_KEY
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))" # JWT_SECRET / SETUP_TOKEN / CRON_SECRET
```

## EdgeOne Makers Webhook 的实际行为

抓取并核对 EdgeOne 文档后确认（2026-06）：Makers 的 deployment Webhook 载荷只有 `eventType`、`appId`、`projectId`、`deploymentId`、`repoBranch`、`repoUrl`、`timestamp` 等字段，**不包含 commit SHA**；认证方式是控制台“密钥令牌”对应的 `Authorization: Bearer <令牌>`，不是 GitHub 风格的 HMAC 签名头。相关接口见 [边缘安全加速平台 EO 消息通知](https://cloud.tencent.com/document/product/1552/127680)。

因此实现做了以下适配：

- Webhook 支持 `Authorization: Bearer <验签密钥令牌>`，同时兼容 HMAC 头和 `?token=`；密钥只来自「系统设置 → Webhook」（加密存 PG），不读环境变量。
- eventId 在平台不提供时由 `projectId:deploymentId:eventType` 生成，保证重试幂等。
- 载荷不含 SHA 时，先查本地 `push_log.deployment_id`；没有则用 EdgeOne Makers SDK 的 `deployments.get({ projectId, deploymentId })` 反查 `RepoCommitHash`，短 SHA 仅在唯一前缀匹配时归一到完整 SHA。
- 找不到映射就记录事件、保持状态未知，**不会把未知显示为成功**。
- 需要在「系统设置 → Webhook」保存 Makers API Token、博客项目 ID 与区域；部署页（只读状态卡片）会显示“缺少 Makers API Token”，提示无法反查。
- **系统内 Webhook 只读**：只有 `GET /deploy/info`（状态）与 `POST /webhook/makers`（Makers 回调）；`PUT /deploy/webhook/config`、`POST /deploy/webhook/selftest`、`POST /deploy/sync` 已移除。Webhook 的订阅、密钥令牌、投递与重试由 EdgeOne Makers 自己的逻辑管理；读取部署记录时服务端会自动向 Makers API 校准未终态记录。

## API 与数据

- 接口清单：[docs/API.md](docs/API.md)。
- 数据库表、函数与 RLS：[db/migrations/0001_init.sql](db/migrations/0001_init.sql) 到 [0004_rls.sql](db/migrations/0004_rls.sql)。迁移设计为幂等；EdgeOne 每次部署都会按顺序执行。
- `cloud-functions/api/[[default]].js` 是提交到 Git 的手写入口 wrapper，导入 `server/app.js` 的 Express 应用并以 named `app` + default 导出，供 Makers 识别 Express 并在部署时打包。不要把它改成预打包/mangle 后的 `export { ... as default }`：Makers 静态分析会判定 `No node functions found`。`pnpm build` 只构建前端 `dist/`。
- 图片在 `public/demo-media/` 中有真实示例文件，演示模式的数据也使用真实图片。
- 前端构建产物中 Monaco 只存在于懒加载 chunk，入口 `dist/index.html` 没有 Monaco 的 `modulepreload`（G11）。

## 已知边界与与设计文档的差异

项目按“可部署、可验证”的目标实现，但以下部分没有做到设计文档的最终形态，部署前请知悉：

- **G7（PostgreSQL 全挂时仍可写文章并提交）**：目前只实现了文章列表与若干读取路径向 GitHub 的回落；草稿集、账户、媒体台账、提交记录仍依赖 PG。没有 PG 时无法完成写草稿/提交，也没有本地 SQLite 备份层。
- **冲突解决**：支持用远端版本、用本地版本、以及编辑整文件手动合并；没有 frontmatter 字段级冲突选择器。
- **定时重建**：为避免把 `CRON_SECRET` 明文写进 Git，`edgeone.json` 里没有启用内置 `schedules`。提供了带 `CRON_SECRET` 保护的 `POST /api/cron/projection/rebuild`，请用外部调度器调用；EdgeOne 内置定时任务目前无法在 payload 中引用环境变量，若坚持使用只能把密钥明文写入配置，不建议。
- **框架支持**：只真正支持 Valaxy/GitHub；Gitee/GitLab 等入口保留为不可用占位。
- **真实服务联调**：Makers PG 与 GitHub 已本地联调；GitHub 写入已通过临时分支和一次真实 main 提交（本地界面修改配置后提交）验证。COS STS PUT、真实 Makers Webhook 回调、CDN 域名和 EdgeOne 线上构建尚未联调。首次生产部署请按部署文档逐步验收。
- **质检深度**：L-01/L-04 是可实现范围内的轻量检查；L-09 的外部 URL HTTP 请求需显式开启；不存在完整的外链爬取。
- **类型诊断**：Monaco 的 Valaxy 类型来自 `types/valaxy-config.d.ts` 的本地子集（覆盖 Valaxy 1.0 `defineValaxyConfig<UserThemeConfig>` 形态、旧 `defineConfig` 和 common Yun 配置），不是 Valaxy 官方类型包的全部；类型级诊断由浏览器运行并随配置草稿持久化，服务端做语法校验。真实仓库的 `valaxy.config.ts` / `site.config.ts` 已通过 Monaco 0 error 验证。
- **Valaxy 模板兼容**：默认契约允许页面缺少 `title`/`date`，`categories` 可为标量字符串（Valaxy 官方模板的写法），缺省 `status/draft` 按 published 处理；L-05（重复 slug）只约束 `pages/posts/`，L-06 只在存在 `schema/taxonomy.yaml` 时启用。未配置 schema 文件时这些是默认行为，新建文章仍强制标题并自动补 date。
- **封面 cover**：CMS 统一按“单个图片 URL 字符串”处理（Valaxy 1.0 要求，对象写法会让构建在 `resolveSiteUrl()` 报 `path.replace is not a function`）。旧版 `{ src, width, height, alt }` 对象在编辑、保存与投影归一化时自动取 `src` 转成字符串；对象写法的校验会被阻断（`COVER_MUST_BE_URL_STRING`），不会再被写回 frontmatter。字段契约里的 cover 无论声明成什么类型，CMS 都按字符串处理。
- **数据库列类型**：密钥密文使用 `text` base64 字段；为让 L-05 能发现重复 slug，没有建立 `(collection, slug)` 唯一索引。
- **UI 壳**：使用 vue-pure-admin 精简版的布局与组件，但去掉了示例页面/mock/默认账号；菜单为静态路由，登录仍走本项目的 Cookie 会话。
- **请求刷新**：登录会话自动过期后需重新登录；没有额外的刷新会话接口。
- **环境变量回落**：已移除 GitHub / COS / Webhook 的环境变量配置；PG 不可用时不再有 GitHub 环境变量回落（配置只在 PG 的系统设置中）。

## 文档

- [EdgeOne 部署与运维](docs/EDGEONE-DEPLOYMENT.md)
- [API 参考](docs/API.md)
- [设计文档 v2.2](博客内容管理后台-设计文档-v2.2-Final.md)
- [HTML 原型](prototype-blog-admin-v2.html)

## 待你提供 / 确认

实现和本地验证已完成，但尚未实际部署。上线前需要你提供或确认：

1. EdgeOne Makers 项目与 GitHub 内容仓库（以及是否有 Makers PostgreSQL 开通资格）。
2. 腾讯云 COS 桶、访问域名、CORS 与子账号/STS 权限。
3. EdgeOne 控制台的 Webhook 订阅配置，以及 Makers API Token（在「系统设置 → Webhook」中填写）。
4. 字段级冲突合并或 PG 全挂写回退需要单独排期补做（vue-pure-admin 壳与组件重构已在本轮完成）。
