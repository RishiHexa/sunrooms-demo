<script setup>
import { computed, nextTick, onMounted, ref } from 'vue'
import ConstraintToggles from './ConstraintToggles.vue'

const props = defineProps({
  modelValue: { type: String, required: true },
  x: { type: Number, required: true },
  y: { type: Number, required: true },
  boundsW: { type: Number, required: true },
  boundsH: { type: Number, required: true },
  unit: { type: String, required: true },
  error: { type: String, default: '' },
  orientation: { type: String, default: null },
  locked: { type: Boolean, default: false },
  house: { type: Boolean, default: false },
})
const emit = defineEmits(['update:modelValue', 'submit', 'close', 'orientation', 'lock', 'house'])

const input = ref(null)
onMounted(() =>
  nextTick(() => {
    input.value?.focus()
    input.value?.select()
  }),
)

const W = 136
const H = 130
const style = computed(() => {
  const left = Math.min(Math.max(props.x - W / 2, 8), Math.max(props.boundsW - W - 8, 8))
  const top = Math.min(Math.max(props.y - 20, 8), Math.max(props.boundsH - H - 8, 8))
  return { left: left + 'px', top: top + 'px', width: W + 'px' }
})

function onKey(e) {
  if (e.key === 'Enter') emit('submit')
  else if (e.key === 'Escape') emit('close')
}
</script>

<template>
  <div class="editor dv-panel" :style="style" @pointerdown.stop>
    <button class="close" title="Close" @click="emit('close')"><span class="material-icons" aria-hidden="true">close</span></button>
    <label class="title">{{ unit === 'mm' ? 'Millimeters' : 'Inches' }}</label>
    <input
      ref="input"
      class="value dv-input"
      :value="modelValue"
      inputmode="decimal"
      @input="emit('update:modelValue', $event.target.value)"
      @keydown="onKey"
    />
    <div v-if="error" class="error">{{ error }}</div>
    <ConstraintToggles
      class="row"
      :orientation="orientation"
      :locked="locked"
      @orientation="(o) => emit('orientation', o)"
      @lock="emit('lock')"
    />
    <button class="house-btn dv-act sm" :class="{ on: house }" :disabled="house" @click="emit('house')">
      {{ house ? 'House wall' : 'Set as house wall' }}
    </button>
  </div>
</template>

<style scoped>
.editor {
  position: absolute;
  padding: 10px;
  border-radius: 8px;
  z-index: 5;
}
.title {
  display: block;
  font-family: var(--font-title);
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.14em;
  color: var(--text-faint);
  margin-bottom: 6px;
}
.close {
  position: absolute;
  top: 6px;
  right: 6px;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: none;
  display: grid;
  place-items: center;
  font-size: 16px;
  cursor: pointer;
  color: var(--text-faint);
}
.close:hover {
  background: var(--hover-bg);
  color: var(--text);
}
.value {
  width: 100%;
  height: 30px;
  padding: 0 8px;
  font-family: var(--font-mono);
  font-size: 12px;
}
.error {
  color: var(--danger-ink-2);
  font-size: 11px;
  margin-top: 4px;
  line-height: 1.25;
}
.row {
  justify-content: center;
  margin-top: 8px;
}
.house-btn {
  display: flex;
  width: 100%;
  margin-top: 8px;
}
.row :deep(.tg) {
  width: 22px;
  height: 22px;
}
</style>
