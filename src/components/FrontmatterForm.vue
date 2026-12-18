<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { Picture } from '@element-plus/icons-vue'
import TagInput from './TagInput.vue'
import MediaPickerDialog from './MediaPickerDialog.vue'
import { useUiStore } from '@/store/modules/cmsUi'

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

function numberValue(field: ContractField): number | undefined {
  const value = valueOf(field)
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value)
  return undefined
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

function setBoolean(name: string, value: boolean | string | number) {
  updateField(name, Boolean(value))
}

function setNumber(name: string, value: number | null | undefined) {
  updateField(name, typeof value === 'number' && Number.isFinite(value) ? value : null)
}

function setJson(field: ContractField, raw: string | number) {
  const text = String(raw)
  try {
    const parsed = JSON.parse(text)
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
  // Valaxy 1.0 的 cover 只接受单个图片 URL 字符串（写成 {src,...} 对象会让构建失败）。
  updateField('cover', media.publicUrl)
  showMediaPicker.value = false
  ui.toast('已设置封面')
}

function setCoverUrl(value: string) {
  const url = value.trim()
  updateField('cover', url || null)
}

function clearCover() {
  clearField('cover')
}

const visibleFields = computed(() => props.fields.filter((field) => field.name !== 'draft' && field.name !== 'cover'))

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
  <el-form class="frontmatter-form" label-position="top" @submit.prevent>
    <el-form-item
      v-for="field in visibleFields"
      :key="field.name"
      :label="field.label"
      :required="field.required"
      :error="errorFor(field.name)?.message"
      class="fm-item"
    >
      <template #label>
        <span class="fm-label">
          <span>{{ field.label }}</span>
          <span v-if="field.name === 'title' && field.max" class="fm-label__count">
            {{ stringValue(field).length }}/{{ field.max }}
          </span>
        </span>
      </template>

      <!-- status（含草稿开关） -->
      <template v-if="field.name === 'status'">
        <div class="fm-status-row">
          <el-select
            :id="`fm-${field.name}`"
            :model-value="stringValue(field)"
            class="fm-status-row__select"
            placeholder="请选择状态"
            :disabled="disabled"
            @change="setStatus(String($event || ''))"
          >
            <el-option v-for="value in field.values || []" :key="value" :label="value" :value="value" />
          </el-select>
          <el-checkbox
            v-if="draftToggleAvailable"
            :model-value="isDraft"
            :disabled="disabled"
            @change="toggleDraft(Boolean($event))"
          >
            草稿 draft
          </el-checkbox>
        </div>
      </template>

      <!-- enum -->
      <template v-else-if="field.type === 'enum'">
        <el-select
          :id="`fm-${field.name}`"
          :model-value="stringValue(field)"
          class="cms-w-full"
          placeholder="未设置"
          :disabled="disabled"
          @change="updateField(field.name, $event || null)"
        >
          <el-option label="未设置" value="" />
          <el-option v-for="value in field.values || []" :key="value" :label="value" :value="value" />
        </el-select>
      </template>

      <!-- boolean -->
      <template v-else-if="field.type === 'boolean'">
        <div class="fm-switch-row">
          <el-switch
            :id="`fm-${field.name}`"
            :model-value="boolValue(field)"
            :disabled="disabled"
            @change="setBoolean(field.name, $event)"
          />
          <span class="fm-switch-row__label">启用</span>
        </div>
      </template>

      <!-- string[] -->
      <template v-else-if="field.type === 'string[]'">
        <TagInput
          :model-value="arrayValue(field)"
          :suggestions="field.name === 'tags' ? knownTags || [] : field.name === 'categories' ? knownCategories || [] : []"
          :invalid-values="invalidTokens(field.name, arrayValue(field))"
          :disabled="disabled"
          @update:model-value="setArray(field.name, $event)"
        />
        <div v-if="invalidTokens(field.name, arrayValue(field)).length" class="fm-msg fm-msg--error">
          {{ invalidTokens(field.name, arrayValue(field)).join('、') }} 不在受控词表中；提交会被 L-06 阻断
        </div>
      </template>

      <!-- object -->
      <template v-else-if="field.type === 'object'">
        <el-input
          :id="`fm-${field.name}`"
          type="textarea"
          :rows="4"
          :model-value="JSON.stringify(valueOf(field) ?? {}, null, 2)"
          :disabled="disabled"
          class="fm-json cms-w-full"
          @change="setJson(field, $event)"
        />
        <div v-if="jsonErrors[field.name]" class="fm-msg fm-msg--error">{{ jsonErrors[field.name] }}</div>
      </template>

      <!-- description / text -->
      <template v-else-if="field.name === 'description' || field.type === 'text'">
        <el-input
          :id="`fm-${field.name}`"
          type="textarea"
          :rows="field.name === 'description' ? 3 : 2"
          :model-value="stringValue(field)"
          :disabled="disabled"
          class="cms-w-full"
          @input="updateField(field.name, $event)"
        />
        <div
          v-if="field.name === 'description'"
          class="fm-msg"
          :class="{ 'fm-msg--error': stringValue(field).length > (field.max || 160) }"
        >
          {{ charCountLabel(field) }}
        </div>
      </template>

      <!-- number -->
      <template v-else-if="field.type === 'number'">
        <el-input-number
          :id="`fm-${field.name}`"
          :model-value="numberValue(field)"
          :disabled="disabled"
          controls-position="right"
          class="fm-number"
          @update:model-value="setNumber(field.name, $event)"
        />
      </template>

      <!-- string / date / datetime -->
      <template v-else>
        <el-input
          :id="`fm-${field.name}`"
          :model-value="stringValue(field)"
          :disabled="disabled"
          :placeholder="field.name === 'date' ? 'YYYY-MM-DD HH:mm' : field.name === 'slug' ? 'kebab-case' : ''"
          :class="{ 'cms-mono': field.name === 'slug' || field.name === 'date' }"
          @input="updateField(field.name, $event)"
        />
      </template>

      <div v-if="field.hint" class="fm-msg">{{ field.hint }}</div>
      <div v-if="warningFor(field.name) && !errorFor(field.name)" class="fm-msg fm-msg--warn">
        {{ warningFor(field.name)?.message }}
      </div>
    </el-form-item>

    <el-form-item v-if="draftToggleAvailable && !fields.some((field) => field.name === 'status')">
      <el-checkbox :model-value="isDraft" :disabled="disabled" @change="toggleDraft(Boolean($event))">
        草稿 draft
      </el-checkbox>
    </el-form-item>

    <el-form-item v-if="coverField" label="封面 cover" class="fm-cover">
      <div class="fm-cover__body">
        <div class="fm-cover__preview" :class="{ 'is-empty': !coverValue?.src }">
          <img v-if="coverValue?.src" :src="coverValue.src" alt="封面" />
          <div v-else class="fm-cover__placeholder">
            <el-icon :size="26"><Picture /></el-icon>
            <span>未设置封面</span>
          </div>
        </div>
        <div v-if="coverValue?.src" class="fm-cover__meta">
          <span>来自图片库 / 外部 URL</span>
        </div>
        <div class="fm-cover__actions">
          <el-button size="small" :icon="Picture" :disabled="disabled" @click="showMediaPicker = true">
            从图片库选
          </el-button>
          <el-button v-if="coverValue?.src" size="small" :disabled="disabled" @click="clearCover">清除封面</el-button>
        </div>
        <el-input
          :model-value="coverValue?.src || ''"
          placeholder="https://... 或 /demo-media/...（单个图片 URL）"
          :disabled="disabled"
          clearable
          class="cms-mt-sm"
          @update:model-value="setCoverUrl(String($event || ''))"
        />
        <div class="fm-msg">
          封面写入 frontmatter.cover，值是<strong>单个图片 URL 字符串</strong>（Valaxy 1.0 要求）；不要再写成
          src/width/height/alt 对象，否则构建会报 path.replace is not a function。
        </div>
      </div>
    </el-form-item>

    <MediaPickerDialog
      :open="showMediaPicker"
      title="选择封面图片"
      @close="showMediaPicker = false"
      @select="chooseCover"
    />
  </el-form>
</template>

<style scoped>
.frontmatter-form :deep(.el-form-item) {
  margin-bottom: 22px;
}

.frontmatter-form :deep(.el-form-item--label-top .el-form-item__label) {
  display: flex;
  align-items: center;
  width: 100%;
}

.fm-label {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 1 1 auto;
  min-width: 0;
}

.fm-label__count {
  margin-left: auto;
  font-weight: 400;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.fm-status-row {
  display: flex;
  gap: 12px;
  align-items: center;
  width: 100%;
}

.fm-status-row__select {
  flex: 1 1 auto;
  min-width: 0;
}

.fm-switch-row {
  display: flex;
  gap: 8px;
  align-items: center;
}

.fm-switch-row__label {
  font-size: 13px;
  color: var(--el-text-color-regular);
}

.fm-number {
  width: 180px;
  max-width: 100%;
}

.fm-msg {
  width: 100%;
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--el-text-color-secondary);
}

.fm-msg--warn {
  color: var(--el-color-warning);
}

.fm-msg--error {
  color: var(--el-color-danger);
}

.fm-json :deep(.el-textarea__inner) {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
}

.fm-cover__body {
  width: 100%;
  min-width: 0;
}

.fm-cover__preview {
  border: 1px solid var(--el-border-color-light);
  border-radius: var(--el-border-radius-base);
  overflow: hidden;
  background: var(--el-fill-color-light);
  height: 126px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.fm-cover__preview.is-empty {
  border-style: dashed;
}

.fm-cover__preview img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.fm-cover__placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.fm-cover__meta {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  display: flex;
  gap: 10px;
  margin-top: 6px;
}

.fm-cover__actions {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}

.fm-cover__actions :deep(.el-button + .el-button) {
  margin-left: 0;
}
</style>
