<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { monaco } from '@/monaco/setup'

type Language = 'markdown' | 'typescript' | 'yaml' | 'javascript' | 'plaintext'

const props = withDefaults(
  defineProps<{
    modelValue: string
    language?: Language
    height?: string
    readonly?: boolean
    fontSize?: number
    wordWrap?: 'on' | 'off'
    options?: Record<string, unknown>
  }>(),
  {
    language: 'markdown',
    height: '480px',
    readonly: false,
    fontSize: 13,
    wordWrap: 'off',
    options: () => ({}),
  },
)
const emit = defineEmits<{
  'update:modelValue': [value: string]
  save: []
  diagnostics: [items: Array<{ severity: number; message: string; line: number; column: number; code?: string }>]
}>()

const host = ref<HTMLDivElement | null>(null)
const compact = ref(false)
const editor = shallowRef<monaco.editor.IStandaloneCodeEditor | null>(null)
let resizeObserver: ResizeObserver | null = null
let compactQuery: MediaQueryList | null = null
let markerSubscription: monaco.IDisposable | null = null
let modelUri = ''

const heightStyle = computed(() => ({ height: props.height }))

function updateCompact() {
  compact.value = Boolean(compactQuery?.matches)
}

function createEditor() {
  if (!host.value || editor.value || compact.value) return
  const instance = monaco.editor.create(host.value, {
    value: props.modelValue,
    language: props.language,
    theme: 'cms-dark',
    automaticLayout: true,
    readOnly: props.readonly,
    fontSize: props.fontSize,
    fontFamily: "ui-monospace, Menlo, Consolas, 'Courier New', monospace",
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    smoothScrolling: true,
    cursorBlinking: 'smooth',
    renderWhitespace: 'selection',
    tabSize: 2,
    insertSpaces: true,
    wordWrap: props.wordWrap,
    lineNumbersMinChars: 3,
    padding: { top: 12, bottom: 16 },
    scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
    fixedOverflowWidgets: true,
    bracketPairColorization: { enabled: true },
    guides: { bracketPairs: false, indentation: true },
    ...(props.options || {}),
  })
  editor.value = instance
  instance.onDidChangeModelContent(() => {
    const value = instance.getValue()
    if (value !== props.modelValue) emit('update:modelValue', value)
  })
  modelUri = instance.getModel()?.uri.toString() || ''
  if (modelUri) {
    markerSubscription = monaco.editor.onDidChangeMarkers((uris) => {
      if (!uris.some((uri) => uri.toString() === modelUri)) return
      const markers = monaco.editor.getModelMarkers({ resource: monaco.Uri.parse(modelUri) })
      emit(
        'diagnostics',
        markers.map((marker) => ({
          severity: marker.severity,
          message: marker.message,
          line: marker.startLineNumber,
          column: marker.startColumn,
          code: marker.code ? String((marker.code as any).value ?? marker.code) : undefined,
        })),
      )
    })
  }
  instance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => emit('save'))
  resizeObserver = new ResizeObserver(() => instance.layout())
  resizeObserver.observe(host.value)
}

function destroyEditor() {
  resizeObserver?.disconnect()
  resizeObserver = null
  markerSubscription?.dispose()
  markerSubscription = null
  const instance = editor.value
  if (instance) {
    const model = instance.getModel()
    // 先销毁编辑器，再释放它持有的 TextModel。
    instance.dispose()
    if (model && !model.isDisposed()) model.dispose()
  }
  editor.value = null
}

onMounted(() => {
  compactQuery = window.matchMedia('(max-width: 720px)')
  updateCompact()
  compactQuery.addEventListener('change', onBreakpoint)
  if (!compact.value) createEditor()
})

function onBreakpoint() {
  updateCompact()
  if (compact.value) destroyEditor()
  else window.setTimeout(createEditor, 0)
}

onBeforeUnmount(() => {
  compactQuery?.removeEventListener('change', onBreakpoint)
  destroyEditor()
})

watch(
  () => props.modelValue,
  (value) => {
    const instance = editor.value
    if (instance && instance.getValue() !== value) instance.setValue(value)
  },
)

watch(
  () => props.language,
  (language) => {
    const model = editor.value?.getModel()
    if (model) monaco.editor.setModelLanguage(model, language)
  },
)

watch(
  () => props.readonly,
  (readonly) => editor.value?.updateOptions({ readOnly: readonly }),
)

watch(
  () => props.wordWrap,
  (wordWrap) => editor.value?.updateOptions({ wordWrap }),
)

function focus() {
  editor.value?.focus()
}

function insertText(text: string) {
  const instance = editor.value
  if (!instance) {
    emit('update:modelValue', `${props.modelValue}${text}`)
    return
  }
  const selection = instance.getSelection() || new monaco.Range(1, 1, 1, 1)
  instance.executeEdits('cms-insert', [{ range: selection, text, forceMoveMarkers: true }])
  instance.focus()
}

function revealLine(line: number) {
  const instance = editor.value
  if (!instance) return
  instance.revealLineInCenter(line)
  instance.setPosition({ lineNumber: line, column: 1 })
  instance.focus()
}

function getValue() {
  return editor.value?.getValue() ?? props.modelValue
}

defineExpose({ focus, insertText, revealLine, getValue })
</script>

<template>
  <div class="monaco-shell">
    <textarea
      v-if="compact"
      class="monaco-fallback"
      :value="modelValue"
      :readonly="readonly"
      :style="heightStyle"
      spellcheck="false"
      @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"
    />
    <div v-show="!compact" ref="host" class="monaco-host" :style="heightStyle" />
  </div>
</template>

<style scoped>
.monaco-shell {
  width: 100%;
  border-radius: 8px;
  overflow: hidden;
  background: #1e1e1e;
}

.monaco-host {
  width: 100%;
}

.monaco-fallback {
  display: block;
  width: 100%;
  border: 0;
  outline: none;
  resize: vertical;
  background: #1e1e1e;
  color: #d4d4d4;
  padding: 12px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
  font-size: 12.5px;
  line-height: 1.6;
}
</style>
