<script setup>
/**
 * Floor topic: framed floor on / off, finish, and the floor height above ground (drag handle at a
 * front corner in 3D, a typed value elsewhere). Same checks as FloorSection.
 */
import { computed, ref, watch } from 'vue'
import ContextBar from './ContextBar.vue'
import DragHandle from './DragHandle.vue'
import ValueTag from './ValueTag.vue'
import { roofPoint } from './roofHandles.js'
import { useOverlay, useShell } from './overlay.js'
import { useFloorPlan } from '../../floorplan/useFloorPlan.js'
import { setFloor } from '../../floorplan/geometry.js'
import { formatInches, formatMm } from '../../floorplan/units.js'
import { computeFloor, floorLevels, floorOptions, FLOOR_SPEC } from '../../sunroom/floor.js'

const props = defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
})

const shell = useShell()
const overlay = useOverlay()
const { plan, commit } = useFloorPlan()
const error = ref('')
watch(plan, () => (error.value = ''))

const opts = computed(() => floorOptions(plan.value))
const floor = computed(() => (opts.value.on ? computeFloor(plan.value) : null))
const len = (v) => (props.unit === 'mm' ? formatMm(v) : formatInches(v))

function apply(res) {
  if (!res.ok) {
    error.value = res.error
    return res.error
  }
  error.value = ''
  commit(res.plan)
  return ''
}
function turn(on) {
  if (on === opts.value.on) return
  apply(setFloor(plan.value, on ? { aboveGrade: null, finish: null } : null))
}
function above(p, v) {
  const assembly = floorLevels({ finish: floorOptions(p).finish }).assembly
  if (!(v > assembly)) return { ok: false, error: `The floor is ${len(assembly)} deep: enter more than that.` }
  return setFloor(p, { aboveGrade: v === FLOOR_SPEC.aboveGrade ? null : v, finish: p.floor?.finish ?? null })
}
const typeAbove = (v) => apply(above(plan.value, v))
function setFinish(f) {
  if (f === opts.value.finish) return
  const assembly = floorLevels({ finish: f }).assembly
  if (!(opts.value.aboveGrade > assembly)) {
    error.value = `With this finish the floor is ${len(assembly)} deep: raise it above grade first.`
    return
  }
  apply(setFloor(plan.value, { aboveGrade: plan.value.floor?.aboveGrade ?? null, finish: f === 'oak' ? null : f }))
}

// front left corner of the room (seen from outside), at the finished floor (world y = 0)
const corner = computed(() => {
  const h = props.layout.house
  if (!h) return null
  const left = h.ea.x * h.eout.y - h.ea.y * h.eout.x > 0 ? h.amin : h.amax
  return roofPoint(h, left, h.depth, 0)
})
const handle = computed(() => opts.value.on && !!overlay.value?.is3d && !!corner.value)
</script>

<template>
  <ContextBar name="Floor" :error="error || (floor && !floor.ok ? floor.error : '')">
    <button class="cx-btn" :class="{ on: !opts.on }" :aria-pressed="!opts.on" type="button" title="Walls on your slab or deck" @click="turn(false)">No floor</button>
    <button class="cx-btn" :class="{ on: opts.on }" :aria-pressed="opts.on" type="button" title="Framed floor: joists on helical piles" @click="turn(true)">Framed floor</button>
    <template v-if="opts.on">
      <span class="cx-sep" />
      <button class="cx-btn" :class="{ on: opts.finish === 'oak' }" :aria-pressed="opts.finish === 'oak'" type="button" @click="setFinish('oak')">Oak click</button>
      <button class="cx-btn" :class="{ on: opts.finish === 'none' }" :aria-pressed="opts.finish === 'none'" type="button" @click="setFinish('none')">Subfloor only</button>
      <template v-if="!handle">
        <span class="cx-sep" />
        <ValueTag name="Floor above ground" label="Above ground" :value="opts.aboveGrade" :change="typeAbove" />
      </template>
    </template>
    <span class="cx-sep" />
    <button class="cx-btn" type="button" aria-label="More floor settings" title="More floor settings" @click="shell.more('floor')">
      <span class="material-icons" aria-hidden="true">more_horiz</span>
      More
    </button>
  </ContextBar>
  <DragHandle
    v-if="handle"
    :at="corner"
    :dir="{ x: 0, y: 1, z: 0 }"
    :value="opts.aboveGrade"
    :apply="above"
    name="Floor above ground"
    :tag-dx="-108"
    :tag-dy="0"
  />
</template>
