import { computed } from 'vue'
import { useFloorPlan } from '../floorplan/useFloorPlan.js'
import { computeLayout } from './layout.js'
import { computeRoof } from './roofPanels.js'
import { SECTIONS_4SEASON, SPEC_4SEASON } from './spec4season.js'

const { plan } = useFloorPlan()

/** Sunroom layout derived from the current floor plan (recomputed on every plan change). */
const layout = computed(() => computeLayout(plan.value, SPEC_4SEASON))

/** Roof overhangs, panel dimensions and the panel run (sunroom/roofPanels.js); null without a house wall. */
const roof = computed(() => computeRoof(layout.value, SECTIONS_4SEASON))

export function useSunroom() {
  return { layout, roof, spec: SPEC_4SEASON }
}
