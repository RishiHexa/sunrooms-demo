<script setup>
import { computed, inject, ref, shallowRef, watch } from 'vue'
import WallPicker from './WallPicker.vue'
import HelpTip from './HelpTip.vue'
import { useFloorPlan } from '../../floorplan/useFloorPlan.js'
import { clearPanelOptions } from '../../floorplan/geometry.js'
import { choosePanelOption, choosePanelProduct, typeAvailability } from '../../sunroom/panelOptions.js'
import { formatMm } from '../../floorplan/units.js'
import { panelOption, supportsTransom } from '../../sunroom/layout.js'

/**
 * Panel tab: windows & doors of the selected wall (per-panel options). Moved unchanged from the
 * former Dimensions panel. Stored on the plan (walls[i].windows) through choosePanelOption ->
 * setPanelOption; the layout applies the sizes and frame members. Choosing an option pins an
 * automatic panel count so options stay on their panel.
 */
const props = defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
})

const { plan, commit } = useFloorPlan()
const wall3d = inject('wall3d')
const wall = computed(() => (wall3d.editor.open ? wall3d.editor.wall : -1))
/** Exact value for computed sizes (no 1/16" rounding, which could understate a minimum). */
const exact = (v) => (props.unit === 'mm' ? formatMm(v) : `${parseFloat(v.toFixed(4))}"`)

const planWall = computed(() => (wall.value >= 0 ? plan.value.walls[wall.value] : null))
const layoutWall = computed(() => props.layout.walls.find((w) => w.index === wall.value) ?? null)

const spec = computed(() => props.layout.spec)
const optionError = ref('')
watch([plan, wall], () => (optionError.value = ''))
const panelRows = computed(() => {
  const w = layoutWall.value
  if (!w || planWall.value?.house || w.count == null) return []
  return Array.from({ length: w.count }, (_, k) => {
    const o = panelOption(planWall.value, k, spec.value)
    const p = w.panels[k]
    return { k, type: o.type, transom: o.transom, kneeSolid: o.kneeSolid, width: p ? p.width : null, locked: !!p?.locked, errors: p?.errors ?? [] }
  })
})
// notice from the last option change (e.g. panel count changed); shown while that plan is current
const optionNotice = shallowRef(null) // { text, plan } — shallow, so .plan stays the raw plan object for the identity check
const optionNoticeText = computed(() =>
  optionNotice.value && optionNotice.value.plan === plan.value && optionNotice.value.wall === wall.value ? optionNotice.value.text : '',
)
// types that cannot be chosen per panel (no buildable count on this wall, second door)
const availability = computed(() => panelRows.value.map((r) => typeAvailability(plan.value, wall.value, r.k, spec.value)))
function setOption(k, patch) {
  const cur = panelRows.value[k]
  if (!cur) return
  // kneeSolid is only sent when it is the thing being changed: otherwise the stored fill is kept (setPanelOption)
  const next = { type: cur.type, transom: cur.transom, ...patch }
  if (!supportsTransom(next.type)) next.transom = false
  // choosePanelOption: an automatic count moves to the nearest buildable count; a type with no
  // buildable count on this wall is refused (sunroom/panelOptions.js). Choosing a type (a product)
  // also locks the panel's width at its new width (choosePanelProduct); the transom toggle does not.
  const choose = 'type' in patch ? choosePanelProduct : choosePanelOption
  const res = choose(plan.value, wall.value, k, next, spec.value)
  if (!res.ok) {
    optionError.value = res.error
    return
  }
  optionError.value = ''
  commit(res.plan)
  optionNotice.value = res.notice ? { text: res.notice, plan: res.plan, wall: wall.value } : null
}
function resetOptions() {
  const res = clearPanelOptions(plan.value, wall.value)
  if (res.ok) commit(res.plan)
}
</script>

<template>
  <section>
    <div class="field-label">Wall</div>
    <WallPicker :layout="layout" />
  </section>
  <section>
    <div class="sec-head">
      <span class="dv-title">Windows &amp; doors</span>
      <span class="head-btns">
        <HelpTip label="How to edit panels">
          <p>
            Set each panel here. Or, in the wall drawing under the 3D view, double-click a panel to select it (Ctrl + click
            for several): its controls appear in Cells, or beside the drawing in the new layout, and "Copy formatting" there copies it to other panels. Drag the joint
            between two panels in the drawing to resize them.
          </p>
        </HelpTip>
        <button class="dv-act sm ghost" :disabled="!planWall || planWall.house || !planWall.windows" title="All panels back to Fixed, no transom" @click="resetOptions">
          <span class="material-icons" aria-hidden="true">restart_alt</span>
          Reset
        </button>
      </span>
    </div>
    <p v-if="!planWall" class="empty">Pick a wall above to choose its windows and doors.</p>
    <p v-else-if="planWall.house" class="empty">The house wall has no windows.</p>
    <template v-else-if="panelRows.length">
      <ol class="pcards">
        <li v-for="r in panelRows" :key="r.k" class="pcard" :class="{ bad: r.errors.length }">
          <div class="pcard-top">
            <span class="pnum">P{{ r.k + 1 }}</span>
            <select class="dv-input" :value="r.type" :aria-label="`Panel ${r.k + 1} type`" @change="setOption(r.k, { type: $event.target.value })">
              <option
                v-for="t in spec.panelTypes"
                :key="t.id"
                :value="t.id"
                :disabled="availability[r.k]?.[t.id] && !availability[r.k][t.id].ok"
                :title="availability[r.k]?.[t.id]?.reason ?? ''"
              >
                {{ availability[r.k]?.[t.id] && !availability[r.k][t.id].ok ? `${t.label} (not available)` : t.label }}
              </option>
            </select>
            <span class="pw" :class="{ locked: r.locked }" :title="r.locked ? 'Width locked: other panels take up wall changes' : 'Panel width'">
              <span v-if="r.locked" class="material-icons lock" aria-label="Locked width">lock</span>{{ r.width != null ? exact(r.width) : '–' }}
            </span>
          </div>
          <div class="pcard-opts">
            <label class="chk" :class="{ off: r.type === 'door' || r.type === 'solid' }" :title="r.type === 'door' || r.type === 'solid' ? 'Not for this panel type' : 'Add a transom near the top'">
              <input
                type="checkbox"
                :checked="r.transom"
                :disabled="r.type === 'door' || r.type === 'solid'"
                @change="setOption(r.k, { transom: $event.target.checked })"
              />
              Transom
            </label>
            <label class="chk" :class="{ off: !supportsTransom(r.type) }" :title="!supportsTransom(r.type) ? 'Not for this panel type' : 'Solid lower panel instead of glass'">
              <input
                type="checkbox"
                :checked="r.kneeSolid"
                :disabled="!supportsTransom(r.type)"
                @change="setOption(r.k, { kneeSolid: $event.target.checked })"
              />
              Solid knee
            </label>
          </div>
          <p v-for="(e, i) in r.errors" :key="i" class="error">{{ e }}</p>
        </li>
      </ol>
      <p v-if="optionError" class="error">{{ optionError }}</p>
      <p v-if="optionNoticeText" class="notice">{{ optionNoticeText }}</p>
    </template>
    <p v-else class="empty">This wall can't be built yet: change its width or panel count.</p>
  </section>
</template>