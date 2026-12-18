<script setup>
import { computed, ref, shallowRef, watch } from 'vue'
import LengthField from '../LengthField.vue'
import { useFloorPlan } from '../../floorplan/useFloorPlan.js'
import { resetRoomHeights, setRoomHeights, setStudioHeights } from '../../floorplan/geometry.js'
import { placePeakJoints } from '../../sunroom/studio.js'

/**
 * Structure tab: room heights. Moved unchanged from the former Dimensions panel. Heights are
 * stored on the plan (plan.heights / plan.roof) and applied through setRoomHeights /
 * setStudioHeights, so the 2D and 3D views share the same constraints and undo history.
 */
const props = defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
})

const { plan, commit } = useFloorPlan()
const house = computed(() => props.layout.house)
const heightError = ref('')
watch(plan, () => (heightError.value = ''))

const roofStyle = computed(() => plan.value.roof?.style ?? 'leanto')

// ---- lean-to ("Studio") ----
function applyHeights(front, back) {
  const res = setRoomHeights(plan.value, front, back)
  if (!res.ok) {
    heightError.value = res.error
    return
  }
  heightError.value = ''
  commit(res.plan)
}
// While the back height has not been entered, it keeps following the default slope.
const setFront = (v) => applyHeights(v, plan.value.heights?.back ?? null)
const setBack = (v) => applyHeights(house.value.frontHeight, v)
function reset() {
  heightError.value = ''
  commit(resetRoomHeights(plan.value).plan)
}

// ---- stored key 'studio' = "A-frame" ----
const studio = computed(() => props.layout.studio ?? null)
function applyStudio(eave, pitch) {
  const res = setStudioHeights(plan.value, eave, pitch)
  if (!res.ok) {
    heightError.value = res.error
    return
  }
  heightError.value = ''
  commit(res.plan)
}
const setEave = (v) => applyStudio(v, plan.value.roof?.pitch ?? null)
// LengthField works in inches: the pitch is the rise in inches per foot
const setPitch = (v) => applyStudio(plan.value.roof?.eave ?? null, v)
const resetStudio = () => applyStudio(null, null)

const peakNotice = shallowRef(null) // { text, plan }: shown while that plan is current
const peakNoticeText = computed(() => (peakNotice.value && peakNotice.value.plan === plan.value ? peakNotice.value.text : ''))
function fixPeak() {
  const res = placePeakJoints(plan.value, props.layout.spec)
  if (!res.ok) {
    heightError.value = res.error
    return
  }
  heightError.value = ''
  commit(res.plan)
  peakNotice.value = res.notice ? { text: res.notice, plan: res.plan } : null
}
</script>

<template>
  <section>
    <div class="sec-head">
      <span class="dv-title">Room height</span>
      <button
        class="dv-act sm ghost"
        :disabled="!house?.customHeights"
        title="Use the system default heights"
        @click="roofStyle === 'studio' ? resetStudio() : reset()"
      >
        <span class="material-icons" aria-hidden="true">restart_alt</span>
        Reset
      </button>
    </div>
    <p v-if="peakNoticeText" class="notice">{{ peakNoticeText }}</p>
    <template v-if="house && roofStyle === 'studio'">
      <LengthField label="Wall height" :value="house.eaveHeight" :unit="unit" @change="setEave" />
      <LengthField label="Roof pitch (rise per foot)" :value="house.pitchPerFoot" :unit="unit" @change="setPitch" />
      <p v-if="heightError" class="error">{{ heightError }}</p>
      <template v-if="studio?.crossings.length">
        <p class="error">A wall crosses the ridge and is not built: the front needs a peak joint on the ridge.</p>
        <button class="dv-act sm" @click="fixPeak">
          <span class="material-icons" aria-hidden="true">vertical_align_center</span>
          Put the peak joint on the ridge
        </button>
      </template>
    </template>
    <p v-else-if="heightError && roofStyle === 'studio'" class="error">{{ heightError }}</p>
    <template v-if="house && roofStyle === 'leanto'">
      <LengthField label="Front height" :value="house.frontHeight" :unit="unit" @change="setFront" />
      <LengthField label="Height at the house" :value="house.heightAtHouse" :unit="unit" @change="setBack" />
      <p v-if="heightError" class="error">{{ heightError }}</p>
    </template>
    <p v-if="!house" class="note">Set a house wall first.</p>
  </section>
</template>
