<script setup>
import { computed, inject } from 'vue'
import LengthField from '../LengthField.vue'
import ConstraintToggles from '../ConstraintToggles.vue'
import WallPicker from './WallPicker.vue'
import { useFloorPlan } from '../../floorplan/useFloorPlan.js'
import { MIN_WALL_LENGTH_IN, wallLength } from '../../floorplan/geometry.js'
import { formatMm } from '../../floorplan/units.js'
import { wallLabel, wallNumbers } from '../../sunroom/wallNumbers.js'

/**
 * Wall tab: the selected wall's width, orientation / lock, house wall, and panel count. Moved
 * from the former Dimensions panel (width, toggles, house) and the build summary (panel count).
 * The wall width goes through the shared 3D wall editor (setWallLength), so the 2D and 3D views
 * apply the same constraints and share undo history; the panel count is emitted to App.vue, which
 * applies it through setPanelCount as the build summary does.
 */
const props = defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
})
const emit = defineEmits(['count'])

const { plan } = useFloorPlan()
const wall3d = inject('wall3d')
const wall = computed(() => (wall3d.editor.open ? wall3d.editor.wall : -1))
/** Exact value for computed sizes (no 1/16" rounding, which could understate a minimum). */
const exact = (v) => (props.unit === 'mm' ? formatMm(v) : `${parseFloat(v.toFixed(4))}"`)

const planWall = computed(() => (wall.value >= 0 ? plan.value.walls[wall.value] : null))
const layoutWall = computed(() => props.layout.walls.find((w) => w.index === wall.value) ?? null)
const width = computed(() => (planWall.value ? wallLength(plan.value, wall.value) : null))
const wallName = computed(() => {
  if (!planWall.value) return ''
  if (planWall.value.house) return 'House wall'
  // same numbering as the build summary and floor plan (display only)
  const n = wallNumbers(props.layout.walls).get(wall.value)
  return n ? wallLabel(n, layoutWall.value?.name) : 'Wall'
})
/** Shortest wall that fits one panel: allowances at both ends + the panel minimum (supplier limits). */
const shortest = computed(() => {
  const w = layoutWall.value
  return w ? w.length - w.run + w.limits.min : MIN_WALL_LENGTH_IN
})
const widthHint = computed(() => {
  if (planWall.value?.house) return 'No panels on the house wall. Changing it moves the walls that meet it.'
  const w = layoutWall.value
  if (!w) return ''
  const parts = []
  if (w.count != null && w.panelSize != null) parts.push(`${w.count} panel${w.count > 1 ? 's' : ''} × ${exact(w.panelSize)}`)
  parts.push(`shortest buildable ${exact(shortest.value)}`)
  return parts.join(' · ')
})
const widthError = computed(() => wall3d.editor.error || layoutWall.value?.error || '')

// panel count: same stepping as the build summary (BuildSummary.vue step)
function step(delta) {
  const w = layoutWall.value
  if (!w) return
  const current = w.count ?? w.countRange?.nMin ?? 1
  const next = current + delta
  if (next < 1) return
  emit('count', w.index, next)
}
</script>

<template>
  <section>
    <div class="sec-head">
      <span class="dv-title">{{ planWall ? wallName : 'Choose a wall' }}</span>
    </div>
    <WallPicker :layout="layout" house />
    <template v-if="planWall">
      <LengthField
        label="Width"
        :value="width"
        :unit="unit"
        :min="shortest"
        :hint="widthHint"
        :error="widthError"
        @change="(v) => wall3d.setLength(v)"
      />
      <div class="wall-tools">
        <ConstraintToggles
          :orientation="planWall.orientation"
          :locked="planWall.locked"
          @orientation="(o) => wall3d.orientation(o)"
          @lock="wall3d.lock()"
        />
        <button class="house-btn dv-act" :class="{ on: planWall.house }" :disabled="planWall.house" @click="wall3d.house()">
          <span class="material-icons" aria-hidden="true">home</span>
          {{ planWall.house ? 'House wall' : 'Set as house wall' }}
        </button>
      </div>
    </template>
    <p v-else class="empty">Pick a wall above, or click a wall (or its dimension) in the 3D view.</p>
  </section>

  <section v-if="layoutWall && !planWall?.house">
    <div class="sec-head">
      <span class="dv-title">Panels</span>
    </div>
    <div class="count-row">
      <button v-if="layoutWall.requested != null" class="dv-act sm" title="Use the automatic panel count" @click="emit('count', layoutWall.index, null)">
        <span class="material-icons" aria-hidden="true">restart_alt</span>
        Auto
      </button>
      <span v-else class="dv-badge" title="Panel count is chosen automatically">AUTO</span>
      <div class="dv-stepper" role="group" aria-label="Panels">
        <button :disabled="(layoutWall.count ?? 1) <= 1" title="Fewer panels" aria-label="Fewer panels" @click="step(-1)">
          <span class="material-icons" aria-hidden="true">remove</span>
        </button>
        <span class="dv-value" aria-live="polite">{{ layoutWall.count ?? '–' }}</span>
        <button title="More panels" aria-label="More panels" @click="step(1)">
          <span class="material-icons" aria-hidden="true">add</span>
        </button>
      </div>
    </div>
    <p v-if="layoutWall.panelSize != null" class="note">
      Panel size (X) <span class="dv-mono">{{ exact(layoutWall.panelSize) }}</span> ·
      {{ layoutWall.limits.label.toLowerCase() }} {{ exact(layoutWall.limits.min) }}–{{ exact(layoutWall.limits.max) }}
    </p>
  </section>
</template>
