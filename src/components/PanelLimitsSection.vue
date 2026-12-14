<script setup>
import { computed, ref, watch } from 'vue'
import LengthField from './LengthField.vue'
import { useFloorPlan } from '../floorplan/useFloorPlan.js'
import { formatInches, formatMm } from '../floorplan/units.js'
import { SPEC_4SEASON } from '../sunroom/spec4season.js'
import { resetPanelLimits, setPanelLimit, storedOverrides } from '../sunroom/panelLimits.js'

/**
 * Wall panel width limits (min / max per panel type). The supplier values are the defaults
 * (spec4season.js panelLimits, never edited); a change is stored on THIS plan only
 * (plan.panelLimits, sunroom/panelLimits.js), so undo, save and load cover it and other plans
 * are not affected. Entering the supplier value again removes the override.
 */
const props = defineProps({
  unit: { type: String, default: 'in' },
})

const { plan, commit } = useFloorPlan()
const open = ref(false)
const error = ref('')
const errorKey = ref('')
watch(plan, () => (error.value = ''))

const spec = SPEC_4SEASON
const types = Object.entries(spec.panelLimits).map(([id, l]) => ({ id, ...l }))
const overrides = computed(() => storedOverrides(plan.value))
const anyOverride = computed(() => Object.keys(overrides.value).length > 0)

const nice = (v) => (props.unit === 'mm' ? formatMm(v) : formatInches(v))
const current = (id, f) => overrides.value[id]?.[f] ?? spec.panelLimits[id][f]
const changed = (id, f) => overrides.value[id]?.[f] != null

function set(id, field, v) {
  const res = setPanelLimit(plan.value, id, field, v, spec)
  if (!res.ok) {
    error.value = res.error
    errorKey.value = `${id}.${field}`
    return
  }
  error.value = ''
  commit(res.plan)
}
function reset(id = null) {
  error.value = ''
  commit(resetPanelLimits(plan.value, id).plan)
}

const summary = computed(() => {
  if (!anyOverride.value) return 'Supplier limits.'
  const n = Object.values(overrides.value).reduce((s, o) => s + Object.keys(o).length, 0)
  return `${n} limit${n === 1 ? '' : 's'} changed from the supplier values (this plan only).`
})
</script>

<template>
  <section>
    <div class="sec-head">
      <span class="dv-title">Panel width limits</span>
      <button class="dv-act sm" :class="{ on: open }" :aria-expanded="open" title="Smallest and largest width of each panel type" @click="open = !open">
        <span class="material-icons" aria-hidden="true">tune</span>
        {{ open ? 'Close' : 'Edit' }}
      </button>
    </div>
    <p class="note" :class="{ warn: anyOverride }">{{ summary }}</p>

    <template v-if="open">
      <div v-for="t in types" :key="t.id" class="type">
        <div class="type-head">
          <span class="type-name">{{ t.label }}</span>
          <button v-if="overrides[t.id]" class="dv-act sm" title="Back to the supplier limits for this type" @click="reset(t.id)">
            <span class="material-icons" aria-hidden="true">restart_alt</span>
            Reset
          </button>
        </div>
        <LengthField
          label="Min width"
          :value="current(t.id, 'min')"
          :unit="unit"
          :error="errorKey === t.id + '.min' ? error : ''"
          :hint="changed(t.id, 'min') ? `Changed; supplier ${nice(t.min)}` : `Supplier ${nice(t.min)}`"
          @change="(v) => set(t.id, 'min', v)"
        />
        <LengthField
          label="Max width"
          :value="current(t.id, 'max')"
          :unit="unit"
          :error="errorKey === t.id + '.max' ? error : ''"
          :hint="changed(t.id, 'max') ? `Changed; supplier ${nice(t.max)}` : `Supplier ${nice(t.max)}`"
          @change="(v) => set(t.id, 'max', v)"
        />
      </div>
      <p class="note">The door is a fixed {{ nice(spec.doorWidth) }} and has no limits. A changed limit is not a supplier standard: it is marked on the cut list. It changes how many panels a wall gets, so check the walls afterwards.</p>
      <button class="dv-act sm all" :disabled="!anyOverride" @click="reset()">
        <span class="material-icons" aria-hidden="true">restart_alt</span>
        Reset all to supplier limits
      </button>
    </template>
  </section>
</template>

<style scoped>
section {
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-soft);
}
.sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 36px;
  padding: 6px 0;
}
.note {
  margin: 6px 0 0;
  font-size: 10px;
  line-height: 1.4;
  color: var(--text-muted);
}
.note.warn {
  color: var(--amber-ink);
}
.type {
  margin-top: 8px;
  padding-top: 6px;
  border-top: 1px solid var(--border-soft);
}
.type-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.type-name {
  font-family: var(--font-title);
  font-size: 10px;
  font-weight: 700;
  color: var(--text-faint);
  text-transform: uppercase;
  letter-spacing: 0.08em;
}
.all {
  margin-top: 8px;
}
</style>
