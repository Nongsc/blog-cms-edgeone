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
3. 提交约束：不修改 `.github/workflows/*`、`Dockerfile`。普通文件编辑不开放 `package.json`；唯一例外是「站点配置 → 主题与插件」管理入口，它只能修改 `package.json` 的 `valaxy-theme-*` / `valaxy-addon-*` 依赖（增删与明确版本号）并同步改写 `valaxy.config.ts` 的 `theme` / `addons`，以及把 `.npmrc` 的 `frozen-lockfile` 设为 `false`（让构建平台 CI 能安装新增依赖）；提交前有专门的 `PACKAGE_JSON` / `NPMRC` 校验阻止其它变动。如果仓库有分支保护，需要允许该 Token 直接向目标分支 push，或提供受控的合并流程。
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
5. 本地开发若直接连接 Makers PG，可在 `.env.local` 配置 `MY_PG_URL` 后，通过命令行传入一次性的平台 Token 执行迁移（该 Token 仅为运维脚本参数，不是系统运行配置，不写进 env 文件）：
   ```bash
   pnpm db:migrate --makers-token=<Makers 平台 Token> --region=china
   # 只跑某个文件：pnpm db:migrate 0003 --makers-token=<...>
   ```
   它通过 Makers 控制面 `ExecuteDatabaseStatement` 按 `db/migrations` 顺序执行（脚本入口 [scripts/apply-migrations.mjs](../scripts/apply-migrations.mjs)）。
   - **Makers 托管 PG 不允许 `CREATE EXTENSION`**（实测报错 `This SQL statement is not allowed: CREATE EXTENSION`）。因此迁移不使用 citext，管理员登录名由服务层统一转小写。
   - Makers Pages API 前置 WAF 会把某些包含复杂函数体的合法 DDL 误拦为 HTTP 566。迁移脚本只对 566 自动降级：临时创建、`revoke all ... from public` 的 `public.cms_migration_exec(text)`，用 base64 交给它动态执行同一条语句，并在 finally 中删除；不会把 helper 留在库里。生产 CI 迁移不经过此通道。若处理中断，脚本下次启动前会先清理该 helper。
   - `--region` 必须与 Token 所属站一致（本次配置为 `china`）；否则报 `Token usage region is incorrect`。
6. 如果平台未执行自动迁移，可在控制台 SQL 编辑器按编号顺序手工执行四个文件。不要跳过 `0004_rls.sql`。
7. 后续数据库变更原则：**只增不改已上线迁移**。已经执行过的文件不要原地修改；追加 `0005_xxx.sql`。若迁移里改函数签名，先删除/替换旧函数，避免遗留 overload。

## 5. 环境变量

在 EdgeOne 项目设置中配置。不要写进 Git；`.env.development` 只放 `VITE_*` 公共变量，服务端基础设施配置放 `.env.local`（已 gitignore）或平台环境变量。生产设置 `DEMO_MODE` 不要为 `true`。

> **GitHub 仓库、COS、Webhook 不再通过环境变量配置。** 这三类集成配置全部在登录后的「系统设置」页面填写（仓库、对象存储、Webhook 三个分区），加密保存到 Makers PostgreSQL。`WEBHOOK_SECRET`、`MAKERS_API_TOKEN`、`MAKERS_API_REGION`、`MAKERS_PROJECT_ID`、`GITHUB_TOKEN`、`GITHUB_REPO`、`GITHUB_BRANCH`、`COS_*` 这些环境变量已移除，即使设置也不会生效。
>
> Webhook 在系统内是只读的：系统只接收 Makers 回调和展示状态，不提供配置修改、自检或手动同步操作；Webhook 的订阅、密钥令牌、事件投递与重试由 EdgeOne Makers 控制台管理。

| 变量 | 必填 | 说明 |
|---|:---:|---|
| `MY_PG_URL`、`MY_PG_SECRET_KEY` | 是 | 绑定 PG 后由平台注入 |
| `MASTER_KEY` | 是 | 32 字节随机值的 base64，或在配置时至少 32 字符随机串（会经 SHA-256 归一化） |
| `JWT_SECRET` | 是 | ≥ 32 字符随机值 |
| `SETUP_TOKEN` | 是（首次） | 仅在首次创建管理员时需要；初始化后建议删除 |
| `PUBLIC_BASE_URL` | 生产推荐 | CMS 对外公开的 origin，如 `https://cms.example.com`；用于生成 Webhook URL 与媒体 URL |
| `CRON_SECRET` | 否 | 外部定时器调用投影重建时使用 |
| `DEMO_MODE` | 否 | 仅本地演示使用；生产设 `false` |

生成示例：

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"    # MASTER_KEY
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"  # 其他随机值
```

注意：

- **`MASTER_KEY` 一旦使用，不可随意更换**。GitHub Token、COS SecretKey、Webhook 验签密钥与 Makers API Token 都使用它做 AES-256-GCM 加密；更换后需要在设置页面重新保存这些密钥。
- 修改 `JWT_SECRET` 会立即让所有现有会话失效。
- 环境变量/数据库绑定修改后，按 EdgeOne 行为需要重新部署才会注入。

## 6. 首次启动

1. 打开后台域名；如果数据库可用且尚未创建账号，页面进入初始化。
2. 输入 `SETUP_TOKEN`、登录名和密码（至少 12 位、含大小写与数字）。**系统没有默认账号或默认密码。**
3. 登录后进入初始化向导：
   - 选择 GitHub；
   - 填写仓库、分支、Token 并验证；
   - 探测框架，确认 Valaxy；
   - 完整索引一次文章投影。
4. 进入“系统设置 → Webhook（Makers）”，填写 Webhook 验签密钥令牌、Makers API Token、博客项目 ID 与 API 区域并保存。
5. 进入“系统设置 → 对象存储”，配置 COS 并运行三步测试。
6. 如不再需要初始化，从环境变量中移除 `SETUP_TOKEN`。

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

因此需要在「系统设置 → Webhook」中保存 `Makers API Token`，服务端会用 Makers SDK 的 `deployments.get({ projectId, deploymentId })` 读取 `RepoCommitHash`，再将状态写回该 commit 的 `push_log`。没有 Token 时，Webhook 只会记录事件，状态保持未知/待处理；系统不会猜测为成功。

### 7.2 系统设置与 EdgeOne 控制台配置

1. 先在 CMS 后台进入「系统设置 → Webhook（Makers）」，填写并保存：
   - 收到状态通知的密钥令牌（`Webhook 密钥令牌`，至少 16 位；只写不回显）；
   - Makers API Token、博客项目 ID（如 `makers-zmbok6rvnsyd`）与 API 区域（Token 所属站点，本项目为 `china`）；
   - 这些值存入 PG 的 `webhook` 设置，密钥经 AES-256-GCM 加密；**只从系统设置读取，不再有环境变量回落**。
2. 再在 Makers 控制台 → 设置 → Webhooks → 新建（订阅、投递与重试都由 Makers 平台管理）：
   - 项目：指定项目（推荐）或全部项目；
   - 事件：`deployment.created`、`deployment.succeeded`、`deployment.failed`；
   - URL：`https://<你的 CMS 公网域名>/api/webhook/makers`；
   - 密钥令牌：填与「系统设置 → Webhook」中相同的值。若留空由平台自动生成，需要把自动生成值填回系统设置并保存。
   - **不要把 EdgeOne Node Functions 收到的内部 Host（`*.qcloudteo.com`）填成 Webhook URL**。这是 `getOrigin` 的请求头回落值，外部投递应使用已绑定 HTTPS 的自定义域名。CMS 项目请设置 `PUBLIC_BASE_URL=https://<你的 CMS 公网域名>`，这样“部署记录”里显示的 Webhook 端点也是公网地址。
3. 如需创建 API Token，控制台切到“API Token”页并把 Token 填到第 1 步的系统设置。可以参考 [API Token 文档](https://makers.edgeone.link/document/api-token)。
4. 部署后在后台「部署记录」的 Webhook 状态卡片（只读）确认：
   - 密钥配置：已配置；
   - 提交反查：`Makers API Token 已配置`；
   - 配置位置：`系统设置 · 数据库加密保存`。
5. 系统内 Webhook 只读：没有“配置 Webhook”“自检 Webhook”“同步状态”等操作，也不存在对应的写接口。读取部署记录时，服务端会自动向 Makers API 校准近期 queued/building 记录；部署是否触发、是否重投由 Makers 自己的逻辑决定。

> **部署由 EdgeOne Makers 控制**：本系统只读展示部署状态，不提供回滚或主动触发部署（原 `POST /deploy/:sha/revert`、`POST /deploy/trigger` 与部署钩子配置均已移除）。需要查看构建日志、重试或回滚时，请在「部署记录」点击跳转到 Makers 控制台处理。

### 7.3 处理逻辑

- 有 `Authorization: Bearer <验签密钥令牌>` 即认证通过；也兼容 `X-Makers-Signature` 等 HMAC 头（±5 分钟窗口）以及 `?token=<sha256(secret) 前 32 位或 secret>` 兜底。密钥来自系统设置（加密入库）。
- eventId：平台有显式 id 时使用；否则用 `projectId:deploymentId:eventType` 生成，保证平台重试幂等。
- 状态映射：`deployment.created → building`、`deployment.succeeded → succeeded`、`deployment.failed → failed`；终态不再回退。
- 找不到 commit 或部署时：记录 `webhook_event`，不回写成功。
- 漏收或没有配置 Makers Webhook 时，拉取校准会按 commit SHA 匹配最近部署：Makers `Success → succeeded`，`Failed / Timeout / Cancelled / Invalid → failed`，`Process → building`，并复用同一状态机，不覆盖已有终态。
- 不写仓库，只读/写 PG 状态。
- 构建超过 15 分钟仍未终态，前端显示 stale。

### 7.4 主题与插件（Valaxy themes / addons）

- 入口：「站点配置 → 主题与插件」。页面会列出 `package.json` 中已安装的 `valaxy-theme-*` 与 `valaxy-addon-*`，并读取 `valaxy.config.ts` 中当前的 `theme` 与 `addons`。
- 切换已安装主题 = 仅改写 `valaxy.config.ts` 的 `theme` 字段（例如 `theme: 'yun'`）。不同主题的 `themeConfig` 结构可能不同，切换后请在「站点配置源码」里按新主题文档调整 `themeConfig` 与类型导入。
- 安装主题 / 插件 = 在 `package.json` 的 `dependencies` 中加入该包（只允许 `valaxy-theme-*` / `valaxy-addon-*`），并按勾选同步切换主题 / 把插件包名加入 `addons` 数组。未填版本时，主题优先匹配 `valaxy` 核心版本（如 `1.0.0-rc.16`），插件取 npm `dist-tags.latest`；也可在页面手动填写明确版本号。
- 启用 / 停用插件 = 在 `addons` 数组中加入 / 移除该包名（字符串简写）；需要传选项时，可在配置源码里使用 `addonXxx({...})` 或 `['valaxy-addon-x', {...}]`，分析器同样能识别并停用。
- 内容仓库在 GitHub 上、由构建平台（如 EdgeOne Makers）拉取构建，**不需要也不假设本地仓库**：所有改动都通过 GitHub API 进入草稿集，提交并推送后平台重新构建。平台 CI 中的 `pnpm install` 默认按 frozen-lockfile 校验，因此安装 / 卸载依赖时系统会自动把仓库 `.npmrc` 的 `frozen-lockfile=false` 写入草稿（其它 `.npmrc` 行保持不变；提交校验只允许改这一行）。平台的 `pnpm install` 会据此在 CI 内重新解析并安装 package.json 的新增依赖，无需本地执行 pnpm install。若平台构建设置里显式写了 `--frozen-lockfile`，请改成 `pnpm install`。
- 安全边界：普通文件编辑仍不能访问 `package.json`；此管理入口只允许 `valaxy-theme-*` / `valaxy-addon-*` 依赖的增删与明确版本号（不允许 `latest` / git / 本地路径），以及 `.npmrc` 中 `frozen-lockfile=false` 这一项，提交校验会阻断对 scripts、其它依赖、其它字段或其它 npmrc 内容的修改。主题与插件是第三方代码，会在构建时被安装并执行，请只安装可信来源的包。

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

### 部署失败处理

- “部署记录”只展示真实收到的状态；未知不会显示为成功。
- **部署（包括失败后的重试/回滚）由 EdgeOne Makers 控制。** 本系统不提供任何回滚操作，也不会主动触发部署；失败时请在「部署记录」点击“Makers 查看处理”跳转 Makers 控制台查看构建日志并处理。
- 系统内仍会自动向 Makers API 校准近期未终态记录，只读更新本地展示状态。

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
| 提交成功但部署状态一直 queued | 是否在「系统设置 → Webhook」配置了 Makers API Token；Webhook 是否在 Makers 控制台订阅；控制台密钥令牌是否等于系统设置中的验签密钥；项目/分支是否正确 |
| Webhook 401 | Makers 发送 Bearer Token 吗；Token 是否与「系统设置 → Webhook」中的验签密钥一致；HMAC/URL token 是否误用 |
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
- [ ] 制造一次配置错误，确认 L-11 阻断；部署失败状态回传正确，部署记录只读展示并可跳转 Makers 控制台处理。
- [ ] 发布一篇 cover 为单个 URL 字符串的文章，确认构建成功；旧对象 cover 在 CMS 中保存后会被归一化为字符串。
- [ ] COS 上传一张真实图片，引用检查、删除保护、三种复制格式生效。
- [ ] 导出媒体台账并确认行数与图片库一致。
- [ ] 导出一份媒体 CSV 并保存；确认 COS 版本控制开启。
- [ ] 用外部定时器调用一次 `CRON_SECRET` 保护的投影重建接口。
