<script setup>
import { computed } from 'vue'
import { useFloorPlan } from '../floorplan/useFloorPlan.js'
import { formatInches, formatMm } from '../floorplan/units.js'
import { computeFloor, floorOptions } from '../sunroom/floor.js'

/**
 * Parts > Floor: what the framed floor takes (summary, bill of materials, assumptions), exactly as
 * computeFloor gives it (sunroom/floor.js, supplier Sunroom_Floor.FCStd). Shows only; the floor is
 * edited on the model (canvas/FloorLayer.vue).
 */
const props = defineProps({
  unit: { type: String, default: 'in' },
})
const { plan } = useFloorPlan()
const opts = computed(() => floorOptions(plan.value))
const floor = computed(() => (opts.value.on ? computeFloor(plan.value) : null))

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
</script>

<template>
  <p v-if="!floor" class="note">No framed floor. Add one with Floor in the menu at the top.</p>
  <p v-else-if="!floor.ok" class="error">{{ floor.error }}</p>
  <template v-else>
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

<style scoped>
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
