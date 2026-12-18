<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Plus,
  Search,
  Refresh,
  RefreshLeft,
  FolderOpened,
  EditPen,
  Delete,
} from '@element-plus/icons-vue'
import { api } from '@/api/client'
import { useUiStore } from '@/store/modules/cmsUi'
import { useWorkspaceStore } from '@/store/modules/cmsWorkspace'
import { PureTableBar } from '@/components/RePureTableBar'

const route = useRoute()
const router = useRouter()
const ui = useUiStore()
const ws = useWorkspaceStore()

const posts = ref<any[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = 20
const source = ref('projection')
const sourceNote = ref('')
const loading = ref(false)
const error = ref('')
const selected = reactive<Record<string, boolean>>({})
const tableRef = ref<any>(null)
const createOpen = ref(false)
const creating = ref(false)
const createError = ref('')
const slugTouched = ref(false)

const filters = reactive<{
  q: string
  collection: string
  status: string
  tag: string
  from: string | null
  to: string | null
  sort: string
}>({
  q: '',
  collection: '',
  status: '',
  tag: '',
  from: '',
  to: '',
  sort: 'pub_date_desc',
})

const createForm = reactive({
  title: '',
  slug: '',
  date: defaultDate(),
})

const columns: TableColumnList = [
  { type: 'selection', width: 48 },
  { label: '标题', prop: 'title', slot: 'title', minWidth: 260 },
  { label: '状态', prop: 'status', slot: 'status', width: 104 },
  { label: '分类 / 标签', prop: 'categories', slot: 'taxonomy', minWidth: 180 },
  { label: '日期', prop: 'date', width: 152, showOverflowTooltip: true },
  { label: '字数', prop: 'wordCount', width: 80, align: 'right' },
  { label: '草稿集', prop: 'pending', slot: 'draft', width: 108 },
  { label: '操作', slot: 'operation', width: 160, fixed: 'right' },
]

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)))
const selectedCount = computed(() => Object.values(selected).filter(Boolean).length)

function defaultDate() {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
}

function slugify(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
}

function fallbackSlug() {
  return `post-${defaultDate().replace(/[^0-9]/g, '').slice(0, 12)}`
}

watch(
  () => createForm.title,
  (title) => {
    if (slugTouched.value) return
    const slug = slugify(title)
    createForm.slug = slug || fallbackSlug()
  },
)

function clearSelection() {
  tableRef.value?.getTableRef?.()?.clearSelection?.()
  for (const key of Object.keys(selected)) delete selected[key]
}

function onSelectionChange(rows: any[]) {
  for (const key of Object.keys(selected)) delete selected[key]
  for (const row of rows) selected[row.path] = true
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const data = await api<any>('/posts', {
      query: {
        q: filters.q,
        collection: filters.collection,
        status: filters.status,
        tag: filters.tag,
        from: filters.from,
        to: filters.to,
        sort: filters.sort,
        page: page.value,
        pageSize,
      },
    })
    posts.value = data.items
    total.value = data.total
    source.value = data.source
    sourceNote.value = data.note || ''
    clearSelection()
  } catch (err) {
    error.value = ui.errorMessage(err, '文章加载失败')
  } finally {
    loading.value = false
  }
}

async function refresh() {
  await Promise.all([load(), ws.refresh()])
}

function applyFilters() {
  page.value = 1
  load()
}

function resetFilters() {
  filters.q = ''
  filters.collection = ''
  filters.status = ''
  filters.tag = ''
  filters.from = ''
  filters.to = ''
  filters.sort = 'pub_date_desc'
  applyFilters()
}

function goPage(next: number) {
  if (next < 1 || next > totalPages.value || next === page.value) return
  page.value = next
  load()
}

function openCreate() {
  createForm.title = ''
  createForm.slug = ''
  createForm.date = defaultDate()
  slugTouched.value = false
  createError.value = ''
  createOpen.value = true
}

async function createPost() {
  if (creating.value) return
  createError.value = ''
  const title = createForm.title.trim()
  if (!title) {
    createError.value = '请输入文章标题'
    return
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(createForm.slug)) {
    createError.value = 'slug 仅允许小写字母、数字和连字符'
    return
  }
  creating.value = true
  try {
    const result = await api<any>('/posts', {
      method: 'POST',
      body: {
        frontmatter: {
          title,
          slug: createForm.slug,
          date: createForm.date,
          status: 'draft',
          tags: [],
          categories: [],
          draft: true,
        },
      },
    })
    createOpen.value = false
    ui.toast('已加入草稿集，正在打开编辑器')
    await ws.refresh()
    await router.push({ path: '/posts/edit', query: { path: result.path } })
  } catch (err) {
    createError.value = ui.errorMessage(err, '创建文章失败')
  } finally {
    creating.value = false
  }
}

async function editPost(item: any) {
  await router.push({ path: '/posts/edit', query: { path: item.path } })
}

async function deletePost(item: any) {
  const message = item.pending && item.changeType === 'create'
    ? `「${item.title}」尚未提交到仓库，删除后这份草稿会从草稿集中移除。`
    : `删除「${item.title}」会先在草稿集中生成一条删除改动，确认提交前不会影响仓库。`
  const ok = await ui.confirm({
    title: '删除文章',
    message,
    confirmText: '加入删除改动',
    danger: true,
  })
  if (!ok) return
  try {
    const result = await api<any>('/posts/item', { method: 'DELETE', query: { path: item.path } })
    ui.toast(result.staged ? '已加入删除改动，尚未提交' : '草稿已移除')
    await refresh()
  } catch (err) {
    ui.notifyError(err, '删除失败')
  }
}

async function bulkDelete() {
  const targets = posts.value.filter((item) => selected[item.path])
  if (!targets.length) return
  const ok = await ui.confirm({
    title: '批量删除',
    message: `将把选中的 ${targets.length} 篇文章加入草稿集的删除改动，确认前不会修改仓库。`,
    confirmText: '加入删除改动',
    danger: true,
  })
  if (!ok) return
  let done = 0
  for (const item of targets) {
    try {
      await api('/posts/item', { method: 'DELETE', query: { path: item.path } })
      done++
    } catch {
      // 继续处理其余条目。
    }
  }
  ui.toast(`已加入 ${done} 条删除改动`)
  clearSelection()
  await refresh()
}

function statusTagType(status: string): 'success' | 'warning' | 'primary' | 'info' {
  return status === 'published' ? 'success' : status === 'draft' ? 'warning' : status === 'pending' ? 'primary' : 'info'
}

function statusLabel(status: string) {
  return status || 'draft'
}

function changeLabel(changeType: string) {
  return changeType === 'create' ? '新建' : changeType === 'delete' ? '待删除' : '已修改'
}

onMounted(async () => {
  await load()
  ws.refresh()
  if (String(route.query.new || '') === '1') {
    openCreate()
    await router.replace({ path: '/posts' })
  }
})
</script>

<template>
  <div class="cms-page">
    <div class="cms-page-head">
      <div class="cms-page-head__main">
        <h2 class="cms-page-title">文章管理</h2>
        <p class="cms-page-desc">
          列表读取投影库（快），编辑单篇读取仓库原文（准）。保存先进入草稿集，不直接推送 GitHub。
        </p>
        <div class="cms-muted cms-small cms-mt-sm">A-01 ~ A-09 · G4 · 草稿集 {{ ws.pendingCount }} 项</div>
      </div>
      <div class="cms-page-actions">
        <el-button :icon="Refresh" :loading="loading" @click="refresh">刷新</el-button>
        <el-button :icon="FolderOpened" @click="router.push('/changeset')">
          草稿集{{ ws.pendingCount ? `（${ws.pendingCount}）` : '' }}
        </el-button>
        <el-button type="primary" :icon="Plus" @click="openCreate">新建文章</el-button>
      </div>
    </div>

    <el-alert
      v-if="sourceNote"
      type="info"
      :closable="false"
      show-icon
      title="正在从仓库回退读取"
      :description="sourceNote"
    />

    <el-alert v-if="error" type="error" :closable="false" show-icon :title="error">
      <el-button size="small" @click="load">重试</el-button>
    </el-alert>

    <el-card shadow="never">
      <div class="filter-row">
        <el-form :inline="true" class="cms-toolbar filter-form" @submit.prevent>
          <el-form-item>
            <el-input
              v-model="filters.q"
              placeholder="搜索标题 / 正文 / slug"
              clearable
              :prefix-icon="Search"
              style="width: 230px"
              @keyup.enter="applyFilters"
              @clear="applyFilters"
            />
          </el-form-item>
          <el-form-item>
            <el-select
              v-model="filters.collection"
              placeholder="全部集合"
              aria-label="集合"
              style="width: 140px"
              @change="applyFilters"
            >
              <el-option label="全部集合" value="" />
              <el-option label="posts" value="posts" />
              <el-option label="pages" value="pages" />
            </el-select>
          </el-form-item>
          <el-form-item>
            <el-select
              v-model="filters.status"
              placeholder="全部状态"
              aria-label="状态"
              style="width: 140px"
              @change="applyFilters"
            >
              <el-option label="全部状态" value="" />
              <el-option label="published" value="published" />
              <el-option label="draft" value="draft" />
              <el-option label="pending" value="pending" />
              <el-option label="archived" value="archived" />
            </el-select>
          </el-form-item>
          <el-form-item>
            <el-input
              v-model="filters.tag"
              placeholder="标签 / 分类"
              clearable
              style="width: 150px"
              @keyup.enter="applyFilters"
              @clear="applyFilters"
            />
          </el-form-item>
          <el-form-item label="从">
            <el-date-picker
              v-model="filters.from"
              type="date"
              value-format="YYYY-MM-DD"
              placeholder="开始日期"
              style="width: 140px"
              @change="applyFilters"
            />
          </el-form-item>
          <el-form-item label="到">
            <el-date-picker
              v-model="filters.to"
              type="date"
              value-format="YYYY-MM-DD"
              placeholder="结束日期"
              style="width: 140px"
              @change="applyFilters"
            />
          </el-form-item>
          <el-form-item>
            <el-select
              v-model="filters.sort"
              aria-label="排序"
              style="width: 140px"
              @change="applyFilters"
            >
              <el-option label="最新发布" value="pub_date_desc" />
              <el-option label="最早发布" value="pub_date_asc" />
              <el-option label="标题 A → Z" value="title_asc" />
              <el-option label="标题 Z → A" value="title_desc" />
            </el-select>
          </el-form-item>
          <el-form-item>
            <el-button :icon="RefreshLeft" @click="resetFilters">重置</el-button>
          </el-form-item>
        </el-form>
        <span class="cms-muted cms-small cms-nowrap filter-count">共 {{ total }} 篇</span>
      </div>

      <div v-if="selectedCount" class="bulk-bar">
        <span class="cms-small">已选择 {{ selectedCount }} 篇</span>
        <el-button size="small" type="danger" plain :icon="Delete" @click="bulkDelete">
          加入删除改动
        </el-button>
        <el-button size="small" @click="clearSelection">取消选择</el-button>
      </div>

      <PureTableBar title="文章列表" :columns="columns" @refresh="load">
        <template #buttons>
          <el-button type="primary" :icon="Plus" @click="openCreate">新建文章</el-button>
        </template>
        <template #default="{ size, dynamicColumns }">
          <pure-table
            ref="tableRef"
            row-key="path"
            :loading="loading"
            :size="size"
            :data="posts"
            :columns="dynamicColumns"
            @selection-change="onSelectionChange"
          >
            <template #title="{ row }">
              <div class="title-cell">
                <span class="post-title">{{ row.title }}</span>
                <el-tag size="small" type="info" effect="plain">{{ row.collection }}</el-tag>
              </div>
              <div class="cms-mono cms-muted">{{ row.path }}</div>
            </template>

            <template #status="{ row }">
              <el-tag :type="statusTagType(row.status)" size="small" effect="light">
                {{ statusLabel(row.status) }}
              </el-tag>
            </template>

            <template #taxonomy="{ row }">
              <div v-if="row.categories?.length" class="cms-small">{{ row.categories.join(' / ') }}</div>
              <div v-if="row.tags?.length" class="cms-small cms-muted">{{ row.tags.join(' · ') }}</div>
              <span v-if="!row.categories?.length && !row.tags?.length" class="cms-muted">—</span>
            </template>

            <template #draft="{ row }">
              <el-tag v-if="row.pending" type="warning" size="small" effect="light">
                {{ changeLabel(row.changeType) }}
              </el-tag>
              <el-tag v-else type="info" size="small" effect="plain">无改动</el-tag>
            </template>

            <template #operation="{ row }">
              <el-button link type="primary" size="small" :icon="EditPen" @click="editPost(row)">
                编辑
              </el-button>
              <el-button link type="danger" size="small" :icon="Delete" title="删除" @click="deletePost(row)">
                删除
              </el-button>
            </template>

            <template #empty>
              <el-empty description="没有符合条件的文章" :image-size="72">
                <div class="cms-muted cms-small">调整筛选条件，或新建一篇草稿。</div>
                <div class="cms-mt">
                  <el-button type="primary" size="small" :icon="Plus" @click="openCreate">
                    新建文章
                  </el-button>
                </div>
              </el-empty>
            </template>
          </pure-table>
        </template>
      </PureTableBar>

      <div v-if="totalPages > 1" class="cms-row cms-mt pagination-row">
        <span class="cms-muted cms-small">每页 {{ pageSize }} 篇 · 共 {{ total }} 篇</span>
        <span class="cms-grow" />
        <el-pagination
          background
          layout="prev, pager, next"
          :total="total"
          :page-size="pageSize"
          :current-page="page"
          @current-change="goPage"
        />
      </div>
    </el-card>

    <el-dialog
      v-model="createOpen"
      title="新建文章"
      width="560px"
      append-to-body
      destroy-on-close
      align-center
      class="cms-dialog"
    >
      <el-form :model="createForm" label-position="top" @submit.prevent>
        <el-form-item label="标题" required>
          <el-input
            id="new-title"
            v-model="createForm.title"
            placeholder="文章标题"
            @keyup.enter="createPost"
          />
        </el-form-item>
        <el-form-item label="slug" required>
          <el-input
            id="new-slug"
            v-model="createForm.slug"
            class="cms-mono"
            placeholder="kebab-case"
            @input="slugTouched = true"
          />
          <div class="cms-muted cms-small cms-mt-sm">
            文件路径：pages/posts/{{ createForm.slug || '...' }}.md。保存为草稿，提交前不会推送 GitHub。
          </div>
        </el-form-item>
        <el-form-item label="发布日期">
          <el-input
            id="new-date"
            v-model="createForm.date"
            class="cms-mono"
            placeholder="YYYY-MM-DD HH:mm"
          />
        </el-form-item>
      </el-form>

      <el-alert v-if="createError" type="error" :closable="false" show-icon :title="createError" />

      <el-alert
        class="cms-mt"
        type="info"
        :closable="false"
        show-icon
        title="创建后会立即进入编辑器。正文使用 Monaco，frontmatter 使用表单；保存后改动只进入草稿集。"
      />

      <template #footer>
        <el-button :disabled="creating" @click="createOpen = false">取消</el-button>
        <el-button type="primary" :loading="creating" @click="createPost">创建并编辑</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.filter-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.filter-form {
  flex: 1 1 auto;
  margin-bottom: 0;
}

.filter-count {
  line-height: 32px;
}

.bulk-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 8px 12px;
  margin-bottom: 12px;
  border-radius: 6px;
  background: var(--el-color-primary-light-9);
  color: var(--el-color-primary);
}

.title-cell {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  line-height: 1.45;
  min-width: 0;
}

.post-title {
  font-weight: 600;
  color: var(--el-text-color-primary);
  word-break: break-word;
}

.pagination-row {
  align-items: center;
}
</style>
