<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import Anchored from './Anchored.vue'
import { useOverlay } from './overlay.js'
import { setPanelCount } from '../../floorplan/geometry.js'
import { useFloorPlan } from '../../floorplan/useFloorPlan.js'
import './canvas.css'

/**
 * A red pin for every entry of layout.errors, at its wall or corner; problems with no place (and
 * all of them where nothing can be anchored) are listed at the top. A pin opens the app's own
 * message, with "Use N panels" only when a valid panel count is known to fix the wall, and "Undo".
 */
const props = defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
})
const overlay = useOverlay()
const { plan, commit, undo, canUndo } = useFloorPlan()

function pointOf(e) {
  if (e.wall != null) {
    const w = props.layout.walls.find((x) => x.index === e.wall)
    if (!w) return null
    const mid = w.length / 2
    const y = (w.topLeft + w.topRight) / 2
    return { x: w.origin.x + w.right.x * mid, y: Number.isFinite(y) ? y : 0, z: w.origin.y + w.right.y * mid }
  }
  if (e.vertex != null) {
    const v = props.layout.planRef?.vertices[e.vertex] ?? props.layout.corners.find((c) => c.vertex === e.vertex)?.point
    return v ? { x: v.x, y: 0, z: v.y } : null
  }
  return null
}

const pins = computed(() => {
  const seen = new Map() // problems sharing a place sit side by side
  return props.layout.errors.map((error, i) => {
    const place = `${error.wall ?? ''}/${error.vertex ?? ''}`
    const n = seen.get(place) ?? 0
    seen.set(place, n + 1)
    return { key: `${place}/${error.panel ?? ''}/${error.message}`, n: i + 1, error, at: pointOf(error), dx: n * 34 }
  })
})
const floating = computed(() => (overlay.value ? pins.value.filter((p) => p.at) : []))
const docked = computed(() => pins.value.filter((p) => !floating.value.includes(p)))

const openKey = ref(null)
const current = computed(() => pins.value.find((p) => p.key === openKey.value) ?? null)
const refused = ref('')
watch(openKey, () => (refused.value = ''))
watch(current, (p) => {
  if (!p) openKey.value = null
})

/** The valid panel count nearest the wall's own, when its count is what is wrong; else null. */
const fix = computed(() => {
  const i = current.value?.error.wall
  if (i == null) return null
  const wall = props.layout.walls.find((w) => w.index === i)
  const counts = wall?.countRange?.counts
  if (!counts?.length || wall.count == null || counts.includes(wall.count)) return null
  const n = counts.reduce((best, c) => (Math.abs(c - wall.count) < Math.abs(best - wall.count) ? c : best))
  return { wall: i, n }
})
function applyFix() {
  const res = setPanelCount(plan.value, fix.value.wall, fix.value.n)
  if (res.ok) commit(res.plan)
  else refused.value = res.error
}

const root = ref(null)
const toggle = (key) => (openKey.value = openKey.value === key ? null : key)
function close() {
  const key = openKey.value
  openKey.value = null
  root.value?.querySelector(`[data-pin="${pins.value.findIndex((p) => p.key === key) + 1}"]`)?.focus()
}
function focusFirst() {
  const first = pins.value[0]
  if (!first) return
  openKey.value = first.key
  nextTick(() => root.value?.querySelector('[data-pin="1"]')?.focus({ preventScroll: true }))
}
defineExpose({ focusFirst })
</script>

<template>
  <div ref="root" class="pins" @keydown.esc="openKey && ($event.stopPropagation(), close())">
    <Anchored v-for="p in floating" :key="p.key" :at="p.at" :dx="p.dx">
      <button
        class="pin"
        type="button"
        :data-pin="p.n"
        :aria-label="`Problem ${p.n}: ${p.error.message}`"
        :title="p.error.message"
        :aria-expanded="openKey === p.key"
        @click="toggle(p.key)"
      >
        <span class="material-icons" aria-hidden="true">priority_high</span>
      </button>
    </Anchored>
    <div class="top">
      <div v-if="docked.length" class="row">
        <button
          v-for="p in docked"
          :key="p.key"
          class="pin"
          type="button"
          :data-pin="p.n"
          :aria-label="`Problem ${p.n}: ${p.error.message}`"
          :title="p.error.message"
          :aria-expanded="openKey === p.key"
          @click="toggle(p.key)"
        >
          <span class="material-icons" aria-hidden="true">priority_high</span>
        </button>
      </div>
      <div v-if="current" class="card" role="group" :aria-label="`Problem ${current.n}`">
        <p class="cx-err" role="alert">{{ current.error.message }}</p>
        <p v-if="refused" class="cx-err" role="alert">{{ refused }}</p>
        <div class="cx-bar">
          <button v-if="fix" class="cx-btn on" type="button" @click="applyFix">Use {{ fix.n }} panel{{ fix.n === 1 ? '' : 's' }}</button>
          <button v-if="canUndo" class="cx-btn" type="button" @click="undo()">
            <span class="material-icons" aria-hidden="true">undo</span>Undo
          </button>
          <button class="cx-btn" type="button" aria-label="Close" title="Close (Esc)" @click="close">
            <span class="material-icons" aria-hidden="true">close</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pins {
  position: absolute;
  inset: 0;
  z-index: 9;
  overflow: hidden;
  pointer-events: none;
}
.pin {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 2px solid #fff;
  border-radius: 50%;
  background: #b91c1c;
  color: #fff;
  box-shadow: var(--panel-shadow);
  cursor: pointer;
  pointer-events: auto;
}
.pin .material-icons {
  font-size: 19px;
}
.pin:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: 2px;
}
.top {
  position: absolute;
  top: 64px; /* below the app's own messages */
  left: 0;
  right: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 0 12px;
}
.row {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
}
.card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  max-width: 100%;
}
.card .cx-err {
  margin: 0;
  background: var(--danger-bg-3);
}
</style>
