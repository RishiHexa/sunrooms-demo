<script setup>
/**
 * Parts list (cut list) panel. Shows the rows of computeCutList; every value is displayed from
 * the cut list as computed (no recomputation). "View in 3D" asks the viewer to isolate the part.
 */
import { computed, nextTick, ref, watch } from 'vue'
import { formatAngle, formatMm } from '../floorplan/units.js'
import './config/sections.css'
import PartsFloor from './PartsFloor.vue'
import PartsRoof from './PartsRoof.vue'
import { usePartsTab } from '../useCanvasUi.js'
import { wallLabel, wallNumbers } from '../sunroom/wallNumbers.js'

const props = defineProps({
  cutList: { type: Object, required: true },
  layout: { type: Object, required: true }, // wall numbers and the roof panels (display only)
  unit: { type: String, default: 'in' },
  activeKey: { type: String, default: null }, // meshKey of the isolated part
  error: { type: String, default: '' }, // export / view failure from the viewer
})
const emit = defineEmits(['view', 'export', 'close'])
const tab = usePartsTab()
const TABS = [
  { id: 'frame', label: 'Frame' },
  { id: 'roof', label: 'Roof panels' },
  { id: 'floor', label: 'Floor' },
]

/** Cut lengths at 4 decimals (no 1/16" rounding: these go to the saw). */
const len = (v) => (props.unit === 'mm' ? formatMm(v) : `${v.toFixed(4)}"`)
const ang = (v) => (v == null ? '' : formatAngle(v))

const filter = ref('')
// Group headings use the same wall names as the rest of the app ("Wall 2 (Front)", see
// wallNumbers.js). Display only: the part marks and names below come from the cut list untouched.
const numbers = computed(() => wallNumbers(props.layout.walls))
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
    if (!g) out.push((g = { key, rows: [], pcs: 0 }))
    g.rows.push(r)
    g.pcs += r.qty // pieces in the group: the cut list's own quantities, summed for the heading
  }
  return out
})
const pieces = computed(() => props.cutList.rows.reduce((s, r) => s + r.qty, 0))
const shown = computed(() => groups.value.reduce((s, g) => s + g.rows.length, 0))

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
    tab.value = 'frame'
    await nextTick()
    list.value?.querySelector('.row.active')?.scrollIntoView({ block: 'nearest' })
  },
)
</script>

<template>
  <aside class="parts dv-panel" @pointerdown.stop @dblclick.stop>
    <header class="head">
      <div class="title">
        <h2>Parts list</h2>
        <span class="count">{{ pieces }} pieces · {{ cutList.rows.length }} parts</span>
      </div>
      <button
        class="dv-act primary"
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

    <div class="tabs dv-choice" role="group" aria-label="Which parts">
      <button v-for="t in TABS" :key="t.id" type="button" :class="{ on: tab === t.id }" :aria-pressed="tab === t.id" @click="tab = t.id">{{ t.label }}</button>
    </div>

    <div v-if="tab !== 'frame'" class="scroll cfg other">
      <PartsRoof v-if="tab === 'roof'" :layout="layout" :unit="unit" />
      <PartsFloor v-else :unit="unit" />
    </div>
    <template v-else>
    <div v-if="cutList.blocked" class="alert">
      <span class="material-icons" aria-hidden="true">error</span>
      {{ cutList.blocked }}
    </div>
    <div v-else-if="error" class="alert">
      <span class="material-icons" aria-hidden="true">error</span>
      {{ error }}
    </div>
    <div class="tools">
      <label class="search">
        <span class="material-icons" aria-hidden="true">search</span>
        <input v-model="filter" class="filter" type="search" placeholder="Filter by mark, part or wall" aria-label="Filter parts" />
      </label>
      <span v-if="filter.trim()" class="matches">{{ shown }} of {{ cutList.rows.length }}</span>
    </div>

    <div ref="list" class="scroll">
      <table>
        <colgroup>
          <col class="c-part" />
          <col class="c-len" />
          <col class="c-ang" />
          <col class="c-ang" />
          <col class="c-cut" />
          <col class="c-view" />
        </colgroup>
        <thead>
          <tr>
            <th class="l">Part</th>
            <th title="Running length: long point to long point (SP = short point)">Length</th>
            <th title="Saw angle at end 1: 90° = square">A1</th>
            <th title="Saw angle at end 2: 90° = square">A2</th>
            <th class="l" title="Face the cut angle shows on (Depth / Height / Compound / Square)">Cut</th>
            <th><span class="sr">View in 3D</span></th>
          </tr>
        </thead>
        <tbody v-for="g in groups" :key="g.key">
          <tr class="group">
            <td colspan="6">
              <span class="g-name">{{ g.key }}</span>
              <span class="g-count">{{ g.pcs }} pcs</span>
            </td>
          </tr>
          <tr v-for="r in g.rows" :key="r.mark" class="row" :class="{ active: r.meshKey === activeKey }">
            <td class="l part">
              <div class="pname">
                {{ r.partName }}<span v-if="r.panel" class="pnl"> · P{{ r.panel }}</span>
              </div>
              <div v-if="r.detail" class="sub detail">{{ r.detail }}</div>
              <div class="ids"><span class="code">{{ r.part }}</span><span class="mark">{{ r.mark }}</span></div>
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
            <td class="vcell">
              <button class="view" :class="{ on: r.meshKey === activeKey }" :title="`View ${r.mark} isolated in 3D`" @click="emit('view', r)">
                <span class="material-icons" aria-hidden="true">view_in_ar</span>
              </button>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-if="!groups.length" class="empty">{{ cutList.rows.length ? 'No part matches the filter.' : 'No buildable walls yet.' }}</p>
      <ul v-if="cutList.rulesVersion || cutList.notes?.length" class="notes">
        <li v-if="cutList.rulesVersion">Cut list rules v{{ cutList.rulesVersion }}.</li>
        <li v-for="(n, i) in cutList.notes" :key="i">{{ n }}</li>
      </ul>
    </div>
    </template>
  </aside>
</template>

<style scoped>
/* Layout only: every value in the table is the cut list's own, formatted by len() / ang(). */
.parts {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-size: var(--fs-body);
  color: var(--text-2);
}

/* ---- header: title + counts, then the actions ---- */
.head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 10px 12px 18px;
  border-bottom: 1px solid var(--border);
}
.tabs {
  flex: 0 0 auto;
  margin: 12px 18px 0;
}
.other {
  padding: 12px 18px;
}
.title {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
h2 {
  margin: 0;
  font: 600 15px/1.2 var(--font-title);
  color: var(--text);
}
.count {
  font-size: var(--fs-label);
  color: var(--text-muted);
}
.close {
  width: 32px;
  height: 32px;
  padding: 0;
  display: grid;
  place-items: center;
  border: none;
  border-radius: var(--r-sm);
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
  margin: 10px 18px 0;
  padding: 8px 10px;
  border-radius: var(--r-md);
  background: var(--danger-bg-2);
  color: var(--danger-ink-5);
  font-size: var(--fs-label);
}

/* ---- filter ---- */
.tools {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 18px 10px;
}
.search {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: var(--surface);
  transition: border-color 0.15s;
}
.search:focus-within {
  border-color: var(--focus-border);
}
.search .material-icons {
  font-size: 18px;
  color: var(--text-faint);
}
.filter {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: none;
  outline: none;
  background: transparent;
  color: var(--text);
  font: inherit;
}
.matches {
  flex: 0 0 auto;
  font-size: var(--fs-label);
  color: var(--text-muted);
  white-space: nowrap;
}

/* ---- table: fixed columns, so it fits the panel (no sideways scrolling) ---- */
.scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  padding: 0 12px 14px 18px;
}
table {
  width: 100%;
  min-width: 480px; /* below this the panel scrolls sideways rather than squeezing numbers */
  table-layout: fixed;
  border-collapse: collapse;
}
.c-len {
  width: 104px;
}
.c-ang {
  width: 66px;
}
.c-cut {
  width: 96px;
}
.c-view {
  width: 40px;
}
th {
  position: sticky;
  top: 0;
  z-index: 2;
  height: 34px;
  padding: 0 8px;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  font-size: var(--fs-label);
  font-weight: 600;
  color: var(--text-muted);
  text-align: right;
  white-space: nowrap;
}
th.l,
td.l {
  text-align: left;
}
td {
  padding: 10px 8px;
  border-bottom: 1px solid var(--border-soft);
  vertical-align: top;
  text-align: right;
}
th:first-child,
td:first-child {
  padding-left: 10px;
}
.sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
}

/* wall group: a band with the wall's name and its piece count, kept under the column heads */
tr.group td {
  position: sticky;
  top: 34px;
  z-index: 1;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
  background: var(--surface-2);
  text-align: left;
}
tbody + tbody tr.group td {
  border-top: 10px solid var(--surface); /* air between walls */
}
.g-name {
  font-weight: 600;
  color: var(--text);
}
.g-count {
  margin-left: 8px;
  font-size: var(--fs-label);
  color: var(--text-muted);
}

.row td {
  transition: background-color 0.12s;
}
.row:hover td {
  background: var(--surface-2);
}
.row.active td {
  background: var(--row-active);
}
.pname {
  color: var(--text);
  font-weight: 500;
  line-height: 1.35;
}
.pnl {
  color: var(--text-muted);
  font-weight: 400;
}
.ids {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  margin-top: 4px;
  font: 11px var(--font-mono);
  color: var(--text-muted);
}
.code {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--border-soft);
  color: var(--text-2);
}
.mark {
  overflow-wrap: anywhere; /* a long mark wraps; it is never cut off */
}
.num {
  font: 500 var(--fs-body) var(--font-mono);
  white-space: nowrap;
  color: var(--text);
}
.sub {
  margin-top: 3px;
  font: 11px var(--font-mono);
  color: var(--text-faint);
  white-space: nowrap;
}
.detail {
  font-family: var(--font);
  white-space: normal;
}
.orient {
  color: var(--text);
  line-height: 1.35;
}
.orient .sub {
  font-family: var(--font);
  white-space: normal;
}

/* "view in 3D": a quiet icon button, filled when its part is isolated */
.vcell {
  padding: 6px 0 0;
  text-align: center;
}
.view {
  width: 30px;
  height: 30px;
  padding: 0;
  display: inline-grid;
  place-items: center;
  border: 1px solid transparent;
  border-radius: var(--r-sm);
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
  padding: 16px 10px;
  color: var(--text-muted);
}
.notes {
  margin: 14px 0 0;
  padding: 10px 10px 0 26px;
  border-top: 1px solid var(--border-soft);
  color: var(--text-muted);
  font-size: var(--fs-label);
  line-height: 1.45;
}
</style>