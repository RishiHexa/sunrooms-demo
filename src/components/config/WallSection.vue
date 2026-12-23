<script setup>
import { computed, inject } from 'vue'
import LengthField from '../LengthField.vue'
import ConstraintToggles from '../ConstraintToggles.vue'
import WallPicker from './WallPicker.vue'
import { useFloorPlan } from '../../floorplan/useFloorPlan.js'
import { MIN_WALL_LENGTH_IN, canDeleteWall, wallLength } from '../../floorplan/geometry.js'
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
const canDelete = computed(() => wall.value >= 0 && canDeleteWall(plan.value, wall.value))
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
    <div class="field-label">Wall</div>
    <WallPicker :layout="layout" house />
    <p v-if="!planWall" class="empty">Pick a wall above, or click one in the 3D view.</p>
  </section>

  <section v-if="planWall">
    <div class="sec-head">
      <span class="dv-title">{{ wallName }}</span>
      <button
        v-if="!planWall.house"
        class="dv-act sm ghost del-btn"
        :disabled="!canDelete"
        :title="canDelete ? 'Delete this wall: the walls on either side extend to fill the space' : 'A floor needs at least 3 walls'"
        aria-label="Delete this wall"
        @click="wall3d.remove()"
      >
        <span class="material-icons" aria-hidden="true">delete</span>
      </button>
    </div>
    <LengthField
      label="Width"
      :value="width"
      :unit="unit"
      :min="shortest"
      :error="widthError"
      @change="(v) => wall3d.setLength(v)"
    />
    <div class="wall-tools">
      <div>
        <div class="field-label">Keep while editing</div>
        <ConstraintToggles
          labels
          :orientation="planWall.orientation"
          :locked="planWall.locked"
          @orientation="(o) => wall3d.orientation(o)"
          @lock="wall3d.lock()"
        />
      </div>
      <button class="house-btn dv-act" :class="{ on: planWall.house }" :disabled="planWall.house" @click="wall3d.house()">
        <span class="material-icons" aria-hidden="true">home</span>
        {{ planWall.house ? 'This is the house wall' : 'Set as house wall' }}
      </button>
    </div>
  </section>

  <section v-if="layoutWall && !planWall?.house">
    <div class="sec-head">
      <span class="dv-title">Panels on this wall</span>
    </div>
    <div class="count-row">
      <div class="dv-stepper" role="group" aria-label="Panels">
        <button :disabled="(layoutWall.count ?? 1) <= 1" title="Fewer panels" aria-label="Fewer panels" @click="step(-1)">
          <span class="material-icons" aria-hidden="true">remove</span>
        </button>
        <span class="dv-value" aria-live="polite">{{ layoutWall.count ?? '–' }}</span>
        <button title="More panels" aria-label="More panels" @click="step(1)">
          <span class="material-icons" aria-hidden="true">add</span>
        </button>
      </div>
      <button v-if="layoutWall.requested != null" class="dv-act sm ghost" title="Let the panel count be chosen automatically" @click="emit('count', layoutWall.index, null)">
        <span class="material-icons" aria-hidden="true">restart_alt</span>
        Auto
      </button>
      <span v-else class="auto-note">Chosen automatically</span>
    </div>
  </section>
</template>

<style scoped>
.del-btn {
  margin-left: auto;
}
.del-btn:not(:disabled):hover {
  color: var(--danger-ink);
}
.auto-note {
  font-size: var(--fs-label);
  color: var(--text-muted);
}
</style>
