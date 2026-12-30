<script setup>
import { computed, nextTick, ref } from 'vue'
import { editValue, formatInches, formatMm, parseLength } from '../../floorplan/units.js'
import { useFloorPlan } from '../../floorplan/useFloorPlan.js'

/**
 * A size on the canvas: click it to type the exact value (Enter sets it, Esc leaves it). `change`
 * is a function (inches) -> error text or '' ; a refused value stays in the box with the reason.
 */
const props = defineProps({
  label: { type: String, default: '' }, // small line over the value
  name: { type: String, required: true }, // accessible name, e.g. 'Front overhang'
  value: { type: Number, default: null }, // inches
  change: { type: Function, required: true },
  exact: { type: Boolean, default: false }, // computed sizes: decimals, no 1/16" rounding
  disabled: { type: Boolean, default: false },
})
const { unit } = useFloorPlan()
const editing = ref(false)
const text = ref('')
const error = ref('')
const input = ref(null)
let shown = ''

const display = computed(() =>
  props.value == null ? '–' : unit.value === 'mm' ? formatMm(props.value) : props.exact ? `${parseFloat(props.value.toFixed(4))}"` : formatInches(props.value),
)
function start() {
  if (props.disabled) return
  shown = text.value = props.value == null ? '' : editValue(props.value, unit.value)
  error.value = ''
  editing.value = true
  nextTick(() => {
    input.value?.focus()
    input.value?.select()
  })
}
function submit() {
  if (!editing.value) return
  if (text.value === shown) return (editing.value = false) // not edited: keep the exact stored value
  const v = parseLength(text.value, unit.value)
  error.value = Number.isFinite(v) ? props.change(v) || '' : unit.value === 'mm' ? 'Enter a number in mm.' : 'Enter inches, e.g. 84 or 84 1/2.'
  if (!error.value) editing.value = false
}
function onBlur() {
  submit()
  editing.value = false // leaving the box never traps a refused value
}
defineExpose({ start })
</script>

<template>
  <span class="tag">
    <button v-if="!editing" class="cx-val" type="button" :disabled="disabled" :aria-label="`${name}: ${display}. Click to type a value`" :title="disabled ? null : 'Click to type a value'" @pointerdown.stop @click="start">
      <small v-if="label">{{ label }}</small>{{ display }}
    </button>
    <span v-else class="box" @pointerdown.stop>
      <small v-if="label">{{ label }}</small>
      <span class="line">
        <input ref="input" v-model="text" inputmode="decimal" :aria-label="name" :aria-invalid="!!error" @keydown.enter.prevent="submit" @keydown.esc.stop.prevent="editing = false" @blur="onBlur" />
        {{ unit === 'mm' ? 'mm' : 'in' }}
      </span>
      <span v-if="error" class="why" role="alert">{{ error }}</span>
    </span>
  </span>
</template>

<style scoped>
.box {
  display: block;
  padding: 6px 9px;
  border: 2px solid var(--sel-line);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text-2);
  font: 500 13px/1.3 var(--font);
  pointer-events: auto;
}
.box small {
  display: block;
  font-size: 12px;
}
.line {
  display: flex;
  align-items: center;
  gap: 5px;
}
input {
  width: 84px;
  padding: 2px 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--text);
  font: 700 16px/1.2 var(--font);
}
.why {
  display: block;
  max-width: 230px;
  margin-top: 4px;
  color: var(--danger-ink);
}
</style>
