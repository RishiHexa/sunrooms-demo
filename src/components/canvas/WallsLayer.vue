<script setup>
/**
 * Walls on the canvas: a dot on each wall to pick it; the picked wall gets a bar with its panel
 * count and settings, and in 3D its width on the size label. The selection is the shared wall
 * editor (wall3d), so the plan, the model and this layer agree. Edits go through geometry.js.
 */
import { computed, inject, nextTick, ref, watch } from 'vue'
import Anchored from './Anchored.vue'
import ContextBar from './ContextBar.vue'
import ValueTag from './ValueTag.vue'
import { useOverlay, useShell } from './overlay.js'
import { wallLabelPoint, wallMiddle } from './wallAnchor.js'
import { useFloorPlan } from '../../floorplan/useFloorPlan.js'
import { setPanelCount, setWallLength, splitWall, wallEndpoints, wallLength } from '../../floorplan/geometry.js'
import { wallLabel, wallNumbers } from '../../sunroom/wallNumbers.js'

const props = defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
})
const DOT_HEIGHT_IN = 45 // view only: where the dot sits up the wall in 3D
const DOT_ASIDE_PX = 34 // in the plan, beside the wall's "+" button

const { plan, commit } = useFloorPlan()
const shell = useShell()
const overlay = useOverlay()
const wall3d = inject('wall3d')

const wall = computed(() => (wall3d.editor.open && plan.value.walls[wall3d.editor.wall] ? wall3d.editor.wall : -1))
const planWall = computed(() => plan.value.walls[wall.value] ?? null)
const layoutWall = computed(() => props.layout.walls.find((w) => w.index === wall.value) ?? null)
const inPlan = computed(() => shell.view.value === '2d')

const names = computed(() => {
  const nums = wallNumbers(props.layout.walls)
  const out = new Map(props.layout.walls.map((w) => [w.index, wallLabel(nums.get(w.index), w.name)]))
  plan.value.walls.forEach((w, i) => w.house && out.set(i, 'House wall'))
  return out
})
const nameOf = (i) => names.value.get(i) ?? 'Wall'

const labelAt = computed(() => (wall.value < 0 ? null : wallLabelPoint(plan.value, wall.value)))

const dots = computed(() => {
  if (wall.value >= 0) return []
  const flat = overlay.value && !overlay.value.is3d
  return plan.value.walls.map((w, i) => {
    let dx = 0
    let dy = 0
    if (flat && !w.house) {
      const [a, b] = wallEndpoints(plan.value, i)
      const l = wallLength(plan.value, i) || 1
      dx = ((b.x - a.x) / l) * DOT_ASIDE_PX
      dy = ((b.y - a.y) / l) * DOT_ASIDE_PX
    }
    return { index: i, at: wallMiddle(plan.value, i, DOT_HEIGHT_IN), dx, dy, name: nameOf(i) }
  })
})

// the bar: over the top of the wall in 3D; in the plan docked at the bottom (null), where it
// covers no wall however small the room is
const barAt = computed(() => {
  if (wall.value < 0 || inPlan.value) return null
  const w = layoutWall.value
  const top = w ? Math.max(w.topLeft, w.topRight) : (props.layout.house?.heightAtHouse ?? props.layout.spec.lowWallHeight)
  return wallMiddle(plan.value, wall.value, top)
})

// why the last edit on this wall was refused, else why the wall cannot be built
const refused = ref('')
watch([wall, plan], () => (refused.value = ''))
const error = computed(() => refused.value || (wall.value >= 0 ? wall3d.editor.error || layoutWall.value?.error || '' : ''))

function run(res) {
  if (!res.ok) return res.error
  commit(res.plan)
  return ''
}
// one panel more or fewer than now (from the smallest valid count when there is none)
function step(delta) {
  const w = layoutWall.value
  if (!w) return
  const next = (w.count ?? w.countRange?.nMin ?? 1) + delta
  if (next >= 1) refused.value = run(setPanelCount(plan.value, wall.value, next))
}
const auto = () => (refused.value = run(setPanelCount(plan.value, wall.value, null)))
const addCorner = () => (refused.value = run(splitWall(plan.value, wall.value)))
const setWidth = (inches) => run(setWallLength(plan.value, wall.value, inches))

// Turn the 3D camera to a wall picked from a dot or in the plan (a click on the model leaves the
// camera alone). A wall picked in the plan is looked at when 3D is next on screen.
let pending = -1
const look = (i) => nextTick(() => overlay.value?.lookAt?.('wall', i))
function pick(i) {
  wall3d.open(i)
  if (overlay.value?.is3d) look(i)
}
watch(wall, (i) => (pending = inPlan.value ? i : -1), { immediate: true })
watch(
  overlay,
  (o) => {
    if (!o?.is3d || pending < 0 || pending !== wall.value) return
    look(pending)
    pending = -1
  },
  { immediate: true },
)
</script>

<template>
  <div>
    <Anchored v-for="d in dots" :key="d.index" :at="d.at" :dx="d.dx" :dy="d.dy">
      <button class="cx-dot" type="button" :aria-label="d.name" :data-tip="d.name" @click="pick(d.index)" />
    </Anchored>

    <template v-if="planWall">
      <Anchored v-if="overlay?.is3d" :at="labelAt" class="width">
        <ValueTag :key="wall" :name="`${nameOf(wall)} width`" :value="wallLength(plan, wall)" :change="setWidth" />
      </Anchored>

      <ContextBar :name="nameOf(wall)" :at="barAt" :dy="-44" :error="error">
        <template v-if="!planWall.house && layoutWall">
          <span class="cx-count" role="group" aria-label="Panels">
            <button class="cx-btn" type="button" aria-label="Fewer panels" title="Fewer panels" :disabled="(layoutWall.count ?? 1) <= 1" @click="step(-1)">
              <span class="material-icons" aria-hidden="true">remove</span>
            </button>
            <span class="n" aria-live="polite">{{ layoutWall.count ?? '–' }} {{ layoutWall.count === 1 ? 'panel' : 'panels' }}</span>
            <button class="cx-btn" type="button" aria-label="More panels" title="More panels" @click="step(1)">
              <span class="material-icons" aria-hidden="true">add</span>
            </button>
          </span>
          <button v-if="layoutWall.requested != null" class="cx-btn" type="button" title="Choose the panel count automatically" @click="auto">Auto</button>
          <span class="cx-sep" />
        </template>
        <button class="cx-btn" type="button" :class="{ on: planWall.locked }" :aria-pressed="planWall.locked" title="Keep this wall's length while editing" @click="wall3d.lock()">
          <span class="material-icons" aria-hidden="true">{{ planWall.locked ? 'lock' : 'lock_open' }}</span>
          Lock length
        </button>
        <button class="cx-btn" type="button" :disabled="planWall.house" :title="planWall.house ? 'This is the house wall' : 'Set as house wall'" @click="wall3d.house()">
          <span class="material-icons" aria-hidden="true">home</span>
          House wall
        </button>
        <template v-if="inPlan">
          <button v-if="!planWall.house" class="cx-btn" type="button" title="Split the wall with a new corner" @click="addCorner">Add corner</button>
          <button class="cx-btn" type="button" @click="shell.show('3d')">See in 3D</button>
        </template>
        <template v-else-if="!planWall.house">
          <button class="cx-btn" type="button" @click="shell.topic.value = 'openings'">Doors &amp; windows</button>
          <button v-if="shell.view.value !== 'wall'" class="cx-btn" type="button" @click="shell.show('wall')">Drawing</button>
        </template>
        <button class="cx-btn" type="button" @click="shell.more('walls')">More</button>
      </ContextBar>
    </template>
  </div>
</template>

<style scoped>
.width {
  z-index: 2;
}
.n {
  min-width: 68px;
  text-align: center;
}
</style>
