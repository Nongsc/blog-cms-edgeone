import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { splitSqlStatements } from '../../scripts/sql-splitter.js'

test('SQL splitter 不拆开 $$ / $tag$ 函数体和字符串中的分号', () => {
  const sql = `-- header; still comment
create function demo() returns void language plpgsql as $$ begin perform 'a;b'; perform 'it''s'; end $$;
insert into t values ('x;y');
`
  const statements = splitSqlStatements(sql)
  assert.equal(statements.length, 2)
  assert.match(statements[0], /create function demo/)
  assert.match(statements[0], /'a;b'/)
  assert.match(statements[1], /^insert into t values/)
})

test('SQL splitter 忽略注释和空白，并保留 dollar-tag 名称', () => {
  const sql = `/* block; comment */ select $body$ one; two $body$; -- tail;
select 2;`
  const statements = splitSqlStatements(sql)
  assert.equal(statements.length, 2)
  assert.match(statements[0], /\$body\$ one; two \$body\$/)
  // 语句可带前导注释；splitter 只保证语句边界，不重写注释。
  assert.match(statements[1], /select 2$/)
})

test('仓库全部迁移语句不超过 Makers 单条语句 10,000 字符限制', () => {
  const dir = path.resolve('db', 'migrations')
  const files = fs.readdirSync(dir).filter((name) => name.endsWith('.sql'))
  assert.ok(files.length >= 4)
  let total = 0
  for (const file of files) {
    const parts = splitSqlStatements(fs.readFileSync(path.join(dir, file), 'utf8'))
    total += parts.length
    assert.ok(parts.length > 0, file)
    for (const part of parts) {
      assert.ok(part.length <= 10000, `${file} has a statement of ${part.length} chars`)
      const codeOnly = part.replace(/^\s*--.*$/gm, '')
      assert.doesNotMatch(codeOnly, /create\s+extension/i, `${file} must not use CREATE EXTENSION on Makers`)
    }
  }
  assert.ok(total >= 60)
})
