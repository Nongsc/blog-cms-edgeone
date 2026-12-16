<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { monaco } from '@/monaco/setup'

const props = withDefaults(
  defineProps<{
    original: string
    modified: string
    language?: string
    height?: string
    renderSideBySide?: boolean
    readonly?: boolean
  }>(),
  {
    language: 'markdown',
    height: '420px',
    renderSideBySide: true,
    readonly: true,
  },
)

const host = ref<HTMLDivElement | null>(null)
const diffEditor = shallowRef<monaco.editor.IStandaloneDiffEditor | null>(null)
let resizeObserver: ResizeObserver | null = null

function create() {
  if (!host.value || diffEditor.value) return
  const originalModel = monaco.editor.createModel(props.original, props.language)
  const modifiedModel = monaco.editor.createModel(props.modified, props.language)
  const instance = monaco.editor.createDiffEditor(host.value, {
    theme: 'cms-dark',
    automaticLayout: true,
    readOnly: props.readonly,
    originalEditable: false,
    renderSideBySide: props.renderSideBySide,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    fontSize: 12.5,
    fontFamily: "ui-monospace, Menlo, Consolas, 'Courier New', monospace",
    renderOverviewRuler: false,
    diffWordWrap: 'off',
    padding: { top: 10, bottom: 12 },
    scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
  })
  instance.setModel({ original: originalModel, modified: modifiedModel })
  diffEditor.value = instance
  resizeObserver = new ResizeObserver(() => instance.layout())
  resizeObserver.observe(host.value)
}

onMounted(create)

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  const editor = diffEditor.value
  if (editor) {
    const model = editor.getModel()
    // 必须先销毁 DiffEditorWidget，再释放它持有的两个 TextModel。
    editor.dispose()
    model?.original.dispose()
    model?.modified.dispose()
  }
})

watch(
  () => [props.original, props.modified],
  ([original, modified]) => {
    const editor = diffEditor.value
    if (!editor) return
    const model = editor.getModel()
    if (!model) return
    if (model.original.getValue() !== original) model.original.setValue(original)
    if (model.modified.getValue() !== modified) model.modified.setValue(modified)
  },
)

watch(
  () => props.renderSideBySide,
  (sideBySide) => diffEditor.value?.updateOptions({ renderSideBySide: sideBySide }),
)
</script>

<template>
  <div ref="host" class="monaco-diff-host" :style="{ height }" />
</template>

<style scoped>
.monaco-diff-host {
  width: 100%;
  overflow: hidden;
  border-radius: var(--r-md);
  background: #1e1e1e;
}
</style>
