<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import {
  UploadCloud,
  Search,
  RefreshCw,
  Images,
  Image as ImageIcon,
  Copy,
  Trash2,
  Eye,
  X,
  ChevronLeft,
  ChevronRight,
  TriangleAlert,
  CircleCheck,
  Filter,
  LoaderCircle,
  CloudOff,
  ShieldCheck,
  Maximize2,
  Link as LinkIcon,
  Code2,
  Check,
  Download,
} from 'lucide-vue-next'
import { API_BASE, api, formatBytes, formatDate, uploadToCos } from '@/api/client'
import { useUiStore } from '@/stores/ui'
import { useWorkspaceStore } from '@/stores/workspace'
import BaseModal from '@/components/BaseModal.vue'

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
  <div>
    <div class="page-head">
      <div>
        <h1>图片库</h1>
        <p>图片存腾讯云 COS（公有读私有写），不入仓库；路径由服务端生成防覆盖；删除前做正文与 cover 的引用检查。</p>
        <div class="page-spec">M-01 ~ M-07 / G8 G10 / 队列 {{ usage.count }} 张 · {{ formatBytes(usage.bytes) }}</div>
      </div>
      <div class="page-actions">
        <button class="btn gho" type="button" :disabled="!usage.count" title="导出包含已删除记录的媒体台账 CSV，用于 COS 备份补偿" @click="exportLedger">
          <Download :size="15" /> 导出台账
        </button>
        <button class="btn gho" type="button" :disabled="!usage.count" @click="unusedOnly = !unusedOnly; search()">
          <Filter :size="15" /> {{ unusedOnly ? '查看全部' : '筛选未引用' }}
        </button>
        <button class="btn pri" type="button" :disabled="!config.configured" @click="pickFiles">
          <UploadCloud :size="15" /> 上传图片
        </button>
      </div>
    </div>

    <div v-if="!config.configured" class="alert o">
      <CloudOff :size="18" class="ico" />
      <div><b>COS 尚未配置</b> 图片上传和缩略图回读不可用。请先到系统设置填写 COS 的 SecretId、SecretKey、Bucket、Region 与自定义访问域名。</div>
      <RouterLink to="/settings" class="btn sm gho" style="margin-left: auto">去配置</RouterLink>
    </div>
    <div v-if="error" class="alert r">
      <TriangleAlert :size="18" class="ico" /> {{ error }}
      <button class="btn sm gho" type="button" style="margin-left: auto" @click="load">重试</button>
    </div>
    <div v-if="config.demo" class="alert b">
      <Images :size="18" class="ico" />
      <div><b>演示模式</b> 上传图片以内存中的 data URL 保存，刷新页面后仍然可见，但重启本地服务会清空；不会连接真实 COS。</div>
    </div>

    <div class="media-layout">
      <div class="media-main">
        <div
          class="upload-zone"
          :class="{ active: dragActive, disabled: !config.configured }"
          @click="config.configured && pickFiles()"
          @dragenter.prevent="dragActive = true"
          @dragover.prevent="dragActive = true"
          @dragleave.prevent="dragActive = false"
          @drop="onDrop"
        >
          <UploadCloud :size="30" />
          <div class="upload-title">拖拽图片到此处，点击选择，或直接粘贴剪贴板图片</div>
          <div class="upload-sub">
            支持 {{ (config.allowedTypes || []).map((type: string) => type.replace('image/', '')).join(' / ') }}，单文件 ≤ {{ config.maxSizeMb }}MB · SVG 已禁用（XSS）
          </div>
        </div>
        <input ref="fileInput" type="file" hidden multiple :accept="accept" @change="onFileChange" />

        <div v-if="uploads.length" class="upload-panel">
          <div v-for="task in uploads" :key="task.id" class="upload-task">
            <div class="upload-task-head">
              <span class="upload-name">{{ task.name }}</span>
              <span class="upload-size">{{ formatBytes(task.size) }}</span>
              <span class="spacer" />
              <span v-if="task.state === 'error'" class="tag r">失败</span>
              <span v-else-if="task.state === 'done'" class="tag g">完成</span>
              <button v-if="task.state === 'error' || task.state === 'done'" class="icon-btn" type="button" style="width: 22px; height: 22px" @click="uploads = uploads.filter((entry) => entry.id !== task.id)">
                <X :size="13" />
              </button>
            </div>
            <div class="upload-progress-track" v-if="task.state !== 'error' && task.state !== 'done'">
              <div class="upload-progress-bar" :style="{ width: `${task.progress}%` }" />
            </div>
            <div class="upload-task-foot">
              <span :class="{ 'tip err': task.state === 'error' }">{{ task.error || uploadStateLabel(task) }}</span>
            </div>
          </div>
        </div>

        <div class="media-card card">
          <div class="filter-row" style="margin-bottom: 14px">
            <div class="search-box">
              <Search :size="15" />
              <input v-model="q" class="inp sm" placeholder="搜索文件名 / alt / COS key" @keyup.enter="search" />
            </div>
            <button class="btn gho sm" type="button" @click="search">搜索</button>
            <label class="check-filter"><input v-model="unusedOnly" type="checkbox" @change="search" /> 仅未被引用</label>
            <button class="btn gho sm" type="button" @click="reset">重置</button>
            <span class="spacer" />
            <span class="filter-count">共 {{ total }} 张</span>
          </div>

          <div v-if="loading && !items.length" class="loading-block"><span class="spinner" /> 加载图片库…</div>
          <div v-else-if="!items.length" class="empty">
            <Images :size="38" class="ico" />
            <b>{{ unusedOnly ? '没有未被引用的图片' : '还没有图片' }}</b>
            <span>上传一张图片，或调整搜索条件。</span>
            <div style="margin-top: 14px"><button class="btn pri sm" type="button" :disabled="!config.configured" @click="pickFiles"><UploadCloud :size="14" /> 上传图片</button></div>
          </div>
          <div v-else class="media-grid">
            <div
              v-for="item in items"
              :key="item.id"
              class="media-item"
              :class="{ selected: selected?.id === item.id }"
              @click="setSelected(item)"
            >
              <div class="thumb" @click.stop="openPreview(item)">
                <img :src="item.publicUrl" :alt="imageAlt(item)" loading="lazy" />
                <span class="ref-badge" :class="{ zero: !item.refCount }">{{ item.refCount ? `被 ${item.refCount} 处引用` : '未被引用' }}</span>
                <span class="thumb-zoom"><Maximize2 :size="14" /></span>
              </div>
              <div class="item-body">
                <div class="item-name" :title="item.originalName">{{ item.originalName }}</div>
                <div class="item-meta">
                  <span>{{ item.width || '—' }}×{{ item.height || '—' }}</span>
                  <span>·</span>
                  <span>{{ formatBytes(item.bytes) }}</span>
                </div>
                <div class="item-meta">
                  <span>{{ formatDate(item.uploadedAt) }}</span>
                  <span v-if="item.alt">· {{ item.alt }}</span>
                </div>
              </div>
              <div class="item-ops">
                <button class="btn xs gho" type="button" title="复制 Markdown 链接" @click.stop="copyFormat(item, 'markdown')">
                  <Copy :size="13" /> MD
                </button>
                <button class="btn xs gho" type="button" title="预览大图与四种链接格式" @click.stop="openPreview(item)">
                  <Eye :size="13" /> 预览
                </button>
                <button class="btn xs gho" type="button" style="color: var(--error)" title="删除" @click.stop="openDelete(item)">
                  <Trash2 :size="13" />
                </button>
              </div>
            </div>
          </div>
          <div v-if="totalPages > 1" class="pagination">
            <span>每页 {{ pageSize }} 张</span>
            <button type="button" :disabled="page <= 1" @click="goPage(page - 1)"><ChevronLeft :size="15" /></button>
            <span class="page-info">{{ page }} / {{ totalPages }}</span>
            <button type="button" :disabled="page >= totalPages" @click="goPage(page + 1)"><ChevronRight :size="15" /></button>
          </div>
        </div>
      </div>

      <aside class="media-side">
        <div class="card compact side-card">
          <div class="card-head" style="margin-bottom: 12px"><LinkIcon :size="17" class="ico" /> 复制格式</div>
          <div v-if="!selected" class="small muted">选择一张图片后可复制四种链接格式。</div>
          <template v-else>
            <div class="side-thumb"><img :src="selected.publicUrl" :alt="imageAlt(selected)" /></div>
            <div class="side-file mono">{{ selected.originalName }}</div>
            <div class="format-buttons">
              <button class="btn sm gho" type="button" @click="copyFormat(selected, 'markdown')"><Copy :size="14" /> Markdown ![alt](url)</button>
              <button class="btn sm gho" type="button" @click="copyFormat(selected, 'html')"><Code2 :size="14" /> HTML &lt;img&gt;</button>
              <button class="btn sm gho" type="button" @click="copyFormat(selected, 'url')"><LinkIcon :size="14" /> 纯 URL</button>
              <button class="btn sm gho" type="button" @click="copyFormat(selected, 'widthHeight')"><Maximize2 :size="14" /> Markdown + 宽高</button>
            </div>
            <div class="tip mt3">alt 默认取文件名去扩展名；在预览弹窗里可以修改本次复制使用的 alt。</div>
          </template>
        </div>

        <div class="card compact side-card">
          <div class="card-head" style="margin-bottom: 10px"><ShieldCheck :size="17" class="ico" /> 上传安全</div>
          <ul class="check-list">
            <li><span class="ico" style="color: var(--success)"><CircleCheck :size="14" /></span><div>COS Key 由服务端生成<div class="cell-sub">客户端无法指定上传路径（防覆盖）</div></div></li>
            <li><span class="ico" style="color: var(--success)"><CircleCheck :size="14" /></span><div>STS 临时密钥只授予上传权限<div class="cell-sub">不含 DeleteObject；签名由服务端生成</div></div></li>
            <li><span class="ico" style="color: var(--success)"><CircleCheck :size="14" /></span><div>大小 / 类型写入 STS policy condition<div class="cell-sub">超限由 COS 返回 403</div></div></li>
            <li><span class="ico" style="color: var(--success)"><CircleCheck :size="14" /></span><div>浏览器直传 COS<div class="cell-sub">规避云函数 413 请求体限制</div></div></li>
          </ul>
        </div>

        <div class="card compact side-card">
          <div class="card-head" style="margin-bottom: 10px"><UploadCloud :size="17" class="ico" /> 用量</div>
          <div class="kv-list">
            <div class="kv-row"><span>对象数量</span><b>{{ usage.count }}</b></div>
            <div class="kv-row"><span>占用存储</span><b>{{ formatBytes(usage.bytes) }}</b></div>
            <div class="kv-row"><span>未被引用</span><b :style="{ color: usage.count && items.some((item) => !item.refCount) ? 'var(--warning)' : 'var(--success)' }">{{ items.filter((item) => !item.refCount).length }}</b></div>
            <div class="kv-row"><span>上传状态</span><b>{{ isBusy ? '上传中' : config.configured ? '可用' : '未配置' }}</b></div>
          </div>
          <div class="tip mt3">图片不入 Git；建议开启 COS 版本控制并定期导出媒体台账作为备份。</div>
        </div>
      </aside>
    </div>

    <BaseModal :open="previewOpen" :title="previewItem?.originalName || '图片预览'" wide @close="previewOpen = false">
      <template #icon><ImageIcon :size="18" style="color: var(--theme)" /></template>
      <div v-if="previewItem" class="preview-layout">
        <div class="preview-image-wrap">
          <img class="preview-image" :src="previewItem.publicUrl" :alt="imageAlt(previewItem)" />
        </div>
        <div class="preview-info">
          <div class="kv-list">
            <div class="kv-row"><span>尺寸</span><b>{{ previewItem.width || '—' }} × {{ previewItem.height || '—' }}</b></div>
            <div class="kv-row"><span>大小</span><b>{{ formatBytes(previewItem.bytes) }}</b></div>
            <div class="kv-row"><span>上传时间</span><b>{{ formatDate(previewItem.uploadedAt, true) }}</b></div>
            <div class="kv-row"><span>引用</span><b>{{ previewItem.refCount || 0 }} 处</b></div>
            <div class="kv-row"><span>COS Key</span><b class="mono" style="font-size: 10.5px">{{ previewItem.cosKey }}</b></div>
          </div>
          <div class="field" style="margin-top: 14px">
            <label for="preview-alt">alt（仅影响本次复制）</label>
            <input id="preview-alt" v-model="previewAlt" class="inp" />
          </div>
          <div class="format-list">
            <button class="btn sm gho" type="button" @click="copyFormat(previewItem, 'markdown', previewAlt)"><Copy :size="14" /> Markdown</button>
            <button class="btn sm gho" type="button" @click="copyFormat(previewItem, 'html', previewAlt)"><Code2 :size="14" /> HTML</button>
            <button class="btn sm gho" type="button" @click="copyFormat(previewItem, 'url', previewAlt)"><LinkIcon :size="14" /> 纯 URL</button>
            <button class="btn sm gho" type="button" @click="copyFormat(previewItem, 'widthHeight', previewAlt)"><Maximize2 :size="14" /> 带宽高</button>
          </div>
          <div class="link-preview mono">{{ buildLinks(previewItem, previewAlt).markdown }}</div>
        </div>
      </div>
      <template #footer>
        <button class="btn gho" type="button" @click="previewOpen = false">关闭</button>
      </template>
    </BaseModal>

    <BaseModal :open="deleteOpen" title="图片正在被引用" @close="deleteOpen = false">
      <template #icon><TriangleAlert :size="18" style="color: var(--error)" /></template>
      <div v-if="deleteTarget" class="delete-body">
        <div class="alert o">
          <TriangleAlert :size="18" class="ico" />
          <div>
            <b>删除会产生 {{ deleteRefs.length }} 处死链</b>
            引用检查（M-04 / G10）在正文与封面中发现该 URL，默认拒绝删除。
          </div>
        </div>
        <div class="ref-list">
          <div v-for="(ref, index) in deleteRefs" :key="`${ref.path}-${ref.line || 'fm'}-${index}`" class="ref-item">
            <FileText :size="14" />
            <div style="min-width: 0">
              <div class="mono">{{ ref.path }}</div>
              <div class="cell-sub">{{ refKind(ref) }}</div>
            </div>
            <RouterLink :to="{ path: '/posts/edit', query: { path: ref.path } }" class="btn xs gho" style="margin-left: auto" @click="deleteOpen = false">去编辑</RouterLink>
          </div>
        </div>
        <label class="force-check">
          <input v-model="deleteChecked" type="checkbox" />
          我已知悉将产生死链，仍要强制删除（写入审计日志）
        </label>
      </div>
      <template #footer>
        <button class="btn gho" type="button" :disabled="deleting" @click="deleteOpen = false">取消</button>
        <button class="btn dan" type="button" :disabled="!deleteChecked || deleting" @click="deleteMedia(deleteTarget, true)">
          <LoaderCircle v-if="deleting" :size="14" class="spin" /><Trash2 v-else :size="14" /> 强制删除
        </button>
      </template>
    </BaseModal>
  </div>
</template>

<style scoped>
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
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.side-card {
  margin: 0;
}

.upload-zone {
  border: 2px dashed var(--border);
  border-radius: var(--r-lg);
  background: #fbfcfe;
  padding: 24px;
  text-align: center;
  color: var(--text2);
  cursor: pointer;
  transition: 0.15s;
  margin-bottom: 14px;
}

.upload-zone:hover,
.upload-zone.active {
  border-color: var(--theme);
  background: var(--theme-light);
  color: var(--theme);
}

.upload-zone.disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.upload-title {
  font-size: 13px;
  margin-top: 6px;
  font-weight: 500;
}

.upload-sub {
  font-size: 11px;
  color: var(--text3);
  margin-top: 4px;
}

.upload-panel {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: var(--r-lg);
  padding: 10px 12px;
  margin-bottom: 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.upload-task {
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border-soft);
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
  color: var(--text3);
}

.upload-progress-track {
  height: 5px;
  border-radius: 3px;
  background: var(--border-soft);
  overflow: hidden;
  margin-top: 5px;
}

.upload-progress-bar {
  height: 100%;
  background: var(--theme);
  transition: width 0.2s;
}

.upload-task-foot {
  margin-top: 3px;
  font-size: 11px;
  color: var(--text3);
}

.media-card {
  margin: 0;
}

.search-box {
  display: flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  padding: 0 8px;
  color: var(--text3);
  background: #fff;
}

.search-box .inp {
  border: 0;
  outline: 0;
  height: 28px;
  width: 210px;
  padding: 0;
}

.check-filter {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--text2);
  cursor: pointer;
}

.media-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
}

@media (max-width: 1350px) {
  .media-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@media (max-width: 1050px) {
  .media-layout {
    grid-template-columns: 1fr;
  }

  .media-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@media (max-width: 720px) {
  .media-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.media-item {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: var(--r-lg);
  overflow: hidden;
  transition: 0.15s;
  min-width: 0;
}

.media-item:hover {
  border-color: #d4d9e6;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.08);
}

.media-item.selected {
  border-color: var(--theme);
  box-shadow: 0 0 0 2px rgba(65, 95, 255, 0.12);
}

.thumb {
  position: relative;
  height: 130px;
  background: #f2f3f5;
  overflow: hidden;
  cursor: zoom-in;
}

.thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.ref-badge {
  position: absolute;
  top: 8px;
  right: 8px;
  background: rgba(0, 0, 0, 0.58);
  color: #fff;
  font-size: 10px;
  padding: 2px 7px;
  border-radius: 12px;
  backdrop-filter: blur(3px);
}

.ref-badge.zero {
  background: rgba(126, 136, 150, 0.82);
}

.thumb-zoom {
  position: absolute;
  bottom: 8px;
  right: 8px;
  width: 25px;
  height: 25px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.45);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  opacity: 0;
  transition: 0.15s;
}

.thumb:hover .thumb-zoom {
  opacity: 1;
}

.item-body {
  padding: 10px 10px 5px;
}

.item-name {
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.item-meta {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
  font-size: 10.5px;
  color: var(--text3);
  margin-top: 3px;
  line-height: 1.4;
}

.item-ops {
  display: flex;
  gap: 4px;
  padding: 6px 8px 9px;
}

.item-ops .btn {
  flex: 1;
  padding-left: 5px;
  padding-right: 5px;
}

.item-ops .btn:last-child {
  flex: 0 0 26px;
}

.page-info {
  padding: 0 4px;
}

.side-thumb {
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  overflow: hidden;
  height: 150px;
  background: #f2f3f5;
  display: flex;
  align-items: center;
  justify-content: center;
}

.side-thumb img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

.side-file {
  font-size: 11px;
  color: var(--text2);
  margin-top: 7px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.format-buttons {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin-top: 12px;
}

.format-buttons .btn {
  justify-content: flex-start;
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
  border: 1px solid var(--border);
  border-radius: var(--r-md);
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

.preview-info .format-list {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 7px;
}

.link-preview {
  font-size: 10.5px;
  color: var(--text2);
  background: var(--bg);
  padding: 8px 10px;
  border-radius: 6px;
  margin-top: 10px;
  word-break: break-all;
  line-height: 1.5;
}

.delete-body .ref-list {
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  overflow: hidden;
  margin-top: 12px;
}

.ref-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border-soft);
  font-size: 12px;
}

.ref-item:last-child {
  border-bottom: 0;
}

.force-check {
  display: flex;
  gap: 7px;
  align-items: flex-start;
  margin-top: 14px;
  font-size: 12px;
  color: var(--error);
  line-height: 1.55;
  cursor: pointer;
}

.spin {
  animation: spin 0.8s linear infinite;
}
</style>
