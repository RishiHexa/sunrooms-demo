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
        <button class="dv-act sm" :disabled="!stored" title="Overhangs, panel size and the partial panel back to the defaults" @click="reset">
          <span class="material-icons" aria-hidden="true">restart_alt</span>
          Reset
        </button>
        <button v-if="closable" class="close" title="Close (Esc)" aria-label="Close roof panels" @click="emit('close')">
          <span class="material-icons" aria-hidden="true">close</span>
        </button>
      </span>
    </div>

    <!-- 1 + 2 -> 3: span and the panels cut from it -->
    <div class="sub-head first">
      <span class="step">1 · Span</span>
    </div>
    <RoofStrip :roof="roof" :unit="unit" />
    <p class="count">{{ countText }}</p>

    <!-- 2: overhangs -->
    <div class="sub-head">
      <span class="step">2 · Overhang</span>
      <button class="dv-act sm" :disabled="!anyOverhang" title="Every edge back to its default overhang" @click="resetOverhangs">Reset</button>
    </div>
    <LengthField
      label="All edges"
      :value="stored?.overhang.common ?? null"
      :unit="unit"
      :min="0"
      @change="setAll"
    />
    <LengthField
      v-for="e in edges"
      :key="e.key"
      :label="e.label"
      :value="e.value"
      :unit="unit"
      :min="0"
      @change="(v) => setEdge(e.key, v)"
    />

    <!-- 3: where the partial panel goes -->
    <div class="sub-head">
      <span class="step">3 · Partial panel</span>
    </div>
    <div class="fill" role="group" aria-label="Where the partial panel goes">
      <button
        v-for="o in fillOptions"
        :key="o.value"
        class="dv-act sm"
        :class="{ on: hasPartial && (roof.fill === o.value) }"
        :aria-pressed="hasPartial && roof.fill === o.value"
        :disabled="!hasPartial"
        :title="o.title"
        @click="setFill(o.value)"
      >
        {{ o.label }}
      </button>
    </div>
    <p v-if="!hasPartial" class="note">No partial panel.</p>

    <!-- 4: the panel itself -->
    <div class="sub-head">
      <span class="step">4 · Panel</span>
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
    <p v-if="error" class="error">{{ error }}</p>

    <div class="rlist">
      <div class="rrow head"><span>#</span><span class="rv">Width</span><span class="rv">Length</span><span class="rv">Depth</span></div>
      <div v-for="p in roof.panels" :key="p.index" class="rrow" :class="{ part: p.partial }">
        <span class="rnum">{{ p.index }}</span>
        <span class="rv">{{ exact(p.width) }}<span v-if="p.partial" class="tag">partial</span></span>
        <span class="rv">{{ exact(roof.panel.length) }}</span>
        <span class="rv">{{ exact(roof.panel.thickness) }}</span>
      </div>
    </div>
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
  padding: 6px 0;
}
.sub-head {
  min-height: 28px;
  margin-top: 8px;
}
.step {
  margin: 0;
  font: 600 10px var(--font-title);
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--text-muted);
}
.sub-head.first {
  margin-top: 0;
}
.count {
  margin: 0 0 4px;
  font-size: 11px;
  font-weight: 500;
  color: var(--text);
}
.note,
.error,
.warn {
  margin: 6px 0 0;
  font-size: 10px;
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
  display: flex;
  gap: 6px;
}
.fill .dv-act {
  flex: 1;
  justify-content: center;
}
.type-row {
  display: grid;
  grid-template-columns: 1fr;
  gap: 4px;
  padding: 4px 0;
}
.type-row .lbl {
  font-size: 11px;
  color: var(--text-2);
}
/* roof panel table. Own class names: the sidebar's shared .prow grid (window list) must not apply */
.rlist {
  margin-top: 8px;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow-x: auto;
}
.rrow {
  display: grid;
  grid-template-columns: 18px repeat(3, minmax(max-content, 1fr));
  gap: 8px;
  align-items: center;
  padding: 5px 10px;
  font-size: 10px;
}
.rrow + .rrow {
  border-top: 1px solid var(--border-soft);
}
.rrow.head {
  background: var(--surface-2);
  font: 700 9px var(--font-title);
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--text-faint);
}
.rrow.part {
  background: var(--amber-bg);
}
.rv {
  text-align: right;
  font-family: var(--font-mono);
  color: var(--text);
  white-space: nowrap;
}
.rrow.head .rv {
  font-family: var(--font-title);
  color: var(--text-faint);
}
.rnum {
  color: var(--text-muted);
}
.tag {
  display: block;
  font: 500 8px var(--font);
  color: var(--amber-ink);
}
</style>
