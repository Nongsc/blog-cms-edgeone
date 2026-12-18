<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from 'vue'

const props = withDefaults(
  defineProps<{
    modelValue: string[]
    suggestions?: string[]
    placeholder?: string
    invalidValues?: string[]
    compact?: boolean
    disabled?: boolean
  }>(),
  { suggestions: () => [], placeholder: '输入后回车添加', invalidValues: () => [], compact: false, disabled: false },
)
const emit = defineEmits<{ 'update:modelValue': [value: string[]] }>()
const input = ref('')
const autocompleteRef = ref<any>(null)
let blurTimer: number | undefined

function cancelBlurTimer() {
  if (blurTimer !== undefined) {
    window.clearTimeout(blurTimer)
    blurTimer = undefined
  }
}

function add(raw: string) {
  if (props.disabled) return
  const value = String(raw ?? '').trim().replace(/,$/, '')
  if (!value) return
  if (!props.modelValue.includes(value)) emit('update:modelValue', [...props.modelValue, value])
  input.value = ''
  cancelBlurTimer()
}

function remove(index: number) {
  emit(
    'update:modelValue',
    props.modelValue.filter((_, current) => current !== index),
  )
}

/**
 * Enter 交给 el-autocomplete 处理：命中高亮建议时选中建议，否则通过
 * select-when-unmatched 触发 select 事件后添加原始输入；逗号与空输入退格在这里处理。
 */
function onKeydown(event: KeyboardEvent) {
  if (event.isComposing) return
  if (event.key === ',') {
    event.preventDefault()
    add(input.value)
  } else if (event.key === 'Backspace' && !input.value && props.modelValue.length) {
    remove(props.modelValue.length - 1)
  }
}

function onSelect(item: any) {
  add(String(item?.value ?? ''))
  nextTick(() => autocompleteRef.value?.close?.())
}

function onBlur() {
  cancelBlurTimer()
  if (!input.value) return
  // 点击建议项时 blur 先于 select 触发，延迟后再回退添加原始输入。
  blurTimer = window.setTimeout(() => {
    blurTimer = undefined
    if (input.value) add(input.value)
  }, 150)
}

function querySuggestions(query: string, callback: (items: Array<{ value: string }>) => void) {
  const keyword = String(query || '').trim().toLowerCase()
  const items = props.suggestions
    .filter((item) => !props.modelValue.includes(item))
    .filter((item) => !keyword || item.toLowerCase().includes(keyword))
    .map((value) => ({ value }))
  callback(items)
}

function isInvalid(value: string) {
  return props.invalidValues.includes(value)
}

onBeforeUnmount(cancelBlurTimer)
</script>

<template>
  <div class="tag-input" :class="{ compact }">
    <el-tag
      v-for="(tag, index) in modelValue"
      :key="`${tag}-${index}`"
      :type="isInvalid(tag) ? 'danger' : 'primary'"
      :size="compact ? 'small' : 'default'"
      :closable="!disabled"
      :disable-transitions="true"
      @close="remove(index)"
    >
      {{ tag }}
    </el-tag>
    <el-autocomplete
      ref="autocompleteRef"
      v-model="input"
      class="tag-input__field"
      :fetch-suggestions="querySuggestions"
      :placeholder="modelValue.length ? '' : placeholder"
      :disabled="disabled"
      select-when-unmatched
      :debounce="80"
      @select="onSelect"
      @keydown="onKeydown"
      @blur="onBlur"
    />
  </div>
</template>

<style scoped>
.tag-input {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  border: 1px solid var(--el-border-color);
  border-radius: var(--el-border-radius-base);
  padding: 5px 8px;
  background: var(--el-bg-color);
  min-height: 32px;
  transition: border-color 0.15s;
}

.tag-input:focus-within {
  border-color: var(--el-color-primary);
}

.tag-input.compact {
  padding: 3px 6px;
  gap: 4px;
}

.tag-input :deep(.el-autocomplete.tag-input__field) {
  flex: 1 1 96px;
  min-width: 90px;
  width: auto;
}

.tag-input :deep(.el-autocomplete.tag-input__field .el-input__wrapper) {
  padding: 0;
  background: transparent;
  box-shadow: none;
}

.tag-input :deep(.el-autocomplete.tag-input__field .el-input__inner) {
  font-size: 12px;
}
</style>
