<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { RouterLink } from 'vue-router'
import {
  Tags,
  Plus,
  RefreshCw,
  TriangleAlert,
  FolderTree,
  Pencil,
  Trash2,
  ArrowRight,
  LoaderCircle,
  Eraser,
  GitBranch,
  Info,
} from 'lucide-vue-next'
import { api } from '@/api/client'
import { useUiStore } from '@/stores/ui'
import { useWorkspaceStore } from '@/stores/workspace'
import BaseModal from '@/components/BaseModal.vue'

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
  <div>
    <div class="page-head">
      <div>
        <h1>分类与标签</h1>
        <p>词表是唯一真相，文章引用必须命中；重命名先展示影响数量，确认后把受影响文章与词表一起加入草稿集。</p>
        <div class="page-spec">受控词表 · L-06 阻断 · fn_rename_taxonomy 类比</div>
      </div>
      <div class="page-actions">
        <button class="btn gho" type="button" :disabled="cleanupBusy || !zeroUse.length" @click="cleanup">
          <LoaderCircle v-if="cleanupBusy" :size="15" class="spin" /><Eraser v-else :size="15" /> 清理零使用
        </button>
        <button class="btn pri" type="button" @click="openAdd(activeKind)">
          <Plus :size="15" /> 新增{{ kindLabel(activeKind) }}
        </button>
      </div>
    </div>

    <div v-if="error" class="alert r">
      <TriangleAlert :size="18" class="ico" /> {{ error }}
      <button class="btn sm gho" type="button" style="margin-left: auto" @click="load">重试</button>
    </div>

    <div v-if="!data.found && !loading" class="alert b">
      <Info :size="18" class="ico" />
      <div>
        <b>尚未找到词表文件 schema/taxonomy.yaml</b>
        新增第一个{{ kindLabel(activeKind) }}时，会自动创建该文件并写入草稿集。未被词表收录的文章标签不会被 L-06 阻断，直到词表文件存在。
      </div>
    </div>

    <div v-if="unresolvedAll.length" class="alert o">
      <TriangleAlert :size="18" class="ico" />
      <div style="min-width: 0">
        <b>{{ unresolvedAll.length }} 个词表外引用正在阻断对应文章的提交</b>
        <div class="unresolved-list">
          <span v-for="item in unresolvedAll" :key="`${item.kind}:${item.name}`" class="unresolved-item">
            <span class="tag r">{{ kindLabel(item.kind) }}</span>
            <span class="mono">{{ item.name }}</span>
            <span class="muted">被 {{ item.count }} 篇使用</span>
            <button class="btn xs pri" type="button" @click="openAdd(item.kind, item.name)">补录</button>
          </span>
        </div>
      </div>
    </div>

    <div class="taxonomy-layout">
      <div class="card taxonomy-card">
        <div class="tax-tabs">
          <button type="button" :class="{ on: activeKind === 'tags' }" @click="activeKind = 'tags'">
            <Tags :size="15" /> 标签 <span class="count">{{ data.tags.length }}</span>
          </button>
          <button type="button" :class="{ on: activeKind === 'categories' }" @click="activeKind = 'categories'">
            <FolderTree :size="15" /> 分类 <span class="count">{{ data.categories.length }}</span>
          </button>
          <span class="spacer" />
          <span class="small muted">按使用量排序</span>
        </div>
        <div v-if="loading && !data.entries.length" class="loading-block"><span class="spinner" /> 加载词表…</div>
        <div v-else-if="!rows.length" class="empty">
          <Tags :size="34" class="ico" />
          <b>还没有{{ kindLabel(activeKind) }}</b>
          <span>先新增词条，文章 frontmatter 才能引用它。</span>
          <div style="margin-top: 12px"><button class="btn pri sm" type="button" @click="openAdd(activeKind)"><Plus :size="14" /> 新增{{ kindLabel(activeKind) }}</button></div>
        </div>
        <div v-else class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{{ kindLabel(activeKind) }}</th>
                <th style="width: 200px">使用量</th>
                <th style="width: 92px">状态</th>
                <th style="width: 185px">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="activeKind + ':' + row.name" :class="{ unresolved: row.state === 'unresolved', zero: row.state === 'zero' }">
                <td>
                  <span class="mono word">{{ row.name }}</span>
                  <span v-if="row.state === 'unresolved'" class="tag r" style="margin-left: 6px">词表外</span>
                  <span v-if="row.state === 'zero'" class="tag n" style="margin-left: 6px">零使用</span>
                  <span v-if="row.kind === 'tags' && row.inCategories" class="tag n" style="margin-left: 6px">也在分类中</span>
                  <span v-if="row.kind === 'categories' && row.inTags" class="tag n" style="margin-left: 6px">也在标签中</span>
                </td>
                <td>
                  <div class="usage-cell">
                    <div class="bar"><i :style="{ width: `${row.percent}%`, background: row.state === 'unresolved' ? 'var(--error)' : undefined }" /></div>
                    <span>{{ row.count }}</span>
                  </div>
                </td>
                <td>
                  <span class="tag" :class="row.state === 'unresolved' ? 'r' : row.state === 'zero' ? 'n' : 'g'">
                    {{ row.state === 'unresolved' ? (data.found ? '阻断' : '未收录') : row.state === 'zero' ? '零使用' : '正常' }}
                  </span>
                </td>
                <td>
                  <div class="table-actions">
                    <button v-if="row.state === 'unresolved'" class="btn xs pri" type="button" @click="openAdd(row.kind, row.name)">
                      补录
                    </button>
                    <template v-else>
                      <button class="btn xs gho" type="button" @click="openRename(row)"><Pencil :size="12" /> 重命名</button>
                      <button
                        class="btn xs gho"
                        type="button"
                        :style="{ color: row.count ? 'var(--text3)' : 'var(--error)' }"
                        :disabled="row.count > 0 || removeBusy === `${row.kind}:${row.name}`"
                        :title="row.count > 0 ? '仍被文章使用，不能删除' : '删除零使用词条'"
                        @click="removeRow(row)"
                      >
                        <LoaderCircle v-if="removeBusy === `${row.kind}:${row.name}`" :size="12" class="spin" /><Trash2 v-else :size="12" />
                      </button>
                    </template>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="tip mt4">词表与文章改动会先进入草稿集；在草稿集提交前不会影响 GitHub。重命名会一次改写受影响的文件，避免标签撕裂。</div>
      </div>

      <aside class="taxonomy-side">
        <div class="card compact side-card">
          <div class="card-head" style="margin-bottom: 10px"><FolderTree :size="17" class="ico" /> 分类树</div>
          <div v-if="!categoryTree.length" class="small muted">暂无分类。使用「技术/前端」这样的路径可以建立层级。</div>
          <div v-else class="tree">
            <div v-for="node in categoryTree" :key="node.path" class="tree-row" :style="{ paddingLeft: `${node.depth * 18}px` }">
              <FolderTree :size="14" />
              <span>{{ node.name }}</span>
              <span class="tag n" style="margin-left: auto">{{ node.total }}</span>
            </div>
          </div>
          <div class="tip mt3">分类可以通过「/」建立 A/B 层级；父级数量为子级合计。</div>
        </div>

        <div class="card compact side-card">
          <div class="card-head" style="margin-bottom: 10px"><GitBranch :size="17" class="ico" /> 词表文件</div>
          <div class="kv-list">
            <div class="kv-row"><span>路径</span><b class="mono">schema/taxonomy.yaml</b></div>
            <div class="kv-row"><span>标签</span><b>{{ data.tags.length }}</b></div>
            <div class="kv-row"><span>分类</span><b>{{ data.categories.length }}</b></div>
            <div class="kv-row"><span>词表总数</span><b>{{ totalVocabulary }}</b></div>
            <div class="kv-row"><span>草稿状态</span><span class="tag" :class="data.hasDraft ? 'o' : 'n'">{{ data.hasDraft ? '已加入草稿集' : '无改动' }}</span></div>
            <div class="kv-row"><span>baseSha</span><b class="mono">{{ data.baseSha ? data.baseSha.slice(0, 8) : '尚未创建' }}</b></div>
          </div>
          <RouterLink to="/changeset" class="btn sm gho wfull mt4" style="justify-content: center">
            查看草稿集（{{ ws.pendingCount }}） <ArrowRight :size="13" />
          </RouterLink>
        </div>

        <div class="card compact side-card">
          <div class="card-head" style="margin-bottom: 10px"><Info :size="17" class="ico" /> 处理流程</div>
          <ol class="flow-list">
            <li><b>新增</b>：先入词表，文章才能引用。</li>
            <li><b>补录</b>：把仓库里已使用但未收录的标签补进词表，解除 L-06。</li>
            <li><b>重命名 / 合并</b>：同时改词表与所有受影响文章。</li>
            <li><b>删除</b>：只允许零使用词条，防止产生词表外引用。</li>
            <li><b>提交</b>：所有改动进入草稿集，确认后生成单个 GitHub commit。</li>
          </ol>
        </div>
      </aside>
    </div>

    <BaseModal :open="addOpen" :title="`新增${kindLabel(addForm.kind)}词条`" @close="addOpen = false">
      <template #icon><Tags :size="18" style="color: var(--theme)" /></template>
      <div class="field">
        <label for="tax-kind">词表类型</label>
        <select id="tax-kind" v-model="addForm.kind" class="inp" :disabled="addBusy">
          <option value="tags">标签 tags</option>
          <option value="categories">分类 categories</option>
        </select>
      </div>
      <div class="field">
        <label for="tax-name">名称 <span class="req">*</span></label>
        <input id="tax-name" v-model="addForm.name" class="inp" placeholder="例如：Vue3 或 技术/前端" :disabled="addBusy" @keyup.enter="submitAdd" />
        <div class="tip">分类支持用「/」表达层级。名称会被写入 schema/taxonomy.yaml。</div>
      </div>
      <div v-if="addError" class="form-error">{{ addError }}</div>
      <template #footer>
        <button class="btn gho" type="button" :disabled="addBusy" @click="addOpen = false">取消</button>
        <button class="btn pri" type="button" :disabled="addBusy" @click="submitAdd">
          <LoaderCircle v-if="addBusy" :size="15" class="spin" /> 加入草稿集
        </button>
      </template>
    </BaseModal>

    <BaseModal :open="renameOpen" :title="`重命名 / 合并${kindLabel(renameForm.kind)}`" @close="renameOpen = false">
      <template #icon><Pencil :size="18" style="color: var(--theme)" /></template>
      <div class="field">
        <label>原名称</label>
        <input class="inp mono" :value="renameForm.oldName" disabled />
      </div>
      <div class="field">
        <label for="rename-name">新名称 <span class="req">*</span></label>
        <input id="rename-name" v-model="renameForm.newName" class="inp" :disabled="renameBusy" @keyup.enter="submitRename" />
        <div class="tip">如果新名称已存在，会把旧名称合并到新名称。</div>
      </div>
      <div class="impact-box">
        <b>影响范围</b>
        <span>将改写 <b style="color: var(--theme)">{{ renameImpact }}</b> 篇使用「{{ renameForm.oldName }}」的文章，并更新词表文件。</span>
        <span v-if="(data[renameForm.kind] || []).includes(renameForm.newName.trim())" class="tag o">目标已存在 · 合并</span>
        <span v-else class="tag p">新词条</span>
      </div>
      <div v-if="renameError" class="form-error">{{ renameError }}</div>
      <template #footer>
        <button class="btn gho" type="button" :disabled="renameBusy" @click="renameOpen = false">取消</button>
        <button class="btn pri" type="button" :disabled="renameBusy" @click="submitRename">
          <LoaderCircle v-if="renameBusy" :size="15" class="spin" /><Pencil v-else :size="15" /> 生成草稿改动
        </button>
      </template>
    </BaseModal>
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

.taxonomy-card {
  margin: 0;
}

.taxonomy-side {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.side-card {
  margin: 0;
}

.tax-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 14px;
  border-bottom: 1px solid var(--border-soft);
  padding-bottom: 10px;
}

.tax-tabs button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 1px solid transparent;
  background: transparent;
  border-radius: 7px;
  padding: 6px 11px;
  font-size: 12.5px;
  color: var(--text2);
}

.tax-tabs button.on {
  background: var(--theme-light);
  border-color: #d9deff;
  color: var(--theme);
  font-weight: 500;
}

.tax-tabs .count {
  font-size: 10px;
  background: rgba(0, 0, 0, 0.06);
  border-radius: 8px;
  padding: 0 5px;
}

tr.unresolved td {
  background: #fff8f8;
}

tr.zero td {
  background: #fcfcfd;
}

.word {
  color: var(--text);
}

.usage-cell {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}

.bar {
  flex: 1;
  height: 6px;
  border-radius: 3px;
  background: var(--border-soft);
  overflow: hidden;
}

.bar i {
  display: block;
  height: 100%;
  background: var(--theme);
  border-radius: inherit;
}

.tree-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  padding: 5px 0;
  color: var(--text2);
}

.flow-list {
  padding-left: 18px;
  margin: 0;
  font-size: 12px;
  line-height: 1.75;
  color: var(--text2);
}

.flow-list li {
  margin-bottom: 5px;
}

.flow-list b {
  color: var(--text);
  font-weight: 500;
}

.impact-box {
  display: flex;
  flex-direction: column;
  gap: 5px;
  align-items: flex-start;
  padding: 12px;
  border-radius: var(--r-md);
  background: var(--bg);
  font-size: 12px;
  color: var(--text2);
  line-height: 1.6;
}

.impact-box > b {
  color: var(--text);
  font-weight: 500;
}

.form-error {
  padding: 9px 12px;
  border-radius: 8px;
  background: var(--error-bg);
  color: #cb272d;
  font-size: 12px;
  margin-top: 12px;
}

.spin {
  animation: spin 0.8s linear infinite;
}

@media (max-width: 1000px) {
  .taxonomy-layout {
    grid-template-columns: 1fr;
  }
}
</style>
