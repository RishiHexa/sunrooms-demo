<script setup>
import { computed } from 'vue'
import { formatInches, formatMm } from '../floorplan/units.js'
import { orderedWalls } from '../sunroom/wallNumbers.js'

const props = defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
  notes: { type: Array, default: () => [] },
})
const emit = defineEmits(['count'])

const len = (v) => (props.unit === 'mm' ? formatMm(v) : formatInches(v))
/** Exact value for constants and computed sizes (no 1/16" rounding). */
const exact = (v) => (props.unit === 'mm' ? formatMm(v) : `${parseFloat(v.toFixed(4))}"`)
const endLabel = (e) => (e.kind === 'house' ? 'House' : e.cornerKind === '180' ? 'Straight joint' : 'Corner')

const generalErrors = computed(() => props.layout.errors.filter((e) => e.wall == null && e.vertex == null))
// Walls 1..N in the order you walk past them outside the room (display only; see wallNumbers.js).
const walls = computed(() => orderedWalls(props.layout.walls))

/** "Fixed ×2 · Door" — panel types of a wall, in order of first appearance. */
function typesText(w) {
  if (!w.panels.length) return ''
  const label = (id) => props.layout.spec.panelTypes.find((t) => t.id === id)?.label ?? id
  const counts = new Map()
  for (const p of w.panels) counts.set(p.type, (counts.get(p.type) ?? 0) + 1)
  const transoms = w.panels.filter((p) => p.transom).length
  const parts = [...counts].map(([t, n]) => (n > 1 ? `${label(t)} ×${n}` : label(t)))
  if (transoms) parts.push(`${transoms} transom${transoms > 1 ? 's' : ''}`)
  return parts.join(' · ')
}

function step(w, delta) {
  const current = w.count ?? w.countRange?.nMin ?? 1
  const next = current + delta
  if (next < 1) return
  emit('count', w.index, next)
}
</script>

<template>
  <aside class="summary">
    <header class="top">
      <h2>Build summary</h2>
      <span class="badge">{{ layout.spec.name }}</span>
    </header>

    <div class="body">
      <div v-if="generalErrors.length" class="alert error">
        <span class="material-icons" aria-hidden="true">error</span>
        <ul>
          <li v-for="(e, i) in generalErrors" :key="'e' + i">{{ e.message }}</li>
        </ul>
      </div>

      <!-- room: depth and heights -->
      <section v-if="layout.house" class="room card">
        <div class="room-head dv-title">Room</div>
        <div class="stats">
          <div class="stat">
            <span class="k">Depth</span>
            <span class="v">{{ len(layout.house.depth) }}</span>
          </div>
          <template v-if="layout.house.style === 'studio'">
            <div class="stat">
              <span class="k">Eave</span>
              <span class="v">{{ len(layout.house.eaveHeight) }}</span>
            </div>
            <div class="stat">
              <span class="k">Ridge</span>
              <span class="v">{{ len(layout.house.ridgeHeight) }}</span>
            </div>
          </template>
          <template v-else>
            <div class="stat">
              <span class="k">Wall top</span>
              <span class="v">{{ len(layout.house.frontHeight) }}</span>
            </div>
            <div class="stat">
              <span class="k">At house</span>
              <span class="v">{{ len(layout.house.heightAtHouse) }}</span>
            </div>
          </template>
        </div>
      </section>

      <div v-if="layout.warnings.length" class="alert note">
        <span class="material-icons" aria-hidden="true">warning</span>
        <ul>
          <li v-for="(w, i) in layout.warnings" :key="'w' + i">{{ w.message }}</li>
        </ul>
      </div>

      <!-- one card per wall -->
      <section v-for="(w, i) in walls" :key="w.index" class="wall card" :class="{ bad: !w.buildable }">
        <header class="wall-head">
          <div class="wall-title">
            <span class="name">
              <span class="state material-icons" :title="w.buildable ? 'Buildable' : 'Not buildable'" aria-hidden="true">{{
                w.buildable ? 'check_circle' : 'error'
              }}</span>
              Wall {{ i + 1 }}<span v-if="w.name" class="side">({{ w.name }})</span>
            </span>
            <span class="ends">
              {{ endLabel(w.leftEnd) }}
              <span class="material-icons" aria-hidden="true">arrow_right_alt</span>
              {{ endLabel(w.rightEnd) }}
            </span>
          </div>
          <span class="len">{{ len(w.length) }}</span>
        </header>

        <div class="count-row">
          <span class="k">Panels</span>
          <button v-if="w.requested != null" class="auto dv-act sm" title="Use the automatic panel count" @click="emit('count', w.index, null)">
            <span class="material-icons" aria-hidden="true">restart_alt</span>
            Auto
          </button>
          <span v-else class="auto-tag dv-badge" title="Panel count is chosen automatically">AUTO</span>
          <div class="dv-stepper" role="group" aria-label="Panels">
            <button :disabled="(w.count ?? 1) <= 1" title="Fewer panels" aria-label="Fewer panels" @click="step(w, -1)">
              <span class="material-icons" aria-hidden="true">remove</span>
            </button>
            <span class="dv-value" aria-live="polite">{{ w.count ?? '–' }}</span>
            <button title="More panels" aria-label="More panels" @click="step(w, 1)">
              <span class="material-icons" aria-hidden="true">add</span>
            </button>
          </div>
        </div>

        <dl class="facts">
          <div v-if="w.panelSize != null">
            <dt>Panel size (X)</dt>
            <dd :title="len(w.panelSize)">{{ exact(w.panelSize) }}</dd>
          </div>
          <div v-if="w.panels.length">
            <dt>Windows</dt>
            <dd class="txt">{{ typesText(w) }}</dd>
          </div>
          <div v-if="w.doors">
            <dt>Door opening (D)</dt>
            <dd>{{ exact(layout.spec.doorWidth) }}</dd>
          </div>
          <div>
            <dt>{{ w.limits.label }}</dt>
            <dd>{{ len(w.limits.min) }} – {{ len(w.limits.max) }}</dd>
          </div>
        </dl>

        <div v-if="w.error || w.panels.some((p) => p.errors.length)" class="wall-errors">
          <p v-if="w.error" class="err"><span class="material-icons" aria-hidden="true">error</span>{{ w.error }}</p>
          <p v-for="(e, i) in w.panels.flatMap((p) => p.errors)" :key="'pe' + i" class="err">
            <span class="material-icons" aria-hidden="true">error</span>{{ e }}
          </p>
        </div>
      </section>

      <div v-for="v in layout.errors.filter((e) => e.vertex != null)" :key="'v' + v.vertex" class="alert error">
        <span class="material-icons" aria-hidden="true">error</span>
        <ul>
          <li>{{ v.message }}</li>
        </ul>
      </div>
      <div v-if="notes.length" class="alert info">
        <span class="material-icons" aria-hidden="true">info</span>
        <ul>
          <li v-for="(n, i) in notes" :key="'n' + i">{{ n }}</li>
        </ul>
      </div>

      <details class="formula">
        <summary>
          <span class="dv-title">Panel size formula</span>
          <span class="chev material-icons" aria-hidden="true">keyboard_arrow_down</span>
        </summary>
        <div class="formula-body">
          <code>X = (L − C − W − (N−1)·P) / N</code>
          <span class="cap">With a door (N = panels besides the door)</span>
          <code>X = (L − C − W − D − N·P) / N</code>
          <dl class="legend">
            <div><dt>D</dt><dd>{{ exact(layout.spec.doorWidth) }} door</dd></div>
            <div><dt>C</dt><dd>{{ exact(layout.spec.cornerAllowance) }} corner</dd></div>
            <div><dt>W</dt><dd>{{ exact(layout.spec.wallAllowance) }} house</dd></div>
            <div><dt>P</dt><dd>{{ exact(layout.spec.panelJoint) }} joint</dd></div>
          </dl>
        </div>
      </details>
    </div>
  </aside>
</template>

<style scoped>
/* DaVinci side-panel language: Syne section titles, DM Mono values, 11px gray-600 labels,
   rounded-lg gray-200 bordered lists, white stepper with gray-500 buttons */
.summary {
  height: 100%;
  overflow-y: auto;
  overscroll-behavior: contain;
  background: var(--surface-2);
  border-right: 1px solid var(--border);
  font-size: 11px;
  color: var(--text-2);
  scrollbar-width: thin;
  scrollbar-color: var(--border-strong) transparent;
}

/* ---- header ---- */
.top {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 48px;
  padding: 0 16px;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
}
h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--text);
}
.badge {
  padding: 3px 8px;
  border-radius: 6px;
  background: var(--brand);
  color: #fff;
  font-family: var(--font-mono);
  font-size: 10px;
  white-space: nowrap;
}
.body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
}

/* ---- cards ---- */
.card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
}

/* room */
.room {
  padding: 0 12px 12px;
}
.room-head {
  display: flex;
  align-items: center;
  min-height: 34px;
}
.stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  padding: 4px;
  border-radius: 8px;
  background: var(--border-soft);
}
.stat {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 6px 8px;
  border-radius: 6px;
  background: var(--surface);
  min-width: 0;
}
.stat .k {
  font-size: 10px;
  color: var(--text-muted);
}
.stat .v {
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 500;
  color: var(--text);
  white-space: nowrap;
}

/* wall */
.wall.bad {
  border-color: var(--danger-border-2);
  box-shadow: inset 3px 0 0 var(--danger-bar);
}
.wall-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px 8px;
}
.wall-title {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.name {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 700;
  color: var(--text);
}
.name .side {
  margin-left: -2px;
  font-weight: 500;
  color: var(--text-faint);
}
.state {
  font-size: 16px;
  color: var(--ok-bar);
}
.bad .state {
  color: var(--danger-bar);
}
.ends {
  display: flex;
  align-items: center;
  gap: 2px;
  padding-left: 22px;
  font-size: 10px;
  color: var(--text-faint);
}
.ends .material-icons {
  font-size: 16px;
}
.len {
  padding: 2px 8px;
  border-radius: 6px;
  background: var(--border-soft);
  font-family: var(--font-mono);
  font-size: 13px;
  font-weight: 500;
  color: var(--brand-ink);
  white-space: nowrap;
}

/* rows: px-3 h-10, split by gray-100 */
.count-row {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 12px;
  border-top: 1px solid var(--border-soft);
}
.count-row .k {
  flex: 1;
}
.auto-tag {
  letter-spacing: 0.05em;
}
.facts {
  margin: 0;
  padding: 0;
}
.facts > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 34px;
  padding: 6px 12px;
  border-top: 1px solid var(--border-soft);
}
dt {
  white-space: nowrap;
}
dd.txt {
  font-family: var(--font);
  font-weight: 500;
}
dd {
  margin: 0;
  text-align: right;
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--text);
}

.wall-errors {
  padding: 8px 12px;
  background: var(--danger-bg);
  border-top: 1px solid var(--danger-border-4);
}
.err {
  display: flex;
  gap: 6px;
  margin: 0;
  color: var(--danger-ink);
  font-size: 11px;
  line-height: 1.4;
}
.err + .err {
  margin-top: 4px;
}
.err .material-icons {
  font-size: 15px;
}

/* ---- alerts ---- */
.alert {
  display: flex;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid;
  border-radius: 8px;
  font-size: 11px;
  line-height: 1.45;
}
.alert > .material-icons {
  font-size: 16px;
}
.alert ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.alert li + li {
  margin-top: 4px;
}
.alert.error {
  background: var(--danger-bg);
  border-color: var(--danger-border);
  color: var(--danger-ink);
}
.alert.note {
  background: var(--note-bg);
  border-color: var(--note-border);
  color: var(--amber-ink);
}
.alert.info {
  background: var(--info-bg);
  border-color: var(--info-border);
  color: var(--brand-ink);
}

/* ---- formula (CanvasPanelSection-style header) ---- */
.formula {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}
.formula summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 36px;
  padding: 0 12px;
  color: var(--text-faint);
  cursor: pointer;
  list-style: none;
  user-select: none;
  transition: color 0.15s;
}
.formula summary::-webkit-details-marker {
  display: none;
}
.formula summary:hover,
.formula summary:hover .dv-title {
  color: var(--text-2);
}
.chev {
  font-size: 18px;
  transition: transform 0.2s;
}
.formula[open] .chev {
  transform: rotate(180deg);
}
.formula-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 0 12px 12px;
}
code {
  display: block;
  padding: 6px 8px;
  border-radius: 6px;
  background: var(--border-soft);
  font: 11px/1.3 var(--font-mono);
  color: var(--text);
}
.cap {
  margin-top: 2px;
  font-size: 10px;
  color: var(--text-muted);
}
.legend {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px 10px;
  margin: 4px 0 0;
}
.legend > div {
  display: flex;
  gap: 6px;
}
.legend dt {
  width: 12px;
  font-family: var(--font-mono);
  font-weight: 500;
  color: var(--brand-ink);
}
.legend dd {
  text-align: left;
  font-family: var(--font);
  font-size: 10px;
  color: var(--text-muted);
}
</style>
