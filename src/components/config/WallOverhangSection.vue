<script setup>
import { computed, inject, ref, watch } from 'vue'
import LengthField from '../LengthField.vue'
import WallPicker from './WallPicker.vue'
import { useFloorPlan } from '../../floorplan/useFloorPlan.js'
import { SECTIONS_4SEASON } from '../../sunroom/spec4season.js'
import { computeRoof, roofEdgeOfWall, setRoofOverhang } from '../../sunroom/roofPanels.js'

/**
 * Roof tab: the roof overhang over the selected wall (plan.roofPanels; the roof edge this wall
 * faces). Moved unchanged from the former Dimensions panel's selected-wall section.
 */
const props = defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
})

const { plan, commit } = useFloorPlan()
const wall3d = inject('wall3d')
const wall = computed(() => (wall3d.editor.open ? wall3d.editor.wall : -1))
const house = computed(() => props.layout.house)
const layoutWall = computed(() => props.layout.walls.find((w) => w.index === wall.value) ?? null)

const roofNow = computed(() => computeRoof(props.layout, SECTIONS_4SEASON))
const wallEdge = computed(() => (layoutWall.value && house.value ? roofEdgeOfWall(layoutWall.value, house.value) : { edge: null, outermost: false }))
const wallEdgeLabel = computed(() => {
  const e = wallEdge.value.edge
  return !e ? '' : roofNow.value?.style === 'studio' && e !== 'front' ? 'eaves (both sides)' : e === 'front' ? (roofNow.value?.style === 'studio' ? 'front gable' : 'front edge') : `${e} edge`
})
const wallOverhang = computed(() => (wallEdge.value.edge && roofNow.value?.overhang ? roofNow.value.overhang[wallEdge.value.edge] : null))
const wallOverhangHint = computed(() => {
  const src = roofNow.value?.overhang?.source?.[wallEdge.value.edge]
  const from = src === 'edge' ? 'set' : src === 'common' ? 'from “All edges”' : 'default'
  return `Roof ${wallEdgeLabel.value} (${from}); the same for every wall on this edge.${wallEdge.value.outermost ? '' : ' Measured from the outermost wall line on this edge.'}`
})
const overhangError = ref('')
watch([plan, wall], () => (overhangError.value = ''))
function setWallOverhang(v) {
  const e = wallEdge.value.edge
  const key = roofNow.value?.style === 'studio' && e !== 'front' ? 'eave' : e
  const res = setRoofOverhang(plan.value, key, v, props.layout.spec)
  if (!res.ok) {
    overhangError.value = res.error
    return
  }
  overhangError.value = ''
  commit(res.plan)
}
</script>

<template>
  <section v-if="roofNow && !roofNow.error">
    <div class="sec-head">
      <span class="dv-title">Overhang for each wall</span>
    </div>
    <WallPicker :layout="layout" />
    <LengthField
      v-if="layoutWall && wallEdge.edge && roofNow?.overhang"
      label="Roof overhang"
      :value="wallOverhang"
      :unit="unit"
      :min="0"
      :hint="wallOverhangHint"
      :error="overhangError"
      @change="setWallOverhang"
    />
    <p v-else-if="layoutWall" class="empty">No roof overhang is set from this wall.</p>
    <p v-else class="empty">Pick a wall to set the roof overhang over it.</p>
  </section>
</template>
