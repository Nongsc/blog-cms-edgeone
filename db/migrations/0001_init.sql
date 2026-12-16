-- ============================================================================
-- 博客内容管理后台 · EdgeOne Makers PostgreSQL 初始化
-- 版本: v2.2
-- 说明: edgeone.json 已声明 integrations.postgres.migrations = db/migrations，
--       绑定 Makers PostgreSQL 后由 CI 在每次部署时自动按文件名顺序执行；
--       也可以在控制台 SQL 编辑器按 0001 → 0004 顺序手工执行。
--       所有文件都保持幂等。跨表原子写统一通过 0003_functions.sql 中的
--       SQL 函数 + db.rpc()。
-- ============================================================================

-- Makers 托管 PostgreSQL 的控制面 SQL 不允许 CREATE EXTENSION（实测错误 #1）。
-- 因此不依赖 citext：管理员登录名由服务层统一转小写后存储/查询，
-- 等价实现登录名大小写不敏感的唯一性。

-- 内容投影：可从 GitHub 仓库全量重建
create table if not exists post_index (
  id uuid primary key default gen_random_uuid(),
  collection text not null,
  repo_path text not null unique,
  slug text not null,
  title text not null,
  status text not null default 'draft',
  pub_date timestamptz not null default now(),
  upd_date timestamptz,
  body_md text not null default '',
  frontmatter jsonb not null default '{}'::jsonb,
  search tsvector,
  content_sha text not null,
  source_commit text not null default '',
  indexed_at timestamptz not null default now()
);

create table if not exists projection_state (
  repo text primary key,
  branch text not null,
  head_commit text not null,
  indexed_commit text not null,
  lag_seconds int not null default 0,
  status text not null default 'ready',
  last_run_at timestamptz,
  last_error text
);

-- 提交与部署：webhook 驱动状态机
create table if not exists push_log (
  id bigint generated always as identity primary key,
  commit_sha text unique,
  message text not null,
  files jsonb not null default '[]'::jsonb,
  pushed_at timestamptz not null default now(),
  deploy_status text not null default 'unknown'
    check (deploy_status in ('unknown', 'queued', 'building', 'succeeded', 'failed')),
  deployment_id text,
  deploy_event_at timestamptz,
  deploy_note text,
  reverted boolean not null default false
);

-- Webhook 幂等去重
create table if not exists webhook_event (
  event_id text primary key,
  event_type text not null,
  commit_sha text,
  received_at timestamptz not null default now(),
  payload jsonb not null default '{}'::jsonb,
  processed boolean not null default false
);

-- 单草稿集：物理保证只有一行
create table if not exists changeset (
  id smallint primary key default 1 check (id = 1),
  title text not null default '当前改动',
  status text not null default 'open',
  commit_sha text,
  updated_at timestamptz not null default now()
);

insert into changeset (id) values (1) on conflict (id) do nothing;

create table if not exists changeset_item (
  id uuid primary key default gen_random_uuid(),
  repo_path text not null unique,
  change_type text not null check (change_type in ('create', 'update', 'delete')),
  base_sha text,
  base_content text,
  content text not null default '',
  diff text,
  validation jsonb,
  updated_at timestamptz not null default now()
);

-- B 类系统配置（密钥密文只存后台 PG，绝不进 Git）
-- secret_* 存 AES-256-GCM 信封的 base64 字段（enc / iv / tag）。
create table if not exists system_config (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  secret_enc text,
  secret_iv text,
  secret_tag text,
  updated_at timestamptz not null default now()
);

-- COS 图片台账
create table if not exists media (
  id uuid primary key default gen_random_uuid(),
  cos_key text not null unique,
  public_url text not null,
  original_name text,
  mime text,
  bytes bigint,
  width int,
  height int,
  alt text,
  ref_count int not null default 0,
  status text not null default 'active' check (status in ('active', 'deleted')),
  uploaded_at timestamptz not null default now()
);

create table if not exists audit_log (
  id bigint generated always as identity primary key,
  actor text not null,
  action text not null,
  target text not null,
  detail jsonb,
  at timestamptz not null default now()
);

-- 单一管理员账号 + 登录失败退避记录
create table if not exists account (
  id uuid primary key default gen_random_uuid(),
  username text not null unique,
  password_hash text not null,
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);

create table if not exists login_attempt (
  id bigint generated always as identity primary key,
  ip text not null,
  username text not null,
  success boolean not null default false,
  at timestamptz not null default now()
);
