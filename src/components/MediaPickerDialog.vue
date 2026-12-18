<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Loading, Picture, Search } from '@element-plus/icons-vue'
import { api, formatBytes } from '@/api/client'
import { useUiStore } from '@/store/modules/cmsUi'

const props = withDefaults(defineProps<{ open: boolean; title?: string }>(), { title: '从图片库选择' })
const emit = defineEmits<{ close: []; select: [media: any] }>()
const ui = useUiStore()

const visible = computed({
  get: () => props.open,
  set: (value: boolean) => {
    if (!value) emit('close')
  },
})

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
  <el-dialog
    v-model="visible"
    :title="title"
    width="min(900px, 94vw)"
    append-to-body
    destroy-on-close
    align-center
    class="cms-dialog"
  >
    <div class="picker-toolbar">
      <el-input
        v-model="q"
        class="picker-search"
        placeholder="搜索文件名或 alt"
        clearable
        :prefix-icon="Search"
        @keyup.enter="load(true)"
        @clear="load(true)"
      />
      <el-button :icon="Search" @click="load(true)">搜索</el-button>
      <span class="picker-total cms-muted cms-small">共 {{ total }} 张</span>
    </div>

    <el-alert v-if="error" type="error" :closable="false" show-icon :title="error" class="picker-alert" />
    <div v-if="loading && !items.length" class="picker-loading">
      <el-icon class="is-loading" :size="22"><Loading /></el-icon>
      <span>加载图片库…</span>
    </div>
    <el-empty v-else-if="!items.length" description="图片库为空" :image-size="72">
      <div class="cms-muted cms-small">请先到「图片库」上传图片。</div>
    </el-empty>
    <div v-else class="picker-grid">
      <el-card
        v-for="item in items"
        :key="item.id"
        shadow="hover"
        class="picker-card"
        role="button"
        tabindex="0"
        @click="choose(item)"
        @keydown.enter.prevent="choose(item)"
        @keydown.space.prevent="choose(item)"
      >
        <div class="picker-thumb">
          <el-image :src="item.publicUrl" :alt="item.alt || item.originalName" fit="cover" lazy>
            <template #error>
              <el-icon :size="24"><Picture /></el-icon>
            </template>
          </el-image>
        </div>
        <div class="picker-name" :title="item.originalName">{{ item.originalName }}</div>
        <div class="picker-meta">
          <span>{{ item.width || '—' }}×{{ item.height || '—' }}</span>
          <span>{{ formatBytes(item.bytes) }}</span>
        </div>
      </el-card>
    </div>

    <div v-if="items.length < total" class="picker-more">
      <el-button :disabled="loading" :loading="loading" @click="nextPage">
        {{ loading ? '加载中…' : '加载更多' }}
      </el-button>
    </div>
    <template #footer>
      <el-button @click="emit('close')">关闭</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.picker-toolbar {
  display: flex;
  gap: 10px;
  align-items: center;
  margin-bottom: 14px;
  flex-wrap: wrap;
}

.picker-search {
  width: 240px;
  max-width: 100%;
}

.picker-total {
  margin-left: auto;
}

.picker-alert {
  margin-bottom: 12px;
}

.picker-loading {
  min-height: 180px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--el-text-color-secondary);
  font-size: 13px;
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
  cursor: pointer;
  transition: border-color 0.15s;
}

.picker-card :deep(.el-card__body) {
  padding: 0;
}

.picker-card:hover,
.picker-card:focus-visible {
  border-color: var(--el-color-primary);
  outline: none;
}

.picker-thumb {
  height: 106px;
  background: var(--el-fill-color-light);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.picker-thumb :deep(.el-image) {
  width: 100%;
  height: 100%;
  display: block;
}

.picker-thumb :deep(img) {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.picker-name {
  font-size: 12px;
  padding: 8px 10px 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.picker-meta {
  padding: 4px 10px 10px;
  font-size: 11px;
  color: var(--el-text-color-secondary);
  display: flex;
  gap: 6px;
}

.picker-more {
  margin-top: 14px;
  text-align: center;
}
</style>
