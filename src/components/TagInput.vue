<script setup lang="ts">
import { ref } from 'vue'
import { X } from 'lucide-vue-next'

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
const listId = `tag-suggestions-${Math.random().toString(36).slice(2)}`

function add(raw: string) {
  if (props.disabled) return
  const value = raw.trim().replace(/,$/, '')
  if (!value) return
  if (!props.modelValue.includes(value)) emit('update:modelValue', [...props.modelValue, value])
  input.value = ''
}

function remove(index: number) {
  emit(
    'update:modelValue',
    props.modelValue.filter((_, current) => current !== index),
  )
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' || event.key === ',') {
    event.preventDefault()
    add(input.value)
  } else if (event.key === 'Backspace' && !input.value && props.modelValue.length) {
    remove(props.modelValue.length - 1)
  }
}

function isInvalid(value: string) {
  return props.invalidValues.includes(value)
}
</script>

<template>
  <div class="tag-input" :class="{ compact }">
    <span
      v-for="(tag, index) in modelValue"
      :key="`${tag}-${index}`"
      class="tag"
      :class="isInvalid(tag) ? 'r' : 'p'"
    >
      {{ tag }}
      <button v-if="!disabled" type="button" class="tag-remove" :aria-label="`移除 ${tag}`" @click="remove(index)">
        <X :size="11" />
      </button>
    </span>
    <input
      v-model="input"
      :list="listId"
      :placeholder="modelValue.length ? '' : placeholder"
      :disabled="disabled"
      @keydown="onKeydown"
      @blur="input && add(input)"
    />
    <datalist :id="listId">
      <option v-for="item in suggestions" :key="item" :value="item" />
    </datalist>
  </div>
</template>

<style scoped>
.tag-input {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  padding: 7px 8px;
  background: #fff;
  min-height: 40px;
  transition: border-color 0.15s;
}

.tag-input:focus-within {
  border-color: var(--theme);
}

.tag-input.compact {
  min-height: 34px;
  padding: 4px 6px;
}

.tag-input input {
  border: 0;
  outline: 0;
  font-size: 12px;
  flex: 1;
  min-width: 80px;
  background: transparent;
  color: var(--text);
}

.tag-remove {
  border: none;
  background: transparent;
  color: inherit;
  display: inline-flex;
  align-items: center;
  padding: 0;
  margin-left: 1px;
  opacity: 0.65;
}

.tag-remove:hover {
  opacity: 1;
}
</style>
