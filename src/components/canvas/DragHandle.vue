<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import Anchored from './Anchored.vue'
import ValueTag from './ValueTag.vue'
import { axisParam, useOverlay } from './overlay.js'
import { useFloorPlan } from '../../floorplan/useFloorPlan.js'
import { stepFor } from '../../sunroom/resize.js'

/**
 * A round handle on the 3D model that changes one size: drag it along a world axis, use the arrow
 * keys, or click its value to type. Every value goes through `apply(plan, value)`, a plan operation
 * returning { ok, plan } or { ok: false, error }: a drag previews on the plan it started from,
 * keeps the last accepted value, and is one undo step. Esc puts the plan back.
 */
const props = defineProps({
  at: { type: Object, required: true }, // where the handle is, world inches (follows the value)
  dir: { type: Object, required: true }, // unit vector in which the value grows
  scale: { type: Number, default: 1 }, // value change per inch moved along dir
  value: { type: Number, required: true }, // inches
  apply: { type: Function, required: true },
  name: { type: String, required: true }, // 'Front overhang'
  label: { type: String, default: '' }, // short text on the value tag; default: name
  icon: { type: String, default: 'height' }, // 'height' (up / down) or 'swap_horiz' (left / right)
  tagDx: { type: Number, default: 0 }, // px from the handle to its value tag
  tagDy: { type: Number, default: 46 },
})
const overlay = useOverlay()
const { plan, unit, commit, preview, commitFrom } = useFloorPlan()
const dragging = ref(false)
const error = ref('')
const live = computed(() => !!overlay.value?.is3d)
const fmtStep = () => stepFor(unit.value)
const snap = (v) => {
  const s = fmtStep()
  return parseFloat((Math.round(v / s) * s).toFixed(6))
}

let drag = null
function onDown(e) {
  if (e.button !== 0 || !live.value) return
  e.preventDefault()
  e.stopPropagation()
  e.currentTarget.focus({ preventScroll: true })
  const at = { ...props.at }
  const dir = { ...props.dir }
  const t0 = axisParam(overlay.value.ray(e), at, dir)
  if (t0 == null) return
  drag = { at, dir, t0, v0: props.value, before: plan.value, last: props.value, id: e.pointerId }
  dragging.value = true
  error.value = ''
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', cancel)
  window.addEventListener('keydown', onEsc, true)
}
function onMove(e) {
  if (!drag || e.pointerId !== drag.id || !overlay.value) return
  const t = axisParam(overlay.value.ray(e), drag.at, drag.dir)
  if (t == null) return
  const v = snap(drag.v0 + (t - drag.t0) * props.scale)
  if (v === drag.last) return
  if (Math.abs(v - drag.v0) < 1e-9) {
    drag.last = v
    error.value = ''
    return preview(drag.before)
  }
  const res = props.apply(drag.before, v)
  drag.last = v
  error.value = res.ok ? '' : res.error
  if (res.ok) preview(res.plan)
}
function end() {
  window.removeEventListener('pointermove', onMove)
  window.removeEventListener('pointerup', onUp)
  window.removeEventListener('pointercancel', cancel)
  window.removeEventListener('keydown', onEsc, true)
  drag = null
  dragging.value = false
}
function onUp(e) {
  if (!drag || e.pointerId !== drag.id) return
  const { before } = drag
  end()
  error.value = ''
  commitFrom(before)
}
function cancel() {
  if (!drag) return
  const { before } = drag
  end()
  error.value = ''
  preview(before)
}
function onEsc(e) {
  if (e.key !== 'Escape') return
  e.stopPropagation()
  cancel()
}
onBeforeUnmount(cancel)

/** Typed and arrow-key values: '' or the reason it was refused. */
function set(v) {
  const res = props.apply(plan.value, v)
  if (res.ok) commit(res.plan)
  return res.ok ? '' : res.error
}
function onKey(e) {
  const up = e.key === 'ArrowUp' || e.key === 'ArrowRight'
  if (!up && e.key !== 'ArrowDown' && e.key !== 'ArrowLeft') return
  e.preventDefault()
  e.stopPropagation()
  error.value = set(snap(props.value + (up ? 1 : -1) * (e.shiftKey ? 8 : 1) * fmtStep()))
}
</script>

<template>
  <Anchored v-if="live" :at="at" class="hdl">
    <button
      class="grab"
      :class="{ drag: dragging }"
      type="button"
      role="slider"
      :aria-label="name"
      :aria-valuenow="value"
      :title="`Drag to change: ${name.toLowerCase()}`"
      @pointerdown="onDown"
      @keydown="onKey"
      @blur="error = ''"
    >
      <span class="material-icons" aria-hidden="true">{{ icon }}</span>
    </button>
  </Anchored>
  <Anchored v-if="live" :at="at" :dx="tagDx" :dy="tagDy" class="hdl">
    <ValueTag :name="name" :label="label || name" :value="value" :change="set" />
    <p v-if="error" class="cx-err" role="alert">{{ error }}</p>
  </Anchored>
</template>

<style scoped>
.hdl {
  z-index: 2;
}
.grab {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  padding: 0;
  border: 3px solid #fff;
  border-radius: 50%;
  background: var(--brand);
  color: #fff;
  box-shadow: 0 2px 9px rgba(0, 0, 0, 0.35);
  cursor: grab;
  touch-action: none;
  pointer-events: auto;
}
.grab .material-icons {
  font-size: 20px;
}
.grab:hover,
.grab:focus-visible {
  outline: 3px solid var(--focus-border);
}
.grab.drag {
  background: #f0b429;
  color: #1f2937;
  cursor: grabbing;
}
.cx-err {
  position: absolute;
  top: 100%;
  left: 50%;
  transform: translateX(-50%);
  width: 220px;
  margin: 6px 0 0;
}
</style>
