<script setup lang="ts">
import { ref, watch } from 'vue'
import { Image as ImageIcon, Search, UploadCloud } from 'lucide-vue-next'
import { api, formatBytes } from '@/api/client'
import BaseModal from './BaseModal.vue'
import { useUiStore } from '@/stores/ui'

const props = withDefaults(defineProps<{ open: boolean; title?: string }>(), { title: '从图片库选择' })
const emit = defineEmits<{ close: []; select: [media: any] }>()
const ui = useUiStore()

const items = ref<any[]>([])
const total = ref(0)
const page = ref(1)
const q = ref('')
const loading = ref(false)
const error = ref('')

async function load(reset = false) {
  if (reset) {
    page.value = 1
    items.value = []
  }
  loading.value = true
  error.value = ''
  try {
    const data = await api<any>('/media', {
      query: { q: q.value, page: page.value, pageSize: 24 },
    })
    total.value = data.total
    items.value = reset || page.value === 1 ? data.items : [...items.value, ...data.items]
  } catch (err) {
    error.value = ui.errorMessage(err, '图片库加载失败')
  } finally {
    loading.value = false
  }
}

watch(
  () => props.open,
  (open) => {
    if (open) load(true)
  },
)

function nextPage() {
  page.value += 1
  load(false)
}

function choose(item: any) {
  emit('select', item)
  emit('close')
}
</script>

<template>
  <BaseModal :open="open" :title="title" wide @close="emit('close')">
    <template #icon>
      <ImageIcon :size="18" style="color: var(--theme)" />
    </template>
    <div class="picker-toolbar">
      <div class="search-wrap">
        <Search :size="15" />
        <input
          v-model="q"
          class="inp sm"
          placeholder="搜索文件名或 alt"
          @keyup.enter="load(true)"
        />
      </div>
      <button class="btn gho sm" type="button" @click="load(true)">搜索</button>
      <span class="spacer" />
      <span class="muted small">共 {{ total }} 张</span>
    </div>

    <div v-if="error" class="alert r">{{ error }}</div>
    <div v-else-if="loading && !items.length" class="loading-block">
      <span class="spinner" /> 加载图片库…
    </div>
    <div v-else-if="!items.length" class="empty">
      <UploadCloud :size="32" class="ico" />
      <b>图片库为空</b>
      <span>请先到「图片库」上传图片。</span>
    </div>
    <div v-else class="picker-grid">
      <button
        v-for="item in items"
        :key="item.id"
        type="button"
        class="picker-card"
        @click="choose(item)"
      >
        <div class="picker-thumb">
          <img :src="item.publicUrl" :alt="item.alt || item.originalName" loading="lazy" />
        </div>
        <div class="picker-name">{{ item.originalName }}</div>
        <div class="picker-meta">
          <span>{{ item.width || '—' }}×{{ item.height || '—' }}</span>
          <span>{{ formatBytes(item.bytes) }}</span>
        </div>
      </button>
    </div>

    <div v-if="items.length < total" class="pagination">
      <button class="btn gho sm" type="button" :disabled="loading" @click="nextPage">
        {{ loading ? '加载中…' : '加载更多' }}
      </button>
    </div>
    <template #footer>
      <button class="btn gho" type="button" @click="emit('close')">关闭</button>
    </template>
  </BaseModal>
</template>

<style scoped>
.picker-toolbar {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 14px;
  flex-wrap: wrap;
}

.search-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  padding: 0 8px;
  color: var(--text3);
  background: #fff;
}

.search-wrap .inp {
  border: 0;
  outline: 0;
  height: 28px;
  width: 210px;
  padding: 0;
}

.picker-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

@media (max-width: 760px) {
  .picker-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.picker-card {
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: #fff;
  padding: 0;
  overflow: hidden;
  text-align: left;
  transition: 0.15s;
}

.picker-card:hover {
  border-color: var(--theme);
  box-shadow: 0 4px 14px rgba(65, 95, 255, 0.12);
}

.picker-thumb {
  height: 106px;
  background: #f2f3f5;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.picker-thumb img {
  max-width: 100%;
  max-height: 100%;
  object-fit: cover;
}

.picker-name {
  font-size: 11.5px;
  padding: 7px 8px 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.picker-meta {
  padding: 3px 8px 8px;
  font-size: 10.5px;
  color: var(--text3);
  display: flex;
  gap: 6px;
}
</style>
