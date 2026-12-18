<script setup lang="ts">
import { computed } from 'vue'
import { marked } from 'marked'
import DOMPurify from 'dompurify'

const props = withDefaults(defineProps<{ markdown: string }>(), { markdown: '' })

const html = computed(() => {
  try {
    const rendered = marked.parse(props.markdown || '', { gfm: true, breaks: false }) as string
    return DOMPurify.sanitize(rendered, { USE_PROFILES: { html: true } })
  } catch {
    return '<p>预览解析失败</p>'
  }
})
</script>

<template>
  <div class="markdown-body" v-html="html" />
</template>

<style scoped>
.markdown-body {
  color: var(--el-text-color-primary);
  font-size: 14px;
  line-height: 1.8;
  word-wrap: break-word;
}

.markdown-body :deep(h1),
.markdown-body :deep(h2),
.markdown-body :deep(h3),
.markdown-body :deep(h4) {
  margin: 1.3em 0 0.55em;
  line-height: 1.35;
  font-weight: 600;
}

.markdown-body :deep(h1) {
  font-size: 1.7em;
}

.markdown-body :deep(h2) {
  font-size: 1.36em;
  padding-bottom: 0.25em;
  border-bottom: 1px solid var(--el-border-color-lighter);
}

.markdown-body :deep(h3) {
  font-size: 1.15em;
}

.markdown-body :deep(p) {
  margin: 0.75em 0;
}

.markdown-body :deep(a) {
  color: var(--el-color-primary);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.markdown-body :deep(img) {
  max-width: 100%;
  border-radius: 8px;
  margin: 0.8em 0;
}

.markdown-body :deep(blockquote) {
  border-left: 3px solid var(--el-color-primary);
  background: var(--el-color-primary-light-9);
  margin: 1em 0;
  padding: 8px 14px;
  color: var(--el-text-color-regular);
  border-radius: 0 6px 6px 0;
}

.markdown-body :deep(code) {
  background: var(--el-fill-color-light);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 4px;
  padding: 0.1em 0.35em;
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 0.9em;
}

.markdown-body :deep(pre) {
  background: #1e1e1e;
  color: #d4d4d4;
  padding: 14px 16px;
  border-radius: 8px;
  overflow: auto;
  margin: 1em 0;
}

.markdown-body :deep(pre code) {
  background: transparent;
  border: 0;
  padding: 0;
  color: inherit;
}

.markdown-body :deep(table) {
  width: 100%;
  border-collapse: collapse;
  margin: 1em 0;
  font-size: 13px;
}

.markdown-body :deep(th),
.markdown-body :deep(td) {
  border: 1px solid var(--el-border-color);
  padding: 7px 10px;
}

.markdown-body :deep(th) {
  background: var(--el-fill-color-light);
}

.markdown-body :deep(ul),
.markdown-body :deep(ol) {
  padding-left: 1.5em;
  margin: 0.7em 0;
}

.markdown-body :deep(ul) {
  list-style: disc;
}

.markdown-body :deep(ol) {
  list-style: decimal;
}

.markdown-body :deep(li) {
  margin: 0.25em 0;
}

.markdown-body :deep(hr) {
  border: 0;
  border-top: 1px solid var(--el-border-color);
  margin: 1.5em 0;
}
</style>
