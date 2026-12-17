<script setup>
import { computed, ref, shallowRef, watch } from 'vue'
import { useFloorPlan } from '../../floorplan/useFloorPlan.js'
import { setRoofStyle } from '../../floorplan/geometry.js'
import { applyStudioRoof } from '../../sunroom/studio.js'

/**
 * Model tab: roof style (plan.roof; absent = lean-to). Moved unchanged from the former
 * Dimensions panel. Shown as 'leanto' = "Studio" (single slope), 'studio' = "A-frame": the stored
 * keys predate the supplier's naming correction of 2026-12-11 and are kept for saved files
 * (floorplan/geometry.js).
 */
const props = defineProps({
  layout: { type: Object, required: true },
})

const { plan, commit } = useFloorPlan()
const error = ref('')
watch(plan, () => (error.value = ''))

const roofStyle = computed(() => plan.value.roof?.style ?? 'leanto')
const roofNotice = shallowRef(null) // { text, plan }: shown while that plan is current
const roofNoticeText = computed(() => (roofNotice.value && roofNotice.value.plan === plan.value ? roofNotice.value.text : ''))
function chooseRoof(style) {
  if (style === roofStyle.value) return
  // A-frame: also put the peak joint on the ridge (splits the front wall there)
  const res = style === 'studio' ? applyStudioRoof(plan.value, props.layout.spec) : setRoofStyle(plan.value, style)
  if (!res.ok) {
    error.value = res.error
    return
  }
  error.value = ''
  commit(res.plan)
  roofNotice.value = res.notice ? { text: res.notice, plan: res.plan } : null
}
</script>

<template>
  <section>
    <div class="sec-head">
      <span class="dv-title">Roof style</span>
      <span class="dv-badge">{{ layout.spec.name }}</span>
    </div>
    <div class="roof-style" role="group" aria-label="Roof style">
      <button class="dv-act sm" :class="{ on: roofStyle === 'leanto' }" :aria-pressed="roofStyle === 'leanto'" title="Studio: single slope, falling from the house to the front gutter" @click="chooseRoof('leanto')">
        Studio
      </button>
      <button class="dv-act sm" :class="{ on: roofStyle === 'studio' }" :aria-pressed="roofStyle === 'studio'" title="A-frame: gable roof, ridge out from the house, level side walls, front wall peaked in the middle" @click="chooseRoof('studio')">
        A-frame
      </button>
    </div>
    <p v-if="roofNoticeText" class="notice">{{ roofNoticeText }}</p>
    <p v-if="error" class="error">{{ error }}</p>
    <p class="note">Heights and pitch are set on the Structure tab, roof panels on the Roof tab.</p>
  </section>
</template>
