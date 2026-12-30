<script setup>
/**
 * Roof topic: the roof bar (style, partial panel, peak joint) and, in 3D, drag handles for the
 * overhangs and heights.
 */
import { computed, ref, shallowRef, watch } from 'vue'
import ContextBar from './ContextBar.vue'
import DragHandle from './DragHandle.vue'
import { roofHandles, roofPoint } from './roofHandles.js'
import { useShell } from './overlay.js'
import { useIsPhone } from '../../useMedia.js'
import { useFloorPlan } from '../../floorplan/useFloorPlan.js'
import { setRoofStyle, setRoomHeights, setStudioHeights } from '../../floorplan/geometry.js'
import { SECTIONS_4SEASON } from '../../sunroom/spec4season.js'
import { computeRoof, setRoofFill, setRoofOverhang } from '../../sunroom/roofPanels.js'
import { applyStudioRoof, placePeakJoints } from '../../sunroom/studio.js'

const props = defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
})

const shell = useShell()
const { plan, commit } = useFloorPlan()
const house = computed(() => props.layout.house)
const roof = computed(() => computeRoof(props.layout, SECTIONS_4SEASON))
// stored key 'studio' = "A-frame", absent = "Studio" (single slope)
const style = computed(() => plan.value.roof?.style ?? 'leanto')
const error = ref('')
watch(plan, () => (error.value = ''))

function apply(res) {
  if (!res.ok) {
    error.value = res.error
    return
  }
  error.value = ''
  commit(res.plan)
  if (res.notice) shell.say('ok', res.notice)
}
function chooseStyle(next) {
  if (next === style.value) return
  apply(next === 'studio' ? applyStudioRoof(plan.value, props.layout.spec) : setRoofStyle(plan.value, next))
}
const needsPeak = computed(() => style.value === 'studio' && !!props.layout.studio?.crossings.length)
const fixPeak = () => apply(placePeakJoints(plan.value, props.layout.spec))

// ---- the partial panel ----
const fillOptions = computed(() => {
  const r = roof.value
  if (!r || r.error || !(r.remainder > 1e-6 && r.full > 0)) return []
  if (r.style === 'studio') {
    return [
      { value: 'start', label: 'At the house', title: 'Partial panel against the house wall' },
      { value: 'split', label: 'Split evenly', title: 'Half of the leftover at each end' },
      { value: 'end', label: 'At the front', title: 'Partial panel at the front gable' },
    ]
  }
  const leftIsStart = r.startSide === 'left'
  return [
    { value: leftIsStart ? 'start' : 'end', label: 'Left end', title: 'Partial panel at the left end, seen from outside' },
    { value: 'split', label: 'Split evenly', title: 'Half of the leftover at each end' },
    { value: leftIsStart ? 'end' : 'start', label: 'Right end', title: 'Partial panel at the right end, seen from outside' },
  ]
})
const setFill = (v) => apply(setRoofFill(plan.value, v === 'end' ? null : v)) // 'end' is the default: store nothing

// ---- drag handles ----
const overhang = (edge) => (p, v) => setRoofOverhang(p, edge, v, props.layout.spec)
// While the back height has not been entered, it keeps following the default slope.
const frontHeight = (p, v) => setRoomHeights(p, v, p.heights?.back ?? null)
const backHeight = (p, v) => setRoomHeights(p, house.value.frontHeight, v)
const wallHeight = (p, v) => setStudioHeights(p, v, p.roof?.pitch ?? null)
const pitch = (p, v) => setStudioHeights(p, p.roof?.eave ?? null, v)
const HANDLES = {
  left: { name: 'Left overhang', apply: overhang('left'), icon: 'swap_horiz', tagDx: -92, tagDy: 0 },
  right: { name: 'Right overhang', apply: overhang('right'), icon: 'swap_horiz' },
  eave: { name: 'Eave overhang', apply: overhang('eave'), icon: 'swap_horiz', tagDx: -92, tagDy: 0 },
  front: { name: 'Front overhang', apply: overhang('front'), icon: 'swap_horiz' },
  frontHeight: { name: 'Front height', apply: frontHeight, tagDx: 0, tagDy: 46 },
  backHeight: { name: 'Height at the house', apply: backHeight, tagDx: -112, tagDy: 0 },
  wallHeight: { name: 'Wall height', apply: wallHeight, tagDx: 84, tagDy: 0 },
  pitch: { name: 'Roof pitch', label: 'Pitch (rise per foot)', apply: pitch, tagDx: 0, tagDy: -48 },
}
/** Phones: short labels above or below the handles, so none runs off the narrow screen. */
const PHONE = {
  left: { label: 'Overhang', tagDx: -8, tagDy: 42 },
  right: { label: 'Overhang' },
  eave: { label: 'Overhang', tagDx: 0, tagDy: 42 },
  front: { label: 'Overhang' },
  backHeight: { label: 'At the house', tagDx: 0, tagDy: -42 },
  wallHeight: { tagDx: 0, tagDy: 42 },
}
const isPhone = useIsPhone()
const handles = computed(() => roofHandles(props.layout, roof.value).map((h) => ({ ...HANDLES[h.key], ...(isPhone.value ? PHONE[h.key] : null), ...h })))

const middle = computed(() => {
  const h = house.value
  if (!h) return null
  return roofPoint(h, (h.amin + h.amax) / 2, h.depth / 2, h.style === 'studio' ? h.ridgeHeight : h.frontHeight + (h.slope * h.depth) / 2)
})
</script>

<template>
  <ContextBar name="Roof" :at="middle" :dy="-130" :error="error">
    <button class="cx-btn" :class="{ on: style === 'leanto' }" :aria-pressed="style === 'leanto'" type="button" title="Studio: single slope, falling from the house to the front gutter" @click="chooseStyle('leanto')">
      <svg viewBox="0 0 80 48" aria-hidden="true"><polygon points="8,42 8,10 72,24 72,42" /></svg>
      Studio
    </button>
    <button class="cx-btn" :class="{ on: style === 'studio' }" :aria-pressed="style === 'studio'" type="button" title="A-frame: gable roof, ridge out from the house" @click="chooseStyle('studio')">
      <svg viewBox="0 0 80 48" aria-hidden="true"><polygon points="8,42 8,26 40,6 72,26 72,42" /></svg>
      A-frame
    </button>
    <template v-if="fillOptions.length">
      <span class="cx-sep" />
      <span class="lbl">Partial panel</span>
      <button v-for="o in fillOptions" :key="o.label" class="cx-btn" :class="{ on: roof.fill === o.value }" :aria-pressed="roof.fill === o.value" :title="o.title" type="button" @click="setFill(o.value)">
        {{ o.label }}
      </button>
    </template>
    <template v-if="needsPeak">
      <span class="cx-sep" />
      <button class="cx-btn" type="button" title="A wall crosses the ridge and is not built: the front needs a peak joint on the ridge" @click="fixPeak">
        <span class="material-icons" aria-hidden="true">vertical_align_center</span>
        Put the peak joint on the ridge
      </button>
    </template>
    <span class="cx-sep" />
    <button class="cx-btn" type="button" aria-label="More roof settings" title="More roof settings" @click="shell.more('roof')">
      <span class="material-icons" aria-hidden="true">more_horiz</span>
      More
    </button>
  </ContextBar>
  <DragHandle
    v-for="h in handles"
    :key="h.key"
    :at="h.at"
    :dir="h.dir"
    :scale="h.scale"
    :value="h.value"
    :apply="h.apply"
    :name="h.name"
    :label="h.label"
    :icon="h.icon"
    :tag-dx="h.tagDx"
    :tag-dy="h.tagDy"
  />
</template>

<style scoped>
svg {
  width: 26px;
  height: 17px;
  fill: none;
  stroke: currentColor;
  stroke-width: 6;
  stroke-linejoin: round;
}
.lbl {
  padding: 0 4px;
  color: var(--text-2);
  white-space: nowrap;
}
</style>
