-- ============================================================================
-- 权限与 RLS：后台只通过服务端 Cloud Function 使用 secret key 访问数据库。
-- 浏览器永远拿不到数据库密钥，也不直接读表。所有新表默认关闭 RLS 策略，
-- 只允许 service_role 访问；匿名发布密钥查不到任何后台数据。
-- ============================================================================

alter table post_index enable row level security;
alter table projection_state enable row level security;
alter table push_log enable row level security;
alter table webhook_event enable row level security;
alter table changeset enable row level security;
alter table changeset_item enable row level security;
alter table system_config enable row level security;
alter table media enable row level security;
alter table audit_log enable row level security;
alter table account enable row level security;
alter table login_attempt enable row level security;

do $$
declare
  tbl text;
  tables text[] := array[
    'post_index', 'projection_state', 'push_log', 'webhook_event',
    'changeset', 'changeset_item', 'system_config', 'media', 'audit_log',
    'account', 'login_attempt'
  ];
  has_anon boolean := exists(select 1 from pg_roles where rolname = 'anon');
  has_authenticated boolean := exists(select 1 from pg_roles where rolname = 'authenticated');
  has_service boolean := exists(select 1 from pg_roles where rolname = 'service_role');
begin
  foreach tbl in array tables loop
    if has_anon then
      execute format('revoke all on table public.%I from anon', tbl);
    end if;
    if has_authenticated then
      execute format('revoke all on table public.%I from authenticated', tbl);
    end if;
    if has_service then
      execute format('grant select, insert, update, delete on table public.%I to service_role', tbl);
    end if;
  end loop;

  if has_service then
    grant usage, select on all sequences in schema public to service_role;
  end if;
end
$$;

-- 这些函数会写多张表，只能由服务端 secret key 的服务角色调用。
revoke all on function public.fn_search_posts(text, text, text, text, text, text, int, int, text) from public;
revoke all on function public.fn_upsert_projection_batch(jsonb) from public;
revoke all on function public.fn_prune_projection(jsonb, text) from public;
revoke all on function public.fn_refresh_media_refs() from public;
revoke all on function public.fn_discard_changeset(text) from public;
revoke all on function public.fn_commit_changeset(text, text, jsonb, text) from public;
revoke all on function public.fn_apply_webhook(text, text, text, jsonb) from public;

do $$
begin
  if exists(select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.fn_search_posts(text, text, text, text, text, text, int, int, text) from anon';
    execute 'revoke all on function public.fn_upsert_projection_batch(jsonb) from anon';
    execute 'revoke all on function public.fn_prune_projection(jsonb, text) from anon';
    execute 'revoke all on function public.fn_refresh_media_refs() from anon';
    execute 'revoke all on function public.fn_discard_changeset(text) from anon';
    execute 'revoke all on function public.fn_commit_changeset(text, text, jsonb, text) from anon';
    execute 'revoke all on function public.fn_apply_webhook(text, text, text, jsonb) from anon';
  end if;

  if exists(select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.fn_search_posts(text, text, text, text, text, text, int, int, text) from authenticated';
    execute 'revoke all on function public.fn_upsert_projection_batch(jsonb) from authenticated';
    execute 'revoke all on function public.fn_prune_projection(jsonb, text) from authenticated';
    execute 'revoke all on function public.fn_refresh_media_refs() from authenticated';
    execute 'revoke all on function public.fn_discard_changeset(text) from authenticated';
    execute 'revoke all on function public.fn_commit_changeset(text, text, jsonb, text) from authenticated';
    execute 'revoke all on function public.fn_apply_webhook(text, text, text, jsonb) from authenticated';
  end if;

  if exists(select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.fn_search_posts(text, text, text, text, text, text, int, int, text) to service_role';
    execute 'grant execute on function public.fn_upsert_projection_batch(jsonb) to service_role';
    execute 'grant execute on function public.fn_prune_projection(jsonb, text) to service_role';
    execute 'grant execute on function public.fn_refresh_media_refs() to service_role';
    execute 'grant execute on function public.fn_discard_changeset(text) to service_role';
    execute 'grant execute on function public.fn_commit_changeset(text, text, jsonb, text) to service_role';
    execute 'grant execute on function public.fn_apply_webhook(text, text, text, jsonb) to service_role';
  end if;
end
$$;

comment on function public.fn_search_posts(text, text, text, text, text, text, int, int, text) is
  '文章组合查询：集合/状态/标签/关键词/日期过滤 + 排序分页，返回 {total, items}。';
comment on function public.fn_upsert_projection_batch(jsonb) is
  '批量 upsert 内容投影，按 repo_path 幂等；单次建议 ≤80 行。';
comment on function public.fn_prune_projection(jsonb, text) is
  '重建投影收尾：删除不在路径列表里的索引行。';
comment on function public.fn_refresh_media_refs() is
  '重算图片在文章正文与 frontmatter 中的引用次数。';
comment on function public.fn_discard_changeset(text) is
  '清空单一草稿集，并写入审计日志。';
comment on function public.fn_commit_changeset(text, text, jsonb, text) is
  '提交成功后的原子落库：写 push_log、清空草稿、更新 changeset、写审计。';
comment on function public.fn_apply_webhook(text, text, text, jsonb) is
  'Webhook 幂等与部署状态机：终态不回退，event_id 唯一。';

notify pgrst, 'reload schema';
