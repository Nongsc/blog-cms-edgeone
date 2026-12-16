import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import ts from 'typescript'

const declarations = fs.readFileSync(path.resolve('types', 'valaxy-config.d.ts'), 'utf8')

function compile(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'valaxy-cms-types-'))
  try {
    for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), content)
    const options = {
      noEmit: true,
      strict: true,
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      skipLibCheck: true,
      types: [],
    }
    const program = ts.createProgram(Object.keys(files).map((name) => path.join(dir, name)), options)
    return ts.getPreEmitDiagnostics(program).map((diagnostic) => ({
      code: diagnostic.code,
      message: ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
    }))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

test('Valaxy 1.0 defineValaxyConfig<UserThemeConfig> 与 defineSiteConfig（author 对象）类型可用', () => {
  const diagnostics = compile({
    'valaxy-config.d.ts': declarations,
    'valaxy.config.ts': `import type { UserThemeConfig } from 'valaxy-theme-yun'
import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig<UserThemeConfig>({
  theme: 'yun',
  themeConfig: {
    banner: { enable: true, title: '云游君的小站' },
    pages: [{ name: '我的小伙伴们', url: '/links/', icon: 'i-ri-genderless-line', color: 'dodgerblue' }],
    footer: { since: 2016, beian: { enable: true, icp: '苏ICP备xxxx', police: 'x' } },
  },
  unocss: { safelist: ['i-ri-home-line'] },
})
`,
    'site.config.ts': `import { defineSiteConfig } from 'valaxy'

export default defineSiteConfig({
  url: 'https://valaxy.site/',
  lang: 'zh-CN',
  title: 'Valaxy Theme Yun',
  author: { name: '云游君' },
  social: [{ name: 'RSS', link: '/atom.xml', icon: 'i-ri-rss-line', color: 'orange' }],
  search: { enable: false },
  sponsor: { enable: true, methods: [{ name: '支付宝', url: 'https://example.com/a.png' }] },
})
`,
  })
  assert.deepEqual(diagnostics, [])
})

test('旧版 defineConfig + ValaxyThemeYun 仍通过，主题键拼写错误被判诊断', () => {
  const good = compile({
    'valaxy-config.d.ts': declarations,
    'valaxy.config.ts': `import { defineConfig } from 'valaxy'
import { ValaxyThemeYun } from '@valaxyjs/theme-yun'

export default defineConfig({
  theme: ValaxyThemeYun({ config: { featuredPostCount: 6, searchProvider: 'pagefind' } }),
})
`,
  })
  assert.deepEqual(good, [])
  const bad = compile({
    'valaxy-config.d.ts': declarations,
    'valaxy.config.ts': `import { defineConfig } from 'valaxy'
import { ValaxyThemeYun } from '@valaxyjs/theme-yun'

export default defineConfig({
  theme: ValaxyThemeYun({ config: { searchProvder: 'pagefind' } }),
})
`,
  })
  assert.ok(bad.some((item) => item.code === 2561 || item.code === 2353), JSON.stringify(bad))
})
