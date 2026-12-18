import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_SCHEMA,
  coverToUrl,
  defaultContract,
  normalizeFrontmatterCover,
  parseContract,
  validateFrontmatter,
} from '../../server/services/schema.js'
import { postEditorPayload, toPostListItem } from '../../server/services/content.js'

const COVER_URL = 'https://cos.livejourney.cn/blog/2026/12/cover.jpg'

test('默认契约把 cover 声明为字符串（单个图片 URL）', () => {
  assert.equal(DEFAULT_SCHEMA.fields.cover.type, 'string')
  const contract = defaultContract()
  assert.equal(contract.fields.cover.type, 'string')
  const yaml = parseContract('version: 1\nfields:\n  title:\n    type: string\n  cover:\n    label: 封面\n    type: object\n')
  // 旧契约即使写成 object，CMS 也按字符串字段处理，避免再次写出对象 cover。
  assert.equal(yaml.fields.cover.type, 'string')
})

test('字符串 cover 通过校验，对象 cover 被明确阻断（build 失败的根因）', () => {
  const contract = defaultContract()
  const ok = validateFrontmatter({ title: 'A', cover: COVER_URL }, contract)
  assert.deepEqual(ok.errors, [])

  const legacy = { title: 'A', cover: { src: COVER_URL, width: 1080, height: 1080, alt: 'x' } }
  const bad = validateFrontmatter(legacy, contract)
  const issue = bad.errors.find((item) => item.field === 'cover')
  assert.ok(issue, 'object cover 必须产生阻断错误')
  assert.equal(issue.code, 'COVER_MUST_BE_URL_STRING')
  assert.match(issue.message, /单个图片 URL 字符串/)
  assert.equal(bad.errors.filter((item) => item.field === 'cover').length, 1, 'cover 只应报一个错误')
})

test('legacy cover 对象统一归一化为 src 字符串', () => {
  assert.equal(coverToUrl({ src: COVER_URL, width: 100, height: 100, alt: 'x' }), COVER_URL)
  assert.equal(coverToUrl(COVER_URL), COVER_URL)
  assert.equal(coverToUrl({}), '')
  assert.equal(coverToUrl(null), '')

  const normalized = normalizeFrontmatterCover({
    title: 'A',
    cover: { src: COVER_URL, width: 1080, height: 1080, alt: 'x' },
    tags: ['Valaxy'],
  })
  assert.deepEqual(normalized, { title: 'A', cover: COVER_URL, tags: ['Valaxy'] })
  const untouched = { title: 'A', cover: COVER_URL }
  assert.equal(normalizeFrontmatterCover(untouched), untouched)
  assert.equal(normalizeFrontmatterCover({ title: 'A' }).cover, undefined)
})

test('编辑接口读取旧对象 cover 时返回字符串，且不再有 cover 校验错误', () => {
  const content = [
    '---',
    'title: PowerShell',
    'slug: powershell-npm',
    'cover:',
    `  src: ${COVER_URL}`,
    '  width: 1080',
    '  height: 1080',
    '  alt: 20220405142200_6123e',
    '---',
    '',
    '# PowerShell',
    '',
  ].join('\n')
  const contract = defaultContract()
  const payload = postEditorPayload({ path: 'pages/posts/powershell-npm.md', content, baseSha: 'abc', baseContent: content }, contract)
  assert.equal(payload.frontmatter.cover, COVER_URL)
  assert.equal(payload.validation.errors.some((item) => item.field === 'cover'), false)
  // 原始 content 保持不变（diff 基准不被改写），等用户保存时才把归一化后的字符串写回。
  assert.match(payload.content, /cover:\n  src:/)
})

test('旧草稿里的对象 cover：打开时归一化，只改正文保存也会写回字符串', async () => {
  const previousDemo = process.env.DEMO_MODE
  process.env.DEMO_MODE = 'true'
  try {
    const { getStore } = await import('../../server/services/context.js')
    const { updatePost, getPostForEdit } = await import('../../server/services/content.js')
    const store = getStore()
    const path = 'pages/posts/legacy-cover-test.md'
    const legacyContent = [
      '---',
      'title: "Legacy Cover"',
      'slug: "legacy-cover-test"',
      'date: "2026-12-17 11:00"',
      'status: published',
      'draft: false',
      'tags: []',
      'categories: []',
      'cover:',
      `  src: "${COVER_URL}"`,
      '  width: 100',
      '  height: 60',
      '  alt: "legacy"',
      '---',
      '',
      '# Legacy Cover',
      '',
    ].join('\n')
    await store.saveChangesetItem({
      repo_path: path,
      change_type: 'update',
      base_sha: '0'.repeat(40),
      base_content: legacyContent,
      content: legacyContent,
      validation: { errors: [], warnings: [] },
    })
    const req = { ctx: { store }, account: { username: 'owner' } }
    const edit = await getPostForEdit(req, path)
    assert.equal(edit.frontmatter.cover, COVER_URL)
    assert.equal(edit.validation.errors.some((item) => item.field === 'cover'), false)

    const saved = await updatePost(req, { path, body: '\n# Legacy Cover\n\nUpdated body.\n' })
    assert.equal(typeof saved.frontmatter.cover, 'string')
    assert.equal(saved.frontmatter.cover, COVER_URL)
    assert.equal(String(saved.content).includes('  src:'), false, '保存后不应再嵌套 src 对象')
    const coverLine = String(saved.content).split(/\r?\n/).find((line) => line.startsWith('cover:')) || ''
    assert.equal(coverLine.replace(/^cover:\s*/, '').replace(/^["']|["']$/g, ''), COVER_URL, '保存后 cover 应是单个 URL 字符串')
    const again = await getPostForEdit(req, path)
    assert.equal(again.frontmatter.cover, COVER_URL)
    assert.equal(again.validation.errors.length, 0)
  } finally {
    if (previousDemo === undefined) delete process.env.DEMO_MODE
    else process.env.DEMO_MODE = previousDemo
  }
})

test('投影列表里的 cover 是 URL 字符串（兼容旧投影中的对象值）', () => {
  const row = {
    id: '1',
    repo_path: 'pages/posts/a.md',
    collection: 'posts',
    slug: 'a',
    title: 'A',
    status: 'published',
    pub_date: '2026-12-17T00:00:00Z',
    body_md: '',
    frontmatter: { cover: { src: COVER_URL, width: 10, height: 10 } },
  }
  assert.equal(toPostListItem(row).cover, COVER_URL)
  assert.equal(toPostListItem({ ...row, frontmatter: { cover: COVER_URL } }).cover, COVER_URL)
  assert.equal(toPostListItem({ ...row, frontmatter: {} }).cover, null)
})
