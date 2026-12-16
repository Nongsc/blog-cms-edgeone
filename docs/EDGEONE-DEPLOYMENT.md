# EdgeOne 部署与运维

本文覆盖 EdgeOne Makers 上的实际部署步骤、外部服务权限、Webhook、COS、运维与排错。代码层面的功能与已知边界见根目录 [README](../README.md)。

## 1. 部署拓扑

```text
Browser（hash 路由）
   │  https://<admin-domain>
   ▼
EdgeOne Makers Pages 项目
   ├─ dist/                             静态后台
   └─ /api/* → cloud-functions/api/[[default]].js
                         │
        ┌────────────────┼─────────────────────┐
        ▼                ▼                     ▼
   Makers PG          GitHub              腾讯云 COS
  （Data API）     （Git Data API）      （STS 浏览器直传）
        ▲
        │  deployment Webhook（Bearer）
   EdgeOne Makers
```

- `edgeone.json` 使用 `nodeVersion: 22.11.0`、`installCommand: pnpm install --frozen-lockfile`、`buildCommand: pnpm build`、`outputDirectory: dist`、`cloudFunctions.maxDuration: 60`。
- `integrations.postgres.migrations` 指向 `db/migrations`。绑定 PG 后由 CI 在部署时按文件名顺序执行 SQL。
- 服务端源码在 `server/`。入口 **`cloud-functions/api/[[default]].js`** 是手写 wrapper，导入默认的 Express 应用并同时 `export { app }` / `export default app`；它**必须提交到 Git**（不要加入 `.gitignore`），由 EdgeOne Makers 在部署时识别并打包。国际站通用 Pages 文档的 `/functions`、`/node-functions` 不适用于本项目的 Makers `cloud-functions/` 目录。
  - 不要把入口换成 `pnpm build` 产出的预打包文件：esbuild 会把 `export default app` 变成 `export { 压缩名 as default }`，Makers 的静态导出分析找不到 named `app` 或 Express 框架，日志会出现 `No node functions found`，随后 `/api/*` 落入静态 SPA 回退。`pnpm build` 只构建前端 `dist/`，Node Function 由平台打包。
  - Express 应用同时兼容平台剥离 `/api` 前缀与保留前缀两种情况。
- 前端使用 hash 路由，无需配置 SPA rewrite。
- 生产环境必须绑定自定义域名；预览域名有访问时效限制。

## 2. 准备 GitHub 内容仓库

1. 准备一个 Valaxy 博客仓库（默认分支通常为 `main`）。CMS 只允许修改：
   - `pages/**/*.md`
   - `schema/*.yaml` / `schema/*.yml`
   - `valaxy.config.ts`
   - `site.config.ts`
2. 创建 fine-grained PAT，权限最小化：
   - 仅选择目标仓库；
   - Repository permissions → Contents: Read and write；
   - Metadata: Read（GitHub 可能会在仓库详情/分支查询中要求）；
   - 不要授予 Actions / Workflows / Administration 权限；
   - 设置 90 天过期，并把 Token 当作密码管理。
3. 设计文档要求的提交约束：不修改 `.github/workflows/*`、`package.json`、`Dockerfile`。代码层也没有开放这些路径；如果仓库有分支保护，需要允许该 Token 直接向目标分支 push，或提供受控的合并流程。
4. 默认只有主分支提交会触发 Makers 自动部署；CMS 中的目标分支应与项目生产分支一致（向导和设置会对此给出提示）。在后台配置仓库/分支/Token 后，Token 以 AES-256-GCM 加密存储在 PG 中，任何 GET 都不回显。

## 3. EdgeOne 项目

1. 在 EdgeOne 控制台进入 Makers，导入上面的 Git 仓库，项目根目录为仓库根目录。
2. 项目构建设置直接读取仓库的 `edgeone.json`。确认构建 Node 为 22.11.0；**不要用更高版本覆盖**（平台预装列表见 [edgeone.json 文档](https://pages.edgeone.ai/zh/document/edgeone-json)）。
3. 构建过程中 `pnpm install --frozen-lockfile` 使用锁定版本 `pnpm@10.28.2`（写在本项目 `package.json` 的 `packageManager`）。如果所用平台构建器没有通过 Corepack 读取 `packageManager`，请把安装/构建命令改为 `npx -y pnpm@10.28.2 ...`，避免 Node 22.11 执行 pnpm 11（pnpm 11 需要 Node ≥ 22.13）。
4. 绑定自定义域名并配置 HTTPS 证书。后台和 API 同域，无需额外 CORS。
5. Node Functions 只保留一个 Express 入口；`maxDuration` 为 60 秒。2000 篇以上的全量重建可能接近上限，必要时拆批或重试。

## 4. Makers PostgreSQL

1. 在控制台申请/创建 Makers PostgreSQL，建议选择与项目一致的地域（广州或新加坡）。申请可能需要审核。
2. 创建后绑定到本项目。平台会注入 `MY_PG_URL` 和 `MY_PG_SECRET_KEY`（Secret key 对应 `service_role`，会绕过 RLS）；**改绑定后要重新部署**。
3. 项目 `edgeone.json` 已声明：
   ```json
   {
     "integrations": {
       "postgres": {
         "migrations": "db/migrations"
       }
     }
   }
   ```
   部署时 CI 会依次执行 `db/migrations/0001_init.sql` … `0004_rls.sql`。迁移全部使用 `if not exists` / `create or replace` / 幂等授权，可以重复执行。
4. 迁移后验证：
   - `changeset` 表恰有一行 `id=1`；
   - 全部业务表启用 RLS；
   - `anon` / `authenticated` 无表权限和函数执行权限；
   - `service_role` 有表 DML 和函数执行权限。
5. 本地开发若直接连接 Makers PG，可在配置好 `.env.local`（`MY_PG_URL`、`MAKERS_API_TOKEN`、`MAKERS_API_REGION`）后执行：
   ```bash
   pnpm db:migrate
   ```
   它通过 Makers 控制面 `ExecuteDatabaseStatement` 按 `db/migrations` 顺序执行（脚本入口 [scripts/apply-migrations.mjs](../scripts/apply-migrations.mjs)，支持只跑某个文件：`pnpm db:migrate 0003`）。
   - **Makers 托管 PG 不允许 `CREATE EXTENSION`**（实测报错 `This SQL statement is not allowed: CREATE EXTENSION`）。因此迁移不使用 citext，管理员登录名由服务层统一转小写。
   - Makers Pages API 前置 WAF 会把某些包含复杂函数体的合法 DDL 误拦为 HTTP 566。迁移脚本只对 566 自动降级：临时创建、`revoke all ... from public` 的 `public.cms_migration_exec(text)`，用 base64 交给它动态执行同一条语句，并在 finally 中删除；不会把 helper 留在库里。生产 CI 迁移不经过此通道。若处理中断，脚本下次启动前会先清理该 helper。
   - `MAKERS_API_REGION` 必须与 Token 所属站一致（本次配置为 `china`）；否则报 `Token usage region is incorrect`。
6. 如果平台未执行自动迁移，可在控制台 SQL 编辑器按编号顺序手工执行四个文件。不要跳过 `0004_rls.sql`。
7. 后续数据库变更原则：**只增不改已上线迁移**。已经执行过的文件不要原地修改；追加 `0005_xxx.sql`。若迁移里改函数签名，先删除/替换旧函数，避免遗留 overload。

## 5. 环境变量

在 EdgeOne 项目设置中配置。不要写进 Git；`.env.development` 只放 `VITE_*` 公共变量，服务端/凭据放 `.env.local`（已 gitignore）或平台环境变量。生产设置 `DEMO_MODE` 不要为 `true`。

| 变量 | 必填 | 说明 |
|---|:---:|---|
| `MY_PG_URL`、`MY_PG_SECRET_KEY` | 是 | 绑定 PG 后由平台注入 |
| `MASTER_KEY` | 是 | 32 字节随机值的 base64，或在配置时至少 32 字符随机串（会经 SHA-256 归一化） |
| `JWT_SECRET` | 是 | ≥ 32 字符随机值 |
| `WEBHOOK_SECRET` | 否（页面配置优先） | 可选环境回落；生产在“部署记录 → 配置 Webhook”中填写，数据库加密保存。Makers Webhook 的“密钥令牌”需与它一致 |
| `SETUP_TOKEN` | 是（首次） | 仅在首次创建管理员时需要；初始化后建议删除 |
| `MAKERS_API_TOKEN` | 否（页面配置优先） | 可选环境回落；用于把 deployment Webhook 反查回 commit 并校准状态。生产在页面填写；本地 `db:migrate` 仍需 env |
| `MAKERS_API_REGION` | 否 | 页面配置优先；可选环境回落 `china` / `global`，必须与 API Token 所属站点一致 |
| `MAKERS_PROJECT_ID` | 否 | 页面配置优先；只接受指定博客项目的 Webhook，避免多项目 Webhook 串数据 |
| `PUBLIC_BASE_URL` | 生产推荐 | CMS 对外公开的 origin，如 `https://cms.example.com`；用于生成 Webhook URL 与媒体 URL |
| `CRON_SECRET` | 否 | 外部定时器调用投影重建时使用 |
| `GITHUB_REPO`、`GITHUB_BRANCH`、`GITHUB_TOKEN` | 否 | 仅用于 PG 不可用时的读取回落；正常 GitHub 配置在后台加密存 PG |
| `DEMO_MODE` | 否 | 仅本地演示使用；生产设 `false` |

生成示例：

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"    # MASTER_KEY
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"  # 其他随机值
```

注意：

- **`MASTER_KEY` 一旦使用，不可随意更换**。GitHub Token、COS SecretKey、部署钩子 URL 都使用它做 AES-256-GCM 加密；更换后需要在设置页面重新保存这些密钥。
- 修改 `JWT_SECRET` 会立即让所有现有会话失效。
- 环境变量/数据库绑定修改后，按 EdgeOne 行为需要重新部署才会注入。

## 6. 首次启动

1. 打开后台域名；如果数据库可用且尚未创建账号，页面进入初始化。
2. 输入 `SETUP_TOKEN`、登录名和密码（至少 12 位、含大小写与数字）。**系统没有默认账号或默认密码。**
3. 登录后进入初始化向导：
   - 选择 GitHub；
   - 填写仓库、分支、Token 并验证；
   - 探测框架，确认 Valaxy；
   - 完整索引一次文章投影；
   - 触发一次 Webhook 自检。
4. 进入“系统设置 → 对象存储”，配置 COS 并运行三步测试。
5. 如不再需要初始化，从环境变量中移除 `SETUP_TOKEN`。

## 7. Makers Webhook（真实部署状态）

### 7.1 平台实际字段

EdgeOne Makers 的 deployment Webhook 事件类型为：

- `deployment.created`
- `deployment.succeeded`
- `deployment.failed`

请求头包含可选认证：

```http
Content-Type: application/json
Authorization: Bearer <在控制台配置的密钥令牌>
```

部署事件载荷没有 commit SHA，通常包含：

```json
{
  "eventType": "deployment.created",
  "appId": "app-123",
  "projectId": "project-456",
  "deploymentId": "deploy-789",
  "projectName": "my-project",
  "repoBranch": "main",
  "repoUrl": "https://github.com/user/repo",
  "timestamp": "2024-01-13T12:34:56.789Z"
}
```

参考：[消息通知（Webhook 端点配置）](https://cloud.tencent.com/document/product/1552/127680)。

因此需要在页面 Webhook 配置中保存 `Makers API Token`（或旧部署仍可选 env 回落），服务端会用 Makers SDK 的 `deployments.get({ projectId, deploymentId })` 读取 `RepoCommitHash`，再将状态写回该 commit 的 `push_log`。没有 Token 时，Webhook 只会记录事件，状态保持未知/待处理；系统不会猜测为成功。

### 7.2 页面与 EdgeOne 控制台配置

1. 先在 CMS 后台进入“部署记录 → 配置 Webhook”，填写并保存：
   - 收到状态通知的密钥令牌（`Webhook 密钥令牌`，至少 16 位；只写不回显）；
   - Makers API Token、博客项目 ID（如 `makers-zmbok6rvnsyd`）与 API 区域（Token 所属站点，本项目为 `china`）；
   - 这些值存入 PG 的 `webhook` 设置，密钥经 AES-256-GCM 加密；数据库设置保存后优先于环境变量。
2. 再在 Makers 控制台 → 设置 → Webhooks → 新建：
   - 项目：指定项目（推荐）或全部项目；
   - 事件：`deployment.created`、`deployment.succeeded`、`deployment.failed`；
   - URL：`https://<你的 CMS 公网域名>/api/webhook/makers`；
   - 密钥令牌：填与页面 Webhook 配置中相同的值。若留空由平台自动生成，需要把自动生成值填回页面 Webhook 配置并保存。
   - **不要把 EdgeOne Node Functions 收到的内部 Host（`*.qcloudteo.com`）填成 Webhook URL**。这是 `getOrigin` 的请求头回落值，外部投递应使用已绑定 HTTPS 的自定义域名。CMS 项目请设置 `PUBLIC_BASE_URL=https://<你的 CMS 公网域名>`，这样“部署记录 → Webhook 端点”显示的也是公网地址。
3. 如需创建 API Token，控制台切到“API Token”页并把 Token 填到上一步的页面配置。可以参考 [API Token 文档](https://makers.edgeone.link/document/api-token)。
4. 部署后在后台“部署记录”的 Webhook 卡片确认：
   - 密钥配置：已配置；
   - 提交反查：`Makers API Token 已配置`；
   - 配置位置：`后台页面 · 数据库加密保存`。
5. “部署记录”页面打开/刷新时会自动调用 `POST /deploy/sync`（也可以点 Webhook 卡片里的“同步状态”）向 Makers API 校准近期 queued/building 记录；也可以使用“自检 Webhook”检查事件映射与只读 API 连通性。自检不会改动真实部署记录。

> 部署记录页里的“部署钩子 URL”是主动触发部署的出站 Deploy Hook，不是本节的入站状态 Webhook；两者不要混用。

### 7.3 处理逻辑

- 有 `Authorization: Bearer <WEBHOOK_SECRET>` 即认证通过；也兼容 `X-Makers-Signature` 等 HMAC 头（±5 分钟窗口）以及 `?token=<sha256(secret) 前 32 位或 secret>` 兜底。
- eventId：平台有显式 id 时使用；否则用 `projectId:deploymentId:eventType` 生成，保证平台重试幂等。
- 状态映射：`deployment.created → building`、`deployment.succeeded → succeeded`、`deployment.failed → failed`；终态不再回退。
- 找不到 commit 或部署时：记录 `webhook_event`，不回写成功。
- 漏收或没有配置 Makers Webhook 时，拉取校准会按 commit SHA 匹配最近部署：Makers `Success → succeeded`，`Failed / Timeout / Cancelled / Invalid → failed`，`Process → building`，并复用同一状态机，不覆盖已有终态。
- 不写仓库，只读/写 PG 状态。
- 构建超过 15 分钟仍未终态，前端显示 stale。

## 8. COS 图片

1. 创建 COS 桶；建议中国站与项目同地域。设置“公有读私有写”（或通过 CDN/自定义域名公开读），并绑定自定义访问域名。后台要求自定义域名必填，否则图片在浏览器中不可用。
2. 配置 COS CORS：
   - Allow-Origin：后台域名（或按需收紧）；
   - Allow-Methods：`PUT`；
   - Allow-Headers：`*`（至少 `Content-Type`、`Authorization`、`x-cos-security-token` 等）；
   - Expose-Headers：`ETag`、`Content-Length`。
3. 准备 CAM 子账号 SecretId/SecretKey，至少能调用 STS 获取临时凭证并使用上传相关权限；避免使用主账号密钥。服务端会在 STS policy 中限制：
   - Action：PutObject / PostObject / 分片上传相关；
   - Resource：当前 bucket + prefix；
   - Condition：Content-Length 上限、Content-Type 为 `image/*`；
   - 不含 DeleteObject。
4. 在后台“系统设置 → 对象存储”填写 9 个字段并保存。SecretKey 只写不读；可运行三步测试（HeadBucket / 探针上传 / 自定义域名回读）。
5. 建议在 COS 控制台开启版本控制，并定期在图片库点击“导出台账”保存 CSV。台账包含 active 与 deleted 记录，便于和 COS 对账。
6. SVG 默认禁用；需要时由管理员自行评估后再开启。文件大小、MIME 类型、随机 Key 都在服务端校验或生成。

## 9. 可选：外部定时重建投影

EdgeOne 的 `schedules` 需要将触发参数写进 `edgeone.json`，目前不能从环境变量插值；把 `CRON_SECRET` 写进该文件等于进入 Git。因此本项目没有在 `edgeone.json` 中启用定时任务，而是提供受保护的接口：

```http
POST /api/cron/projection/rebuild
x-cron-secret: <CRON_SECRET>
Content-Type: application/json

{}
```

也可以用 `Authorization: Bearer <CRON_SECRET>`。未配置 `CRON_SECRET` 时接口返回 503；手动“重建投影”仍需登录。

推荐使用外部调度器（如 GitHub Actions、云函数定时器或你自己的 cron）安全地持有并发送该头。不要使用可公开读取的 URL Query 传密钥。

## 10. 运维

### 迁移

- EdgeOne 每次部署都会重跑全部迁移。迁移必须幂等。
- 只做加法新增文件；已上线文件不要改。
- 如需回退，优先回退应用版本/数据备份；Makers PG 是否提供快照/回档以控制台能力为准，不依赖平台回滚。

### 密钥与账号

- 定期轮换 GitHub PAT、COS 子账号密钥、`JWT_SECRET`。
- 更换 `MASTER_KEY` 后，在后台重新保存涉及密钥的配置，否则已加密值无法解密。
- 修改管理员密码后，旧 JWT 因 session version 变化立即失效。
- 生产不需要 `DEMO_MODE=true`；演示模式的数据仅保存在函数进程内存，重启丢失。

### 部署失败与回滚

- “部署记录”只展示真实收到的状态；未知不会显示为成功。
- 失败提交可在列表中回滚：服务端生成恢复父提交文件的 revert commit（若之后修改了同一文件则拒绝并提示冲突）。回滚也是新的 commit，仍会触发部署。
- 部署钩子 URL 等同凭据，后台只加密存储、不回显；如需轮换，在 Makers 控制台重新生成并保存。

### 备份

- 内容主副本在 GitHub；COS 图片建议开启版本控制并至少导出一次 CSV 台账。
- PostgreSQL 中保存配置、Token、草稿和部署记录；数据库备份/快照以 Makers 控制台能力为准。没有 PG 时，草稿和设置无法恢复。
- 任何环境变量/密钥不要提交到 Git。

## 11. 排错

| 现象 | 检查 |
|---|---|
| 首次打开提示数据库不可用 | PG 是否绑定、迁移是否执行、`MY_PG_*` 是否注入、部署是否重新发布 |
| 提示“数据库尚未准备就绪”，但 `MY_PG_URL` / `MY_PG_SECRET_KEY` 已配置 | 先看 `GET <域名>/api/setup/status` 是否返回 JSON。若返回 `index.html` 或 200 HTML，说明 `/api` 没匹配到 Node.js Functions；确认 `cloud-functions/api/[[default]].js` 是导出 named `app` / default 的源码 wrapper（不是预打包的 `export { ... as default }`）且已提交并部署。若返回 JSON 的 `dbReady:false`，再看其 `error` 与 PG 绑定/迁移 |
| 提交 GitHub 返回 403/404 | PAT 是否含目标仓库 Contents 读写、分支是否存在、是否被保护规则拦截 |
| 提交成功但部署状态一直 queued | 是否配置了 `MAKERS_API_TOKEN`；Webhook 是否订阅；控制台密钥令牌是否等于 `WEBHOOK_SECRET`；项目/分支是否正确 |
| Webhook 401 | Makers 发送 Bearer Token 吗；Token 是否与 `WEBHOOK_SECRET` 一致；HMAC/URL token 是否误用 |
| 图片上传失败 | COS 自定义域名、CORS、STS 权限、PUT 大小/MIME、CAM 是否允许 STS |
| 上传成功但图片不显示 | 自定义访问域名是否可公网访问；路径前缀是否正确；缩略图 URL 是否为可用 HTTPS |
| 配置编辑无类型提示 | 确认编辑页已加载 Monaco worker；查看浏览器网络请求；不是 API 进程的问题 |
| L-11 阻断但看起来配置是对的 | 展开诊断列表；检查未声明外部模块、未知配置键或类型不匹配；类型诊断来自 Monaco 对保存内容的检查 |
| 构建 OOM 或超时 | 全量投影拆批/减小并发，确认 `maxDuration` 配置；控制函数冷启动与请求体大小 |
| Node 版本构建失败 | `edgeone.json` 必须为 22.11.0；pnpm 固定 10.28.2，不要用需要 Node ≥ 22.13 的 pnpm 11 |
| 后台预览域名 3 小时后 401 | 这是平台限制；绑定自定义域名 |

## 12. 生产验收建议

- [ ] 创建管理员，确认无默认口令且旧会话在改密后失效。
- [ ] GitHub 提交一个真实 commit，确认 Makers 自动部署。
- [ ] Makers Webhook 收到一次真实 `deployment.created` / `succeeded`，`push_log` 的 commit 映射正确。
- [ ] 制造一次配置错误，确认 L-11 阻断；部署失败后 revert 成功生成新 commit。
- [ ] COS 上传一张真实图片，引用检查、删除保护、三种复制格式生效。
- [ ] 导出媒体台账并确认行数与图片库一致。
- [ ] 导出一份媒体 CSV 并保存；确认 COS 版本控制开启。
- [ ] 用外部定时器调用一次 `CRON_SECRET` 保护的投影重建接口。
