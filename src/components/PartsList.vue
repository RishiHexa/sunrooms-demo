<script setup>
/**
 * Parts list (cut list) panel. Shows the rows of computeCutList; every value is displayed from
 * the cut list as computed (no recomputation). "View in 3D" asks the viewer to isolate the part.
 */
import { computed, nextTick, ref, watch } from 'vue'
import { formatAngle, formatMm } from '../floorplan/units.js'
import { wallLabel, wallNumbers } from '../sunroom/wallNumbers.js'

const props = defineProps({
  cutList: { type: Object, required: true },
  walls: { type: Array, default: () => [] }, // layout walls, for the wall numbers (display only)
  unit: { type: String, default: 'in' },
  activeKey: { type: String, default: null }, // meshKey of the isolated part
  error: { type: String, default: '' }, // export / view failure from the viewer
})
const emit = defineEmits(['view', 'export', 'close'])

/** Cut lengths at 4 decimals (no 1/16" rounding: these go to the saw). */
const len = (v) => (props.unit === 'mm' ? formatMm(v) : `${v.toFixed(4)}"`)
const ang = (v) => (v == null ? '' : formatAngle(v))

const filter = ref('')
// Group headings use the same wall names as the rest of the app ("Wall 2 (Front)", see
// wallNumbers.js). Display only: the part marks and names below come from the cut list untouched.
const numbers = computed(() => wallNumbers(props.walls))
const groupName = (r) => {
  if (r.wall == null) return 'Corners'
  const n = numbers.value.get(r.wall)
  return n ? wallLabel(n, r.wallName) : `${r.wallName} wall`
}
const groups = computed(() => {
  const q = filter.value.trim().toLowerCase()
  const rows = q
    ? props.cutList.rows.filter((r) => [r.mark, r.part, r.partName, r.wallName, groupName(r), r.orientation, r.detail].some((s) => s?.toLowerCase().includes(q)))
    : props.cutList.rows
  const out = []
  for (const r of rows) {
    const key = groupName(r)
    let g = out.find((x) => x.key === key)
    if (!g) out.push((g = { key, rows: [] }))
    g.rows.push(r)
  }
  return out
})
const pieces = computed(() => props.cutList.rows.reduce((s, r) => s + r.qty, 0))

function endTip(r, n) {
  const e = n === 1 ? r.end1 : r.end2
  const name = n === 1 ? (r.position === 'Vertical' ? 'End 1 (bottom)' : 'End 1 (left)') : r.position === 'Vertical' ? 'End 2 (top)' : 'End 2 (right)'
  const parts = [`${name}: ${e.orientation}`, `angle ${ang(e.angle)}`]
  if (e.bevel != null) parts.push(`bevel ${ang(e.bevel)}`)
  if (e.longPoint) parts.push(`long point ${e.longPoint}`)
  return parts.join(' · ')
}

// keep the isolated part's row in view (also when it was isolated with Shift+click)
const list = ref(null)
watch(
  () => props.activeKey,
  async (k) => {
    if (!k) return
    await nextTick()
    list.value?.querySelector('.row.active')?.scrollIntoView({ block: 'nearest' })
  },
)
</script>

<template>
  <aside class="parts dv-panel" @pointerdown.stop @dblclick.stop>
    <header class="head">
      <h2>Parts list</h2>
      <span class="dv-badge">{{ pieces }} pcs</span>
      <span class="grow" />
      <button
        class="dv-act"
        :disabled="!!cutList.blocked || !cutList.rows.length"
        :title="cutList.blocked ?? 'Download the parts list as an Excel workbook (cut list, summary, notes)'"
        @click="emit('export')"
      >
        <span class="material-icons" aria-hidden="true">download</span>
        Export Excel
      </button>
      <button class="close" title="Close parts list" aria-label="Close parts list" @click="emit('close')">
        <span class="material-icons" aria-hidden="true">close</span>
      </button>
    </header>

    <div v-if="cutList.blocked" class="alert">
      <span class="material-icons" aria-hidden="true">error</span>
      {{ cutList.blocked }}
    </div>
    <div v-else-if="error" class="alert">
      <span class="material-icons" aria-hidden="true">error</span>
      {{ error }}
    </div>
    <input v-model="filter" class="filter dv-input" type="search" placeholder="Filter: mark, part, wall…" aria-label="Filter parts" />

    <div ref="list" class="scroll">
      <table>
        <thead>
          <tr>
            <th class="l">Part</th>
            <th title="Running length: long point to long point (SP = short point)">Length</th>
            <th title="Saw angle: 90° = square">A1</th>
            <th title="Saw angle: 90° = square">A2</th>
            <th class="l" title="Face the cut angle shows on (Depth / Height / Compound / Square)">Cut</th>
            <th />
          </tr>
        </thead>
        <tbody v-for="g in groups" :key="g.key">
          <tr class="group">
            <td colspan="6">{{ g.key }}</td>
          </tr>
          <tr v-for="r in g.rows" :key="r.mark" class="row" :class="{ active: r.meshKey === activeKey }">
            <td class="l part">
              <div class="pname">
                {{ r.partName }}<span v-if="r.panel" class="pnl"> · P{{ r.panel }}</span>              </div>
              <div v-if="r.detail" class="sub detail">{{ r.detail }}</div>
              <div class="sub"><span class="code">{{ r.part }}</span> {{ r.mark }}</div>
            </td>
            <td class="num" :title="`Short point ${len(r.shortPoint)}`">
              {{ len(r.runningLength) }}
              <div v-if="Math.abs(r.runningLength - r.shortPoint) > 1e-6" class="sub">SP {{ len(r.shortPoint) }}</div>
            </td>
            <td class="num" :title="endTip(r, 1)">
              {{ ang(r.angle1) }}
              <div v-if="r.bevel1 != null" class="sub">bev {{ ang(r.bevel1) }}</div>
            </td>
            <td class="num" :title="endTip(r, 2)">
              {{ ang(r.angle2) }}
              <div v-if="r.bevel2 != null" class="sub">bev {{ ang(r.bevel2) }}</div>
            </td>
            <td class="l orient">{{ r.orientation }}<div class="sub">{{ r.position }}</div></td>
            <td>
              <button class="view" :class="{ on: r.meshKey === activeKey }" :title="`View ${r.mark} isolated in 3D`" @click="emit('view', r)">
                <span class="material-icons" aria-hidden="true">view_in_ar</span>
              </button>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-if="!groups.length" class="empty">{{ cutList.rows.length ? 'No part matches the filter.' : 'No buildable walls yet.' }}</p>
      <ul class="notes">
        <li v-if="cutList.rulesVersion">Cut list rules v{{ cutList.rulesVersion }}.</li>
        <li v-for="(n, i) in cutList.notes" :key="i">{{ n }}</li>
      </ul>
    </div>
  </aside>
</template>

<style scoped>
.parts {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-size: 11px;
  color: var(--text-2);
}
.head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 48px;
  padding: 0 8px 0 16px;
  background: var(--surface-2);
  border-bottom: 1px solid var(--border);
}
h2 {
  margin: 0;
  font-size: 14px;
  font-weight: 700;
  color: var(--text);
}
.grow {
  flex: 1;
}
.close {
  width: 32px;
  height: 32px;
  padding: 0;
  display: grid;
  place-items: center;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 20px;
}
.close:hover {
  background: var(--border-soft);
  color: var(--text);
}
.alert {
  flex: 0 0 auto;
  display: flex;
  gap: 6px;
  align-items: flex-start;
  margin: 10px 16px 0;
  padding: 8px;
  border-radius: 6px;
  background: var(--danger-bg-2);
  color: var(--danger-ink-5);
}
/* never squeezed by the list below it (it used to shrink to a thin strip) */
.filter {
  flex: 0 0 auto;
  margin: 12px 16px 8px;
  height: 32px;
  padding: 0 10px;
  font-size: 12px;
}
.scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 0 16px 12px;
}
table {
  width: 100%;
  border-collapse: collapse;
}
th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--surface);
  font-family: var(--font-title);
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--text-faint);
  text-align: right;
  padding: 8px 8px;
  white-space: nowrap;
}
th.l,
td.l {
  text-align: left;
}
td {
  padding: 7px 8px;
  border-top: 1px solid var(--border-soft);
  vertical-align: top;
  text-align: right;
}
/* the first column lines up with the group heading's text */
th:first-child,
td:first-child {
  padding-left: 10px;
}
th:last-child,
td:last-child {
  padding-right: 4px;
}
tr.group td {
  padding: 8px 10px;
  border-top: none;
  border-bottom: 1px solid var(--border);
  background: var(--surface-2);
  font-size: 12px;
  font-weight: 700;
  color: var(--text);
  text-align: left;
}
.num {
  font-family: var(--font-mono);
  white-space: nowrap;
  color: var(--text);
}
.pname {
  color: var(--text);
  font-weight: 500;
}
.pnl {
  color: var(--text-muted);
  font-weight: 400;
}
.sub {
  font-size: 10px;
  color: var(--text-faint);
  font-family: var(--font-mono);
  white-space: nowrap;
}
.orient {
  max-width: 76px;
  color: var(--text);
}
.orient .sub {
  font-family: var(--font);
}
.part {
  min-width: 120px;
}
.detail {
  font-family: var(--font);
}
.code {
  padding: 0 4px;
  border-radius: 3px;
  background: var(--border-soft);
  color: var(--text-2);
}
.row.active td {
  background: var(--row-active);
}
/* "view in 3D": a quiet icon button (a bordered button on every row was heavy), filled when active */
.view {
  width: 28px;
  height: 28px;
  margin-top: -4px;
  padding: 0;
  display: grid;
  place-items: center;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--brand-ink);
  cursor: pointer;
  font-size: 18px;
  transition: background-color 0.15s, border-color 0.15s;
}
.view:hover {
  border-color: var(--brand-ink);
  background: var(--brand-tint);
}
.view.on {
  border-color: var(--brand);
  background: var(--brand);
  color: #fff;
}
.view:focus-visible,
.close:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: 1px;
}
.empty {
  color: var(--text-muted);
}
.notes {
  margin: 12px 0 0;
  padding-left: 16px;
  color: var(--text-muted);
  font-size: 10px;
  line-height: 1.4;
}
</style>
