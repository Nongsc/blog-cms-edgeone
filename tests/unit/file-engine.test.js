import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyFrontmatterUpdates,
  buildPostSource,
  findLikelySecrets,
  readPost,
  replaceBody,
  tsSyntaxDiagnostics,
  yamlDiagnostics,
} from '../../server/services/file-engine.js'
import { asStringList, contractToYaml, dateToIso, defaultContract, inferStatus, isSensitiveFieldName, parseContract, validateFrontmatter } from '../../server/services/schema.js'

const source = `---
title: "从 Hexo 迁移到 Valaxy" # 标题保持双引号
slug: hexo2valaxy
date: 2026-12-14 21:30
tags:
  - Valaxy # 在词表中
  - 迁移
starter: true
---
# 从 Hexo 迁移到 Valaxy

正文保留。
`

test('frontmatter 只改一个字段时只产生一行 diff，注释/引号/未知字段保留', () => {
  const next = applyFrontmatterUpdates(source, { title: '从 Hexo 迁移到 Valaxy（修订）' })
  const before = source.split('\n')
  const after = next.split('\n')
  assert.equal(after.length, before.length)
  const diff = before.map((line, index) => (line === after[index] ? null : index)).filter((index) => index !== null)
  assert.deepEqual(diff, [1])
  assert.match(after[1], /^title: "从 Hexo 迁移到 Valaxy（修订）" # 标题保持双引号$/)
  assert.match(next, /starter: true/)
  assert.match(next, /# 在词表中/)
})

test('数组改动保留已有项的注释，并能追加新项', () => {
  const next = applyFrontmatterUpdates(source, { tags: ['Valaxy', '迁移', 'Vue3'] })
  assert.match(next, /- Valaxy # 在词表中/)
  assert.match(next, /- Vue3/)
})

test('读取后日期保持原字符串，不转成 Date', () => {
  const parsed = readPost(source)
  assert.equal(parsed.data.date, '2026-12-14 21:30')
  assert.equal(parsed.data.tags[0], 'Valaxy')
  assert.equal(parsed.data.starter, true)
  assert.equal(parsed.body, '# 从 Hexo 迁移到 Valaxy\n\n正文保留。\n')
})

test('替换正文不触碰 frontmatter', () => {
  const next = replaceBody(source, '\n# 新标题\n\n新正文\n')
  assert.match(next, /^---\ntitle: "从 Hexo 迁移到 Valaxy" # 标题保持双引号/)
  assert.ok(next.endsWith('# 新标题\n\n新正文\n'))
  assert.equal(readPost(next).data.starter, true)
})

test('没有 frontmatter 时可以创建，空文章也能解析', () => {
  const created = buildPostSource({ title: 'Hello', date: '2026-01-01' }, '\n# Hello\n')
  assert.match(created, /^---\ntitle: Hello\ndate: 2026-01-01\n---\n/)
  const parsed = readPost(created)
  assert.equal(parsed.data.title, 'Hello')
  assert.equal(parsed.body, '\n# Hello\n')
  assert.deepEqual(readPost('').data, {})
})

test('日期解析支持 YYYY-MM-DD HH:mm 且拒绝非法值', () => {
  assert.ok(dateToIso('2026-12-14 21:30'))
  assert.equal(dateToIso('不是日期'), null)
  const contract = parseContract(`version: 1\nfields:\n  title:\n    type: string\n    required: true\n  date:\n    type: datetime\n    required: true\n  status:\n    type: enum\n    values: [draft, published]\n  tags:\n    type: string[]\n  starter:\n    type: boolean\n`)
  const result = validateFrontmatter({ title: 'A', date: 'not-a-date', status: 'draft', tags: ['x'], url: 'kept', starter: true }, contract)
  assert.ok(result.errors.some((error) => error.field === 'date'))
  assert.ok(result.warnings.some((warning) => warning.code === 'A-07_UNKNOWN_FIELD' && warning.field === 'url'))
  assert.ok(source.includes('starter: true'))
})

test('服务端 TypeScript 语法检查可定位错误，且不把类型错误当语法错误', () => {
  assert.equal(tsSyntaxDiagnostics('const x: number = 1').length, 0)
  const errors = tsSyntaxDiagnostics('const x: = 1')
  assert.equal(errors.length, 1)
  assert.match(errors[0].message, /Unexpected/)
  assert.equal(errors[0].line, 1)
  // 类型错误属于 Monaco/intellisense 的职责，不是这一层的语法检查。
  assert.equal(tsSyntaxDiagnostics('const x: number = "oops"').length, 0)
})

test('YAML 语法诊断能定位错误行', () => {
  const errors = yamlDiagnostics('title: "bad\nslug: x')
  assert.ok(errors.length > 0)
  assert.ok(errors[0].line >= 1)
})

test('字段契约拒绝凭证语义字段名，但允许 keywords', () => {
  assert.equal(isSensitiveFieldName('githubToken'), true)
  assert.equal(isSensitiveFieldName('access_key'), true)
  assert.equal(isSensitiveFieldName('password'), true)
  assert.equal(isSensitiveFieldName('keywords'), false)
  assert.equal(isSensitiveFieldName('title'), false)
  assert.throws(() => parseContract('fields:\n  secretKey:\n    type: string\n'), /凭证语义/)
  const ok = parseContract('fields:\n  keywords:\n    type: string[]\n')
  assert.ok(ok.fields.keywords)
})

test('默认字段契约在仓库没有 schema 文件时可用（真实 Valaxy 仓库路径）', () => {
  const contract = defaultContract()
  assert.ok(contract.fields.title)
  assert.ok(contract.fields.date)
  assert.equal(contract.fields.title.name, 'title')
  const yaml = contractToYaml(contract)
  assert.match(yaml, /^version: 1\nfields:\n/)
  assert.doesNotMatch(yaml, /undefined/)
  const roundTrip = parseContract(yaml)
  assert.equal(roundTrip.fields.title.label, '标题')
  // Valaxy 的 about / links / 404 等页面可能没有 date，系统页面也可能没有 title；
  // 默认契约不得因此阻断保存。新建文章仍由 createPost 强制要求标题并补 date。
  assert.equal(contract.fields.date.required, false)
  assert.equal(contract.fields.title.required, false)
  assert.ok(Object.keys(contract.fields).length >= 10)
})

test('Valaxy 标量 categories/tags 与缺省发布状态兼容真实模板', () => {
  const contract = defaultContract()
  const validation = validateFrontmatter({ title: 'Hello, Valaxy!', categories: 'Valaxy 笔记', tags: 'valaxy' }, contract)
  assert.deepEqual(validation.errors, [])
  assert.deepEqual(asStringList('Valaxy 笔记'), ['Valaxy 笔记'])
  assert.deepEqual(asStringList(['a', ' b ']), ['a', 'b'])
  assert.deepEqual(asStringList(null), [])
  assert.equal(inferStatus({}), 'published')
  assert.equal(inferStatus({ draft: true }), 'draft')
  assert.equal(inferStatus({ draft: false }), 'published')
  assert.equal(inferStatus({ status: 'archived' }), 'archived')
})

test('高置信凭证模式能够被拦截', () => {
  const fakeGithubToken = ['ghp', 'A'.repeat(30)].join('_')
  const fakeSecretId = ['AKID', 'B'.repeat(24)].join('')
  const fakePem = '-----BEGIN PRIVATE KEY-----'
  assert.ok(findLikelySecrets(`const token = '${fakeGithubToken}'`).includes('GitHub Token'))
  assert.ok(findLikelySecrets(fakeSecretId).includes('腾讯云 SecretId'))
  assert.ok(findLikelySecrets(fakePem).includes('私钥 PEM'))
  assert.deepEqual(findLikelySecrets('const token = process.env.GITHUB_TOKEN'), [])
})
