<script setup>
import { ref, watch } from 'vue'
import { editValue, formatInches, formatMm, mmToInches, parseLength } from '../floorplan/units.js'

/**
 * One length input: label, − / typed value / unit / +.
 * Value is INCHES; mm is display/input only. Emits `change` with the new value in inches.
 * Validation of the value itself (limits, geometry) is done by the caller.
 */
const props = defineProps({
  label: { type: String, required: true },
  value: { type: Number, default: null },
  unit: { type: String, default: 'in' },
  /** Lowest value the − button steps to (inches). Typed values are not blocked here. */
  min: { type: Number, default: null },
  hint: { type: String, default: '' },
  error: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
})
const emit = defineEmits(['change'])

const text = ref('')
const parseError = ref('')
const focused = ref(false)

// The text shown for the stored value. It is rounded for display (1/16" / 0.1 mm), so committing
// it unchanged would replace an exact stored value with the rounded one: only edited text commits.
let shown = ''
const sync = () => {
  text.value = props.value == null ? '' : editValue(props.value, props.unit)
  shown = text.value
  parseError.value = ''
}
watch(() => [props.value, props.unit], () => {
  if (!focused.value) sync()
}, { immediate: true })

/** Step: 1" in inches, 10 mm in mm. */
const step = () => (props.unit === 'mm' ? mmToInches(10) : 1)
const fmt = (v) => (props.unit === 'mm' ? formatMm(v) : formatInches(v))

function commitText() {
  if (text.value === shown) return sync() // not edited: keep the exact stored value
  const inches = parseLength(text.value, props.unit)
  if (!Number.isFinite(inches)) {
    parseError.value = props.unit === 'mm' ? 'Enter a number in mm.' : 'Enter inches, e.g. 84 or 84 1/2.'
    return
  }
  parseError.value = ''
  if (props.value == null || Math.abs(inches - props.value) > 1e-9) emit('change', inches)
  else sync()
}

function bump(dir) {
  if (props.value == null) return
  emit('change', props.value + dir * step())
}

const canDecrease = () => props.value != null && (props.min == null || props.value - step() >= props.min - 1e-9)

function onKey(e) {
  if (e.key === 'Enter') e.target.blur()
  else if (e.key === 'Escape') {
    sync()
    e.target.blur()
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    bump(1)
  } else if (e.key === 'ArrowDown' && canDecrease()) {
    e.preventDefault()
    bump(-1)
  }
}
function onBlur() {
  focused.value = false
  commitText()
  // show the stored value again (a change arrives through the `value` prop); keep bad input
  // visible next to its parse error so it can be corrected
  if (!parseError.value) sync()
}
</script>

<template>
  <div class="field" :class="{ disabled, invalid: parseError || error }">
    <div class="label">{{ label }}</div>
    <div class="dv-stepper row">
      <button :disabled="disabled || !canDecrease()" :title="`Decrease by ${fmt(step())}`" :aria-label="`Decrease ${label}`" @click="bump(-1)">
        <span class="material-icons" aria-hidden="true">remove</span>
      </button>
      <input
        class="value"
        :value="text"
        :disabled="disabled"
        inputmode="decimal"
        :aria-label="label"
        @input="text = $event.target.value"
        @focus="focused = true; $event.target.select()"
        @blur="onBlur"
        @keydown="onKey"
      />
      <span class="unit">{{ unit === 'mm' ? 'mm' : 'in' }}</span>
      <button :disabled="disabled || value == null" :title="`Increase by ${fmt(step())}`" :aria-label="`Increase ${label}`" @click="bump(1)">
        <span class="material-icons" aria-hidden="true">add</span>
      </button>
    </div>
    <div v-if="parseError || error" class="error">{{ parseError || error }}</div>
    <div v-else-if="hint" class="hint">{{ hint }}</div>
  </div>
</template>

<style scoped>
.field {
  padding: 6px 0;
}
.label {
  margin-bottom: 6px;
  font-size: var(--fs-label);
  font-weight: 500;
  color: var(--text-2);
}
.row {
  display: flex;
  width: 100%;
}
.value {
  flex: 1;
  min-width: 0;
  height: 28px;
  border: none;
  background: transparent;
  text-align: center;
  font-family: var(--font-mono);
  font-size: 14px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--text);
}
.value:focus {
  outline: none;
}
.unit {
  padding: 0 6px 0 2px;
  font-family: var(--font-mono);
  font-size: var(--fs-label);
  color: var(--text-muted);
}
.invalid .row {
  border-color: var(--danger-border-2);
}
.hint,
.error {
  margin-top: 6px;
  font-size: var(--fs-label);
  line-height: 1.4;
}
.hint {
  color: var(--text-muted);
}
.error {
  color: var(--danger-ink);
}
.disabled .row {
  background: var(--surface-2);
}
.disabled .label,
.disabled .value,
.disabled .unit {
  color: var(--text-faint);
}
</style>
