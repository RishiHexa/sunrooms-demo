<script setup>
import { computed, ref, shallowRef, watch } from 'vue'
import { useFloorPlan } from '../../floorplan/useFloorPlan.js'
import { setRoofStyle } from '../../floorplan/geometry.js'
import { applyStudioRoof } from '../../sunroom/studio.js'

/**
 * Roof tab: roof style (plan.roof; absent = lean-to), as option cards in one row. The choice and
 * what it stores are unchanged. Shown as 'leanto' = "Studio" (single slope), 'studio' = "A-frame":
 * the stored keys predate the supplier's naming correction of 2026-12-11 and are kept for saved
 * files (floorplan/geometry.js). The icons are drawings only.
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
    <div class="sec-head"><span class="dv-title">Roof style</span></div>
    <div class="opt-row" role="radiogroup" aria-label="Roof style">
      <button
        class="opt"
        :class="{ on: roofStyle === 'leanto' }"
        role="radio"
        :aria-checked="roofStyle === 'leanto'"
        title="Studio: single slope, falling from the house to the front gutter"
        @click="chooseRoof('leanto')"
      >
        <span class="opt-art">
          <svg viewBox="0 0 80 48" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round" aria-hidden="true">
            <polygon points="8,42 8,10 72,24 72,42" />
            <line x1="30" y1="15" x2="30" y2="42" stroke-width="1.5" />
            <line x1="52" y1="20" x2="52" y2="42" stroke-width="1.5" />
          </svg>
        </span>
        <span class="opt-name">Studio</span>
        <small>Single slope</small>
      </button>
      <button
        class="opt"
        :class="{ on: roofStyle === 'studio' }"
        role="radio"
        :aria-checked="roofStyle === 'studio'"
        title="A-frame: gable roof, ridge out from the house, level side walls, front wall peaked in the middle"
        @click="chooseRoof('studio')"
      >
        <span class="opt-art">
          <svg viewBox="0 0 80 48" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round" aria-hidden="true">
            <polygon points="8,42 8,26 40,6 72,26 72,42" />
            <line x1="24" y1="16" x2="24" y2="42" stroke-width="1.5" />
            <line x1="40" y1="6" x2="40" y2="42" stroke-width="1.5" />
            <line x1="56" y1="16" x2="56" y2="42" stroke-width="1.5" />
          </svg>
        </span>
        <span class="opt-name">A-frame</span>
        <small>Gable</small>
      </button>
    </div>
    <p v-if="roofNoticeText" class="notice">{{ roofNoticeText }}</p>
    <p v-if="error" class="error">{{ error }}</p>
    <p class="note">Heights and pitch are set on the Structure tab.</p>
  </section>
</template>
