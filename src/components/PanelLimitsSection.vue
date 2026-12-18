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
// one panel type expanded at a time (client review: keep them closed, open the one to change)
const openType = ref(null)
const showLimits = ref(false) // supplier settings: folded away unless asked for
const toggleType = (id) => (openType.value = openType.value === id ? null : id)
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
  if (!anyOverride.value) return ''
  return 'Custom limits in use (not supplier standard).'
})
</script>

<template>
  <section>
    <div class="sec-head">
      <button class="fold-head" type="button" :aria-expanded="showLimits" @click="showLimits = !showLimits">
        <span class="dv-title">Panel width limits</span>
        <span class="material-icons" aria-hidden="true">{{ showLimits ? 'expand_less' : 'expand_more' }}</span>
      </button>
      <button v-if="showLimits && anyOverride" class="dv-act sm" title="Every panel type back to the supplier limits" @click="reset()">
        <span class="material-icons" aria-hidden="true">restart_alt</span>
        Reset all
      </button>
    </div>
    <p v-if="anyOverride" class="note warn">{{ summary }}</p>

    <div v-if="showLimits" class="types">
      <div v-for="t in types" :key="t.id" class="type" :class="{ open: openType === t.id }">
        <button class="type-head" type="button" :aria-expanded="openType === t.id" @click="toggleType(t.id)">
          <span class="type-name">{{ t.label }}</span>
          <span class="type-range dv-mono" :class="{ changed: overrides[t.id] }" :title="overrides[t.id] ? 'Changed from the supplier limits (this plan only)' : 'Supplier limits'">
            {{ nice(current(t.id, 'min')) }} – {{ nice(current(t.id, 'max')) }}
          </span>
          <span class="material-icons chev" aria-hidden="true">{{ openType === t.id ? 'expand_less' : 'expand_more' }}</span>
        </button>
        <div v-if="openType === t.id" class="type-body">
          <div class="minmax">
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
          <button v-if="overrides[t.id]" class="dv-act sm" title="Back to the supplier limits for this type" @click="reset(t.id)">
            <span class="material-icons" aria-hidden="true">restart_alt</span>
            Reset {{ t.label.toLowerCase() }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
section {
  padding: 8px 0 12px;
  border-bottom: none;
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
  font-size: var(--fs-label);
  line-height: 1.4;
  color: var(--text-muted);
}
.note.warn {
  color: var(--amber-ink);
}
.fold-head {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 0;
  border: none;
  background: none;
  color: var(--text-faint);
  cursor: pointer;
}
.fold-head .material-icons {
  font-size: 18px;
}
.fold-head .dv-title {
  font-weight: 500;
  color: var(--text-2);
}
.fold-head:hover .dv-title,
.fold-head:hover {
  color: var(--text);
}
.fold-head:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: 2px;
}
.types {
  margin-top: 8px;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
}
.type + .type {
  border-top: 1px solid var(--border-soft);
}
.type-head {
  width: 100%;
  min-height: 34px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 6px 0 10px;
  border: none;
  background: var(--surface);
  color: var(--text);
  text-align: left;
  cursor: pointer;
}
.type-head:hover {
  background: var(--surface-2);
}
.type-head:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: -2px;
}
.type.open .type-head {
  background: var(--surface-2);
}
.type-name {
  flex: 1;
  min-width: 0;
  font-size: var(--fs-body);
  font-weight: 600;
}
.type-range {
  font-size: var(--fs-label);
  color: var(--text-muted);
  white-space: nowrap;
}
.type-range.changed {
  color: var(--amber-ink);
}
.chev {
  font-size: 18px;
  color: var(--text-faint);
}
.type-body {
  padding: 2px 10px 10px;
  background: var(--surface-2);
}
/* Min and Max side by side; they stack only when the panel is too narrow for two */
.minmax {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(118px, 1fr));
  column-gap: 8px;
}
</style>
