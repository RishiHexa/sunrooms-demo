<script setup>
import { computed, ref, watch } from 'vue'
import LengthField from './LengthField.vue'
import RoofStrip from './RoofStrip.vue'
import { useFloorPlan } from '../floorplan/useFloorPlan.js'
import { formatInches, formatMm } from '../floorplan/units.js'
import { SECTIONS_4SEASON } from '../sunroom/spec4season.js'
import { computeRoof, resetRoofPanels, setRoofFill, setRoofLength, setRoofOverhang, setRoofPanel } from '../sunroom/roofPanels.js'

/**
 * Roof panels (client flow): the 2D plan + the overhangs give the roof's span; the panel width is
 * fixed, so the span is cut into whole panels plus one partial panel, which the user puts at either
 * end or splits between both. Panel type, width, length and depth are editable. All of it is stored
 * on the plan (plan.roofPanels) through sunroom/roofPanels.js, so undo, save and load cover it.
 * The wall-by-wall overhang is edited from the selected wall (Roof tab, WallOverhangSection).
 */
const props = defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
  closable: { type: Boolean, default: true }, // false when shown inline (Roof tab), not in a popup
})
const emit = defineEmits(['close'])

const { plan, commit } = useFloorPlan()
const spec = computed(() => props.layout.spec)
const roof = computed(() => computeRoof(props.layout, SECTIONS_4SEASON))
const lean = computed(() => roof.value?.style !== 'studio')
const stored = computed(() => plan.value.roofPanels ?? null)

const error = ref('')
watch(plan, () => (error.value = ''))

/** Exact value for computed sizes (no 1/16" rounding, which could understate a minimum). */
const exact = (v) => (props.unit === 'mm' ? formatMm(v) : `${parseFloat(v.toFixed(4))}"`)
const nice = (v) => (props.unit === 'mm' ? formatMm(v) : formatInches(v))

function apply(res) {
  if (!res.ok) {
    error.value = res.error
    return
  }
  error.value = ''
  commit(res.plan)
}

// ---- overhangs ---------------------------------------------------------------------------------
const edges = computed(() => {
  const r = roof.value
  if (!r) return []
  const o = r.overhang
  return lean.value
    ? [
        { key: 'left', label: 'Left edge', value: o.left, src: o.source.left },
        { key: 'right', label: 'Right edge', value: o.right, src: o.source.right },
        { key: 'front', label: 'Front edge', value: o.front, src: o.source.front },
      ]
    : [
        { key: 'eave', label: 'Eaves (left + right)', value: o.left, src: o.source.left },
        { key: 'front', label: 'Front gable', value: o.front, src: o.source.front },
      ]
})
const setEdge = (key, v) => apply(setRoofOverhang(plan.value, key, v, spec.value))
const setAll = (v) => apply(setRoofOverhang(plan.value, 'all', v, spec.value))
const anyOverhang = computed(() => !!stored.value && Object.values(stored.value.overhang).some((v) => v != null))
const resetOverhangs = () => {
  const next = JSON.parse(JSON.stringify(plan.value))
  if (next.roofPanels) {
    next.roofPanels.overhang = { common: null, left: null, right: null, front: null }
    const r = next.roofPanels
    if (r.fill == null && r.width == null && r.thickness == null && r.type == null) delete next.roofPanels
  }
  commit(next)
}

// ---- the partial panel ---------------------------------------------------------------------------
const hasPartial = computed(() => !!roof.value && roof.value.remainder > 1e-6 && roof.value.full > 0)
const fillOptions = computed(() => {
  const r = roof.value
  if (!r) return []
  if (!lean.value) {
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

// ---- panel dimensions -------------------------------------------------------------------------------
const setWidth = (v) => apply(setRoofPanel(plan.value, { width: v }, spec.value))
const setDepth = (v) => apply(setRoofPanel(plan.value, { thickness: v }, spec.value))
const setType = (id) => apply(setRoofPanel(plan.value, { type: id === spec.value.defaultRoofPanelType ? null : id }, spec.value))
const setLength = (v) => apply(setRoofLength(plan.value, roof.value, v, spec.value))
const reset = () => apply(resetRoofPanels(plan.value))

const countText = computed(() => {
  const r = roof.value
  if (!r) return ''
  const parts = []
  if (r.full) parts.push(`${r.full} × ${nice(r.panel.width)}`)
  const part = r.panels.filter((p) => p.partial)
  if (part.length === 1) parts.push(`1 partial ${nice(part[0].width)}`)
  else if (part.length > 1) parts.push(`2 partial ${nice(part[0].width)}`)
  const per = lean.value ? '' : ' per side'
  return `${r.panels.length} panel${r.panels.length === 1 ? '' : 's'}${per}: ${parts.join(' + ')}${lean.value ? '' : ` (${r.count} in all)`}`
})
</script>

<template>
  <section v-if="roof && !roof.error" :class="{ popup: closable }">
    <div class="sec-head">
      <span class="dv-title">Roof panels</span>
      <span class="head-btns">
        <button class="dv-act sm ghost" :disabled="!stored" title="Overhangs, panel size and the partial panel back to the defaults" @click="reset">
          <span class="material-icons" aria-hidden="true">restart_alt</span>
          Reset all
        </button>
        <button v-if="closable" class="close" title="Close (Esc)" aria-label="Close roof panels" @click="emit('close')">
          <span class="material-icons" aria-hidden="true">close</span>
        </button>
      </span>
    </div>

    <!-- the span and the panels cut from it -->
    <div class="layout-card">
      <RoofStrip :roof="roof" :unit="unit" />
      <p class="count">{{ countText }}</p>
    </div>

    <!-- overhangs -->
    <div class="sub-head">
      <span class="sub-title">Overhang</span>
      <button class="dv-act sm ghost" :disabled="!anyOverhang" title="Every edge back to its default overhang" @click="resetOverhangs">Reset</button>
    </div>
    <LengthField
      label="All edges"
      :value="stored?.overhang.common ?? null"
      :unit="unit"
      :min="0"
      @change="setAll"
    />
    <div class="pair">
      <LengthField
        v-for="e in edges"
        :key="e.key"
        :label="e.label"
        :value="e.value"
        :unit="unit"
        :min="0"
        @change="(v) => setEdge(e.key, v)"
      />
    </div>

    <!-- where the partial panel goes -->
    <div class="sub-head">
      <span class="sub-title">Partial panel</span>
    </div>
    <div v-if="hasPartial" class="fill dv-choice" role="group" aria-label="Where the partial panel goes">
      <button
        v-for="o in fillOptions"
        :key="o.value"
        :class="{ on: roof.fill === o.value }"
        :aria-pressed="roof.fill === o.value"
        :title="o.title"
        @click="setFill(o.value)"
      >
        {{ o.label }}
      </button>
    </div>
    <p v-else class="note">No partial panel.</p>

    <!-- the panel itself -->
    <div class="sub-head">
      <span class="sub-title">Panel</span>
    </div>
    <label class="type-row">
      <span class="lbl">Type</span>
      <select class="dv-input" :value="roof.panel.type" aria-label="Roof panel type" @change="setType($event.target.value)">
        <option v-for="t in spec.roofPanelTypes" :key="t.id" :value="t.id">{{ t.label }}</option>
      </select>
    </label>
    <LengthField
      label="Width"
      :value="roof.panel.width"
      :unit="unit"
      :min="spec.roofPanelMinWidth"
      :hint="roof.custom.width ? `Not standard (standard ${exact(roof.panel.standardWidth)})` : ''"
      @change="setWidth"
    />
    <div class="pair">
      <LengthField
        label="Length"
        :value="roof.panel.length"
        :unit="unit"
        @change="setLength"
      />
      <LengthField
        label="Depth"
        :value="roof.panel.thickness"
        :unit="unit"
        :min="0.5"
        :hint="roof.custom.thickness ? 'Not standard' : ''"
        @change="setDepth"
      />
    </div>
    <p v-if="error" class="error">{{ error }}</p>

    <details class="rdetails">
      <summary>
        <span>Every roof panel ({{ roof.panels.length }})</span>
        <span class="material-icons chev" aria-hidden="true">expand_more</span>
      </summary>
      <div class="rlist">
        <div class="rrow head"><span>#</span><span class="rv">Width</span><span class="rv">Length</span><span class="rv">Depth</span></div>
        <div v-for="p in roof.panels" :key="p.index" class="rrow" :class="{ part: p.partial }">
          <span class="rnum">{{ p.index }}</span>
          <span class="rv">{{ exact(p.width) }}<span v-if="p.partial" class="tag">partial</span></span>
          <span class="rv">{{ exact(roof.panel.length) }}</span>
          <span class="rv">{{ exact(roof.panel.thickness) }}</span>
        </div>
      </div>
    </details>
  </section>
</template>

<style scoped>
/* in a popup the section needs its own padding; inline in the sidebar the sidebar pads it already */
section.popup {
  padding: 0 14px 14px;
}
.head-btns {
  display: flex;
  align-items: center;
  gap: 6px;
}
.close {
  width: 24px;
  height: 24px;
  padding: 0;
  display: grid;
  place-items: center;
  border: none;
  border-radius: 6px;
  background: none;
  color: var(--text-faint);
  font-size: 18px;
  cursor: pointer;
  transition: color 0.15s, background-color 0.15s;
}
.close:hover {
  background: var(--border-soft);
  color: var(--text-2);
}
.sec-head,
.sub-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.sec-head {
  min-height: 36px;
  padding: 4px 0 6px;
}
.sub-head {
  min-height: 32px;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--border-soft);
}
.sub-title {
  font-size: var(--fs-body);
  font-weight: 600;
  color: var(--text);
}
/* the span diagram and the count, read together */
.layout-card {
  padding: 10px 10px 8px;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: var(--surface-2);
}
.count {
  margin: 2px 0 0;
  font-size: var(--fs-label);
  font-weight: 500;
  color: var(--text);
}
.note,
.error,
.warn {
  margin: 6px 0 0;
  font-size: var(--fs-label);
  line-height: 1.4;
}
.note {
  color: var(--text-muted);
}
.error {
  color: var(--danger-ink);
}
.warn {
  color: var(--amber-ink);
}
.fill {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.type-row {
  display: grid;
  grid-template-columns: 1fr;
  gap: 6px;
  padding: 6px 0;
}
.type-row .lbl {
  font-size: var(--fs-label);
  font-weight: 500;
  color: var(--text-2);
}
/* the full panel list, folded away: the strip above already shows the cut */
.rdetails {
  margin-top: 14px;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
}
.rdetails summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 38px;
  padding: 0 8px 0 12px;
  font-size: var(--fs-label);
  font-weight: 600;
  color: var(--text-2);
  cursor: pointer;
  list-style: none;
  user-select: none;
}
.rdetails summary::-webkit-details-marker {
  display: none;
}
.rdetails summary:hover {
  color: var(--text);
}
.rdetails summary:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: -2px;
  border-radius: var(--r-md);
}
.rdetails .chev {
  font-size: 20px;
  transition: transform 0.2s;
}
.rdetails[open] .chev {
  transform: rotate(180deg);
}
/* roof panel table. Own class names, apart from the sidebar's shared styles */
.rlist {
  border-top: 1px solid var(--border);
  overflow-x: auto;
}
.rrow {
  display: grid;
  grid-template-columns: 18px repeat(3, minmax(max-content, 1fr));
  gap: 8px;
  align-items: center;
  padding: 6px 12px;
  font-size: var(--fs-label);
}
.rrow + .rrow {
  border-top: 1px solid var(--border-soft);
}
.rrow.head {
  background: var(--surface-2);
  font-size: var(--fs-cap);
  font-weight: 600;
  color: var(--text-muted);
}
.rrow.part {
  background: var(--note-bg);
}
.rv {
  text-align: right;
  font-family: var(--font-mono);
  color: var(--text);
  white-space: nowrap;
}
.rrow.head {
  font-family: var(--font-title);
}
.rrow.head .rv {
  font-family: var(--font-title);
  color: var(--text-muted);
}
.rnum {
  color: var(--text-muted);
}
.tag {
  display: block;
  font-size: var(--fs-cap);
  color: var(--amber-ink);
}
</style>
