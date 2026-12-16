/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>
  export default component
}

declare module '*.d.ts?raw' {
  const content: string
  export default content
}

declare module 'monaco-editor/language/typescript/monaco.contribution'
declare module 'monaco-editor/languages/definitions/typescript/register'
declare module 'monaco-editor/languages/definitions/yaml/register'
declare module 'monaco-editor/languages/definitions/markdown/register'

declare module 'monaco-editor/editor/editor.api' {
  export * from 'monaco-editor'
}
declare module 'monaco-editor/editor/editor.main'
