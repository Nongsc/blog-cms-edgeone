import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const migrationFiles = ['0001_init.sql', '0002_indexes.sql', '0003_functions.sql', '0004_rls.sql']

async function applyMigrations(db) {
  for (const file of migrationFiles) {
    await db.exec(fs.readFileSync(path.join(root, 'db', 'migrations', file), 'utf8'))
  }
}

function firstRow(result, column) {
  return result.rows[0][column]
}

test('SQL 迁移与核心数据库函数在真实 PostgreSQL 引擎上可运行', async () => {
  const db = new PGlite()
  try {
    // EdgeOne Makers 在每次部署时都会自动重跑 db/migrations/*.sql，
    // 所以这里两次执行，确保迁移幂等。
    await applyMigrations(db)
    await applyMigrations(db)

    const upsert = await db.query(
      `select fn_upsert_projection_batch($1::jsonb) as result`,
      [JSON.stringify([
        {
          collection: 'posts',
          repo_path: 'pages/posts/one.md',
          slug: 'one',
          title: 'Alpha',
          status: 'published',
          pub_date: '2026-12-01T10:00:00Z',
          body_md: '正文 A',
          frontmatter: { title: 'Alpha', tags: ['t1'], categories: ['技术/前端'] },
          content_sha: 'sha-one',
          source_commit: 'head-1',
        },
        {
          collection: 'posts',
          repo_path: 'pages/posts/two.md',
          slug: 'two',
          title: 'Beta',
          status: 'draft',
          pub_date: '2026-12-02T10:00:00Z',
          body_md: 'Body B',
          frontmatter: { title: 'Beta', tags: ['t2'] },
          content_sha: 'sha-two',
          source_commit: 'head-1',
        },
      ])],
    )
    assert.equal(firstRow(upsert, 'result').upserted, 2)

    const search = firstRow(
      await db.query(`select fn_search_posts(null, null, 't1', 'A', '2026-01-01', null, 1, 20) as result`),
      'result',
    )
    assert.equal(search.total, 1)
    assert.equal(search.items[0].repo_path, 'pages/posts/one.md')

    const paged = firstRow(
      await db.query(`select fn_search_posts('posts', null, null, null, null, null, 1, 1) as result`),
      'result',
    )
    assert.equal(paged.total, 2)
    assert.equal(paged.items.length, 1)

    const sorted = firstRow(
      await db.query(`select fn_search_posts('posts', null, null, null, null, null, 1, 20, 'title_asc') as result`),
      'result',
    )
    assert.equal(sorted.total, 2)
    assert.equal(sorted.items[0].title, 'Alpha')
    assert.equal(sorted.items[1].title, 'Beta')

    const oldest = firstRow(
      await db.query(`select fn_search_posts('posts', null, null, null, null, null, 1, 20, 'pub_date_asc') as result`),
      'result',
    )
    assert.equal(oldest.items[0].repo_path, 'pages/posts/one.md')

    await db.query(
      `insert into changeset_item(repo_path, change_type, content) values ('pages/posts/new.md','create','---\ntitle: New\n---\n')`,
    )
    const commit = firstRow(
      await db.query(
        `select fn_commit_changeset('abc123', 'test commit', '[{"path":"pages/posts/new.md","changeType":"create"}]'::jsonb, 'owner') as result`,
      ),
      'result',
    )
    assert.equal(commit.committed, true)
    assert.equal((await db.query('select count(*)::int as n from changeset_item')).rows[0].n, 0)
    assert.equal((await db.query('select deploy_status from push_log')).rows[0].deploy_status, 'queued')
    assert.equal((await db.query('select commit_sha from changeset where id=1')).rows[0].commit_sha, 'abc123')

    const created = firstRow(
      await db.query(`select fn_apply_webhook('evt-1', 'deployment.created', 'abc123', '{}'::jsonb) as result`),
      'result',
    )
    assert.equal(created.status, 'building')
    assert.equal(created.applied, true)

    const duplicate = firstRow(
      await db.query(`select fn_apply_webhook('evt-1', 'deployment.failed', 'abc123', '{}'::jsonb) as result`),
      'result',
    )
    assert.equal(duplicate.duplicate, true)
    assert.equal((await db.query('select deploy_status from push_log')).rows[0].deploy_status, 'building')

    const succeeded = firstRow(
      await db.query(
        `select fn_apply_webhook('evt-2', 'deployment.succeeded', 'abc123', '{"deployment":{"id":"dep-9","message":"ok"}}'::jsonb) as result`,
      ),
      'result',
    )
    assert.equal(succeeded.status, 'succeeded')
    assert.equal((await db.query('select deployment_id from push_log')).rows[0].deployment_id, 'dep-9')

    // 终态不可回退：后到的 created / failed 都不能把 succeeded 改掉。
    const lateCreated = firstRow(
      await db.query(`select fn_apply_webhook('evt-3', 'deployment.created', 'abc123', '{}'::jsonb) as result`),
      'result',
    )
    assert.equal(lateCreated.status, 'succeeded')
    const lateFailed = firstRow(
      await db.query(`select fn_apply_webhook('evt-4', 'deployment.failed', 'abc123', '{}'::jsonb) as result`),
      'result',
    )
    assert.equal(lateFailed.status, 'succeeded')
    assert.equal((await db.query('select deploy_status from push_log')).rows[0].deploy_status, 'succeeded')

    const unknownCommit = firstRow(
      await db.query(`select fn_apply_webhook('evt-5', 'deployment.failed', 'no-such-commit', '{}'::jsonb) as result`),
      'result',
    )
    assert.equal(unknownCommit.applied, false)
    assert.equal((await db.query(`select count(*)::int as n from webhook_event where event_id='evt-5'`)).rows[0].n, 1)

    await db.query(
      `insert into media(cos_key, public_url, original_name, bytes) values ('blog/a.png', '/demo-media/a.png', 'a.png', 100)`,
    )
    await db.query(
      `select fn_upsert_projection_batch($1::jsonb)`,
      [JSON.stringify([{
        collection: 'posts',
        repo_path: 'pages/posts/media.md',
        slug: 'media',
        title: 'Media',
        status: 'published',
        pub_date: '2026-12-03T10:00:00Z',
        body_md: '![x](/demo-media/a.png) and ![](/demo-media/a.png)',
        frontmatter: { title: 'Media', cover: { src: '/demo-media/a.png' } },
        content_sha: 'sha-media',
        source_commit: 'head-2',
      }])],
    )
    const refreshed = firstRow(await db.query('select fn_refresh_media_refs() as result'), 'result')
    assert.equal(refreshed.updated, 1)
    assert.equal((await db.query('select ref_count from media where cos_key=\'blog/a.png\'')).rows[0].ref_count, 3)

    const pruned = firstRow(
      await db.query(
        `select fn_prune_projection($1::jsonb, 'head-2') as result`,
        [JSON.stringify(['pages/posts/one.md', 'pages/posts/media.md'])],
      ),
      'result',
    )
    assert.equal(pruned.deleted, 1)
    assert.equal((await db.query(`select count(*)::int as n from post_index where repo_path='pages/posts/two.md'`)).rows[0].n, 0)

    await db.query(`insert into changeset_item(repo_path, change_type, content) values ('pages/posts/x.md','update','x')`)
    const discarded = firstRow(await db.query(`select fn_discard_changeset('tester') as result`), 'result')
    assert.equal(discarded.cleared, 1)
    assert.equal((await db.query('select count(*)::int as n from changeset_item')).rows[0].n, 0)
  } finally {
    await db.close()
  }
})
