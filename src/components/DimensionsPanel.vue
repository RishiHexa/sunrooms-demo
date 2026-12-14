<script setup>
import { computed, ref, shallowRef, watch } from 'vue'
import LengthField from './LengthField.vue'
import ConstraintToggles from './ConstraintToggles.vue'
import RoofPanelsDialog from './RoofPanelsDialog.vue'
import { useFloorPlan } from '../floorplan/useFloorPlan.js'
import { MIN_WALL_LENGTH_IN, clearPanelOptions, resetRoomHeights, setRoofStyle, setRoomHeights, setStudioHeights, wallLength } from '../floorplan/geometry.js'
import { applyStudioRoof, placePeakJoints } from '../sunroom/studio.js'
import { SECTIONS_4SEASON } from '../sunroom/spec4season.js'
import { computeRoof, roofEdgeOfWall, setRoofOverhang } from '../sunroom/roofPanels.js'
import { choosePanelOption, choosePanelProduct, typeAvailability } from '../sunroom/panelOptions.js'
import { formatInches, formatMm } from '../floorplan/units.js'
import { panelOption, supportsTransom } from '../sunroom/layout.js'
import { wallLabel, wallNumbers } from '../sunroom/wallNumbers.js'

/**
 * Dimensions panel (3D view): global front / back heights, and the width of the selected wall.
 * Heights are stored on the plan (plan.heights) and applied through setRoomHeights; the wall
 * width goes through the shared wall editor (setWallLength), so the 2D and 3D views apply the
 * same constraints and share undo history.
 */
const props = defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
  wall: { type: Number, default: -1 }, // selected wall index, -1 = none
  wallError: { type: String, default: '' },
})
const emit = defineEmits(['width', 'orientation', 'lock', 'house', 'close'])

const { plan, commit } = useFloorPlan()
/** Exact value for computed sizes (no 1/16" rounding, which could understate a minimum). */
const exact = (v) => (props.unit === 'mm' ? formatMm(v) : `${parseFloat(v.toFixed(4))}"`)

// ---- heights ---------------------------------------------------------------------------------
const house = computed(() => props.layout.house)
const heightError = ref('')
watch([plan, () => props.wall], () => (heightError.value = ''))

function applyHeights(front, back) {
  const res = setRoomHeights(plan.value, front, back)
  if (!res.ok) {
    heightError.value = res.error
    return
  }
  heightError.value = ''
  commit(res.plan)
}
// While the back height has not been entered, it keeps following the default slope.
const setFront = (v) => applyHeights(v, plan.value.heights?.back ?? null)
const setBack = (v) => applyHeights(house.value.frontHeight, v)
function reset() {
  heightError.value = ''
  commit(resetRoomHeights(plan.value).plan)
}
const slopeText = computed(() => {
  if (!house.value) return ''
  const perFoot = house.value.slope * 12
  return props.unit === 'mm' ? `${formatMm(perFoot).replace(' mm', '')} mm per foot` : `${formatInches(perFoot)} per foot`
})

// ---- roof style (plan.roof; absent = lean-to) ------------------------------------------------
// Shown as 'leanto' = "Studio" (single slope), 'studio' = "A-frame": the stored keys predate the
// supplier's naming correction of 2026-12-11 and are kept for saved files (floorplan/geometry.js).
const roofStyle = computed(() => plan.value.roof?.style ?? 'leanto')
const roofNotice = shallowRef(null) // { text, plan }: shown while that plan is current
const roofNoticeText = computed(() => (roofNotice.value && roofNotice.value.plan === plan.value ? roofNotice.value.text : ''))
function chooseRoof(style) {
  if (style === roofStyle.value) return
  // A-frame: also put the peak joint on the ridge (splits the front wall there)
  const res = style === 'studio' ? applyStudioRoof(plan.value, props.layout.spec) : setRoofStyle(plan.value, style)
  if (!res.ok) {
    heightError.value = res.error
    return
  }
  heightError.value = ''
  commit(res.plan)
  roofNotice.value = res.notice ? { text: res.notice, plan: res.plan } : null
}
const studio = computed(() => props.layout.studio ?? null)
function applyStudio(eave, pitch) {
  const res = setStudioHeights(plan.value, eave, pitch)
  if (!res.ok) {
    heightError.value = res.error
    return
  }
  heightError.value = ''
  commit(res.plan)
}
const setEave = (v) => applyStudio(v, plan.value.roof?.pitch ?? null)
// LengthField works in inches: the pitch is the rise in inches per foot
const setPitch = (v) => applyStudio(plan.value.roof?.eave ?? null, v)
const resetStudio = () => applyStudio(null, null)
function fixPeak() {
  const res = placePeakJoints(plan.value, props.layout.spec)
  if (!res.ok) {
    heightError.value = res.error
    return
  }
  heightError.value = ''
  commit(res.plan)
  roofNotice.value = res.notice ? { text: res.notice, plan: res.plan } : null
}

// ---- selected wall ---------------------------------------------------------------------------
const planWall = computed(() => (props.wall >= 0 ? plan.value.walls[props.wall] : null))
const layoutWall = computed(() => props.layout.walls.find((w) => w.index === props.wall) ?? null)
const width = computed(() => (planWall.value ? wallLength(plan.value, props.wall) : null))
const wallName = computed(() => {
  if (!planWall.value) return ''
  if (planWall.value.house) return 'House wall'
  // same numbering as the build summary and floor plan (display only)
  const n = wallNumbers(props.layout.walls).get(props.wall)
  return n ? wallLabel(n, layoutWall.value?.name) : 'Wall'
})
/** Shortest wall that fits one panel: allowances at both ends + the panel minimum (supplier limits). */
const shortest = computed(() => {
  const w = layoutWall.value
  return w ? w.length - w.run + w.limits.min : MIN_WALL_LENGTH_IN
})
const widthHint = computed(() => {
  if (planWall.value?.house) return 'No panels on the house wall. Changing it moves the walls that meet it.'
  const w = layoutWall.value
  if (!w) return ''
  const parts = []
  if (w.count != null && w.panelSize != null) parts.push(`${w.count} panel${w.count > 1 ? 's' : ''} × ${exact(w.panelSize)}`)
  parts.push(`shortest buildable ${exact(shortest.value)}`)
  return parts.join(' · ')
})
const widthError = computed(() => props.wallError || layoutWall.value?.error || '')

// ---- roof overhang over the selected wall (plan.roofPanels; the roof edge this wall faces) ------
const roofNow = computed(() => computeRoof(props.layout, SECTIONS_4SEASON))
const wallEdge = computed(() => (layoutWall.value && house.value ? roofEdgeOfWall(layoutWall.value, house.value) : { edge: null, outermost: false }))
const wallEdgeLabel = computed(() => {
  const e = wallEdge.value.edge
  return !e ? '' : roofNow.value?.style === 'studio' && e !== 'front' ? 'eaves (both sides)' : e === 'front' ? (roofNow.value?.style === 'studio' ? 'front gable' : 'front edge') : `${e} edge`
})
const wallOverhang = computed(() => (wallEdge.value.edge && roofNow.value?.overhang ? roofNow.value.overhang[wallEdge.value.edge] : null))
const wallOverhangHint = computed(() => {
  const src = roofNow.value?.overhang?.source?.[wallEdge.value.edge]
  const from = src === 'edge' ? 'set' : src === 'common' ? 'from “All edges”' : 'default'
  return `Roof ${wallEdgeLabel.value} (${from}); the same for every wall on this edge.${wallEdge.value.outermost ? '' : ' Measured from the outermost wall line on this edge.'}`
})
// roof panel settings live in a popup (RoofPanelsDialog); this panel only shows a summary
const roofPopup = ref(false)
const roofSummary = computed(() => {
  const r = roofNow.value
  if (!r || r.error) return ''
  const nice = (v) => (props.unit === 'mm' ? formatMm(v) : formatInches(v))
  const part = r.panels.filter((p) => p.partial)
  const bits = []
  if (r.full) bits.push(`${r.full} × ${nice(r.panel.width)}`)
  if (part.length) bits.push(`${part.length} partial ${nice(part[0].width)}`)
  return `${r.count} panel${r.count === 1 ? '' : 's'}${r.style === 'studio' ? ' (both sides)' : ''}: ${bits.join(' + ')}`
})
const overhangError = ref('')
watch([plan, () => props.wall], () => (overhangError.value = ''))
function setWallOverhang(v) {
  const e = wallEdge.value.edge
  const key = roofNow.value?.style === 'studio' && e !== 'front' ? 'eave' : e
  const res = setRoofOverhang(plan.value, key, v, props.layout.spec)
  if (!res.ok) {
    overhangError.value = res.error
    return
  }
  overhangError.value = ''
  commit(res.plan)
}

// ---- windows & doors (per-panel options) ------------------------------------------------------
// Stored on the plan (walls[i].windows) through choosePanelOption -> setPanelOption; the layout applies the sizes and
// frame members. Choosing an option pins an automatic panel count so options stay on their panel.
const spec = computed(() => props.layout.spec)
const optionError = ref('')
watch([plan, () => props.wall], () => (optionError.value = ''))
const panelRows = computed(() => {
  const w = layoutWall.value
  if (!w || planWall.value?.house || w.count == null) return []
  return Array.from({ length: w.count }, (_, k) => {
    const o = panelOption(planWall.value, k, spec.value)
    const p = w.panels[k]
    return { k, type: o.type, transom: o.transom, width: p ? p.width : null, locked: !!p?.locked, errors: p?.errors ?? [] }
  })
})
const wallWarnings = computed(() => props.layout.warnings.filter((x) => x.wall === props.wall).map((x) => x.message))
// notice from the last option change (e.g. panel count changed); shown while that plan is current
const optionNotice = shallowRef(null) // { text, plan } — shallow, so .plan stays the raw plan object for the identity check
const optionNoticeText = computed(() =>
  optionNotice.value && optionNotice.value.plan === plan.value && optionNotice.value.wall === props.wall ? optionNotice.value.text : '',
)
// types that cannot be chosen per panel (no buildable count on this wall, second door)
const availability = computed(() => panelRows.value.map((r) => typeAvailability(plan.value, props.wall, r.k, spec.value)))
function setOption(k, patch) {
  const cur = panelRows.value[k]
  if (!cur) return
  const next = { type: cur.type, transom: cur.transom, ...patch }
  if (!supportsTransom(next.type)) next.transom = false
  // choosePanelOption: an automatic count moves to the nearest buildable count; a type with no
  // buildable count on this wall is refused (sunroom/panelOptions.js). Choosing a type (a product)
  // also locks the panel's width at its new width (choosePanelProduct); the transom toggle does not.
  const choose = 'type' in patch ? choosePanelProduct : choosePanelOption
  const res = choose(plan.value, props.wall, k, next, spec.value)
  if (!res.ok) {
    optionError.value = res.error
    return
  }
  optionError.value = ''
  commit(res.plan)
  optionNotice.value = res.notice ? { text: res.notice, plan: res.plan, wall: props.wall } : null
}
function resetOptions() {
  const res = clearPanelOptions(plan.value, props.wall)
  if (res.ok) commit(res.plan)
}
</script>

<template>
  <aside class="dims dv-panel" @pointerdown.stop>
    <div class="scroll">
      <!-- roof style + global heights -->
      <section>
        <div class="sec-head">
          <span class="dv-title">Roof &amp; height</span>
          <button
            class="dv-act sm"
            :disabled="!house?.customHeights"
            title="Use the system default heights"
            @click="roofStyle === 'studio' ? resetStudio() : reset()"
          >
            <span class="material-icons" aria-hidden="true">restart_alt</span>
            Reset to default
          </button>
        </div>
        <div class="roof-style" role="group" aria-label="Roof style">
          <button class="dv-act sm" :class="{ on: roofStyle === 'leanto' }" :aria-pressed="roofStyle === 'leanto'" title="Studio: single slope, falling from the house to the front gutter" @click="chooseRoof('leanto')">
            Studio
          </button>
          <button class="dv-act sm" :class="{ on: roofStyle === 'studio' }" :aria-pressed="roofStyle === 'studio'" title="A-frame: gable roof, ridge out from the house, level side walls, front wall peaked in the middle" @click="chooseRoof('studio')">
            A-frame
          </button>
        </div>
        <p v-if="roofNoticeText" class="notice">{{ roofNoticeText }}</p>
        <template v-if="house && roofStyle === 'studio'">
          <LengthField
            label="Eave Height"
            :value="house.eaveHeight"
            :unit="unit"
            hint="Top of the top channel at the side walls (level)"
            @change="setEave"
          />
          <LengthField
            label="Pitch (rise per foot)"
            :value="house.pitchPerFoot"
            :unit="unit"
            hint="Roof rise per 12&quot; toward the ridge; 3 = 3/12"
            @change="setPitch"
          />
          <p v-if="heightError" class="error">{{ heightError }}</p>
          <p class="note">
            Ridge <span class="dv-mono">{{ unit === 'mm' ? formatMm(house.ridgeHeight) : formatInches(house.ridgeHeight) }}</span>, centred on the room width.
            <span v-if="studio?.defaults.eave || studio?.defaults.pitch">Default {{ studio.defaults.eave && studio.defaults.pitch ? 'heights' : studio.defaults.eave ? 'eave' : 'pitch' }} from supplier drawing M40294 (assumed AF-2).</span>
            Built with the 4-Season profiles on assumed values (AF-n); review with the supplier.
          </p>
          <template v-if="studio?.crossings.length">
            <p class="error">A wall crosses the ridge and is not built: the front needs a peak joint on the ridge.</p>
            <button class="dv-act sm" @click="fixPeak">
              <span class="material-icons" aria-hidden="true">vertical_align_center</span>
              Put the peak joint on the ridge
            </button>
          </template>
        </template>
        <p v-else-if="heightError && roofStyle === 'studio'" class="error">{{ heightError }}</p>
        <template v-if="house && roofStyle === 'leanto'">
          <LengthField
            label="Front Height"
            :value="house.frontHeight"
            :unit="unit"
            hint="Top of the top channel at the front (low) wall"
            @change="setFront"
          />
          <LengthField
            label="Back Height"
            :value="house.heightAtHouse"
            :unit="unit"
            hint="Top of the top channel at the house wall"
            @change="setBack"
          />
          <p v-if="heightError" class="error">{{ heightError }}</p>
          <p class="note">
            Roof slope <span class="dv-mono">{{ slopeText }}</span><span v-if="plan.heights?.back == null"> · default slope (back height follows the front height and depth)</span>
          </p>
        </template>
        <p v-if="!house" class="note">Heights are available once the plan has one house wall.</p>
      </section>

      <!-- roof panels: summary here, the settings in a popup -->
      <section v-if="roofNow && !roofNow.error">
        <div class="sec-head">
          <span class="dv-title">Roof panels</span>
          <button class="dv-act sm" :class="{ on: roofPopup }" :aria-expanded="roofPopup" title="Overhangs, where the partial panel goes, panel type, width, length and depth" @click="roofPopup = !roofPopup">
            <span class="material-icons" aria-hidden="true">tune</span>
            {{ roofPopup ? 'Close' : 'Edit' }}
          </button>
        </div>
        <p class="note roof-sum">{{ roofSummary }}</p>
        <p v-if="roofNow.warnings.length" class="warn">{{ roofNow.warnings[0] }}</p>
      </section>
      <RoofPanelsDialog v-if="roofPopup" :layout="layout" :unit="unit" @close="roofPopup = false" />

      <!-- selected wall -->
      <section>
        <div class="sec-head">
          <span class="dv-title">{{ planWall ? wallName : 'Wall width' }}</span>
          <button v-if="planWall" class="close" title="Deselect wall" @click="emit('close')">
            <span class="material-icons" aria-hidden="true">close</span>
          </button>
        </div>
        <template v-if="planWall">
          <LengthField
            label="Width"
            :value="width"
            :unit="unit"
            :min="shortest"
            :hint="widthHint"
            :error="widthError"
            @change="(v) => emit('width', v)"
          />
          <LengthField
            v-if="wallEdge.edge && roofNow?.overhang"
            label="Roof overhang"
            :value="wallOverhang"
            :unit="unit"
            :min="0"
            :hint="wallOverhangHint"
            :error="overhangError"
            @change="setWallOverhang"
          />
          <div class="wall-tools">
            <ConstraintToggles
              :orientation="planWall.orientation"
              :locked="planWall.locked"
              @orientation="(o) => emit('orientation', o)"
              @lock="emit('lock')"
            />
            <button class="house-btn dv-act" :class="{ on: planWall.house }" :disabled="planWall.house" @click="emit('house')">
              <span class="material-icons" aria-hidden="true">home</span>
              {{ planWall.house ? 'House wall' : 'Set as house wall' }}
            </button>
          </div>
        </template>
        <p v-else class="empty">Click a wall (or its dimension) in the 3D view to change its width.</p>
      </section>

      <!-- windows & doors of the selected wall -->
      <section v-if="planWall && !planWall.house">
        <div class="sec-head">
          <span class="dv-title">Windows &amp; doors</span>
          <button class="dv-act sm" :disabled="!planWall.windows" title="All panels back to Fixed, no transom" @click="resetOptions">
            <span class="material-icons" aria-hidden="true">restart_alt</span>
            Reset
          </button>
        </div>
        <template v-if="panelRows.length">
          <div class="plist">
            <div class="prow head">
              <span>#</span><span>Type</span><span>Transom</span><span class="pw">Opening</span>
            </div>
            <div v-for="r in panelRows" :key="r.k" class="prow">
              <span class="pnum">{{ r.k + 1 }}</span>
              <select class="dv-input" :value="r.type" :aria-label="`Panel ${r.k + 1} type`" @change="setOption(r.k, { type: $event.target.value })">
                <option
                  v-for="t in spec.panelTypes"
                  :key="t.id"
                  :value="t.id"
                  :disabled="availability[r.k]?.[t.id] && !availability[r.k][t.id].ok"
                  :title="availability[r.k]?.[t.id]?.reason ?? ''"
                >
                  {{ t.label }}
                </option>
              </select>
              <label class="tr" :title="r.type === 'door' ? 'A door gets its header from the door rule (raked walls only)' : r.type === 'solid' ? 'Solid panels have no rails' : '3V: transom rail 10&quot; below the top'">
                <input
                  type="checkbox"
                  :checked="r.transom"
                  :disabled="r.type === 'door' || r.type === 'solid'"
                  @change="setOption(r.k, { transom: $event.target.checked })"
                />
              </label>
              <span class="pw" :class="{ locked: r.locked }" :title="r.locked ? 'Width locked: other panels take up wall changes' : ''">
                <span v-if="r.locked" class="material-icons lock" aria-label="Locked width">lock</span>{{ r.width != null ? exact(r.width) : '–' }}
              </span>
              <p v-for="(e, i) in r.errors" :key="i" class="error full">{{ e }}</p>
            </div>
          </div>
          <p v-if="optionError" class="error">{{ optionError }}</p>
          <p v-if="optionNoticeText" class="notice">{{ optionNoticeText }}</p>
          <p v-for="(m, i) in wallWarnings" :key="'w' + i" class="warn">{{ m }}</p>
          <p class="note">
            Panels numbered left → right, seen from outside. Width limits:
            {{ layoutWall.limits.label.toLowerCase() }} {{ exact(layoutWall.limits.min) }}–{{ exact(layoutWall.limits.max) }}.
            A door is a fixed {{ exact(spec.doorWidth) }} opening, one per wall. Glass, sashes and the door leaf are visual only.
          </p>
        </template>
        <p v-else class="empty">Fix this wall's width or panel count first; panel options need a valid layout.</p>
      </section>
    </div>
  </aside>
</template>

<style scoped>
/* DaVinci side panel: w-[340px] white/95 rounded-xl, inner p-3 scroll; sections split by gray-100 */
.dims {
  width: 300px;
  max-height: calc(100% - 24px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-size: 11px;
  color: var(--text-2);
}
.scroll {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 4px 12px;
}
section {
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-soft);
}
section:last-child {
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
.note,
.empty,
.error,
.notice,
.warn {
  margin: 6px 0 0;
  font-size: 10px;
  line-height: 1.4;
}
.note,
.empty {
  color: var(--text-muted);
}
.empty {
  font-size: 11px;
  margin: 0;
}
.error {
  color: var(--danger-ink);
}
.notice {
  color: var(--ok-ink);
}
.warn {
  color: var(--amber-ink); /* tw amber-700 */
}
.roof-style {
  display: flex;
  gap: 6px;
  padding-bottom: 6px;
}
.roof-style .dv-act {
  flex: 1;
}
.wall-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 4px;
}
.house-btn {
  flex: 1;
}

/* panel list: rounded-lg border gray-200 rows */
.plist {
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
}
.prow {
  display: grid;
  grid-template-columns: 18px minmax(92px, 1fr) 44px 62px;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
}
.prow + .prow {
  border-top: 1px solid var(--border-soft);
}
.prow.head {
  padding-top: 6px;
  padding-bottom: 6px;
  background: var(--surface-2);
  font-family: var(--font-title);
  font-size: 9px;
  font-weight: 700;
  color: var(--text-faint);
  text-transform: uppercase;
  letter-spacing: 0.1em;
}
.prow .pnum {
  font-family: var(--font-mono);
  color: var(--text);
  text-align: center;
}
.prow select {
  height: 28px;
  min-width: 0;
  padding: 0 4px;
}
.prow .tr {
  display: flex;
  justify-content: center;
}
.prow .tr input {
  width: 14px;
  height: 14px;
  accent-color: var(--brand);
}
.prow .pw {
  text-align: right;
  font-family: var(--font-mono);
  color: var(--text);
}
.prow .pw.locked {
  color: var(--lock-ink);
}
.prow .pw .lock {
  font-size: 12px;
  vertical-align: -2px;
  margin-right: 2px;
}
.prow.head .pw {
  font-family: var(--font-title);
  color: var(--text-faint);
}
.prow .full {
  grid-column: 1 / -1;
  margin: 0;
}

/* phone: bottom sheet sized by the viewer (left/right/bottom/max-height) */
@media (max-width: 768px) {
  .dims {
    width: auto;
  }
}
</style>
