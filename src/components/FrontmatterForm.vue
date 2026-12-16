<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { Image as ImageIcon, X } from 'lucide-vue-next'
import TagInput from './TagInput.vue'
import MediaPickerDialog from './MediaPickerDialog.vue'
import { useUiStore } from '@/stores/ui'
import { formatBytes } from '@/api/client'

export interface ContractField {
  name: string
  label: string
  type: string
  required?: boolean
  min?: number
  max?: number
  pattern?: string
  values?: string[]
  default?: unknown
  hint?: string
  builtin?: boolean
}

const props = withDefaults(
  defineProps<{
    modelValue: Record<string, any>
    fields: ContractField[]
    errors?: Array<{ field?: string; message: string; code?: string }>
    warnings?: Array<{ field?: string; message: string; code?: string }>
    knownTags?: string[] | null
    knownCategories?: string[] | null
    disabled?: boolean
  }>(),
  { errors: () => [], warnings: () => [], knownTags: null, knownCategories: null, disabled: false },
)
const emit = defineEmits<{ 'update:modelValue': [value: Record<string, any>] }>()
const ui = useUiStore()
const showMediaPicker = ref(false)
const jsonErrors = reactive<Record<string, string>>({})

function updateField(name: string, value: unknown) {
  emit('update:modelValue', { ...props.modelValue, [name]: value })
}

function clearField(name: string) {
  emit('update:modelValue', { ...props.modelValue, [name]: null })
}

function errorFor(name: string) {
  return props.errors.find((item) => item.field === name)
}

function warningFor(name: string) {
  return props.warnings.find((item) => item.field === name)
}

function valueOf(field: ContractField) {
  return props.modelValue?.[field.name]
}

function stringValue(field: ContractField): string {
  const value = valueOf(field)
  if (value === undefined || value === null) return ''
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function arrayValue(field: ContractField): string[] {
  const value = valueOf(field)
  if (Array.isArray(value)) return value.map(String)
  // Valaxy 模板允许 categories: Valaxy 笔记 这种标量。这里仅在 UI 中表现为
  // 单标签；用户不编辑就不会写回数组，避免产生额外 diff。
  return typeof value === 'string' && value.trim() ? [value.trim()] : []
}

function boolValue(field: ContractField): boolean {
  return Boolean(valueOf(field))
}

const draftToggleAvailable = computed(() => props.fields.some((field) => field.name === 'status' || field.name === 'draft'))
const isDraft = computed(() => {
  const fm = props.modelValue || {}
  if (fm.draft === true) return true
  if (fm.draft === false) return false
  return fm.status === 'draft'
})

function toggleDraft(checked: boolean) {
  const next: Record<string, any> = { ...props.modelValue }
  if (props.fields.some((field) => field.name === 'draft')) next.draft = checked
  if (props.fields.some((field) => field.name === 'status')) {
    if (checked) next.status = 'draft'
    else if (!next.status || next.status === 'draft') next.status = 'published'
  }
  emit('update:modelValue', next)
}

function setStatus(value: string) {
  const next: Record<string, any> = { ...props.modelValue, status: value }
  if (props.fields.some((field) => field.name === 'draft')) next.draft = value === 'draft'
  emit('update:modelValue', next)
}

function setArray(name: string, value: string[]) {
  updateField(name, value)
}

function setBoolean(name: string, event: Event) {
  updateField(name, (event.target as HTMLInputElement).checked)
}

function setJson(field: ContractField, event: Event) {
  const raw = (event.target as HTMLTextAreaElement).value
  try {
    const parsed = JSON.parse(raw)
    jsonErrors[field.name] = ''
    updateField(field.name, parsed)
  } catch (error) {
    jsonErrors[field.name] = `JSON 解析失败：${(error as Error).message}`
  }
}

const coverField = computed(() => props.fields.find((field) => field.name === 'cover'))
const coverValue = computed<any>(() => {
  const value = props.modelValue?.cover
  if (!value) return null
  if (typeof value === 'string') return { src: value }
  return typeof value === 'object' ? value : null
})

function chooseCover(media: any) {
  updateField('cover', {
    src: media.publicUrl,
    width: media.width,
    height: media.height,
    alt: media.alt || media.originalName?.replace(/\.[^.]+$/, '') || '',
  })
  showMediaPicker.value = false
  ui.toast('已设置封面')
}

function setCoverAlt(alt: string) {
  updateField('cover', { ...(coverValue.value || {}), alt })
}

function clearCover() {
  clearField('cover')
}

const visibleFields = computed(() =>
  props.fields.filter((field) => field.name !== 'draft' && !(field.name === 'cover' && field.type === 'object')),
)

function inputType(field: ContractField) {
  if (field.type === 'number') return 'number'
  return 'text'
}

function charCountLabel(field: ContractField) {
  const value = valueOf(field)
  const length = typeof value === 'string' ? value.length : 0
  if (field.max && field.min) return `${length} / ${field.min}–${field.max}`
  if (field.max) return `${length} / ${field.max}`
  return `${length} 字符`
}

function invalidTokens(fieldName: string, list: string[]): string[] {
  const known = fieldName === 'tags' ? props.knownTags : fieldName === 'categories' ? props.knownCategories : null
  if (!known) return []
  return list.filter((item) => !known.includes(item))
}
</script>

<template>
  <div class="frontmatter-form">
    <div v-for="field in visibleFields" :key="field.name" class="field" :class="{ 'has-error': errorFor(field.name) }">
      <label :for="`fm-${field.name}`">
        {{ field.label }}
        <span v-if="field.required" class="req">*</span>
        <span v-if="field.name === 'title' && field.max" class="field-max">{{ stringValue(field).length }}/{{ field.max }}</span>
      </label>

      <!-- title / slug / date / string -->
      <template v-if="field.name === 'status'">
        <div class="status-row">
          <select
            :id="`fm-${field.name}`"
            class="inp"
            :value="stringValue(field)"
            :disabled="disabled"
            @change="setStatus(($event.target as HTMLSelectElement).value)"
          >
            <option disabled value="">请选择状态</option>
            <option v-for="value in field.values || []" :key="value" :value="value">{{ value }}</option>
          </select>
          <label v-if="draftToggleAvailable" class="check-inline">
            <input type="checkbox" :checked="isDraft" :disabled="disabled" @change="toggleDraft(($event.target as HTMLInputElement).checked)" />
            草稿 draft
          </label>
        </div>
      </template>

      <template v-else-if="field.type === 'enum'">
        <select
          :id="`fm-${field.name}`"
          class="inp"
          :value="stringValue(field)"
          :disabled="disabled"
          @change="updateField(field.name, ($event.target as HTMLSelectElement).value || null)"
        >
          <option value="">未设置</option>
          <option v-for="value in field.values || []" :key="value" :value="value">{{ value }}</option>
        </select>
      </template>

      <template v-else-if="field.type === 'boolean'">
        <label class="check-inline">
          <input type="checkbox" :checked="boolValue(field)" :disabled="disabled" @change="setBoolean(field.name, $event)" />
          启用
        </label>
      </template>

      <template v-else-if="field.type === 'string[]'">
        <TagInput
          :model-value="arrayValue(field)"
          :suggestions="field.name === 'tags' ? knownTags || [] : field.name === 'categories' ? knownCategories || [] : []"
          :invalid-values="invalidTokens(field.name, arrayValue(field))"
          :disabled="disabled"
          @update:model-value="setArray(field.name, $event)"
        />
        <div v-if="invalidTokens(field.name, arrayValue(field)).length" class="tip err">
          {{ invalidTokens(field.name, arrayValue(field)).join('、') }} 不在受控词表中；提交会被 L-06 阻断
        </div>
      </template>

      <template v-else-if="field.type === 'object'">
        <textarea
          :id="`fm-${field.name}`"
          class="inp mono"
          rows="3"
          :value="JSON.stringify(valueOf(field) ?? {}, null, 2)"
          :disabled="disabled"
          @change="setJson(field, $event)"
        />
        <div v-if="jsonErrors[field.name]" class="tip err">{{ jsonErrors[field.name] }}</div>
      </template>

      <template v-else-if="field.name === 'description' || field.type === 'text'">
        <textarea
          :id="`fm-${field.name}`"
          class="inp"
          :rows="field.name === 'description' ? 3 : 2"
          :value="stringValue(field)"
          :disabled="disabled"
          @input="updateField(field.name, ($event.target as HTMLTextAreaElement).value)"
        />
        <div v-if="field.name === 'description'" class="tip" :class="{ err: stringValue(field).length > (field.max || 160) }">
          {{ charCountLabel(field) }}
        </div>
      </template>

      <template v-else>
        <input
          :id="`fm-${field.name}`"
          class="inp"
          :class="{ mono: field.name === 'slug' || field.name === 'date' }"
          :type="inputType(field)"
          :value="stringValue(field)"
          :disabled="disabled"
          :placeholder="field.name === 'date' ? 'YYYY-MM-DD HH:mm' : field.name === 'slug' ? 'kebab-case' : ''"
          @input="updateField(field.name, field.type === 'number' ? Number(($event.target as HTMLInputElement).value) : ($event.target as HTMLInputElement).value)"
        />
      </template>

      <div v-if="field.hint" class="tip">{{ field.hint }}</div>
      <div v-if="warningFor(field.name) && !errorFor(field.name)" class="tip warn">{{ warningFor(field.name)?.message }}</div>
      <div v-if="errorFor(field.name)" class="tip err">{{ errorFor(field.name)?.message }}</div>
    </div>

    <div v-if="draftToggleAvailable && !props.fields.some((field) => field.name === 'status')" class="field">
      <label class="check-inline">
        <input type="checkbox" :checked="isDraft" :disabled="disabled" @change="toggleDraft(($event.target as HTMLInputElement).checked)" />
        草稿 draft
      </label>
    </div>

    <div v-if="coverField" class="field cover-field">
      <label>封面 cover</label>
      <div class="cover-preview" :class="{ empty: !coverValue?.src }">
        <img v-if="coverValue?.src" :src="coverValue.src" :alt="coverValue.alt || '封面'" />
        <div v-else class="cover-placeholder">
          <ImageIcon :size="26" />
          <span>未设置封面</span>
        </div>
      </div>
      <div class="cover-meta" v-if="coverValue">
        <span v-if="coverValue.width || coverValue.height">{{ coverValue.width || '—' }} × {{ coverValue.height || '—' }}</span>
        <span v-if="coverValue.src">来自图片库 / 外部 URL</span>
      </div>
      <div class="cover-actions">
        <button class="btn sm gho" type="button" :disabled="disabled" @click="showMediaPicker = true">
          <ImageIcon :size="15" /> 从图片库选
        </button>
        <button v-if="coverValue?.src" class="btn sm gho" type="button" :disabled="disabled" @click="clearCover">
          清除封面
        </button>
      </div>
      <input
        v-if="coverValue?.src"
        class="inp sm mt2"
        :value="coverValue.alt || ''"
        placeholder="封面 alt 文本"
        :disabled="disabled"
        @input="setCoverAlt(($event.target as HTMLInputElement).value)"
      />
      <div class="tip">图片来自 COS，不进入 Git 仓库；封面对象写入 frontmatter.cover。</div>
    </div>

    <MediaPickerDialog
      :open="showMediaPicker"
      title="选择封面图片"
      @close="showMediaPicker = false"
      @select="chooseCover"
    />
  </div>
</template>

<style scoped>
.field-max {
  float: right;
  font-weight: 400;
  color: var(--text3);
  font-size: 11px;
}

.status-row {
  display: flex;
  gap: 10px;
  align-items: center;
}

.status-row .inp {
  flex: 1;
  min-width: 0;
}

.check-inline {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text2);
  cursor: pointer;
  margin: 0;
  white-space: nowrap;
  font-weight: 400;
}

.frontmatter-form .field {
  margin-bottom: 14px;
}

.frontmatter-form .field > label:not(.check-inline) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.tip.warn {
  color: #a25b00;
}

.cover-preview {
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  overflow: hidden;
  background: #f7f8fa;
  height: 126px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.cover-preview img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.cover-preview.empty {
  border-style: dashed;
}

.cover-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  color: var(--text3);
  font-size: 11px;
}

.cover-meta {
  font-size: 11px;
  color: var(--text3);
  display: flex;
  gap: 10px;
  margin-top: 5px;
}

.cover-actions {
  display: flex;
  gap: 6px;
  margin-top: 7px;
}

.frontmatter-form .field.has-error .inp {
  border-color: var(--error);
}
</style>
