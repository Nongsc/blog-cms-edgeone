# API 参考

前端通过同源 `/api` 调用。生产部署时 EdgeOne Makers Node.js Functions 入口位于 `cloud-functions/api/[[default]].js`，平台可能剥离 `/api` 前缀；应用对两种路径都做了挂载，因此浏览器只需访问 `/api/...`。

## 约定

- 除“公开接口”外，均要求 `cms_session` Cookie。
- 所有写请求（非 GET/HEAD）除登录、初始化、Webhook、定时任务外，都要带：
  - Cookie `cms_csrf`
  - Header `x-csrf-token: <同值>`
- 请求体为 JSON。非 2xx 响应格式：
  ```json
  { "error": { "code": "COMMIT_CONFLICT", "message": "……", "details": {} } }
  ```
- 成功响应一般在 `data` 中；`GET /push-log` 等少数接口直接返回数组。
- 查询参数中的 `from` / `to` 为 `YYYY-MM-DD` 时，按 UTC 日期边界转为当天起止；也可以传完整 ISO 时间。
- 文章列表 `sort` 支持：`pub_date_desc`（默认）、`pub_date_asc`、`title_asc`、`title_desc`。

## 认证与初始化

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/setup/status` | 首次运行/数据库状态。响应字段：`firstRun`、`dbReady`、`demo`、`setupTokenRequired`、`onboardingCompleted`、`repoConfigured` |
| POST | `/setup/owner` | 首启创建管理员。Body：`username`、`password`、`setupToken`。生产必须匹配环境变量 `SETUP_TOKEN` |
| POST | `/auth/login` | Body：`username`、`password`、`remember`。成功设置会话与 CSRF Cookie |
| POST | `/auth/logout` | 需登录 + CSRF；清除 Cookie |
| GET | `/me` | 当前管理员与 CSRF Token（前端内部使用） |
| POST | `/auth/csrf` | 重新签发 CSRF Token |
| PUT | `/settings/account` | 改用户名/密码。需 `currentPassword`；改密后旧 JWT 立即失效 |

说明：`POST /auth/logout` 通过登录中间件；前端认证入口为 `/setup/owner` 与 `/auth/login`。

## 公开接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/health` | 版本、运行时、数据库模式及各密钥是否已配置（不返回密钥值） |
| GET | `/site` | 对外站点设置（name/themeColor/layout/logo/favicon） |
| POST | `/webhook/makers` | EdgeOne Makers 部署 Webhook，认证见下 |
| POST | `/cron/projection/rebuild` | 外部定时投影重建，需要 `CRON_SECRET` |

### Webhook 认证

按以下顺序检查：

1. `X-Makers-Signature` / `X-Webhook-Signature` / `X-Hub-Signature-256` / `X-Signature`：HMAC-SHA256。若同时带 `X-Makers-Timestamp` / `X-Webhook-Timestamp` / `X-Timestamp`，允许 `timestamp.body` 或 `body`，并要求时间戳在 ±5 分钟内。
2. `Authorization: Bearer <WEBHOOK_SECRET>`（Makers 控制台配置的“密钥令牌”）。
3. `?token=<sha256(WEBHOOK_SECRET) 前 32 位>` 或 `?token=<WEBHOOK_SECRET>`。

响应会返回 `received`、`accepted`、`ignored`、`duplicate`、`eventId`、`eventType`、`commitSha`、`status`、`applied`、`auth`、`deploymentId`、`commitResolution` 等字段。平台重试同一 eventId 时返回 `duplicate: true`。

EdgeOne Makers Webhook 真实载荷无 commit SHA 时，服务端先查 `push_log.deployment_id`，再尝试用 Makers API 反查 `RepoCommitHash`。没有映射时只记录事件，返回 `applied: false`，不会把未知状态写成成功。

### 定时重建

```http
POST /api/cron/projection/rebuild
x-cron-secret: <CRON_SECRET>
Content-Type: application/json

{}
```

也接受 `Authorization: Bearer <CRON_SECRET>` 或 body `{ "cron_secret": "..." }`。未配置环境变量时返回 503。

## 工作区、文章与配置

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/workspace/summary` | 仪表盘汇总：文章数、未提交改动、失败部署等 |
| GET | `/posts` | 文章列表。查询：`collection`、`status`、`tag`、`q`、`from`、`to`、`sort`、`page`、`pageSize`。返回 `{ items, total, page, pageSize, source, note }` |
| POST | `/posts` | 新建文章。Body：`title`、`slug`、`frontmatter`、`body`；写入草稿集，不直接推 Git |
| GET | `/posts/item?path=...` | 读取编辑页数据（草稿优先，其次仓库） |
| PUT | `/posts/item` | 保存文章草稿。Body：`path`、`frontmatter`、`body`；会做契约校验 |
| DELETE | `/posts/item?path=...` | 删除已存在文章（进入删除草稿）或移除新建草稿 |
| GET | `/config/:key` | 读取 `valaxy.config.ts` / `site.config.ts`，含草稿、base 与诊断 |
| PUT | `/config/:key` | 保存配置草稿。Body：`content`、可选的 `diagnostics`（由 Monaco 对同一内容产生的类型诊断）；服务端会再做语法检查并合并诊断 |
| GET | `/config/:key/diagnostics` | 读取当前有效内容的诊断（服务端语法 + 草稿中持久化的 Monaco 类型诊断） |
| GET | `/files?path=...` | 读取任意白名单可编辑文件的草稿/原文 |
| PUT | `/files` | 保存白名单文件草稿。Body：`path`、`content`；`schema/frontmatter.yaml` 会校验契约 |
| GET | `/schema` | 字段契约、字段列表、原始 YAML |
| GET | `/taxonomy` | 分类/标签词表、使用统计与未收录引用 |
| POST | `/taxonomy/add` | Body：`kind`（tags/categories）、`name`；向词表追加 |
| POST | `/taxonomy/remove` | Body：`kind`、`name`；删除零使用词条 |
| POST | `/taxonomy/rename` | Body：`kind`、`oldName`、`newName`；改写所有引用文章 |

文章相关请求的 `path` 必须落在白名单内；路径穿越与任意文件读写会返回 403。

## 草稿集

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/changeset` | 草稿集总览：每个文件、增删行数、校验错误、baseSha、冲突标记 |
| DELETE | `/changeset` | 丢弃整个草稿集 |
| DELETE | `/changeset/item?path=...` | 撤销单个文件改动 |
| GET | `/changeset/diff?path=...` | 返回该文件 base/theirs/mine 三方内容 |
| POST | `/changeset/resolve` | Conflict resolution。Body：`path`、`strategy`（`theirs` / `mine` / `merge`），`merge` 时还需 `content` |
| POST | `/changeset/commit` | Body：`message`。校验所有条目的 baseSha、frontmatter、slug、契约、L-11 后，通过 Git Data API 单 commit 提交，并调用 `fn_commit_changeset` 清空草稿集 |

提交前复核是逐文件的。任一冲突或阻断错误会导致整个草稿集不提交。

## 投影、部署与质检

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/projection/state` | 投影索引状态、head/indexed cursor、文章数量 |
| POST | `/projection/rebuild` | 全量重建投影与媒体引用统计（需登录） |
| GET | `/push-log` | 提交/部署历史 |
| GET | `/deploy/info` | Webhook 端点信息与 Makers API 反查是否配置 |
| GET | `/deploy/summary` | 仪表盘部署摘要 |
| GET | `/deploy/:sha` | 单条提交/部署详情 |
| PUT | `/deploy/webhook/config` | 保存页面管理的 Webhook 密钥、Makers API Token、项目 ID 与区域（密钥加密存 PG，不回显） |
| POST | `/deploy/sync` | 主动从 Makers API 校准近期 queued/building/unknown 部署记录状态 |
| POST | `/deploy/webhook/selftest` | 只读自检：校验事件映射与 Makers API 连通性，不修改真实部署记录 |
| POST | `/deploy/:sha/revert` | 生成 revert commit；要求原提交处于 `failed` 且之后的提交未修改同一文件 |
| POST | `/deploy/trigger` | 通过后台加密保存的部署钩子 URL 主动触发部署 |
| GET | `/lint?checkUrls=false` | 运行 L-01..L-11；`checkUrls=true` 时包含外部 URL HEAD 检查 |
| GET | `/lint/summary` | 质检摘要 |
| POST | `/lint/fix` | L-02 摘要修复；改动进入草稿集 |

部署状态字段：`queued` / `building` / `succeeded` / `failed` / `unknown` / `stale`。`stale` 是由前端派生出的超时提示，不会在数据库中改成成功。

## 图片

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/media` | 分页列表。查询：`q`、`unused`、`page`、`pageSize` |
| GET | `/media/export` | 导出全部媒体（含已删除）CSV；响应为 `text/csv; charset=utf-8`，带 BOM |
| POST | `/media/presign` | Body：`filename`、`size`、`contentType`。返回 demo 上传信息或 STS 临时凭证/签名请求头、服务端生成 Key |
| POST | `/media/confirm` | 上传确认。示例字段：`cosKey`、`originalName`、`contentType`、`bytes`、`width`、`height`、`alt`、`publicUrl`（演示模式） |
| GET | `/media/:id/refs` | 返回引用该图片的路径/字段清单 |
| GET | `/media/:id/links?alt=...` | 返回 Markdown/HTML/纯 URL/带宽度 Markdown 四种格式 |
| DELETE | `/media/:id` | 默认检查引用；有引用返回 409 `MEDIA_IN_USE`；可传 `?force=true` 强确认 |

生产模式的 presign/confirm 需要系统设置里存有 COS 配置；系统不保存或返回 COS SecretKey 明文。

## 系统设置与后台站点

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/settings/repository` | 仓库绑定信息；Token 仅返回 `hasToken`，不返回明文 |
| PUT | `/settings/repository` | Body：`repo`、`branch`、`framework`、可选 `token`、`deployHookUrl`；换仓库/分支时可能要求 `confirm=true` 并重建投影 |
| GET | `/settings/site` | 后台站点信息 |
| PUT | `/settings/site` | Body：`name`、`themeColor`、`layout`、`logo`、`favicon`；不写入仓库 |
| GET | `/settings/storage` | COS 配置视图；SecretKey 只返回 `hasSecretKey` |
| PUT | `/settings/storage` | 保存 9 项存储字段；SecretKey 留空表示保持已有值 |
| POST | `/settings/storage/test` | 三步测试：HeadBucket / 探针上传 / 自定义域名回读；返回分步结果 |

后台站点信息与 COS/仓库绑定属于 B 类系统配置，只存 PG；前台站点内容（`site.config.ts`）才写 Git。二者在 UI 和 API 字段上分离。

## 初始化向导

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/onboarding/state` | 当前步骤、仓库验证/框架确认状态、最近探测证据 |
| POST | `/onboarding/step` | Body：`step`（1–4）。只允许逐步推进 |
| POST | `/onboarding/verify-repo` | Body：`repo`、`branch`、`token`（留空表示已有 Token），验证并保存仓库 |
| POST | `/onboarding/detect-framework` | 读取仓库特征，返回框架、置信度和证据 |
| POST | `/onboarding/confirm-framework` | Body：`framework`；当前仅支持 `valaxy` |
| POST | `/onboarding/complete` | 完成向导；允许存在警告但会返回提示 |
| POST | `/onboarding/reset` | 重置向导进度（不删除仓库/Token） |

## 数据与安全要点

- 所有危险操作都要经过登录 + CSRF；Webhook 使用独立认证。
- GitHub Token、COS SecretKey、部署钩子 URL 在 PG 中使用 AES-256-GCM 信封加密；`MASTER_KEY` 仅在环境变量中。
- 提交只允许白名单路径；博客密钥配置在服务端阻断明显的高置信凭证模式，字段契约拒绝 `secret/token/password/key` 等凭证语义字段。
- 单一管理员账号；改密后 session version 变化，旧 JWT 失效。
- SQL 全部使用 SDK 的参数化查询或 SQL 函数 `db.rpc`；跨表写都在函数中完成。
- RLS 默认关闭浏览器角色访问，服务端使用 `service_role` secret key。
- 与 Valaxy 模板兼容：`categories` / `tags` 既可为数组也可为标量字符串，原始 frontmatter 类型会保留，列表项中统一暴露为数组；没有 `status` / `draft` 的既有内容按已发布处理；`pages/posts/` 之外的系统页面不要求 `title` / `date`。L-05 只检查 `pages/posts/` 内的 slug；L-06 只在仓库存在 `schema/taxonomy.yaml` 时启用。
