-- ============================================================================
-- 跨表原子操作与组合查询
-- 所有函数都通过 @edgeone/makers-pg 的 db.rpc('函数名', {命名参数}) 调用。
-- Data API 单次请求只能执行一条语句，所以多表写必须收敛到这里的 SQL 函数。
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 组合查询：2000 篇量级下用索引过滤 + 分页。返回 { total, items }。
-- p_tag 同时匹配 tags / categories / 单值 category。
-- ----------------------------------------------------------------------------
create or replace function fn_search_posts(
  p_collection text default null,
  p_status text default null,
  p_tag text default null,
  p_q text default null,
  p_from text default null,
  p_to text default null,
  p_page int default 1,
  p_page_size int default 20,
  p_sort text default 'pub_date_desc'
)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with filtered as (
    select
      id, collection, repo_path, slug, title, status,
      pub_date, upd_date, body_md, frontmatter,
      content_sha, source_commit, indexed_at
    from post_index
    where (nullif(p_collection, '') is null or collection = p_collection)
      and (nullif(p_status, '') is null or status = p_status)
      and (
        nullif(p_tag, '') is null
        or (frontmatter -> 'tags') ? p_tag
        or (frontmatter -> 'categories') ? p_tag
        or frontmatter ->> 'tags' = p_tag
        or frontmatter ->> 'categories' = p_tag
        or frontmatter ->> 'category' = p_tag
      )
      and (
        nullif(p_q, '') is null
        or title ilike ('%' || p_q || '%')
        or body_md ilike ('%' || p_q || '%')
        or slug ilike ('%' || p_q || '%')
        or coalesce(frontmatter ->> 'description', '') ilike ('%' || p_q || '%')
      )
      and (nullif(p_from, '') is null or pub_date >= nullif(p_from, '')::timestamptz)
      and (nullif(p_to, '') is null or pub_date <= nullif(p_to, '')::timestamptz)
  ),
  ordered as (
    select
      filtered.*,
      row_number() over (
        order by
          case when p_sort = 'pub_date_asc' then pub_date end asc,
          case when p_sort is null or p_sort = '' or p_sort = 'pub_date_desc' then pub_date end desc,
          case when p_sort = 'title_asc' then lower(title) end asc,
          case when p_sort = 'title_desc' then lower(title) end desc,
          repo_path asc
      ) as __ord
    from filtered
  ),
  paged as (
    select *
    from ordered
    order by __ord
    limit greatest(1, least(coalesce(p_page_size, 20), 100))
    offset (greatest(1, coalesce(p_page, 1)) - 1) * greatest(1, least(coalesce(p_page_size, 20), 100))
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'items', coalesce(
      (select jsonb_agg(to_jsonb(paged) - '__ord' order by __ord) from paged),
      '[]'::jsonb
    )
  );
$$;

-- ----------------------------------------------------------------------------
-- 批量投影 upsert。HTTP Data API 一次请求只能调一次函数，因此单次最多 80 行。
-- ----------------------------------------------------------------------------
create or replace function fn_upsert_projection_batch(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count int := 0;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    return jsonb_build_object('upserted', 0);
  end if;

  insert into post_index (
    collection, repo_path, slug, title, status, pub_date, upd_date,
    body_md, frontmatter, search, content_sha, source_commit, indexed_at
  )
  select
    r.collection,
    r.repo_path,
    r.slug,
    coalesce(r.title, r.slug),
    coalesce(r.status, 'draft'),
    coalesce(r.pub_date, now()),
    r.upd_date,
    coalesce(r.body_md, ''),
    coalesce(r.frontmatter, '{}'::jsonb),
    to_tsvector(
      'simple',
      coalesce(r.title, '') || ' ' || coalesce(r.body_md, '') || ' ' || coalesce(r.slug, '')
    ),
    coalesce(r.content_sha, ''),
    coalesce(r.source_commit, ''),
    coalesce(r.indexed_at, now())
  from jsonb_to_recordset(p_rows) as r(
    collection text,
    repo_path text,
    slug text,
    title text,
    status text,
    pub_date timestamptz,
    upd_date timestamptz,
    body_md text,
    frontmatter jsonb,
    content_sha text,
    source_commit text,
    indexed_at timestamptz
  )
  on conflict (repo_path) do update set
    collection = excluded.collection,
    slug = excluded.slug,
    title = excluded.title,
    status = excluded.status,
    pub_date = excluded.pub_date,
    upd_date = excluded.upd_date,
    body_md = excluded.body_md,
    frontmatter = excluded.frontmatter,
    search = excluded.search,
    content_sha = excluded.content_sha,
    source_commit = excluded.source_commit,
    indexed_at = excluded.indexed_at;

  get diagnostics v_count = row_count;
  return jsonb_build_object('upserted', v_count);
end;
$$;

-- ----------------------------------------------------------------------------
-- 投影收尾：删除仓库里已经不存在的 Markdown 路径。
-- ----------------------------------------------------------------------------
create or replace function fn_prune_projection(p_paths jsonb, p_head text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_deleted int := 0;
begin
  if p_paths is null or jsonb_typeof(p_paths) <> 'array' then
    p_paths := '[]'::jsonb;
  end if;

  delete from post_index
  where repo_path not in (select jsonb_array_elements_text(p_paths));

  get diagnostics v_deleted = row_count;
  return jsonb_build_object('deleted', v_deleted, 'head', p_head);
end;
$$;

-- ----------------------------------------------------------------------------
-- 重算图片引用数：正文按出现次数计数，frontmatter 命中一次计 1。
-- ----------------------------------------------------------------------------
create or replace function fn_refresh_media_refs()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_updated int := 0;
begin
  with counts as (
    select
      m.id,
      coalesce(sum(
        case
          when m.public_url is null or m.public_url = '' then 0
          else
            (length(coalesce(p.body_md, '')) - length(replace(coalesce(p.body_md, ''), m.public_url, '')))
              / length(m.public_url)
            + case
                when strpos(coalesce(p.frontmatter::text, ''), m.public_url) > 0 then 1
                else 0
              end
        end
      ), 0)::int as ref_count
    from media m
    left join post_index p
      on strpos(coalesce(p.body_md, ''), m.public_url) > 0
      or strpos(coalesce(p.frontmatter::text, ''), m.public_url) > 0
    where m.status = 'active'
    group by m.id
  )
  update media m
  set ref_count = c.ref_count
  from counts c
  where m.id = c.id and m.status = 'active';

  get diagnostics v_updated = row_count;
  return jsonb_build_object('updated', v_updated);
end;
$$;

-- ----------------------------------------------------------------------------
-- 清空单一草稿集
-- ----------------------------------------------------------------------------
create or replace function fn_discard_changeset(p_actor text default 'owner')
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count int := 0;
begin
  select count(*) into v_count from changeset_item;
  delete from changeset_item;
  update changeset set updated_at = now() where id = 1;
  insert into audit_log(actor, action, target, detail)
  values (coalesce(p_actor, 'owner'), 'changeset.discard', 'changeset:1', jsonb_build_object('count', v_count));
  return jsonb_build_object('cleared', v_count);
end;
$$;

-- ----------------------------------------------------------------------------
-- 提交成功后的原子落库：push_log + 清空草稿 + changeset + audit。
-- GitHub 提交在服务端先完成；若本函数失败，Git 已生效但草稿仍在（不会重复丢失），
-- 服务层会把该情况回传为 warning，用户刷新后可看到冲突并人工处理。
-- ----------------------------------------------------------------------------
create or replace function fn_commit_changeset(
  p_sha text,
  p_message text,
  p_files jsonb,
  p_actor text default 'owner'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count int := 0;
  v_push_id bigint;
begin
  select count(*) into v_count from changeset_item;
  if v_count = 0 then
    raise exception 'changeset is empty' using errcode = 'P0001';
  end if;

  insert into push_log(commit_sha, message, files, deploy_status)
  values (p_sha, p_message, coalesce(p_files, '[]'::jsonb), 'queued')
  returning id into v_push_id;

  delete from changeset_item;
  update changeset
    set status = 'open', commit_sha = p_sha, updated_at = now()
    where id = 1;

  insert into audit_log(actor, action, target, detail)
  values (
    coalesce(p_actor, 'owner'),
    'changeset.commit',
    p_sha,
    jsonb_build_object('message', p_message, 'fileCount', v_count)
  );

  return jsonb_build_object(
    'committed', true,
    'commitSha', p_sha,
    'pushId', v_push_id,
    'fileCount', v_count
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- Webhook 状态机 + event_id 幂等。
-- event_id 已存在：duplicate=true，不改任何状态（防重放）。
-- succeeded / failed 是终态，后续 created / building 不得回退。
-- ----------------------------------------------------------------------------
create or replace function fn_apply_webhook(
  p_event_id text,
  p_event_type text,
  p_commit_sha text,
  p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_inserted text;
  v_status text;
  v_deployment_id text;
  v_note text;
  v_updated int := 0;
  v_final_status text;
begin
  insert into webhook_event(event_id, event_type, commit_sha, payload)
  values (p_event_id, p_event_type, p_commit_sha, coalesce(p_payload, '{}'::jsonb))
  on conflict (event_id) do nothing
  returning event_id into v_inserted;

  if v_inserted is null then
    return jsonb_build_object(
      'duplicate', true,
      'eventId', p_event_id,
      'applied', false
    );
  end if;

  v_status := case p_event_type
    when 'deployment.created' then 'building'
    when 'deployment.succeeded' then 'succeeded'
    when 'deployment.failed' then 'failed'
    else null
  end;

  if v_status is null or p_commit_sha is null then
    update webhook_event set processed = true where event_id = p_event_id;
    return jsonb_build_object(
      'duplicate', false,
      'eventId', p_event_id,
      'eventType', p_event_type,
      'commitSha', p_commit_sha,
      'status', v_status,
      'applied', false,
      'reason', 'no_status_or_commit'
    );
  end if;

  v_deployment_id := coalesce(
    p_payload -> 'deployment' ->> 'id',
    p_payload -> 'data' -> 'deployment' ->> 'id',
    p_payload ->> 'deploymentId',
    p_payload ->> 'deployment_id',
    p_payload -> 'data' ->> 'deploymentId',
    p_payload -> 'data' ->> 'deployment_id'
  );

  v_note := coalesce(
    p_payload -> 'deployment' ->> 'error_message',
    p_payload -> 'deployment' -> 'error' ->> 'message',
    p_payload -> 'deployment' ->> 'message',
    p_payload ->> 'message'
  );

  update push_log
  set
    deploy_status = case
      when deploy_status in ('succeeded', 'failed') then deploy_status
      else v_status
    end,
    deployment_id = coalesce(v_deployment_id, deployment_id),
    deploy_event_at = now(),
    deploy_note = coalesce(v_note, deploy_note)
  where commit_sha = p_commit_sha;

  get diagnostics v_updated = row_count;

  select deploy_status into v_final_status
  from push_log
  where commit_sha = p_commit_sha;

  update webhook_event set processed = true where event_id = p_event_id;

  return jsonb_build_object(
    'duplicate', false,
    'eventId', p_event_id,
    'eventType', p_event_type,
    'commitSha', p_commit_sha,
    'status', coalesce(v_final_status, v_status),
    'deploymentId', v_deployment_id,
    'applied', v_updated > 0,
    'reason', case when v_updated = 0 then 'commit_not_found' else null end
  );
end;
$$;
