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
2. `Authorization: Bearer <验签密钥令牌>`（与 Makers 控制台的“密钥令牌”一致）。
3. `?token=<sha256(验签密钥) 前 32 位>` 或 `?token=<验签密钥>`。

验签密钥、Makers API Token、博客项目 ID、API 区域只在「系统设置 → Webhook」中配置（`system_config.key = 'webhook'`，密钥加密存 PG），**不读取任何环境变量**。系统内的 Webhook 是只读的：只有状态查询（`GET /deploy/info`）与回调接收（`POST /webhook/makers`）；订阅、密钥令牌、事件投递与平台侧重试由 EdgeOne Makers 控制台管理，不提供配置/自检/手动同步接口。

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

## 主题与插件

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/extensions` | 读取 `package.json` 中已安装的 `valaxy-theme-*` / `valaxy-addon-*`、`valaxy.config.ts` 中当前 `theme` 与 `addons`、草稿文件等状态 |
| POST | `/extensions/install` | Body：`kind`（`theme` / `addon`）、`name`（包名；主题可只填短名如 `yun`）、可选 `version`、`activate`（默认 true）。未填版本时向 npm registry 解析：主题优先匹配已安装 `valaxy` 核心版本，否则取 `dist-tags.latest`；插件取 latest。写入 `package.json` 依赖，并按 `activate` 切换主题 / 加入 `addons` |
| POST | `/extensions/theme` | Body：`theme`（短名或 `valaxy-theme-*` 包名）。只允许切换到已安装主题，仅改写 `valaxy.config.ts` 的 `theme` 字段 |
| POST | `/extensions/addons` | Body：`name`（`valaxy-addon-*` 包名）、`enabled`（boolean）。在 `valaxy.config.ts` 的 `addons` 数组中加入 / 移除该插件（字符串简写） |
| POST | `/extensions/uninstall` | Body：`kind`、`name`。卸载依赖并停用插件；正在使用的主题返回 409 `THEME_IN_USE`，需先切换 |

说明：

- 这些接口只修改 `package.json` 的 `dependencies` / `devDependencies` 中 `valaxy-theme-*` / `valaxy-addon-*` 包的依赖增删与**明确版本号**（如 `1.0.0-rc.16`），其它字段、其它包的改动会在提交校验时以 `PACKAGE_JSON` 规则阻断；普通 `/files` 接口仍不可读写 `package.json`。
- 生成 / 卸载依赖时，系统会自动确保仓库 `.npmrc` 里有 `frozen-lockfile=false`（原有其它行保持不变；提交校验以 `NPMRC` 规则只允许改这一项）。这样**内容仓库在 GitHub 上、由外部平台构建**时，平台 CI 的 `pnpm install` 会按 package.json 重新解析并安装新增依赖——不需要本地仓库或手动执行 `pnpm install`。若平台在构建命令里显式强制了 `--frozen-lockfile`，需要去掉该参数（安装命令用 `pnpm install`）。`GET /extensions` 的 `nonFrozenInstall` 表示该设置是否已生效。
- 生成的改动全部先进入草稿集（`POST /changeset/commit` 提交推送后生效）。构建平台的 `pnpm install` 会安装新包并读取新的 `theme` / `addons`。
- 插件是第三方 npm 包，会被构建安装并执行，请只安装可信包。`addons` 支持字符串简写；需要传选项时在「站点配置源码」里改成 `addonXxx({...})` 或 `['valaxy-addon-x', {...}]`，分析器同样能识别并停用。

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
| GET | `/deploy/info` | 只读：Webhook 端点、事件、各配置项是否已配置（不含密钥明文） |
| GET | `/deploy/summary` | 仪表盘部署摘要 |
| GET | `/deploy/:sha` | 单条提交/部署详情 |

> **博客部署由 EdgeOne Makers 控制，系统内只读。** 已移除：`PUT /deploy/webhook/config`、`POST /deploy/webhook/selftest`、`POST /deploy/sync`（Webhook 配置入口在「系统设置」），以及 `POST /deploy/:sha/revert`、`POST /deploy/trigger`（本系统不提供任何回滚或主动触发部署操作；需要查看日志/处理时跳转 Makers 控制台）。读取部署记录时服务端会自动向 Makers API 校准近期未终态记录（无需也不允许手动触发）。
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
| PUT | `/settings/repository` | Body：`repo`、`branch`、`framework`、可选 `token`；换仓库/分支时可能要求 `confirm=true` 并重建投影 |
| GET | `/settings/site` | 后台站点信息 |
| PUT | `/settings/site` | Body：`name`、`themeColor`、`layout`、`logo`、`favicon`；不写入仓库 |
| GET | `/settings/storage` | COS 配置视图；SecretKey 只返回 `hasSecretKey` |
| PUT | `/settings/storage` | 保存 9 项存储字段；SecretKey 留空表示保持已有值 |
| POST | `/settings/storage/test` | 三步测试：HeadBucket / 探针上传 / 自定义域名回读；返回分步结果 |
| GET | `/settings/webhook` | Webhook 配置视图 + 只读端点信息（各密钥只返回是否已配置，不回显明文） |
| PUT | `/settings/webhook` | 保存 Webhook 验签密钥、Makers API Token、博客项目 ID、API 区域（`clearWebhookSecret` / `clearMakersApiToken` 可显式清除；密钥加密存 PG） |

后台站点信息与 COS/仓库/Webhook 都属于 B 类系统配置，只存 PG；前台站点内容（`site.config.ts`）才写 Git。二者在 UI 和 API 字段上分离。GitHub 仓库、COS 与 Webhook 的配置**只**来自系统设置，不再读取 `GITHUB_*`、`COS_*`、`WEBHOOK_SECRET`、`MAKERS_API_*` 环境变量。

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
- GitHub Token、COS SecretKey、Webhook 验签密钥与 Makers API Token 在 PG 中使用 AES-256-GCM 信封加密；`MASTER_KEY` 是仅存于环境变量的引导密钥。
- 文章 frontmatter 的 `cover` 一律是单个图片 URL 字符串（Valaxy 1.0 要求）。旧对象写法 `{ src, width, height, alt }` 在读取/保存时自动归一化为 `src`；校验会以 `COVER_MUST_BE_URL_STRING` 阻断对象写法。
- 提交只允许白名单路径；唯一例外是「主题与插件」管理写入的 `package.json`（只允许 `valaxy-theme-*` / `valaxy-addon-*` 依赖的增删与明确版本号变更）和 `.npmrc`（只允许把 `frozen-lockfile` 设为 `false`）。博客密钥配置在服务端阻断明显的高置信凭证模式，字段契约拒绝 `secret/token/password/key` 等凭证语义字段。
- 单一管理员账号；改密后 session version 变化，旧 JWT 失效。
- SQL 全部使用 SDK 的参数化查询或 SQL 函数 `db.rpc`；跨表写都在函数中完成。
- RLS 默认关闭浏览器角色访问，服务端使用 `service_role` secret key。
- 与 Valaxy 模板兼容：`categories` / `tags` 既可为数组也可为标量字符串，原始 frontmatter 类型会保留，列表项中统一暴露为数组；没有 `status` / `draft` 的既有内容按已发布处理；`pages/posts/` 之外的系统页面不要求 `title` / `date`。L-05 只检查 `pages/posts/` 内的 slug；L-06 只在仓库存在 `schema/taxonomy.yaml` 时启用。
