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
