<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  PriceTag,
  Plus,
  WarningFilled,
  Folder,
  EditPen,
  Delete,
  ArrowRight,
  Brush,
  Share,
  InfoFilled,
} from '@element-plus/icons-vue'
import { api } from '@/api/client'
import { useUiStore } from '@/store/modules/cmsUi'
import { useWorkspaceStore } from '@/store/modules/cmsWorkspace'

const router = useRouter()
const ui = useUiStore()
const ws = useWorkspaceStore()

const data = ref<any>({ tags: [], categories: [], entries: [], unresolved: [], found: false, path: 'schema/taxonomy.yaml' })
const loading = ref(true)
const error = ref('')
const activeKind = ref<'tags' | 'categories'>('tags')
const addOpen = ref(false)
const addBusy = ref(false)
const addError = ref('')
const addForm = reactive({ kind: 'tags' as 'tags' | 'categories', name: '' })
const renameOpen = ref(false)
const renameBusy = ref(false)
const renameError = ref('')
const renameForm = reactive({ kind: 'tags' as 'tags' | 'categories', oldName: '', newName: '' })
const renameImpact = ref(0)
const cleanupBusy = ref(false)
const removeBusy = ref('')

const entryMap = computed<Map<string, any>>(() => new Map((data.value.entries || []).map((entry: any) => [entry.name, entry])))
const maxUsage = computed(() => {
  const counts = (data.value.entries || []).map((entry: any) => Number(entry[activeKind.value] || 0))
  return Math.max(1, ...counts)
})

const rows = computed<any[]>(() => {
  const kind = activeKind.value
  const vocabulary: string[] = data.value[kind] || []
  const names = new Set<string>(vocabulary)
  for (const entry of data.value.entries || []) {
    if (kind === 'tags' && Number(entry.tags || 0) > 0) names.add(entry.name)
    if (kind === 'categories' && Number(entry.categories || 0) > 0) names.add(entry.name)
  }
  const list = [...names].map((name) => {
    const entry: any = entryMap.value.get(name) || { tags: 0, categories: 0, inTags: false, inCategories: false }
    const count = Number(kind === 'tags' ? entry.tags : entry.categories) || 0
    const known = vocabulary.includes(name)
    const state = !known && count > 0 ? 'unresolved' : count === 0 ? 'zero' : 'normal'
    return {
      name,
      kind,
      count,
      known,
      state,
      inTags: entry.inTags,
      inCategories: entry.inCategories,
      percent: Math.max(2, Math.round((count / maxUsage.value) * 100)),
    }
  })
  const order: Record<string, number> = { unresolved: 0, normal: 1, zero: 2 }
  return list.sort((a, b) => order[a.state] - order[b.state] || b.count - a.count || a.name.localeCompare(b.name))
})

const unresolvedAll = computed(() => {
  if (!data.value.found) return []
  const list: any[] = []
  for (const entry of data.value.entries || []) {
    if (Number(entry.tags || 0) > 0 && !entry.inTags) list.push({ kind: 'tags', name: entry.name, count: entry.tags })
    if (Number(entry.categories || 0) > 0 && !entry.inCategories) list.push({ kind: 'categories', name: entry.name, count: entry.categories })
  }
  return list
})

const zeroUse = computed(() => [
  ...(data.value.tags || []).filter((name: string) => !(Number(entryMap.value.get(name)?.tags || 0) > 0)).map((name: string) => ({ kind: 'tags' as const, name })),
  ...(data.value.categories || []).filter((name: string) => !(Number(entryMap.value.get(name)?.categories || 0) > 0)).map((name: string) => ({ kind: 'categories' as const, name })),
])

const categoryTree = computed<any[]>(() => {
  const categoryRows = (data.value.entries || [])
    .filter((entry: any) => Number(entry.categories || 0) > 0 || entry.inCategories)
    .map((entry: any) => ({ name: entry.name, count: Number(entry.categories || 0) }))
  const map = new Map<string, any>()
  for (const row of categoryRows) {
    const parts = String(row.name).split('/').map((part) => part.trim()).filter(Boolean)
    let path = ''
    parts.forEach((part, index) => {
      path = index === 0 ? part : `${path}/${part}`
      if (!map.has(path)) map.set(path, { name: part, path, depth: index, own: 0, children: [] as any[] })
      if (index === parts.length - 1) map.get(path)!.own += row.count
    })
  }
  const roots: any[] = []
  for (const node of [...map.values()].sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'))) {
    const parentPath = node.path.split('/').slice(0, -1).join('/')
    if (parentPath && map.has(parentPath)) map.get(parentPath)!.children.push(node)
    else roots.push(node)
  }
  const total = (node: any): number => node.own + node.children.reduce((sum: number, child: any) => sum + total(child), 0)
  const flat: any[] = []
  const walk = (nodes: any[]) => {
    for (const node of nodes.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))) {
      flat.push({ ...node, total: total(node), children: undefined })
      walk(node.children)
    }
  }
  walk(roots)
  return flat
})

const totalVocabulary = computed(() => (data.value.tags?.length || 0) + (data.value.categories?.length || 0))

const kindOptions = computed(() => [
  { label: `标签 ${data.value.tags?.length || 0}`, value: 'tags' },
  { label: `分类 ${data.value.categories?.length || 0}`, value: 'categories' },
])

function onKindChange(value: string | number | boolean) {
  activeKind.value = value === 'categories' ? 'categories' : 'tags'
}

function taxonomyRowKey(row: any) {
  return `${row.kind}:${row.name}`
}

function rowClassName({ row }: { row: any }) {
  return row.state === 'unresolved' ? 'taxonomy-row--unresolved' : row.state === 'zero' ? 'taxonomy-row--zero' : ''
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    data.value = await api<any>('/taxonomy')
  } catch (err) {
    error.value = ui.errorMessage(err, '词表加载失败')
  } finally {
    loading.value = false
  }
}

async function refresh() {
  await Promise.all([load(), ws.refresh()])
}

function kindLabel(kind: string) {
  return kind === 'tags' ? '标签' : '分类'
}

function openAdd(kind: 'tags' | 'categories', name = '') {
  addForm.kind = kind
  addForm.name = name
  addError.value = ''
  addOpen.value = true
}

async function submitAdd() {
  if (addBusy.value) return
  const name = addForm.name.trim()
  if (!name) {
    addError.value = '请输入词条名称'
    return
  }
  addBusy.value = true
  addError.value = ''
  try {
    await api('/taxonomy/add', { method: 'POST', body: { kind: addForm.kind, name } })
    addOpen.value = false
    ui.toast(`已把「${name}」加入${kindLabel(addForm.kind)}词表，改动在草稿集中`)
    await refresh()
  } catch (err) {
    addError.value = ui.errorMessage(err, '添加失败')
  } finally {
    addBusy.value = false
  }
}

function openRename(row: any) {
  renameForm.kind = row.kind
  renameForm.oldName = row.name
  renameForm.newName = row.name
  renameImpact.value = row.count
  renameError.value = ''
  renameOpen.value = true
}

async function submitRename() {
  if (renameBusy.value) return
  const next = renameForm.newName.trim()
  if (!next) {
    renameError.value = '请输入新的名称'
    return
  }
  if (next === renameForm.oldName) {
    renameError.value = '新旧名称相同'
    return
  }
  const ok = await ui.confirm({
    title: '确认重命名 / 合并',
    message: `将在 drafts 中把${kindLabel(renameForm.kind)}「${renameForm.oldName}」改为「${next}」。\n\n这会更新词表，并改写 ${renameImpact.value} 篇使用旧名称的文章；${(data.value[renameForm.kind] || []).includes(next) ? '目标名称已存在，将执行合并。' : '新名称会同时加入词表。'}\n\n所有改动只进入草稿集，提交前不会影响仓库。`,
    confirmText: '生成草稿改动',
  })
  if (!ok) return
  renameBusy.value = true
  renameError.value = ''
  try {
    const result = await api<any>('/taxonomy/rename', {
      method: 'POST',
      body: { kind: renameForm.kind, oldName: renameForm.oldName, newName: next },
    })
    renameOpen.value = false
    ui.toast(`重命名完成：改写 ${result.renamed} 篇文章，新增 ${result.changedFiles} 个草稿文件`)
    await refresh()
  } catch (err) {
    renameError.value = ui.errorMessage(err, '重命名失败')
  } finally {
    renameBusy.value = false
  }
}

async function removeRow(row: any) {
  if (row.count > 0) {
    ui.toast('该词条仍被文章使用，不能直接删除', 'warn')
    return
  }
  const ok = await ui.confirm({
    title: '删除词条',
    message: `从${kindLabel(row.kind)}词表中删除零使用的「${row.name}」？改动只进入草稿集。`,
    confirmText: '删除词条',
    danger: true,
  })
  if (!ok) return
  removeBusy.value = `${row.kind}:${row.name}`
  try {
    await api('/taxonomy/remove', { method: 'POST', body: { kind: row.kind, name: row.name } })
    ui.toast('已从词表删除，改动在草稿集中')
    await refresh()
  } catch (err) {
    ui.notifyError(err, '删除失败')
  } finally {
    removeBusy.value = ''
  }
}

async function cleanup() {
  if (cleanupBusy.value) return
  if (!zeroUse.value.length) {
    ui.toast('没有零使用的词条', 'info')
    return
  }
  const ok = await ui.confirm({
    title: '清理零使用词条',
    message: `将删除 ${zeroUse.value.length} 个没有被任何文章使用的词条：${zeroUse.value.slice(0, 8).map((item) => item.name).join('、')}${zeroUse.value.length > 8 ? ' 等' : ''}。\n\n每一次删除都会写入草稿集，仓库在提交前不会变化。`,
    confirmText: '清理零使用',
  })
  if (!ok) return
  cleanupBusy.value = true
  let done = 0
  for (const item of zeroUse.value) {
    try {
      await api('/taxonomy/remove', { method: 'POST', body: { kind: item.kind, name: item.name } })
      done++
    } catch {
      // 继续处理其余词条。
    }
  }
  cleanupBusy.value = false
  ui.toast(`已清理 ${done} 个零使用词条`)
  await refresh()
}

onMounted(async () => {
  await load()
  ws.refresh()
})
</script>

<template>
  <div class="cms-page">
    <div class="cms-page-head">
      <div class="cms-page-head__main">
        <h2 class="cms-page-title">分类与标签</h2>
        <p class="cms-page-desc">
          词表是唯一真相，文章引用必须命中；重命名先展示影响数量，确认后把受影响文章与词表一起加入草稿集。
        </p>
        <div class="cms-muted cms-small cms-mt-sm">受控词表 · L-06 阻断 · fn_rename_taxonomy 类比</div>
      </div>
      <div class="cms-page-actions">
        <el-button
          :icon="Brush"
          :loading="cleanupBusy"
          :disabled="cleanupBusy || !zeroUse.length"
          @click="cleanup"
        >
          清理零使用
        </el-button>
        <el-button type="primary" :icon="Plus" @click="openAdd(activeKind)">
          新增{{ kindLabel(activeKind) }}
        </el-button>
      </div>
    </div>

    <el-alert v-if="error" type="error" :closable="false" show-icon :title="error">
      <el-button size="small" @click="load">重试</el-button>
    </el-alert>

    <el-alert
      v-if="!data.found && !loading"
      type="info"
      :closable="false"
      show-icon
      title="尚未找到词表文件 schema/taxonomy.yaml"
    >
      新增第一个{{ kindLabel(activeKind) }}时，会自动创建该文件并写入草稿集。未被词表收录的文章标签不会被 L-06 阻断，直到词表文件存在。
    </el-alert>

    <el-alert v-if="unresolvedAll.length" type="warning" :closable="false" show-icon>
      <template #title>{{ unresolvedAll.length }} 个词表外引用正在阻断对应文章的提交</template>
      <div class="unresolved-list">
        <span v-for="item in unresolvedAll" :key="`${item.kind}:${item.name}`" class="unresolved-item">
          <el-tag type="danger" size="small">{{ kindLabel(item.kind) }}</el-tag>
          <span class="cms-mono">{{ item.name }}</span>
          <span class="cms-muted cms-small">被 {{ item.count }} 篇使用</span>
          <el-button link type="primary" size="small" @click="openAdd(item.kind, item.name)">补录</el-button>
        </span>
      </div>
    </el-alert>

    <div class="taxonomy-layout">
      <el-card shadow="never" class="taxonomy-card">
        <template #header>
          <div class="cms-row cms-row--between">
            <el-segmented :model-value="activeKind" :options="kindOptions" @change="onKindChange" />
            <span class="cms-muted cms-small">按使用量排序</span>
          </div>
        </template>

        <el-table
          v-loading="loading"
          :data="rows"
          :row-key="taxonomyRowKey"
          :row-class-name="rowClassName"
        >
          <el-table-column :label="kindLabel(activeKind)" min-width="220">
            <template #default="{ row }">
              <span class="cms-mono taxonomy-word">{{ row.name }}</span>
              <el-tag v-if="row.state === 'unresolved'" type="danger" size="small" class="taxonomy-badge">词表外</el-tag>
              <el-tag v-if="row.state === 'zero'" type="info" size="small" class="taxonomy-badge">零使用</el-tag>
              <el-tag
                v-if="row.kind === 'tags' && row.inCategories"
                type="info"
                size="small"
                class="taxonomy-badge"
              >
                也在分类中
              </el-tag>
              <el-tag
                v-if="row.kind === 'categories' && row.inTags"
                type="info"
                size="small"
                class="taxonomy-badge"
              >
                也在标签中
              </el-tag>
            </template>
          </el-table-column>

          <el-table-column label="使用量" width="200">
            <template #default="{ row }">
              <div class="usage-cell">
                <el-progress
                  class="usage-bar"
                  :percentage="row.percent"
                  :show-text="false"
                  :stroke-width="6"
                  :color="row.state === 'unresolved' ? '#f56c6c' : undefined"
                />
                <span class="usage-count">{{ row.count }}</span>
              </div>
            </template>
          </el-table-column>

          <el-table-column label="状态" width="92">
            <template #default="{ row }">
              <el-tag
                :type="row.state === 'unresolved' ? 'danger' : row.state === 'zero' ? 'info' : 'success'"
                size="small"
                effect="light"
              >
                {{ row.state === 'unresolved' ? (data.found ? '阻断' : '未收录') : row.state === 'zero' ? '零使用' : '正常' }}
              </el-tag>
            </template>
          </el-table-column>

          <el-table-column label="操作" width="190">
            <template #default="{ row }">
              <div class="cms-row operation-row">
                <el-button
                  v-if="row.state === 'unresolved'"
                  link
                  type="primary"
                  size="small"
                  @click="openAdd(row.kind, row.name)"
                >
                  补录
                </el-button>
                <template v-else>
                  <el-button link type="primary" size="small" :icon="EditPen" @click="openRename(row)">
                    重命名
                  </el-button>
                  <el-button
                    link
                    type="danger"
                    size="small"
                    :icon="Delete"
                    :disabled="row.count > 0 || removeBusy === `${row.kind}:${row.name}`"
                    :loading="removeBusy === `${row.kind}:${row.name}`"
                    :title="row.count > 0 ? '仍被文章使用，不能删除' : '删除零使用词条'"
                    @click="removeRow(row)"
                  >
                    删除
                  </el-button>
                </template>
              </div>
            </template>
          </el-table-column>

          <template #empty>
            <el-empty :description="`还没有${kindLabel(activeKind)}`" :image-size="72">
              <div class="cms-muted cms-small">先新增词条，文章 frontmatter 才能引用它。</div>
              <div class="cms-mt">
                <el-button type="primary" size="small" :icon="Plus" @click="openAdd(activeKind)">
                  新增{{ kindLabel(activeKind) }}
                </el-button>
              </div>
            </el-empty>
          </template>
        </el-table>

        <p class="cms-muted cms-small cms-mt">
          词表与文章改动会先进入草稿集；在草稿集提交前不会影响 GitHub。重命名会一次改写受影响的文件，避免标签撕裂。
        </p>
      </el-card>

      <aside class="taxonomy-side">
        <el-card shadow="never">
          <template #header>
            <div class="cms-card-header">
              <el-icon><Folder /></el-icon>
              分类树
            </div>
          </template>
          <div v-if="!categoryTree.length" class="cms-muted cms-small">
            暂无分类。使用「技术/前端」这样的路径可以建立层级。
          </div>
          <div v-else class="tree">
            <div
              v-for="node in categoryTree"
              :key="node.path"
              class="tree-row"
              :style="{ paddingLeft: `${node.depth * 18}px` }"
            >
              <el-icon><Folder /></el-icon>
              <span>{{ node.name }}</span>
              <el-tag type="info" size="small" effect="plain" class="tree-count">{{ node.total }}</el-tag>
            </div>
          </div>
          <p class="cms-muted cms-small cms-mt-sm">分类可以通过「/」建立 A/B 层级；父级数量为子级合计。</p>
        </el-card>

        <el-card shadow="never">
          <template #header>
            <div class="cms-card-header">
              <el-icon><Share /></el-icon>
              词表文件
            </div>
          </template>
          <el-descriptions :column="1" border size="small">
            <el-descriptions-item label="路径">
              <span class="cms-mono">schema/taxonomy.yaml</span>
            </el-descriptions-item>
            <el-descriptions-item label="标签">{{ data.tags.length }}</el-descriptions-item>
            <el-descriptions-item label="分类">{{ data.categories.length }}</el-descriptions-item>
            <el-descriptions-item label="词表总数">{{ totalVocabulary }}</el-descriptions-item>
            <el-descriptions-item label="草稿状态">
              <el-tag :type="data.hasDraft ? 'warning' : 'info'" size="small" effect="light">
                {{ data.hasDraft ? '已加入草稿集' : '无改动' }}
              </el-tag>
            </el-descriptions-item>
            <el-descriptions-item label="baseSha">
              <span class="cms-mono">{{ data.baseSha ? data.baseSha.slice(0, 8) : '尚未创建' }}</span>
            </el-descriptions-item>
          </el-descriptions>
          <el-button class="cms-w-full cms-mt" @click="router.push('/changeset')">
            查看草稿集（{{ ws.pendingCount }}）
            <el-icon class="el-icon--right"><ArrowRight /></el-icon>
          </el-button>
        </el-card>

        <el-card shadow="never">
          <template #header>
            <div class="cms-card-header">
              <el-icon><InfoFilled /></el-icon>
              处理流程
            </div>
          </template>
          <ol class="flow-list">
            <li><b>新增</b>：先入词表，文章才能引用。</li>
            <li><b>补录</b>：把仓库里已使用但未收录的标签补进词表，解除 L-06。</li>
            <li><b>重命名 / 合并</b>：同时改词表与所有受影响文章。</li>
            <li><b>删除</b>：只允许零使用词条，防止产生词表外引用。</li>
            <li><b>提交</b>：所有改动进入草稿集，确认后生成单个 GitHub commit。</li>
          </ol>
        </el-card>
      </aside>
    </div>

    <el-dialog
      v-model="addOpen"
      :title="`新增${kindLabel(addForm.kind)}词条`"
      width="520px"
      append-to-body
      destroy-on-close
      align-center
      class="cms-dialog"
    >
      <el-form :model="addForm" label-position="top" @submit.prevent>
        <el-form-item label="词表类型">
          <el-select v-model="addForm.kind" :disabled="addBusy" class="cms-w-full">
            <el-option label="标签 tags" value="tags" />
            <el-option label="分类 categories" value="categories" />
          </el-select>
        </el-form-item>
        <el-form-item label="名称" required>
          <el-input
            id="tax-name"
            v-model="addForm.name"
            placeholder="例如：Vue3 或 技术/前端"
            :disabled="addBusy"
            @keyup.enter="submitAdd"
          />
          <div class="cms-muted cms-small cms-mt-sm">
            分类支持用「/」表达层级。名称会被写入 schema/taxonomy.yaml。
          </div>
        </el-form-item>
      </el-form>
      <el-alert v-if="addError" type="error" :closable="false" show-icon :title="addError" />
      <template #footer>
        <el-button :disabled="addBusy" @click="addOpen = false">取消</el-button>
        <el-button type="primary" :loading="addBusy" @click="submitAdd">加入草稿集</el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="renameOpen"
      :title="`重命名 / 合并${kindLabel(renameForm.kind)}`"
      width="520px"
      append-to-body
      destroy-on-close
      align-center
      class="cms-dialog"
    >
      <el-form :model="renameForm" label-position="top" @submit.prevent>
        <el-form-item label="原名称">
          <el-input :model-value="renameForm.oldName" class="cms-mono" disabled />
        </el-form-item>
        <el-form-item label="新名称" required>
          <el-input
            id="rename-name"
            v-model="renameForm.newName"
            :disabled="renameBusy"
            @keyup.enter="submitRename"
          />
          <div class="cms-muted cms-small cms-mt-sm">如果新名称已存在，会把旧名称合并到新名称。</div>
        </el-form-item>
      </el-form>

      <el-alert type="warning" :closable="false" show-icon title="影响范围">
        <div>
          将改写 <b>{{ renameImpact }}</b> 篇使用「{{ renameForm.oldName }}」的文章，并更新词表文件。
        </div>
        <div class="cms-mt-sm">
          <el-tag
            v-if="(data[renameForm.kind] || []).includes(renameForm.newName.trim())"
            type="warning"
            size="small"
          >
            目标已存在 · 合并
          </el-tag>
          <el-tag v-else type="primary" size="small">新词条</el-tag>
        </div>
      </el-alert>

      <el-alert
        v-if="renameError"
        class="cms-mt"
        type="error"
        :closable="false"
        show-icon
        :title="renameError"
      />

      <template #footer>
        <el-button :disabled="renameBusy" @click="renameOpen = false">取消</el-button>
        <el-button type="primary" :loading="renameBusy" @click="submitRename">生成草稿改动</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.unresolved-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-top: 6px;
}

.unresolved-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.taxonomy-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  gap: 16px;
  align-items: start;
}

.taxonomy-side {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.taxonomy-word {
  color: var(--el-text-color-primary);
}

.taxonomy-badge {
  margin-left: 6px;
}

.usage-cell {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}

.usage-bar {
  flex: 1 1 auto;
  min-width: 0;
}

.usage-count {
  min-width: 24px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.tree-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  padding: 5px 0;
  color: var(--el-text-color-regular);
}

.tree-count {
  margin-left: auto;
}

.flow-list {
  padding-left: 18px;
  margin: 0;
  font-size: 12px;
  line-height: 1.75;
  color: var(--el-text-color-regular);
}

.flow-list li {
  margin-bottom: 5px;
}

.flow-list b {
  color: var(--el-text-color-primary);
  font-weight: 500;
}

.operation-row {
  flex-wrap: nowrap;
  gap: 4px;
}

:deep(.el-table__row.taxonomy-row--unresolved) {
  --el-table-tr-bg-color: var(--el-color-danger-light-9);
}

:deep(.el-table__row.taxonomy-row--zero) {
  --el-table-tr-bg-color: var(--el-fill-color-lighter);
}

:deep(.taxonomy-card .el-card__header) {
  padding-top: 12px;
  padding-bottom: 12px;
}

@media (max-width: 1000px) {
  .taxonomy-layout {
    grid-template-columns: 1fr;
  }
}
</style>
