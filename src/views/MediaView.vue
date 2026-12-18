<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { TableColumns } from '@pureadmin/table'
import {
  CircleCheck,
  Close,
  CopyDocument,
  DataLine,
  Delete,
  Document,
  Download,
  Filter,
  FullScreen,
  Link,
  Lock,
  Picture,
  Search,
  UploadFilled,
  View,
} from '@element-plus/icons-vue'
import { API_BASE, api, formatBytes, formatDate, uploadToCos } from '@/api/client'
import { useUiStore } from '@/store/modules/cmsUi'
import { useWorkspaceStore } from '@/store/modules/cmsWorkspace'

interface UploadTask {
  id: number
  name: string
  size: number
  progress: number
  state: 'reading' | 'uploading' | 'confirming' | 'done' | 'error'
  error?: string
}

const ui = useUiStore()
const ws = useWorkspaceStore()
const router = useRouter()

const items = ref<any[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = 24
const loading = ref(true)
const error = ref('')
const q = ref('')
const unusedOnly = ref(false)
const config = ref<any>({ configured: false, allowedTypes: [], maxSizeMb: 10, demo: false })
const usage = ref({ count: 0, bytes: 0 })
const uploads = ref<UploadTask[]>([])
const dragActive = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const selectedId = ref('')
const selected = computed(() => items.value.find((item) => item.id === selectedId.value) || items.value[0] || null)
const previewOpen = ref(false)
const previewItem = ref<any>(null)
const previewAlt = ref('')
const deleteOpen = ref(false)
const deleteTarget = ref<any>(null)
const deleteRefs = ref<any[]>([])
const deleteChecked = ref(false)
const deleting = ref(false)
let taskId = 0
let uploadInFlight = 0

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize)))
const isBusy = computed(() => uploads.value.some((task) => ['reading', 'uploading', 'confirming'].includes(task.state)))
const accept = computed(() => (config.value.allowedTypes?.length ? config.value.allowedTypes.join(',') : 'image/png,image/jpeg,image/webp,image/gif'))

const columns: TableColumns[] = [
  { label: '图片', prop: 'originalName', slot: 'media', minWidth: 210 },
  { label: '尺寸', slot: 'dimensions', width: 100 },
  { label: '大小', slot: 'bytes', width: 88 },
  { label: '引用', slot: 'refs', width: 116 },
  { label: '操作', slot: 'operation', width: 214, fixed: 'right' },
]

function imageAlt(item: any) {
  return item.alt || item.originalName?.replace(/\.[^.]+$/, '') || 'image'
}

function buildLinks(item: any, alt = imageAlt(item)) {
  const safeAlt = String(alt || 'image').replace(/[\[\]"]/g, '')
  return {
    markdown: `![${safeAlt}](${item.publicUrl})`,
    html: `<img src="${item.publicUrl}" alt="${safeAlt}" />`,
    url: item.publicUrl,
    widthHeight: `<img src="${item.publicUrl}" alt="${safeAlt}" width="${item.width || ''}" height="${item.height || ''}" />`,
  }
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const data = await api<any>('/media', {
      query: { q: q.value, unused: unusedOnly.value ? 'true' : '', page: page.value, pageSize },
    })
    items.value = data.items
    total.value = data.total
    config.value = data.config || config.value
    usage.value = data.usage || { count: data.total, bytes: 0 }
    if (!items.value.some((item) => item.id === selectedId.value)) {
      selectedId.value = items.value[0]?.id || ''
    }
  } catch (err) {
    error.value = ui.errorMessage(err, '图片库加载失败')
  } finally {
    loading.value = false
  }
}

async function refresh() {
  await Promise.all([load(), ws.refresh()])
}

function search() {
  page.value = 1
  load()
}

function reset() {
  q.value = ''
  unusedOnly.value = false
  page.value = 1
  load()
}

function goPage(next: number) {
  if (next < 1 || next > totalPages.value || next === page.value) return
  page.value = next
  load()
}

function pickFiles() {
  fileInput.value?.click()
}

function readImageSize(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      resolve({ width: image.naturalWidth, height: image.naturalHeight })
      URL.revokeObjectURL(url)
    }
    image.onerror = () => {
      resolve({ width: 0, height: 0 })
      URL.revokeObjectURL(url)
    }
    image.src = url
  })
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

async function uploadOne(file: File) {
  const task: UploadTask = {
    id: ++taskId,
    name: file.name,
    size: file.size,
    progress: 0,
    state: 'reading',
  }
  uploads.value.unshift(task)
  const update = (patch: Partial<UploadTask>) => Object.assign(task, patch)

  if (!config.value.configured) {
    update({ state: 'error', error: '尚未配置 COS 自定义域名 / 密钥，无法上传' })
    return
  }
  if (!config.value.allowedTypes?.includes(file.type)) {
    update({ state: 'error', error: `不支持的类型 ${file.type || '未知'}` })
    return
  }
  if (file.type === 'image/svg+xml') {
    update({ state: 'error', error: 'SVG 已禁用（XSS 风险）' })
    return
  }
  if (file.size > Number(config.value.maxSizeMb || 10) * 1024 * 1024) {
    update({ state: 'error', error: `超过 ${config.value.maxSizeMb}MB 上限` })
    return
  }
  try {
    const size = await readImageSize(file)
    const presign = await api<any>('/media/presign', {
      method: 'POST',
      body: {
        filename: file.name,
        size: file.size,
        contentType: file.type,
      },
    })
    const basePayload: Record<string, any> = {
      cosKey: presign.cosKey,
      originalName: file.name,
      contentType: file.type,
      mime: file.type,
      bytes: file.size,
      width: size.width,
      height: size.height,
      alt: file.name.replace(/\.[^.]+$/, ''),
    }
    if (presign.mode === 'demo') {
      update({ state: 'confirming', progress: 100 })
      const dataUrl = await fileToDataUrl(file)
      await api('/media/confirm', {
        method: 'POST',
        body: { ...basePayload, publicUrl: dataUrl },
      })
    } else {
      update({ state: 'uploading', progress: 0 })
      await uploadToCos(presign.uploadUrl, presign.headers, file, (percent) => update({ progress: percent }))
      update({ state: 'confirming', progress: 100 })
      await api('/media/confirm', {
        method: 'POST',
        body: basePayload,
      })
    }
    update({ state: 'done', progress: 100 })
    ui.toast(`${file.name} 已上传并登记`)
    await load()
    ws.refresh()
  } catch (err: any) {
    update({ state: 'error', error: err?.message || '上传失败' })
    ui.notifyError(err, `${file.name} 上传失败`)
  }
}

async function handleFiles(files: FileList | File[]) {
  const list = Array.from(files)
  if (!list.length) return
  const images = list.filter((file) => file.type.startsWith('image/'))
  if (!images.length) {
    ui.toast('请选择图片文件', 'warn')
    return
  }
  for (const file of images) await uploadOne(file)
  window.setTimeout(() => {
    uploads.value = uploads.value.filter((task) => task.state !== 'done')
  }, 6000)
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  if (input.files?.length) handleFiles(input.files)
  input.value = ''
}

function onDrop(event: DragEvent) {
  event.preventDefault()
  dragActive.value = false
  if (event.dataTransfer?.files?.length) handleFiles(event.dataTransfer.files)
}

function onPaste(event: ClipboardEvent) {
  const files = Array.from(event.clipboardData?.files || []).filter((file) => file.type.startsWith('image/'))
  if (!files.length) return
  event.preventDefault()
  handleFiles(files)
}

function setSelected(item: any) {
  selectedId.value = item.id
}

function rowClassName({ row }: { row: any }) {
  return selected.value?.id === row.id ? 'media-row-selected' : ''
}

async function copy(text: string, label = '已复制') {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    } else {
      throw new Error('clipboard unavailable')
    }
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    document.execCommand('copy')
    document.body.removeChild(area)
  }
  ui.toast(label)
}

function copyFormat(item: any, format: keyof ReturnType<typeof buildLinks>, alt?: string) {
  const links = buildLinks(item, alt !== undefined ? alt : imageAlt(item))
  copy(links[format], format === 'markdown' ? '已复制 Markdown 链接' : format === 'html' ? '已复制 HTML 标签' : format === 'url' ? '已复制纯 URL' : '已复制带宽高版本')
}

function openPreview(item: any) {
  previewItem.value = item
  previewAlt.value = imageAlt(item)
  selectedId.value = item.id
  previewOpen.value = true
}

async function exportLedger() {
  try {
    const response = await fetch(`${API_BASE}/media/export`, { credentials: 'same-origin' })
    if (!response.ok) throw new Error(`导出台账失败（HTTP ${response.status}）`)
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    const disposition = response.headers.get('content-disposition') || ''
    const match = disposition.match(/filename="?([^";]+)"?/i)
    anchor.href = url
    anchor.download = match?.[1] || 'media-ledger.csv'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
    ui.toast('媒体台账已导出')
  } catch (error) {
    ui.notifyError(error, '导出台账失败')
  }
}

async function openDelete(item: any) {
  deleteTarget.value = item
  deleteRefs.value = []
  deleteChecked.value = false
  try {
    const data = await api<any>(`/media/${item.id}/refs`)
    deleteRefs.value = data.refs || []
    if (!deleteRefs.value.length) {
      const ok = await ui.confirm({
        title: '删除图片',
        message: `将删除 ${item.originalName} 并从 COS 移除对象。删除后无法在图片库恢复；请确认没有手动引用。`,
        confirmText: '删除图片',
        danger: true,
      })
      if (!ok) return
      await deleteMedia(item, false)
    } else {
      deleteOpen.value = true
    }
  } catch (err) {
    // refs 接口不可用时继续走服务端的引用保护判断。
    deleteOpen.value = true
    deleteRefs.value = []
    ui.notifyError(err, '引用检查失败，将交由服务端再次拦截')
  }
}

async function deleteMedia(item: any, force: boolean) {
  deleting.value = true
  try {
    await api(`/media/${item.id}`, { method: 'DELETE', query: force ? { force: 'true' } : {} })
    ui.toast(force ? '已强制删除图片并写入审计日志' : '图片已删除')
    deleteOpen.value = false
    deleteTarget.value = null
    await refresh()
  } catch (err: any) {
    if (err?.status === 409 && err?.details?.refs) {
      deleteTarget.value = item
      deleteRefs.value = err.details.refs
      deleteOpen.value = true
      ui.toast('该图片仍被引用，请先阅读引用清单', 'warn')
    } else {
      ui.notifyError(err, '删除失败')
    }
  } finally {
    deleting.value = false
  }
}

function refKind(ref: any) {
  return ref.kind === 'body' ? `正文第 ${ref.line} 行` : 'frontmatter.cover'
}

function editRef(ref: any) {
  deleteOpen.value = false
  router.push({ path: '/posts/edit', query: { path: ref.path } })
}

function uploadStateLabel(task: UploadTask) {
  if (task.state === 'reading') return '读取图片…'
  if (task.state === 'uploading') return `上传中 ${task.progress}%`
  if (task.state === 'confirming') return '登记到媒体台账…'
  if (task.state === 'done') return '完成'
  return '失败'
}

onMounted(async () => {
  window.addEventListener('paste', onPaste)
  await load()
})

onBeforeUnmount(() => {
  window.removeEventListener('paste', onPaste)
})
</script>

<template>
  <div class="cms-page">
    <div class="cms-page-head">
      <div class="cms-page-head__main">
        <h2 class="cms-page-title">图片库</h2>
        <p class="cms-page-desc">图片存腾讯云 COS（公有读私有写），不入仓库；路径由服务端生成防覆盖；删除前做正文与 cover 的引用检查。</p>
        <div class="cms-muted cms-small cms-mt-sm">
          M-01 ~ M-07 / G8 G10 / 队列 {{ usage.count }} 张 · {{ formatBytes(usage.bytes) }}
        </div>
      </div>
      <div class="cms-page-actions">
        <el-button
          :icon="Download"
          :disabled="!usage.count"
          title="导出包含已删除记录的媒体台账 CSV，用于 COS 备份补偿"
          @click="exportLedger"
        >
          导出台账
        </el-button>
        <el-button :icon="Filter" :disabled="!usage.count" @click="unusedOnly = !unusedOnly; search()">
          {{ unusedOnly ? '查看全部' : '筛选未引用' }}
        </el-button>
        <el-button type="primary" :icon="UploadFilled" :disabled="!config.configured" @click="pickFiles">
          上传图片
        </el-button>
      </div>
    </div>

    <el-alert v-if="!config.configured" type="warning" :closable="false" show-icon title="COS 尚未配置">
      <div class="media-alert-line">
        <span>图片上传和缩略图回读不可用。请先到系统设置填写 COS 的 SecretId、SecretKey、Bucket、Region 与自定义访问域名。</span>
        <el-button size="small" @click="router.push('/settings')">去配置</el-button>
      </div>
    </el-alert>
    <el-alert v-if="error" type="error" :closable="false" show-icon :title="error">
      <el-button size="small" @click="load">重试</el-button>
    </el-alert>
    <el-alert v-if="config.demo" type="info" :closable="false" show-icon title="演示模式">
      上传图片以内存中的 data URL 保存，刷新页面后仍然可见，但重启本地服务会清空；不会连接真实 COS。
    </el-alert>

    <div class="media-layout">
      <div class="media-main cms-stack">
        <div
          class="upload-zone"
          :class="{ active: dragActive, disabled: !config.configured }"
          @click="config.configured && pickFiles()"
          @dragenter.prevent="dragActive = true"
          @dragover.prevent="dragActive = true"
          @dragleave.prevent="dragActive = false"
          @drop="onDrop"
        >
          <el-icon :size="30"><UploadFilled /></el-icon>
          <div class="upload-title">拖拽图片到此处，点击选择，或直接粘贴剪贴板图片</div>
          <div class="upload-sub">
            支持 {{ (config.allowedTypes || []).map((type: string) => type.replace('image/', '')).join(' / ') }}，单文件 ≤ {{ config.maxSizeMb }}MB · SVG 已禁用（XSS）
          </div>
        </div>
        <input ref="fileInput" type="file" hidden multiple :accept="accept" @change="onFileChange" />

        <el-card v-if="uploads.length" shadow="never" class="upload-panel">
          <div v-for="task in uploads" :key="task.id" class="upload-task">
            <div class="upload-task-head">
              <span class="upload-name" :title="task.name">{{ task.name }}</span>
              <span class="upload-size">{{ formatBytes(task.size) }}</span>
              <span class="cms-grow" />
              <el-tag v-if="task.state === 'error'" type="danger" size="small">失败</el-tag>
              <el-tag v-else-if="task.state === 'done'" type="success" size="small">完成</el-tag>
              <el-button
                v-if="task.state === 'error' || task.state === 'done'"
                link
                size="small"
                :icon="Close"
                aria-label="移除上传记录"
                @click="uploads = uploads.filter((entry) => entry.id !== task.id)"
              />
            </div>
            <el-progress
              v-if="task.state !== 'error' && task.state !== 'done'"
              :percentage="Math.max(0, Math.min(100, Math.round(task.progress)))"
              :stroke-width="5"
              :show-text="false"
            />
            <div class="upload-task-foot">
              <span :class="{ 'upload-error': task.state === 'error' }">{{ task.error || uploadStateLabel(task) }}</span>
            </div>
          </div>
        </el-card>

        <el-card shadow="never">
          <template #header>
            <div class="cms-card-header">
              <el-icon><Picture /></el-icon>
              <span>媒体列表</span>
              <el-tag type="info" size="small" effect="plain" round>共 {{ total }} 张</el-tag>
            </div>
          </template>

          <div class="media-toolbar">
            <el-input
              v-model="q"
              class="media-search"
              placeholder="搜索文件名 / alt / COS key"
              clearable
              :prefix-icon="Search"
              @keyup.enter="search"
              @clear="search"
            />
            <el-button :icon="Search" @click="search">搜索</el-button>
            <el-checkbox v-model="unusedOnly" @change="search">仅未被引用</el-checkbox>
            <el-button @click="reset">重置</el-button>
            <span class="cms-grow" />
            <span class="cms-muted cms-small">共 {{ total }} 张</span>
          </div>

          <div class="media-table-wrap">
            <pure-table
              row-key="id"
              :data="items"
              :columns="columns"
              :loading="loading"
              :row-class-name="rowClassName"
              @row-click="setSelected"
            >
              <template #media="{ row }">
                <div class="media-cell">
                  <div class="media-thumb" @click.stop="openPreview(row)">
                    <el-image :src="row.publicUrl" :alt="imageAlt(row)" fit="cover" lazy>
                      <template #error>
                        <el-icon :size="18"><Picture /></el-icon>
                      </template>
                    </el-image>
                  </div>
                  <div class="media-cell__body">
                    <div class="media-name" :title="row.originalName">{{ row.originalName }}</div>
                    <div class="media-alt" :title="row.alt || formatDate(row.uploadedAt)">
                      {{ formatDate(row.uploadedAt) }}<template v-if="row.alt"> · {{ row.alt }}</template>
                    </div>
                  </div>
                </div>
              </template>
              <template #dimensions="{ row }">
                <span class="media-meta">{{ row.width || '—' }}×{{ row.height || '—' }}</span>
              </template>
              <template #bytes="{ row }">
                <span class="media-meta">{{ formatBytes(row.bytes) }}</span>
              </template>
              <template #refs="{ row }">
                <el-tag :type="row.refCount ? 'warning' : 'success'" size="small" effect="light" round>
                  {{ row.refCount ? `被 ${row.refCount} 处引用` : '未被引用' }}
                </el-tag>
              </template>
              <template #operation="{ row }">
                <el-button
                  link
                  type="primary"
                  :icon="CopyDocument"
                  title="复制 Markdown 链接"
                  @click.stop="copyFormat(row, 'markdown')"
                >
                  MD
                </el-button>
                <el-button
                  link
                  type="primary"
                  :icon="View"
                  title="预览大图与四种链接格式"
                  @click.stop="openPreview(row)"
                >
                  预览
                </el-button>
                <el-button link type="danger" :icon="Delete" title="删除" @click.stop="openDelete(row)">
                  删除
                </el-button>
              </template>
              <template #empty>
                <div v-if="loading" class="table-loading">加载图片库…</div>
                <el-empty
                  v-else
                  :description="unusedOnly ? '没有未被引用的图片' : '还没有图片'"
                  :image-size="72"
                >
                  <el-button
                    type="primary"
                    :icon="UploadFilled"
                    :disabled="!config.configured"
                    @click="pickFiles"
                  >
                    上传图片
                  </el-button>
                </el-empty>
              </template>
            </pure-table>
          </div>

          <div v-if="totalPages > 1" class="media-pagination">
            <el-pagination
              background
              layout="total, prev, pager, next"
              :total="total"
              :page-size="pageSize"
              :current-page="page"
              @current-change="goPage"
            />
          </div>
        </el-card>
      </div>

      <aside class="media-side cms-stack">
        <el-card shadow="never" class="side-card">
          <template #header>
            <div class="cms-card-header">
              <el-icon><Link /></el-icon>
              <span>复制格式</span>
            </div>
          </template>
          <div v-if="!selected" class="cms-muted cms-small">选择一张图片后可复制四种链接格式。</div>
          <template v-else>
            <div class="side-thumb">
              <img :src="selected.publicUrl" :alt="imageAlt(selected)" />
            </div>
            <div class="side-file cms-mono" :title="selected.originalName">{{ selected.originalName }}</div>
            <div class="format-buttons">
              <el-button size="small" :icon="CopyDocument" @click="copyFormat(selected, 'markdown')">
                Markdown ![alt](url)
              </el-button>
              <el-button size="small" :icon="Document" @click="copyFormat(selected, 'html')">
                HTML &lt;img&gt;
              </el-button>
              <el-button size="small" :icon="Link" @click="copyFormat(selected, 'url')">纯 URL</el-button>
              <el-button size="small" :icon="FullScreen" @click="copyFormat(selected, 'widthHeight')">
                Markdown + 宽高
              </el-button>
            </div>
            <div class="cms-muted cms-small cms-mt">
              alt 默认取文件名去扩展名；在预览弹窗里可以修改本次复制使用的 alt。
            </div>
          </template>
        </el-card>

        <el-card shadow="never" class="side-card">
          <template #header>
            <div class="cms-card-header">
              <el-icon><Lock /></el-icon>
              <span>上传安全</span>
            </div>
          </template>
          <ul class="check-list">
            <li>
              <el-icon><CircleCheck /></el-icon>
              <div>
                COS Key 由服务端生成
                <div class="check-sub">客户端无法指定上传路径（防覆盖）</div>
              </div>
            </li>
            <li>
              <el-icon><CircleCheck /></el-icon>
              <div>
                STS 临时密钥只授予上传权限
                <div class="check-sub">不含 DeleteObject；签名由服务端生成</div>
              </div>
            </li>
            <li>
              <el-icon><CircleCheck /></el-icon>
              <div>
                大小 / 类型写入 STS policy condition
                <div class="check-sub">超限由 COS 返回 403</div>
              </div>
            </li>
            <li>
              <el-icon><CircleCheck /></el-icon>
              <div>
                浏览器直传 COS
                <div class="check-sub">规避云函数 413 请求体限制</div>
              </div>
            </li>
          </ul>
        </el-card>

        <el-card shadow="never" class="side-card">
          <template #header>
            <div class="cms-card-header">
              <el-icon><DataLine /></el-icon>
              <span>用量</span>
            </div>
          </template>
          <el-descriptions :column="1" border size="small">
            <el-descriptions-item label="对象数量">{{ usage.count }}</el-descriptions-item>
            <el-descriptions-item label="占用存储">{{ formatBytes(usage.bytes) }}</el-descriptions-item>
            <el-descriptions-item label="未被引用">
              <span
                :style="{
                  color:
                    usage.count && items.some((item) => !item.refCount)
                      ? 'var(--el-color-warning)'
                      : 'var(--el-color-success)',
                }"
              >
                {{ items.filter((item) => !item.refCount).length }}
              </span>
            </el-descriptions-item>
            <el-descriptions-item label="上传状态">
              {{ isBusy ? '上传中' : config.configured ? '可用' : '未配置' }}
            </el-descriptions-item>
          </el-descriptions>
          <div class="cms-muted cms-small cms-mt">
            图片不入 Git；建议开启 COS 版本控制并定期导出媒体台账作为备份。
          </div>
        </el-card>
      </aside>
    </div>

    <el-dialog
      v-model="previewOpen"
      :title="previewItem?.originalName || '图片预览'"
      width="min(880px, 94vw)"
      append-to-body
      destroy-on-close
      align-center
      class="cms-dialog"
    >
      <div v-if="previewItem" class="preview-layout">
        <div class="preview-image-wrap">
          <img class="preview-image" :src="previewItem.publicUrl" :alt="imageAlt(previewItem)" />
        </div>
        <div class="preview-info">
          <el-descriptions :column="1" border size="small">
            <el-descriptions-item label="尺寸">
              {{ previewItem.width || '—' }} × {{ previewItem.height || '—' }}
            </el-descriptions-item>
            <el-descriptions-item label="大小">{{ formatBytes(previewItem.bytes) }}</el-descriptions-item>
            <el-descriptions-item label="上传时间">
              {{ formatDate(previewItem.uploadedAt, true) }}
            </el-descriptions-item>
            <el-descriptions-item label="引用">{{ previewItem.refCount || 0 }} 处</el-descriptions-item>
            <el-descriptions-item label="COS Key">
              <span class="cms-mono">{{ previewItem.cosKey }}</span>
            </el-descriptions-item>
          </el-descriptions>
          <div class="preview-alt">
            <label for="preview-alt">alt（仅影响本次复制）</label>
            <el-input id="preview-alt" v-model="previewAlt" placeholder="图片 alt" />
          </div>
          <div class="preview-formats">
            <el-button size="small" :icon="CopyDocument" @click="copyFormat(previewItem, 'markdown', previewAlt)">
              Markdown
            </el-button>
            <el-button size="small" :icon="Document" @click="copyFormat(previewItem, 'html', previewAlt)">
              HTML
            </el-button>
            <el-button size="small" :icon="Link" @click="copyFormat(previewItem, 'url', previewAlt)">
              纯 URL
            </el-button>
            <el-button size="small" :icon="FullScreen" @click="copyFormat(previewItem, 'widthHeight', previewAlt)">
              带宽高
            </el-button>
          </div>
          <div class="link-preview cms-mono">{{ buildLinks(previewItem, previewAlt).markdown }}</div>
        </div>
      </div>
      <template #footer>
        <el-button @click="previewOpen = false">关闭</el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="deleteOpen"
      title="图片正在被引用"
      width="560px"
      append-to-body
      destroy-on-close
      align-center
      class="cms-dialog"
    >
      <div v-if="deleteTarget" class="delete-body">
        <el-alert
          type="warning"
          :closable="false"
          show-icon
          :title="`删除会产生 ${deleteRefs.length} 处死链`"
        >
          引用检查（M-04 / G10）在正文与封面中发现该 URL，默认拒绝删除。
        </el-alert>
        <div class="ref-list">
          <div
            v-for="(ref, index) in deleteRefs"
            :key="`${ref.path}-${ref.line || 'fm'}-${index}`"
            class="ref-item"
          >
            <el-icon class="ref-icon"><Document /></el-icon>
            <div class="ref-body">
              <div class="cms-mono">{{ ref.path }}</div>
              <div class="ref-sub">{{ refKind(ref) }}</div>
            </div>
            <el-button link type="primary" class="ref-edit" @click="editRef(ref)">去编辑</el-button>
          </div>
        </div>
        <el-checkbox v-model="deleteChecked" class="force-check">
          我已知悉将产生死链，仍要强制删除（写入审计日志）
        </el-checkbox>
      </div>
      <template #footer>
        <el-button :disabled="deleting" @click="deleteOpen = false">取消</el-button>
        <el-button
          type="danger"
          :icon="Delete"
          :loading="deleting"
          :disabled="!deleteChecked || deleting"
          @click="deleteMedia(deleteTarget, true)"
        >
          强制删除
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.media-alert-line {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.media-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  gap: 16px;
  align-items: start;
}

.media-main {
  min-width: 0;
}

.media-side {
  min-width: 0;
}

.side-card {
  margin: 0;
}

.side-card :deep(.el-card__header) {
  padding: 12px 16px;
}

.side-card :deep(.el-card__body) {
  padding: 14px 16px;
}

.upload-zone {
  border: 1px dashed var(--el-border-color);
  border-radius: var(--el-border-radius-base);
  background: var(--el-fill-color-lighter);
  padding: 22px;
  text-align: center;
  color: var(--el-text-color-secondary);
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s, background-color 0.15s;
}

.upload-zone:hover,
.upload-zone.active {
  border-color: var(--el-color-primary);
  background: var(--el-color-primary-light-9);
  color: var(--el-color-primary);
}

.upload-zone.disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.upload-zone.disabled:hover {
  border-color: var(--el-border-color);
  background: var(--el-fill-color-lighter);
  color: var(--el-text-color-secondary);
}

.upload-title {
  font-size: 14px;
  margin-top: 6px;
  font-weight: 500;
}

.upload-sub {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-top: 4px;
}

.upload-panel {
  margin: 0;
}

.upload-panel :deep(.el-card__body) {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
}

.upload-task {
  padding-bottom: 8px;
  border-bottom: 1px solid var(--el-border-color-lighter);
}

.upload-task:last-child {
  padding-bottom: 0;
  border-bottom: 0;
}

.upload-task-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}

.upload-name {
  max-width: 55%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.upload-size {
  font-size: 11px;
  color: var(--el-text-color-secondary);
}

.upload-task :deep(.el-progress) {
  margin-top: 6px;
}

.upload-task-foot {
  margin-top: 3px;
  font-size: 11px;
  color: var(--el-text-color-secondary);
}

.upload-error {
  color: var(--el-color-danger);
}

.media-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.media-search {
  width: 280px;
  max-width: 100%;
}

.media-table-wrap {
  min-width: 0;
}

.media-table-wrap :deep(.media-row-selected td.el-table__cell) {
  background: var(--el-color-primary-light-9);
}

.media-cell {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.media-thumb {
  width: 56px;
  height: 44px;
  flex: none;
  border-radius: 6px;
  overflow: hidden;
  background: var(--el-fill-color);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: zoom-in;
}

.media-thumb :deep(.el-image) {
  width: 100%;
  height: 100%;
  display: block;
}

.media-thumb :deep(img) {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.media-cell__body {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.media-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--el-text-color-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.media-alt {
  font-size: 11px;
  color: var(--el-text-color-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.media-meta {
  font-size: 12px;
  color: var(--el-text-color-regular);
}

.table-loading {
  padding: 28px 0;
  text-align: center;
  font-size: 13px;
  color: var(--el-text-color-secondary);
}

.media-pagination {
  display: flex;
  justify-content: flex-end;
  margin-top: 14px;
}

.side-thumb {
  border: 1px solid var(--el-border-color-light);
  border-radius: var(--el-border-radius-base);
  overflow: hidden;
  height: 150px;
  background: var(--el-fill-color-light);
  display: flex;
  align-items: center;
  justify-content: center;
}

.side-thumb img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  display: block;
}

.side-file {
  font-size: 12px;
  color: var(--el-text-color-regular);
  margin-top: 8px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.format-buttons {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  margin-top: 12px;
}

.format-buttons .el-button {
  margin-left: 0;
  justify-content: flex-start;
}

.check-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.check-list li {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  font-size: 12px;
  line-height: 1.5;
  color: var(--el-text-color-regular);
}

.check-list .el-icon {
  color: var(--el-color-success);
  margin-top: 2px;
  flex: none;
}

.check-sub {
  font-size: 11px;
  color: var(--el-text-color-secondary);
}

.preview-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 20px;
  align-items: start;
}

@media (max-width: 760px) {
  .preview-layout {
    grid-template-columns: 1fr;
  }
}

.preview-image-wrap {
  background:
    linear-gradient(45deg, #f2f3f5 25%, transparent 25%, transparent 75%, #f2f3f5 75%) 0 0 / 20px 20px,
    linear-gradient(45deg, #f2f3f5 25%, #fff 25%, #fff 75%, #f2f3f5 75%) 10px 10px / 20px 20px;
  border: 1px solid var(--el-border-color-light);
  border-radius: var(--el-border-radius-base);
  padding: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 240px;
}

.preview-image {
  max-width: 100%;
  max-height: 420px;
  border-radius: 4px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.1);
}

.preview-alt {
  margin-top: 14px;
}

.preview-alt label {
  display: block;
  margin-bottom: 6px;
  font-size: 12px;
  color: var(--el-text-color-regular);
}

.preview-formats {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-top: 12px;
}

.preview-formats .el-button {
  margin-left: 0;
}

.link-preview {
  font-size: 11px;
  color: var(--el-text-color-regular);
  background: var(--el-fill-color-light);
  padding: 8px 10px;
  border-radius: 6px;
  margin-top: 10px;
  word-break: break-all;
  line-height: 1.5;
}

.ref-list {
  border: 1px solid var(--el-border-color-light);
  border-radius: var(--el-border-radius-base);
  overflow: hidden;
  margin-top: 12px;
}

.ref-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--el-border-color-lighter);
  font-size: 12px;
}

.ref-item:last-child {
  border-bottom: 0;
}

.ref-icon {
  margin-top: 2px;
  flex: none;
  color: var(--el-text-color-secondary);
}

.ref-body {
  min-width: 0;
  flex: 1 1 auto;
}

.ref-sub {
  font-size: 11px;
  color: var(--el-text-color-secondary);
}

.ref-edit {
  flex: none;
}

.force-check {
  margin-top: 14px;
  height: auto;
  white-space: normal;
  align-items: flex-start;
}

.force-check :deep(.el-checkbox__label) {
  white-space: normal;
  line-height: 1.5;
  color: var(--el-color-danger);
}

@media (max-width: 1050px) {
  .media-layout {
    grid-template-columns: 1fr;
  }
}
</style>
