import * as monaco from 'monaco-editor/editor/editor.api'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import TsWorker from 'monaco-editor/language/typescript/ts.worker?worker'
import {
  typescriptDefaults,
  ScriptTarget,
  ModuleKind,
  ModuleResolutionKind,
  getTypeScriptWorker,
} from 'monaco-editor/languages/features/typescript/register'
// editor.api 只是精简 API；编辑器功能（查找、建议、代码操作、Diff 面包屑等）
// 由 editor.main 注册。把该副作用导入留在懒加载的 Monaco 模块内，满足首屏不加载。
import 'monaco-editor/editor/editor.main'
import valaxyDts from '../../types/valaxy-config.d.ts?raw'

declare global {
  interface Window {
    MonacoEnvironment?: {
      getWorker: (workerId: string, label: string) => Worker
    }
  }
}

window.MonacoEnvironment = {
  getWorker(_workerId: string, label: string) {
    if (label === 'typescript' || label === 'javascript') return new TsWorker()
    return new EditorWorker()
  },
}

typescriptDefaults.setCompilerOptions({
  target: ScriptTarget.ESNext,
  module: ModuleKind.ESNext,
  moduleResolution: ModuleResolutionKind.NodeJs,
  allowNonTsExtensions: true,
  allowSyntheticDefaultImports: true,
  esModuleInterop: true,
  strict: true,
  noEmit: true,
  skipLibCheck: true,
})

typescriptDefaults.setDiagnosticsOptions({
  noSemanticValidation: false,
  noSyntaxValidation: false,
  // 本地只注入了 Valaxy 与 theme-yun 的类型；用户配置里可能还有其它插件包。
  // 缺少外部模块声明（TS2307）不再误报，但未知属性、拼写错误仍会标红。
  diagnosticCodesToIgnore: [2307, 2792, 7016],
})

typescriptDefaults.addExtraLib(
  valaxyDts,
  'file:///node_modules/valaxy/types/config.d.ts',
)

monaco.editor.defineTheme('cms-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '6A9955', fontStyle: 'italic' },
    { token: 'string', foreground: 'CE9178' },
    { token: 'keyword', foreground: '569CD6' },
    { token: 'type', foreground: '4EC9B0' },
    { token: 'variable', foreground: '9CDCFE' },
  ],
  colors: {
    'editor.background': '#1e1e1e',
    'editor.foreground': '#d4d4d4',
    'editorLineNumber.foreground': '#5a5a5a',
    'editorLineNumber.activeForeground': '#c6c6c6',
    'editor.selectionBackground': '#264f78',
    'editor.lineHighlightBackground': '#2a2d2e',
    'editorCursor.foreground': '#aeafad',
    'editorIndentGuide.background1': '#404040',
    'editorWidget.background': '#252526',
    'editorSuggestWidget.background': '#252526',
    'editorSuggestWidget.border': '#454545',
    'editorError.foreground': '#f14c4c',
    'editorWarning.foreground': '#cca700',
  },
})

export interface ConfigDiagnostic {
  severity: 'error' | 'warning'
  line: number
  column: number
  message: string
  code: string
}

function flattenMessage(message: unknown): string {
  if (typeof message === 'string') return message
  if (message && typeof message === 'object') {
    const chain = message as { messageText?: unknown; next?: unknown }
    const main = flattenMessage(chain.messageText)
    const next = Array.isArray(chain.next) ? chain.next.map(flattenMessage).filter(Boolean) : []
    return [main, ...next].filter(Boolean).join('；')
  }
  return ''
}

/**
 * 对指定源码运行一次与编辑器相同的 Valaxy 类型检查。
 * 使用临时模型，确保结果对应“即将保存的内容”而不是尚未同步的最后一个按键。
 */
export async function analyzeTypeScriptConfig(source: string): Promise<ConfigDiagnostic[]> {
  const uriValue = `inmemory://valaxy-cms/analysis-${Date.now()}-${Math.random().toString(36).slice(2)}.ts`
  const uri = monaco.Uri.parse(uriValue)
  const model = monaco.editor.createModel(source, 'typescript', uri)
  try {
    const getWorker = await getTypeScriptWorker()
    const worker = await getWorker()
    const [syntactic, semantic] = await Promise.all([
      worker.getSyntacticDiagnostics(uriValue),
      worker.getSemanticDiagnostics(uriValue),
    ])
    const output: ConfigDiagnostic[] = []
    const seen = new Set<string>()
    const ignored = new Set([2307, 2792, 7016])
    for (const diagnostic of [...syntactic, ...semantic]) {
      if (diagnostic.category !== 0 && diagnostic.category !== 1) continue
      // 与编辑器内显示的 marker 规则保持一致：缺少外部模块声明不阻断，
      // 但对象字面量未知属性、类型不匹配等仍然阻断。
      if (ignored.has(diagnostic.code)) continue
      const start = Math.max(0, diagnostic.start || 0)
      const position = model.getPositionAt(start)
      const message = flattenMessage(diagnostic.messageText)
      const code = `TS${diagnostic.code}`
      const key = `${diagnostic.category}:${position.lineNumber}:${position.column}:${code}:${message}`
      if (seen.has(key)) continue
      seen.add(key)
      output.push({
        severity: diagnostic.category === 1 ? 'error' : 'warning',
        line: position.lineNumber,
        column: position.column,
        message,
        code,
      })
    }
    return output
  } finally {
    model.dispose()
  }
}

export { monaco }
