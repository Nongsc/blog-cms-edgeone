-- ============================================================================
-- 查询索引
-- 注意：post_index 不建 (collection, slug) 唯一索引，否则仓库里已经出现的
-- 重复 slug 无法进入投影，L-05 质检也就无法发现它。提交门禁负责阻断。
-- ============================================================================

create index if not exists ix_pi_status on post_index (status, pub_date desc);
create index if not exists ix_pi_collection on post_index (collection, pub_date desc);
create index if not exists ix_pi_search on post_index using gin (search);
create index if not exists ix_pi_fm on post_index using gin (frontmatter jsonb_path_ops);
create index if not exists ix_pi_slug on post_index (collection, slug);
create index if not exists ix_pi_lookup on post_index (LOWER(repo_path));

create index if not exists ix_push_log_status on push_log (deploy_status, pushed_at desc);
create index if not exists ix_push_log_pushed on push_log (pushed_at desc);
create index if not exists ix_webhook_received on webhook_event (received_at desc);
create index if not exists ix_media_status_uploaded on media (status, uploaded_at desc);
create index if not exists ix_media_ref on media (ref_count, status);
create index if not exists ix_audit_at on audit_log (at desc);
create index if not exists ix_login_attempt_lookup on login_attempt (ip, username, at desc);
create index if not exists ix_changeset_item_updated on changeset_item (updated_at desc);
