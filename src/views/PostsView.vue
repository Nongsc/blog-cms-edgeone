<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Plus,
  Search,
  RefreshCw,
  FileText,
  Pencil,
  Trash2,
  FolderOpen,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  LoaderCircle,
  Files,
} from 'lucide-vue-next'
import { api, formatDate } from '@/api/client'
import { useUiStore } from '@/stores/ui'
import { useWorkspaceStore } from '@/stores/workspace'
import BaseModal from '@/components/BaseModal.vue'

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
const createOpen = ref(false)
const creating = ref(false)
const createError = ref('')
const slugTouched = ref(false)

const filters = reactive({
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

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)))
const pageNumbers = computed(() => {
  const current = page.value
  const last = totalPages.value
  const numbers: number[] = []
  const start = Math.max(1, current - 2)
  const end = Math.min(last, start + 4)
  for (let i = Math.max(1, end - 4); i <= end; i++) numbers.push(i)
  return numbers
})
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
  for (const key of Object.keys(selected)) delete selected[key]
  await refresh()
}

function statusClass(status: string) {
  return status === 'published' ? 'g' : status === 'draft' ? 'o' : status === 'pending' ? 'b' : 'n'
}

function statusLabel(status: string) {
  return status || 'draft'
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
  <div>
    <div class="page-head">
      <div>
        <h1>文章管理</h1>
        <p>列表读取投影库（快），编辑单篇读取仓库原文（准）。保存先进入草稿集，不直接推送 GitHub。</p>
        <div class="page-spec">A-01 ~ A-09 · G4 · 草稿集 {{ ws.pendingCount }} 项</div>
      </div>
      <div class="page-actions">
        <button class="btn gho" type="button" :disabled="loading" @click="refresh">
          <RefreshCw :size="15" :class="{ spinning: loading }" /> 刷新
        </button>
        <RouterLink to="/changeset" class="btn gho"><FolderOpen :size="15" /> 草稿集{{ ws.pendingCount ? `（${ws.pendingCount}）` : '' }}</RouterLink>
        <button class="btn pri" type="button" @click="openCreate"><Plus :size="15" /> 新建文章</button>
      </div>
    </div>

    <div v-if="sourceNote" class="alert b">
      <Files :size="18" class="ico" />
      <div><b>正在从仓库回退读取</b> {{ sourceNote }}</div>
    </div>
    <div v-if="error" class="alert r">
      <span class="spacer">{{ error }}</span>
      <button class="btn sm gho" type="button" @click="load">重试</button>
    </div>

    <div class="card">
      <div class="filter-row">
        <div class="search-box">
          <Search :size="15" />
          <input v-model="filters.q" class="inp sm" placeholder="搜索标题 / 正文 / slug" @keyup.enter="applyFilters" />
        </div>
        <select v-model="filters.collection" class="inp sm" @change="applyFilters">
          <option value="">全部集合</option>
          <option value="posts">posts</option>
          <option value="pages">pages</option>
        </select>
        <select v-model="filters.status" class="inp sm" @change="applyFilters">
          <option value="">全部状态</option>
          <option value="published">published</option>
          <option value="draft">draft</option>
          <option value="pending">pending</option>
          <option value="archived">archived</option>
        </select>
        <input v-model="filters.tag" class="inp sm" style="width: 130px" placeholder="标签 / 分类" @keyup.enter="applyFilters" />
        <label class="date-box">
          <span>从</span>
          <input v-model="filters.from" class="inp sm" type="date" @change="applyFilters" />
        </label>
        <label class="date-box">
          <span>到</span>
          <input v-model="filters.to" class="inp sm" type="date" @change="applyFilters" />
        </label>
        <select v-model="filters.sort" class="inp sm" style="width: 128px" aria-label="排序" @change="applyFilters">
          <option value="pub_date_desc">最新发布</option>
          <option value="pub_date_asc">最早发布</option>
          <option value="title_asc">标题 A → Z</option>
          <option value="title_desc">标题 Z → A</option>
        </select>
        <button class="btn gho sm" type="button" @click="resetFilters"><RotateCcw :size="14" /> 重置</button>
        <span class="spacer" />
        <span class="filter-count">共 {{ total }} 篇</span>
      </div>

      <div v-if="selectedCount" class="bulk-bar">
        <span>已选择 {{ selectedCount }} 篇</span>
        <button class="btn xs dan" type="button" @click="bulkDelete"><Trash2 :size="13" /> 加入删除改动</button>
        <button class="btn xs gho" type="button" @click="Object.keys(selected).forEach((key) => (selected[key] = false))">取消选择</button>
      </div>

      <div v-if="loading && !posts.length" class="loading-block">
        <LoaderCircle :size="18" class="spin" /> 加载文章…
      </div>
      <div v-else-if="!posts.length" class="empty">
        <FileText :size="36" class="ico" />
        <b>没有符合条件的文章</b>
        <span>调整筛选条件，或新建一篇草稿。</span>
        <div style="margin-top: 14px"><button class="btn pri sm" type="button" @click="openCreate"><Plus :size="14" /> 新建文章</button></div>
      </div>
      <div v-else class="table-wrap">
        <table>
          <thead>
            <tr>
              <th style="width: 30px">
                <input
                  type="checkbox"
                  aria-label="全选"
                  :checked="posts.length > 0 && posts.every((item) => selected[item.path])"
                  @change="posts.forEach((item) => (selected[item.path] = ($event.target as HTMLInputElement).checked))"
                />
              </th>
              <th>标题</th>
              <th style="width: 96px">状态</th>
              <th style="width: 180px">分类 / 标签</th>
              <th style="width: 108px">日期</th>
              <th style="width: 76px">字数</th>
              <th style="width: 125px">草稿集</th>
              <th style="width: 138px">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in posts" :key="item.path">
              <td>
                <input v-model="selected[item.path]" type="checkbox" :aria-label="`选择 ${item.title}`" />
              </td>
              <td>
                <div class="title-cell">
                  <b>{{ item.title }}</b>
                  <span class="tag n" style="margin-left: 6px">{{ item.collection }}</span>
                  <div class="mono cell-sub">{{ item.path }}</div>
                </div>
              </td>
              <td>
                <span class="tag" :class="statusClass(item.status)"><span class="pd" />{{ statusLabel(item.status) }}</span>
              </td>
              <td>
                <div v-if="item.categories?.length" class="small">{{ item.categories.join(' / ') }}</div>
                <div class="cell-sub" v-if="item.tags?.length">{{ item.tags.join(' · ') }}</div>
                <span v-if="!item.categories?.length && !item.tags?.length" class="muted">—</span>
              </td>
              <td>
                <div class="small">{{ item.date }}</div>
              </td>
              <td class="small muted">{{ item.wordCount }}</td>
              <td>
                <span v-if="item.pending" class="tag o"><span class="pd" />{{ item.changeType === 'create' ? '新建' : item.changeType === 'delete' ? '待删除' : '已修改' }}</span>
                <span v-else class="tag n">无改动</span>
              </td>
              <td>
                <div class="table-actions">
                  <button class="btn xs gho" type="button" @click="editPost(item)"><Pencil :size="13" /> 编辑</button>
                  <button class="btn xs gho" type="button" style="color: var(--error)" title="删除" @click="deletePost(item)">
                    <Trash2 :size="13" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="totalPages > 1" class="pagination">
        <span>每页 {{ pageSize }} 篇 · 共 {{ total }} 篇</span>
        <button type="button" :disabled="page <= 1" @click="goPage(page - 1)"><ChevronLeft :size="15" /></button>
        <button v-for="n in pageNumbers" :key="n" type="button" :class="{ on: n === page }" @click="goPage(n)">{{ n }}</button>
        <button type="button" :disabled="page >= totalPages" @click="goPage(page + 1)"><ChevronRight :size="15" /></button>
      </div>
    </div>

    <BaseModal :open="createOpen" title="新建文章" @close="createOpen = false">
      <template #icon><FileText :size="18" style="color: var(--theme)" /></template>
      <div class="field">
        <label for="new-title">标题 <span class="req">*</span></label>
        <input id="new-title" v-model="createForm.title" class="inp" placeholder="文章标题" autofocus @keyup.enter="createPost" />
      </div>
      <div class="field">
        <label for="new-slug">slug <span class="req">*</span></label>
        <input
          id="new-slug"
          v-model="createForm.slug"
          class="inp mono"
          placeholder="kebab-case"
          @input="slugTouched = true"
        />
        <div class="tip">文件路径：pages/posts/{{ createForm.slug || '...' }}.md。保存为草稿，提交前不会推送 GitHub。</div>
      </div>
      <div class="field">
        <label for="new-date">发布日期</label>
        <input id="new-date" v-model="createForm.date" class="inp mono" placeholder="YYYY-MM-DD HH:mm" />
      </div>
      <div v-if="createError" class="form-error">{{ createError }}</div>
      <div class="alert b" style="margin: 16px 0 0">
        <span>创建后会立即进入编辑器。正文使用 Monaco，frontmatter 使用表单；保存后改动只进入草稿集。</span>
      </div>
      <template #footer>
        <button class="btn gho" type="button" :disabled="creating" @click="createOpen = false">取消</button>
        <button class="btn pri" type="button" :disabled="creating" @click="createPost">
          <LoaderCircle v-if="creating" :size="15" class="spin" /> 创建并编辑
        </button>
      </template>
    </BaseModal>
  </div>
</template>

<style scoped>
.search-box {
  display: flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  padding: 0 8px;
  color: var(--text3);
  background: #fff;
  min-width: 250px;
}

.search-box .inp {
  border: 0;
  outline: none;
  height: 28px;
  padding: 0;
  width: 220px;
}

.date-box {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--text3);
}

.date-box .inp {
  width: 128px;
}

.bulk-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  margin-bottom: 10px;
  background: var(--theme-light);
  border-radius: var(--r-md);
  font-size: 12px;
  color: var(--theme);
}

.title-cell {
  line-height: 1.45;
  min-width: 220px;
}

.form-error {
  padding: 9px 12px;
  border-radius: 8px;
  background: var(--error-bg);
  color: #cb272d;
  font-size: 12px;
}

.spin {
  animation: spin 0.8s linear infinite;
}

.spinning {
  animation: spin 0.8s linear infinite;
}

@media (max-width: 800px) {
  .search-box {
    min-width: 100%;
    flex: 1;
  }

  .search-box .inp {
    width: 100%;
  }
}
</style>
