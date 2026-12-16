/**
 * 把 PostgreSQL 迁移脚本拆成可逐条交给 Makers ExecuteDatabaseStatement 的语句。
 * 正确处理单引号、双引号、行注释、块注释和 $$ / $tag$ 函数体；
 * 函数体里的分号不会被当作语句分隔符。
 */
export function splitSqlStatements(sql) {
  const source = String(sql || '')
  const statements = []
  let start = 0
  let i = 0
  let state = 'code'
  let dollarTag = ''
  let hasCode = false

  const push = (end) => {
    if (!hasCode) return
    const text = source.slice(start, end).trim()
    if (text) statements.push(text)
    hasCode = false
  }

  while (i < source.length) {
    const ch = source[i]
    const next = source[i + 1]

    if (state === 'code') {
      if (ch === "'") {
        state = 'single'
        hasCode = true
        i += 1
      } else if (ch === '"') {
        state = 'double'
        hasCode = true
        i += 1
      } else if (ch === '-' && next === '-') {
        state = 'lineComment'
        i += 2
      } else if (ch === '/' && next === '*') {
        state = 'blockComment'
        i += 2
      } else if (ch === '$') {
        const match = source.slice(i).match(/^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/)
        if (match) {
          dollarTag = match[0]
          state = 'dollar'
          hasCode = true
          i += dollarTag.length
        } else {
          hasCode = true
          i += 1
        }
      } else if (ch === ';') {
        if (hasCode) {
          push(i)
        } else {
          start = i + 1
        }
        start = i + 1
        i += 1
      } else {
        if (!/\s/.test(ch)) hasCode = true
        i += 1
      }
    } else if (state === 'single') {
      if (ch === "'") {
        if (next === "'") i += 2
        else {
          state = 'code'
          i += 1
        }
      } else if (ch === '\\') {
        i += 2
      } else {
        i += 1
      }
    } else if (state === 'double') {
      if (ch === '"') {
        if (next === '"') i += 2
        else {
          state = 'code'
          i += 1
        }
      } else {
        i += 1
      }
    } else if (state === 'lineComment') {
      if (ch === '\n') state = 'code'
      i += 1
    } else if (state === 'blockComment') {
      if (ch === '*' && next === '/') {
        state = 'code'
        i += 2
      } else {
        i += 1
      }
    } else if (state === 'dollar') {
      if (source.startsWith(dollarTag, i)) {
        i += dollarTag.length
        state = 'code'
      } else {
        i += 1
      }
    }
  }
  if (hasCode) push(source.length)
  return statements
}
