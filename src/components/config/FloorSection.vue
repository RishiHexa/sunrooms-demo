<script setup>
import { computed, inject, ref, watch } from 'vue'
import LengthField from '../LengthField.vue'
import { useFloorPlan } from '../../floorplan/useFloorPlan.js'
import { setFloor } from '../../floorplan/geometry.js'
import { formatInches, formatMm } from '../../floorplan/units.js'
import { computeFloor, floorLevels, floorOptions, FLOOR_SPEC } from '../../sunroom/floor.js'
import { LAYERS } from '../../sunroom/layers.js'

/**
 * Floor tab: the framed floor under the room (plan.floor; absent = no floor) — on / off, the
 * finished floor height above grade and the finish, then what it takes (summary, bill of
 * materials, assumptions) from computeFloor (sunroom/floor.js, supplier Sunroom_Floor.FCStd).
 * Below: show / hide the floor track, floor and ground layers of the 3D view ('layers3d').
 */
const props = defineProps({
  unit: { type: String, default: 'in' },
})

const { plan, commit } = useFloorPlan()
const error = ref('')
watch(plan, () => (error.value = ''))

const opts = computed(() => floorOptions(plan.value))
const floor = computed(() => (opts.value.on ? computeFloor(plan.value) : null))
const minAbove = computed(() => Math.ceil(floorLevels({ finish: opts.value.finish }).assembly) + 1)

function store(next) {
  const res = setFloor(plan.value, next)
  if (!res.ok) {
    error.value = res.error
    return
  }
  error.value = ''
  commit(res.plan)
}
function turn(on) {
  if (on === opts.value.on) return
  store(on ? { aboveGrade: null, finish: null } : null)
}
function setAbove(v) {
  const assembly = floorLevels({ finish: opts.value.finish }).assembly
  if (!(v > assembly)) {
    error.value = `The floor is ${len(assembly)} deep: enter more than that.`
    return
  }
  store({ aboveGrade: v === FLOOR_SPEC.aboveGrade ? null : v, finish: plan.value.floor?.finish ?? null })
}
function setFinish(f) {
  if (f === opts.value.finish) return
  const assembly = floorLevels({ finish: f }).assembly
  if (!(opts.value.aboveGrade > assembly)) {
    error.value = `With this finish the floor is ${len(assembly)} deep: raise it above grade first.`
    return
  }
  store({ aboveGrade: plan.value.floor?.aboveGrade ?? null, finish: f === 'oak' ? null : f })
}

const len = (v) => (props.unit === 'mm' ? formatMm(v) : formatInches(v))
const area = (in2) => (props.unit === 'mm' ? `${(in2 * 0.00064516).toFixed(2)} m²` : `${(in2 / 144).toFixed(1)} sq ft`)

const facts = computed(() => {
  const f = floor.value
  if (!f?.ok) return []
  const q = f.quantities
  const S = f.spec
  const hangers = Object.entries(q.hangers).map(([k, n]) => `${n} × ${k}`).join(', ')
  return [
    ['Floor area', area(q.deckArea)],
    ['Build-up', `${len(f.levels.assembly)} (oak, plywood, ${S.lumber}, rigid, soffit)`],
    ['Joists', `${S.lumber} @ ${len(S.joistOC)} O.C. · ${q.fieldJoists} + ${q.endJoistPlies} end plies`],
    ['Longest clear span', len(q.maxClearSpan)],
    ['Blocking', q.blocks ? `${q.blocks} blocks, rows at ${q.blockRows.map(len).join(', ')}` : 'none'],
    ['Beams', `${q.beams} × ${S.beamPlies}-ply ${S.lumber}${q.interiorBeams ? ` (${q.interiorBeams} interior)` : ''}`],
    ['Helical piles', `${q.piles} × ${len(f.levels.pileLength)}, ${len(f.levels.stickup)} above grade`],
    ['Hangers', hangers],
    ['Ledger anchors', `${q.anchors}`],
    ['Subfloor sheets', `${q.sheets} (4' × 8')`],
  ]
})
const bom = computed(() => floor.value?.bom ?? [])
const qtyText = (r) => `${r.qty} ${r.unit}`

// ---- show in 3D ----
const layers = inject('layers3d')
const FLOOR_LAYERS = LAYERS.filter((l) => l.key === 'track' || l.key === 'deck' || l.key === 'floor')
function toggle(key) {
  layers.value = { ...layers.value, [key]: !layers.value[key] }
}
</script>

<template>
  <section>
    <div class="sec-head"><span class="dv-title">Floor</span></div>
    <div class="opt-row" role="radiogroup" aria-label="Floor">
      <button class="opt" :class="{ on: !opts.on }" role="radio" :aria-checked="!opts.on" @click="turn(false)">
        <span class="opt-art"><span class="material-icons" aria-hidden="true">texture</span></span>
        <span class="opt-name">No floor</span>
        <small>Walls on your slab or deck</small>
      </button>
      <button class="opt" :class="{ on: opts.on }" role="radio" :aria-checked="opts.on" @click="turn(true)">
        <span class="opt-art"><span class="material-icons" aria-hidden="true">grid_on</span></span>
        <span class="opt-name">Framed floor</span>
        <small>2x10 joists on helical piles</small>
      </button>
    </div>
    <p v-if="error" class="error">{{ error }}</p>
  </section>

  <template v-if="opts.on">
    <section>
      <div class="sec-head"><span class="dv-title">Height and finish</span></div>
      <LengthField
        label="Finished floor above grade"
        :value="opts.aboveGrade"
        :unit="unit"
        :min="minAbove"
        :hint="`Supplier drawing: ${len(FLOOR_SPEC.aboveGrade)}`"
        @change="setAbove"
      />
      <div class="field-label">Finish</div>
      <div class="opt-row" role="radiogroup" aria-label="Floor finish">
        <button class="opt" :class="{ on: opts.finish === 'oak' }" role="radio" :aria-checked="opts.finish === 'oak'" @click="setFinish('oak')">
          <span class="opt-name">Oak click</span>
          <small>1/4" on the subfloor</small>
        </button>
        <button class="opt" :class="{ on: opts.finish === 'none' }" role="radio" :aria-checked="opts.finish === 'none'" @click="setFinish('none')">
          <span class="opt-name">Subfloor only</span>
          <small>5/8" T&amp;G plywood</small>
        </button>
      </div>
    </section>

    <section v-if="floor && !floor.ok">
      <p class="error">{{ floor.error }}</p>
    </section>
    <template v-else-if="floor">
      <section>
        <div class="sec-head"><span class="dv-title">What it takes</span></div>
        <dl class="facts">
          <template v-for="[k, v] in facts" :key="k">
            <dt>{{ k }}</dt>
            <dd>{{ v }}</dd>
          </template>
        </dl>
        <p v-for="w in floor.warnings" :key="w" class="warn">{{ w }}</p>
      </section>

      <section>
        <div class="sec-head"><span class="dv-title">Floor materials</span></div>
        <table class="bom">
          <thead>
            <tr><th>Item</th><th>Qty</th><th>Length</th></tr>
          </thead>
          <tbody>
            <tr v-for="(r, i) in bom" :key="i" :title="r.note">
              <td>
                <span class="item">{{ r.item }}</span>
                <small>{{ r.size }}</small>
              </td>
              <td class="num">{{ qtyText(r) }}</td>
              <td class="num">
                {{ r.length != null ? len(r.length) : '' }}
                <small v-if="r.length != null">{{ r.stock ? `${r.stock / 12}' stock` : 'splice' }}</small>
              </td>
            </tr>
          </tbody>
        </table>
        <p class="note">Also in the parts list workbook (Floor sheet) and the drawing set. Floor rules v{{ floor.version }}.</p>
      </section>

      <section>
        <details class="assume">
          <summary>
            <span class="dv-title">Assumptions ({{ floor.assumptions.length }})</span>
          </summary>
          <ul>
            <li v-for="a in floor.assumptions" :key="a">{{ a }}</li>
          </ul>
        </details>
      </section>
    </template>
  </template>

  <section>
    <div class="sec-head"><span class="dv-title">Show in 3D</span></div>
    <ul class="layer-list">
      <li v-for="l in FLOOR_LAYERS" :key="l.key">
        <button class="dv-act" :class="{ on: layers[l.key] }" :aria-pressed="layers[l.key]" @click="toggle(l.key)">
          <span class="material-icons" aria-hidden="true">{{ layers[l.key] ? 'visibility' : 'visibility_off' }}</span>
          {{ l.label }}
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
/* one row: the toggles side by side, like the other two-way choices in the panel */
.layer-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(90px, 1fr));
  gap: 6px;
}
.layer-list .dv-act {
  width: 100%;
}
.facts {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 4px 12px;
  margin: 0;
  font-size: var(--fs-label);
}
.facts dt {
  color: var(--text-muted);
}
.facts dd {
  margin: 0;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}
.bom {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--fs-label);
}
.bom th {
  text-align: left;
  font-weight: 500;
  color: var(--text-muted);
  padding: 4px 4px 6px;
  border-bottom: 1px solid var(--border);
}
.bom td {
  padding: 5px 4px;
  border-bottom: 1px solid var(--border);
  vertical-align: top;
}
.bom .item {
  display: block;
  color: var(--text);
}
.bom small {
  display: block;
  color: var(--text-muted);
}
.bom .num {
  text-align: right;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.assume summary {
  cursor: pointer;
  list-style: none;
  padding: 4px 0;
}
.assume summary::-webkit-details-marker {
  display: none;
}
.assume ul {
  margin: 6px 0 0;
  padding-left: 18px;
  font-size: var(--fs-label);
  line-height: 1.45;
  color: var(--text-2);
}
.assume li + li {
  margin-top: 4px;
}
</style>
