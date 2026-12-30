<script setup>
import { computed, inject, nextTick, onBeforeUnmount, ref, shallowRef, toRef, watch } from 'vue'
import Anchored from './Anchored.vue'
import ContextBar from './ContextBar.vue'
import ValueTag from './ValueTag.vue'
import { useOverlay, useShell } from './overlay.js'
import { useFloorPlan } from '../../floorplan/useFloorPlan.js'
import { usePanelEdits } from '../../sunroom/usePanelEdits.js'
import { alignTransoms, choosePanelOption, choosePanelProduct, typeAvailabilityAcrossWalls, typeAvailabilityMany } from '../../sunroom/panelOptions.js'
import { panelOption, panelTopAt, supportsTransom } from '../../sunroom/layout.js'
import { MAIN_ROLES, setRowType, splitRow } from '../../sunroom/rows.js'
import { makeSelection, selectedPanels, wallParts } from '../../sunroom/drill.js'
import { copySourceOf } from '../../sunroom/copyFormat.js'
import { useCopyFormat } from '../../sunroom/useCopyFormat.js'

/**
 * Doors & windows on the canvas: a tray of panel types (plus transom / solid knee) and the bar of
 * the selected panel(s) / rows. With a selection a tile applies to it. With none, a tile is armed
 * (each click on a panel applies it, Esc or the tile again stops) or dragged onto a panel. Edits
 * are the ones of the wall drawing (sunroom/usePanelEdits.js and panelOptions.js).
 */
const props = defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
})
const select3d = inject('select3d')
const selection = computed(() => select3d.selection.value)
const overlay = useOverlay()
const { view } = useShell()
const { plan, commit } = useFloorPlan()
const copy = useCopyFormat()

const {
  spec, lvl, selKs, multiWall, others, selPanels, multi, selPanel, singleRow, selRows, groups, cellCount,
  actionError, noticeText, doType, doTypeMany, multiMain, setSize, sp, lockNow, common, anyDoor, anyLocked,
  railCustom, editRails, mergeCheck, splitCheck, multiMerge, multiSplit, multiWallRowTools, ONE_WALL,
  doMerge, doSplit, doMergeMany, doSplitMany, extraReason, extraOn, setExtra,
} = usePanelEdits({ selection, layout: toRef(props, 'layout'), unit: toRef(props, 'unit'), select: select3d.applyDrill })

// ---- tray ----------------------------------------------------------------------------------------
const PICTURES = {
  fixed: 'M3,2 H19 V24 H3 Z',
  slider: 'M3,2 H19 V24 H3 Z M11,2 V24 M5,13 H9 M7,11 L9,13 L7,15',
  casement: 'M3,2 H19 V24 H3 Z M19,2 L3,13 L19,24',
  solid: 'M3,2 H19 V24 H3 Z M3,12 L13,2 M3,21 L19,5 M9,24 L19,14',
  door: 'M5,2 H17 V24 H5 Z M13,13 H15',
  transom: 'M3,2 H19 V24 H3 Z M3,8 H19',
  knee: 'M3,2 H19 V24 H3 Z M3,17 H19 M5,24 L11,17 M12,24 L18,17',
}
const tiles = computed(() => [
  ...spec.value.panelTypes.map((t) => ({ id: t.id, label: t.label, extra: false })),
  { id: 'transom', label: '+ Transom', extra: true },
  { id: 'knee', label: '+ Solid knee', extra: true },
])
const hasSel = computed(() => selPanels.value.length > 0)
const available = computed(() => {
  if (!hasSel.value) return {}
  if (multiWall.value) return typeAvailabilityAcrossWalls(plan.value, wallParts(selection.value).map((p) => ({ wall: p.wall, ks: selectedPanels(p) })), spec.value)
  return typeAvailabilityMany(plan.value, selection.value.wall, selKs.value, spec.value)
})
const armed = ref(null) // tile id
watch(hasSel, (on) => on && (armed.value = null))
const allAre = (type) => groups.value.length > 0 && groups.value.every((g) => g.option.type === type)
const isOn = (t) => (!hasSel.value ? armed.value === t.id : t.extra ? extraOn(t.id) : allAre(t.id))
function whyNot(t) {
  if (!hasSel.value) return ''
  if (t.extra) return extraReason(t.id)
  const a = available.value[t.id]
  return a && !a.ok ? a.reason : ''
}

// message of an edit made by an armed click or a drop; shown while that plan is current
const note = shallowRef(null) // { kind: 'error' | 'ok', text, plan }
const noteNow = computed(() => (note.value?.plan === plan.value ? note.value : null))
const say = (kind, text) => (note.value = text ? { kind, text, plan: plan.value } : null)

async function applyToSelection(t) {
  note.value = null
  if (t.extra) return setExtra(t.id, !extraOn(t.id))
  if (allAre(t.id)) return
  // knee / transom rows (or several rows) selected: the type belongs to the whole panel
  const onMain = lvl.value === 'panel' || (multi.value ? multiMain.value : !!singleRow.value && MAIN_ROLES.includes(singleRow.value.role))
  if (!onMain) {
    select3d.applyDrill(makeSelection(selection.value.wall, selKs.value, [], others.value.map((o) => ({ wall: o.wall, panels: selectedPanels(o) }))))
    await nextTick()
  }
  if (multi.value) doTypeMany(t.id)
  else doType(t.id)
}
/** A tile dropped or clicked onto one panel, whatever is selected. */
function applyAt({ wall, panel: k }, id) {
  const pw = plan.value.walls[wall]
  if (!pw || pw.house) return
  const cur = panelOption(pw, k, spec.value)
  let out
  if (id === 'transom' || id === 'knee') {
    const can =
      id === 'knee' ? setRowType(cur, 'knee', 'solid') : supportsTransom(cur.type) ? { ok: true } : splitRow(cur, cur.type === 'door' ? 'door' : 'solid')
    if (!can.ok) return say('error', `Panel ${k + 1}: ${can.error}`)
    if (id === 'knee' ? cur.kneeSolid : cur.transom) return
    out = choosePanelOption(plan.value, wall, k, id === 'knee' ? can.option : { type: cur.type, transom: true }, spec.value)
    if (out.ok && id === 'transom') {
      const al = alignTransoms(out.plan, wall, [k], spec.value) // lines up with the wall's other transoms
      out = { ...out, plan: al.plan, notice: [out.notice, al.skipped].filter(Boolean).join(' ') }
    }
  } else {
    if (cur.type === id) return
    out = choosePanelProduct(plan.value, wall, k, { type: id, transom: supportsTransom(id) ? cur.transom : false }, spec.value)
  }
  if (!out.ok) return say('error', `Panel ${k + 1}: ${out.error}`)
  commit(out.plan)
  say('ok', out.notice)
}

// ---- armed clicks and drag -------------------------------------------------------------------------
/** The panel under the pointer: on the 3D model, or in the wall drawing. */
function hitAt(e, target) {
  if (target instanceof HTMLCanvasElement) return overlay.value?.cellAt?.(e) ?? null
  const g = target?.closest?.('[data-panel]')
  return g && !target.closest('.wbadge') ? { wall: selection.value.wall, panel: Number(g.dataset.panel) } : null
}
let down = null // where the last press was: an orbit drag is not a click
const onDocDown = (e) => (down = { x: e.clientX, y: e.clientY })
function onDocClick(e) {
  if (copy.state.active || (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5)) return
  const hit = hitAt(e, e.target)
  if (!hit || !(hit.panel >= 0)) return
  const id = armed.value
  const additive = e.shiftKey || e.ctrlKey || e.metaKey
  // after the click has done its normal selecting (drill.js), which stops at the wall: with this
  // topic open one click means the panel, and a double click one row of it
  setTimeout(() => {
    if (id) applyAt(hit, id)
    else if (!additive && lvl.value === 'wall') select3d.applyDrill(makeSelection(hit.wall, [hit.panel]))
  })
}

const ghost = ref(null) // { x, y, label }
let drag = null
let justDragged = false
function onTileDown(e, t) {
  if (e.button !== 0) return
  drag = { t, x: e.clientX, y: e.clientY, id: e.pointerId, moved: false, key: '' }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', endDrag)
}
function tint(hit) {
  const key = hit ? `${hit.wall}:${hit.panel}` : ''
  if (key === drag.key) return
  drag.key = key
  overlay.value?.preview?.(hit ? makeSelection(hit.wall, [hit.panel]) : null)
}
const hitUnder = (e) => hitAt(e, document.elementFromPoint(e.clientX, e.clientY))
function onMove(e) {
  if (!drag || e.pointerId !== drag.id) return
  if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return
  drag.moved = true
  ghost.value = { x: e.clientX, y: e.clientY, label: drag.t.label }
  tint(hitUnder(e))
}
function onUp(e) {
  if (!drag || e.pointerId !== drag.id) return
  const { moved, t } = drag
  const hit = moved ? hitUnder(e) : null
  endDrag()
  if (!moved) return
  justDragged = true // released over its own tile: not a click
  setTimeout(() => (justDragged = false))
  if (hit) applyAt(hit, t.id)
}
function endDrag() {
  window.removeEventListener('pointermove', onMove)
  window.removeEventListener('pointerup', onUp)
  window.removeEventListener('pointercancel', endDrag)
  if (drag?.key) overlay.value?.preview?.(null)
  drag = null
  ghost.value = null
}
function onTile(t) {
  if (justDragged) return
  if (hasSel.value) return applyToSelection(t)
  note.value = null
  armed.value = armed.value === t.id ? null : t.id
}
function onDocKey(e) {
  if (e.key !== 'Escape' || (!armed.value && !drag?.moved)) return
  e.stopPropagation() // stops the tool only, not the selection behind it
  e.preventDefault()
  armed.value = null
  endDrag()
}
window.addEventListener('pointerdown', onDocDown, true)
window.addEventListener('click', onDocClick, true)
window.addEventListener('keydown', onDocKey, true)
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onDocDown, true)
  window.removeEventListener('click', onDocClick, true)
  window.removeEventListener('keydown', onDocKey, true)
  endDrag()
  if (copy.state.active) copy.stop() // copying belongs to this topic
})

const hint = computed(() => {
  if (noteNow.value) return noteNow.value.text
  if (noticeText.value) return noticeText.value
  if (hasSel.value) return ''
  if (view.value === '2d') return 'Open 3D or Wall drawing to choose panels.'
  const t = tiles.value.find((x) => x.id === armed.value)
  if (t) return `Click panels to apply ${t.label.replace('+ ', '')}. Esc stops.`
  return 'Click a panel to edit it, or drag one of these onto it. Double-click a panel for one row.'
})

// ---- bar of the selection ----------------------------------------------------------------------
const name = computed(() => {
  if (lvl.value === 'row') return singleRow.value ? `${singleRow.value.label} row` : `${cellCount.value} rows`
  return multi.value ? `${groups.value.length} panels` : `Panel ${(selPanel.value?.k ?? selKs.value[0]) + 1}`
})
/** Top middle of the selected panel(s) of the drawn wall, world inches. */
const at = computed(() => {
  const w = props.layout.walls.find((x) => x.index === selection.value.wall)
  const ps = selKs.value.map((k) => w?.panels[k]).filter(Boolean)
  if (!ps.length) return null
  const s = (ps[0].s0 + ps[ps.length - 1].s1) / 2
  return { x: w.origin.x + w.right.x * s, y: panelTopAt(w, s, spec.value), z: w.origin.y + w.right.y * s }
})
const error = computed(() =>
  [actionError.value, ...groups.value.flatMap((g) => g.pp.p.errors.map((m) => (multi.value ? `P${g.pp.k + 1}: ${m}` : m)))].filter(Boolean).join(' '),
)
const RAILS = [
  { name: 'knee', field: 'kneeTop', label: 'Knee rail', title: 'Knee rail height' },
  { name: 'transom', field: 'transomClear', label: 'Transom below top', title: 'Transom below top' },
]
const rails = computed(() => RAILS.filter((r) => editRails.value.includes(r.name)))
const change = (field) => (v) => {
  setSize({ [field]: v })
  return actionError.value
}
const merge = computed(() => {
  if (lvl.value !== 'row') return null
  if (multi.value) return multiMerge.value
  return selRows.value.length >= 2 ? mergeCheck.value : null
})
const split = computed(() => (lvl.value !== 'row' ? null : multi.value ? multiSplit.value : splitCheck.value?.ok ? splitCheck.value : null))
/** A selected sliding window can be opened in the 3D view (display only). */
const slide = computed(() => (selPanel.value?.p.type === 'slider' ? (overlay.value?.slider?.(selection.value.wall, selPanel.value.k) ?? null) : null))
const copySrc = computed(() => (copy.state.active ? null : copySourceOf(selection.value, plan.value, props.layout, spec.value)))
</script>

<template>
  <!-- copying: the 3D view has its own banner; the wall drawing only marks where to paste -->
  <template v-if="copy.state.active">
    <ContextBar v-if="view !== '3d'" :name="`Copying ${copy.state.source?.label ?? ''}`" :error="copy.state.message?.kind === 'error' ? copy.state.message.text : ''">
      <button class="cx-btn on" type="button" @click="copy.stop()">Done applying</button>
    </ContextBar>
  </template>
  <template v-else>
    <Anchored dock>
      <div class="cx-tray tray" role="toolbar" aria-label="Doors and windows">
        <template v-for="t in tiles" :key="t.id">
          <span v-if="t.id === 'transom'" class="cx-sep" />
          <button
            class="cx-tile tile"
            :class="{ on: isOn(t) }"
            type="button"
            :data-tile="t.id"
            :aria-pressed="isOn(t)"
            :disabled="!!whyNot(t)"
            :title="whyNot(t) || null"
            @pointerdown="onTileDown($event, t)"
            @click="onTile(t)"
          >
            <svg viewBox="0 0 22 26" aria-hidden="true"><path :d="PICTURES[t.id]" /></svg>
            {{ t.label }}
          </button>
        </template>
        <p v-if="hint" class="hint" :class="{ bad: noteNow?.kind === 'error' }" :role="noteNow?.kind === 'error' ? 'alert' : 'status'">{{ hint }}</p>
      </div>
    </Anchored>

    <ContextBar v-if="hasSel" class="obar" :name="name" :at="at" :error="error">
      <span class="field" :title="anyDoor ? 'A door has a fixed width' : null">
        <ValueTag name="Width" label="Width" :value="sp ? sp.width : common('width')" :change="change('width')" :disabled="anyDoor" exact />
      </span>
      <template v-if="!anyDoor">
        <button v-if="anyLocked" class="cx-btn" type="button" title="Width is locked: click to unlock" @click="setSize({ width: null })">
          <span class="material-icons" aria-hidden="true">lock</span>Unlock
        </button>
        <button v-else-if="!multi" class="cx-btn" type="button" title="Keep this width when the wall changes" @click="lockNow">
          <span class="material-icons" aria-hidden="true">lock_open</span>Lock
        </button>
      </template>
      <template v-for="r in rails" :key="r.name">
        <ValueTag :name="r.title" :label="r.label" :value="common(r.field)" :change="change(r.field)" />
        <button v-if="railCustom(r.name)" class="cx-btn" type="button" :title="`${r.title}: back to standard`" @click="setSize({ [r.field]: null })">Reset</button>
      </template>
      <span v-if="merge || split || multiWallRowTools" class="cx-sep" />
      <button v-if="merge" class="cx-btn" type="button" :disabled="!merge.ok" :title="merge.ok ? null : merge.error" @click="multi ? doMergeMany() : doMerge()">
        <span class="material-icons" aria-hidden="true">call_merge</span>Merge rows
      </button>
      <button v-if="split" class="cx-btn" type="button" :disabled="!split.ok" :title="split.ok ? 'Add a transom' : split.error" @click="multi ? doSplitMany() : doSplit()">
        <span class="material-icons" aria-hidden="true">call_split</span>Split
      </button>
      <template v-if="multiWallRowTools">
        <button v-if="multiWallRowTools.merge" class="cx-btn" type="button" disabled :title="ONE_WALL('rows')">Merge rows</button>
        <button v-if="multiWallRowTools.split" class="cx-btn" type="button" disabled :title="ONE_WALL('main rows')">Split</button>
      </template>
      <button v-if="slide" class="cx-btn" type="button" title="Only in this view" @click="slide.toggle()">{{ slide.open ? 'Close window' : 'Open window' }}</button>
      <template v-if="copySrc">
        <span class="cx-sep" />
        <button class="cx-btn" type="button" :title="`Copy this panel to other panels${copySrc.widthNote ? `. ${copySrc.widthNote}` : ''}`" @click="copy.start(copySrc)">
          <span class="material-icons" aria-hidden="true">content_copy</span>Copy to
        </button>
      </template>
    </ContextBar>
  </template>

  <Teleport to="body">
    <div v-if="ghost" class="openings-ghost" :style="{ left: `${ghost.x}px`, top: `${ghost.y}px` }" aria-hidden="true">{{ ghost.label }}</div>
  </Teleport>
</template>

<style scoped>
.tray {
  gap: 6px;
  padding: 7px;
}
.tile {
  gap: 4px;
  width: 78px;
  padding: 5px 4px;
  font-size: var(--fs-label);
  white-space: nowrap;
  touch-action: none;
  user-select: none;
}
.tile svg {
  width: 26px;
  height: 30px;
}
.hint {
  width: 190px;
  margin: 0 4px;
  color: var(--text-muted);
  font-size: var(--fs-label);
}
.hint.bad {
  color: var(--danger-ink);
}
.field {
  pointer-events: auto;
}
/* docked (wall drawing, phones): above the tray */
.obar.anchored.docked {
  bottom: 196px;
}
@media (max-width: 768px), (pointer: coarse) and (max-height: 500px) {
  .obar.anchored.docked {
    bottom: calc(172px + env(safe-area-inset-bottom, 0px));
  }
  .tray {
    overflow-x: auto;
    scrollbar-width: none;
  }
  .tile {
    flex: 0 0 auto;
    width: 72px;
    touch-action: pan-x; /* swipe the tray; tap a tile, then tap panels */
  }
}
.openings-ghost {
  position: fixed;
  z-index: 1000;
  transform: translate(10px, 10px);
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--brand);
  color: #fff;
  font: 500 var(--fs-body) / 1.2 var(--font);
  pointer-events: none;
}
</style>
