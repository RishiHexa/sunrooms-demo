<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { PHONE_QUERY } from '../useMedia.js'
import { usePanelEdits } from '../sunroom/usePanelEdits.js'
import { useFloorPlan } from '../floorplan/useFloorPlan.js'
import { panelTopAt } from '../sunroom/layout.js'
import { MAIN_ROLES, ROW_LABELS, panelRows, rowBands } from '../sunroom/rows.js'
import { click, doubleClick, isCellSelected, makeSelection, selectColumn, selectRow, selectedPanels } from '../sunroom/drill.js'
import { RAIL_FIELD, RAIL_LABEL, useResizeGrips } from '../sunroom/useResizeGrips.js'
import { copySourceOf } from '../sunroom/copyFormat.js'
import { useCopyFormat } from '../sunroom/useCopyFormat.js'

/**
 * 2D elevation of the selected wall, seen from outside (left -> right), with drill-down
 * selection: click = wall, double-click = panel, double-click again = row. Ctrl + click selects
 * several panels (panel level) or several rows, also across panels (row level). Hover tabs, as in
 * a spreadsheet: the tab above a panel selects that panel; the tab left of the wall selects that
 * row (knee / main / transom / above door header) on every panel that has it.
 *
 * Drawing only consumes layout values (openings, rails, heights); nothing is measured from the
 * drawing. Edits go through choosePanelOption / choosePanelSize (sunroom/panelOptions.js), the
 * same path and stored option the Dimensions panel uses; with several panels selected, through
 * their all-or-nothing wrappers choosePanelOptions / choosePanelSizes.
 *
 * Resize handles (sunroom/resize.js): the grip on the joint between two panels moves that joint
 * (the two panels' widths change together and lock); the grip on a knee / transom rail moves the
 * rail. They set the same per-panel size overrides as the fields in the side panel, through the
 * same validation, with a live preview while dragging (one undo step per drag, Esc cancels).
 *
 * Several walls (selection.others, from Ctrl + click in the 3D view): the primary wall is drawn and
 * a line names the other walls' panels / rows. The panel type and the width / rail fields apply to
 * every selected wall through chooseAcrossWalls (each wall through its own per-wall function, all
 * or nothing, no wall's panel count may change). Wall-specific actions (merge / split rows and
 * the transom alignment of a split, lock at the current width, the resize grips, the slider) are
 * off until the selection is on one wall again.
 */
const props = defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
  selection: { type: Object, required: true }, // { wall, panels, cells, others } (sunroom/drill.js)
})
const emit = defineEmits(['select'])

const { plan } = useFloorPlan()
// what is selected and the edits on it (sunroom/usePanelEdits.js; shared with the canvas bar)
const {
  spec,
  exact,
  typeLabel,
  wall,
  lvl,
  selKs,
  multiWall,
  others,
  othersSummary,
  dropOthers,
  selPanels,
  multi,
  selPanel,
  option,
  actionError,
  notice,
  noticeText,
  toggleWidthLock,
} = usePanelEdits({
  selection: computed(() => props.selection),
  layout: computed(() => props.layout),
  unit: computed(() => props.unit),
  select: (next) => emit('select', next),
})

// ---- geometry (inches -> px) ------------------------------------------------------------------
const box = ref(null)
const size = ref({ w: 600, h: 200 })
let ro
onMounted(() => {
  ro = new ResizeObserver(([e]) => (size.value = { w: e.contentRect.width, h: e.contentRect.height }))
  ro.observe(box.value)
})
onBeforeUnmount(() => ro?.disconnect())

// l / t leave room for the row tabs (left of the wall) and the panel tabs (above the panel numbers)
const M = { l: 34, r: 18, t: 40, b: 30 }
const view = computed(() => {
  const w = wall.value
  if (!w) return null
  const H = Math.max(w.topLeft, w.topRight)
  const k = Math.max(0.1, Math.min((size.value.w - M.l - M.r) / w.length, (size.value.h - M.t - M.b) / H))
  const ox = (size.value.w - w.length * k) / 2
  const oy = M.t + (size.value.h - M.t - M.b - H * k) / 2
  return { k, X: (s) => ox + s * k, Y: (z) => oy + (H - z) * k }
})
const pts = (list) => list.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ')

const outline = computed(() => {
  const w = wall.value
  const v = view.value
  if (!w || !v) return ''
  return pts([[v.X(0), v.Y(0)], [v.X(w.length), v.Y(0)], [v.X(w.length), v.Y(w.topRight)], [v.X(0), v.Y(w.topLeft)]])
})

const panels = computed(() => {
  const w = wall.value
  const v = view.value
  if (!w || !v) return []
  return w.panels.map((p, k) => {
    const { rows, rails } = panelRows(w, p, spec.value)
    const x0 = v.X(p.s0)
    const x1 = v.X(p.s1)
    const frame = pts([[x0, v.Y(0)], [x1, v.Y(0)], [x1, v.Y(panelTopAt(w, p.s1, spec.value))], [x0, v.Y(panelTopAt(w, p.s0, spec.value))]])
    return {
      k,
      p,
      x0,
      x1,
      cx: (x0 + x1) / 2,
      frame,
      rows: rows.map((r) => {
        const yb = v.Y(r.z0)
        const ytL = v.Y(r.top0)
        const ytR = v.Y(r.top1)
        return {
          ...r,
          poly: pts([[x0, yb], [x1, yb], [x1, ytR], [x0, ytL]]),
          cx: (x0 + x1) / 2,
          cy: (yb + (ytL + ytR) / 2) / 2,
          hPx: yb - Math.max(ytL, ytR),
          fill: r.solid ? 'solid' : r.role === 'door' ? 'door' : 'glass',
          text: MAIN_ROLES.includes(r.role) ? typeLabel(p.type) : r.role === 'knee' && r.solid ? 'Knee · Solid' : r.label,
          yb,
          yt: Math.min(ytL, ytR),
        }
      }),
      rails: rails.map((r) => ({ name: r.name, y: v.Y(r.z1), h: (r.z1 - r.z0) * v.k, custom: !!p.rails.find((x) => x.name === r.name)?.custom })),
      bad: p.errors.length > 0,
    }
  })
})

// ---- selection tabs (drawing positions only) ---------------------------------------------------
const TAB_GAP = 26 // px between row-tab centres
const colTabY = computed(() => (view.value && wall.value ? view.value.Y(Math.max(wall.value.topLeft, wall.value.topRight)) - 27 : 0))
const rowTabX = computed(() => (view.value ? view.value.X(0) - 16 : 0))
/** Row bands of the wall, each placed at its row on the leftmost panel that has it, pushed apart so tabs never overlap. */
const rowTabs = computed(() => {
  const w = wall.value
  if (!w) return []
  const list = rowBands(w, spec.value)
    .map((b) => ({ ...b, y: panels.value[b.cells[0].panel]?.rows.find((r) => r.role === b.role)?.cy ?? 0 }))
    .sort((a, b) => b.y - a.y) // bottom of the screen first
  for (let j = 1; j < list.length; j++) list[j].y = Math.min(list[j].y, list[j - 1].y - TAB_GAP)
  return list
})
const DOTS_H = [-4, 0, 4].flatMap((x) => [-2, 2].map((y) => [x, y]))
const DOTS_V = DOTS_H.map(([x, y]) => [y, x])

const hoverPanel = ref(-1)
const hoverRole = ref(null)
const preview = ref(null) // { col: k } | { role } while the pointer is on a tab
const previewCell = (k, role) => !!preview.value && (preview.value.col === k || preview.value.role === role)

// ---- selection -------------------------------------------------------------------------------
const additive = (e) => e.ctrlKey || e.metaKey || e.shiftKey
const hit = (k, role = null) => ({ wall: props.selection.wall, panel: k, role })
const onClick = (e, k, role) => emit('select', click(props.selection, hit(k, role), additive(e)))
const onDbl = (k, role) => emit('select', doubleClick(props.selection, hit(k, role)))
const onColTab = (e, k) => emit('select', selectColumn(props.selection, k, additive(e)))
const onRowTab = (e, band) => emit('select', selectRow(props.selection, band.cells, additive(e)))
// background (around the wall) = back to the wall level, the wall stays selected
const onBackground = () => emit('select', makeSelection(props.selection.wall))
const isSel = (k, role) => isCellSelected(props.selection, k, role)
const colOn = (k) => lvl.value === 'panel' && props.selection.panels.includes(k)
const rowOn = (band) => lvl.value === 'row' && band.cells.every((c) => isSel(c.panel, c.role))

/** Every wall's part brought up to level lv ('wall' | 'panel'), for the breadcrumbs. */
function allAt(lv) {
  const keep = (p) => (lv === 'panel' ? selectedPanels(p) : [])
  return makeSelection(props.selection.wall, keep(props.selection), [], others.value.map((o) => ({ wall: o.wall, panels: keep(o) })))
}

const crumbs = computed(() => {
  const w = props.selection.wall
  // several walls: the crumbs are the drawn wall's; going up keeps the other walls (every wall goes up)
  const mw = multiWall.value
  const out = [{ label: wall.value ? `${wall.value.name} wall` : 'Wall', to: mw ? allAt('wall') : makeSelection(w) }]
  if (selPanel.value) out.push({ label: `Panel ${selPanel.value.k + 1}`, to: makeSelection(w, [selPanel.value.k]) })
  else if (mw && selPanels.value.length === 1) out.push({ label: `Panel ${selPanels.value[0].k + 1}`, to: allAt('panel') })
  else if (multi.value && selPanels.value.length) out.push({ label: `${selPanels.value.length} panels`, to: mw ? allAt('panel') : makeSelection(w, selKs.value) })
  const n = props.selection.cells.length
  if (n) out.push({ label: n === 1 ? `${ROW_LABELS[props.selection.cells[0].role]} row` : `${n} rows`, to: null })
  return out
})

// ---- width lock badge (hover) -----------------------------------------------------------------
/** Badge width: the lock icon plus the width text (estimated from its length, 10px tabular digits). */
const badgeW = (pp) => exact(pp.p.width).length * 6.3 + 22
function lockTitle(pp) {
  if (pp.p.door) return `Door: fixed ${exact(spec.value.doorWidth)} (supplier size)`
  if (pp.p.locked) return `Width locked at ${exact(pp.p.width)}: other panels take up wall changes · click to unlock`
  return `Width shared with the other unlocked panels · click to lock at ${exact(pp.p.width)}`
}
// ---- resize handles (shared with the 3D view: sunroom/useResizeGrips.js) ----------------------------
const rz = useResizeGrips({
  // no grips while several walls are selected: a drag resizes one wall only (see the 3D view)
  wall: () => (multiWall.value ? null : wall.value),
  spec: () => spec.value,
  unit: () => props.unit,
  selected: () => selKs.value,
  onStart: () => {
    actionError.value = ''
    notice.value = null
  },
  onError: (m) => (actionError.value = m),
})
const { dragging } = rz
/** Double-headed arrow (line + open heads), 14 tall, centred on the origin, pointing up / down (the joint grips rotate it to point left / right). Same as the 3D view's grips. */
const ARROW_D = 'M0,-7 V7 M-4,-3 L0,-7 L4,-3 M-4,3 L0,7 L4,3'

/** Grip on the joint between panel k and k + 1: halfway up the lower of the two openings. */
const jointGrips = computed(() => {
  const w = wall.value
  const v = view.value
  if (!w || !v || multiWall.value) return []
  const out = []
  for (let k = 0; k < panels.value.length - 1; k++) {
    const a = panels.value[k]
    const b = panels.value[k + 1]
    if (a.p.door && b.p.door) continue // both fixed width: nothing to move
    const top = Math.min(panelTopAt(w, a.p.s1, spec.value), panelTopAt(w, b.p.s0, spec.value))
    out.push({ k, x: (a.x1 + b.x0) / 2, y: (v.Y(0) + v.Y(top)) / 2 })
  }
  return out
})
/** Grip on every knee / transom rail that is drawn, at the middle of its panel. */
const railGrips = computed(() =>
  multiWall.value ? [] : panels.value.flatMap((pp) => pp.rails.filter((r) => r.name in RAIL_FIELD).map((r) => ({ k: pp.k, name: r.name, x: pp.cx, y: r.y + Math.max(r.h, 1.5) / 2, w: Math.min(32, pp.x1 - pp.x0) }))),
)

/** How far the pointer has moved since pointerdown, in wall inches (screen y grows downward). */
function measureFrom(e) {
  const { clientX: x0, clientY: y0 } = e
  const k = view.value.k
  return (ev) => ({ dx: (ev.clientX - x0) / k, dz: -(ev.clientY - y0) / k })
}
const startJoint = (e, g) => view.value && rz.beginJoint(e, g.k, measureFrom(e))
const startRail = (e, g) => view.value && rz.beginRail(e, g.k, g.name, measureFrom(e))

/** Size read-out shown next to the grip being dragged. */
const bubble = computed(() => {
  const r = rz.readout.value
  if (!r) return null
  const g = r.kind === 'joint' ? jointGrips.value.find((x) => x.k === r.k) : railGrips.value.find((x) => x.k === r.k && x.name === r.name)
  if (!g) return null
  return { text: r.text, x: g.x, y: g.y - 24, w: r.text.length * 6.3 + 14, error: r.error }
})

const collapsed = ref(window.matchMedia?.(PHONE_QUERY).matches ?? false) // folded at first on phones, where room is short
const showTips = ref(false) // the how-to tips live behind the ? button

// a message from an edit made on the drawing (lock badge, resize grip), or several walls: shown under it
const dockMsg = computed(() => multiWall.value || !!actionError.value || !!noticeText.value)

// ---- copy formatting mode (sunroom/copyFormat.js + useCopyFormat.js; UI only) -----------------
// Normal mode: "Copy formatting" in the side panel when the selection is copyable (one panel, or
// one cell of one panel: the whole panel's configuration is copied), the same condition as the 3D
// view's copy button. Copy mode (shared with the 3D view): tabs, grips, lock badges and the edit
// actions are hidden, clicks on the drawing do nothing, and every panel of this wall the copied
// configuration can be pasted onto (pasteTargets) gets an apply mark at the centre of its main
// cell, with a tooltip saying what will change; a click pastes it (one undo step). Panels it
// cannot go on get a grey mark that says why.
const copy = useCopyFormat()
const copyState = copy.state
const copying = computed(() => copyState.active)
const copySrc = computed(() => (copying.value ? null : copySourceOf(props.selection, plan.value, props.layout, spec.value)))
const cellRow = (k, role) => panels.value[k]?.rows.find((r) => r.role === role) ?? null
const onThisWall = (c) => !!c && c.wall === props.selection.wall
/** Apply marks of this wall: { ...target, row } (row = the drawn cell, for its centre). */
const copyMarks = computed(() =>
  copying.value ? copy.targets.value.filter(onThisWall).map((t) => ({ ...t, row: cellRow(t.panel, t.role) })).filter((t) => t.row) : [],
)
const blockedMarks = computed(() => (copying.value ? copy.blocked.value.filter(onThisWall).map((t) => ({ ...t, row: cellRow(t.panel, t.role) })).filter((t) => t.row) : []))
const copySrcRow = computed(() => (copying.value && onThisWall(copyState.source) ? cellRow(copyState.source.panel, copyState.source.role) : null))
const copyLastRow = computed(() => (onThisWall(copyState.last) ? cellRow(copyState.last.panel, copyState.last.role) : null))
const copyOkHere = computed(() => copyMarks.value.length)
const copyOkElsewhere = computed(() => copy.targets.value.filter((t) => !onThisWall(t)).length)
const CHECK_D = 'M-4.5,0.5 L-1.5,3.5 L4.5,-3'
</script>

<template>
  <section class="elev dv-panel" :class="{ copying, collapsed }" @pointerdown.stop>
    <header class="bar">
      <span class="material-icons bar-ico" aria-hidden="true">view_week</span>
      <nav class="crumbs" aria-label="Wall drawing">
        <template v-for="(c, i) in crumbs" :key="i">
          <span v-if="i" class="sep material-icons" aria-hidden="true">chevron_right</span>
          <button v-if="c.to && i < crumbs.length - 1" class="crumb" @click="emit('select', c.to)">{{ c.label }}</button>
          <span v-else class="crumb cur">{{ c.label }}</span>
        </template>
      </nav>
      <span class="view-note">seen from outside</span>
      <span class="spacer" />
      <button class="icon help" :class="{ on: showTips }" title="Tips: selecting, resizing, locking" aria-label="Show tips" :aria-expanded="showTips" @click="showTips = !showTips">
        <span class="material-icons" aria-hidden="true">help_outline</span>
      </button>
      <button class="icon fold" type="button" :title="collapsed ? 'Show drawing' : 'Fold drawing'" :aria-label="collapsed ? 'Show drawing' : 'Fold drawing'" :aria-expanded="!collapsed" @click="collapsed = !collapsed">
        <span class="material-icons" aria-hidden="true">keyboard_arrow_down</span>
      </button>
      <button class="icon" type="button" title="Close (deselects the wall)" aria-label="Close wall drawing" @click="emit('select', makeSelection(-1))">
        <span class="material-icons" aria-hidden="true">close</span>
      </button>
    </header>

    <div v-if="showTips && !collapsed" class="tips-pop" role="dialog" aria-label="Elevation tips" @wheel.stop @touchmove.stop>
      <div class="tips-head">
        <b>Tips</b>
        <button class="icon" aria-label="Close tips" @click="showTips = false"><span class="material-icons" aria-hidden="true">close</span></button>
      </div>
      <ul class="tips">
          <li>
            <span class="material-icons" aria-hidden="true">touch_app</span>
            <span>
              <b>Double-click</b> a panel to select it. <span class="key">Ctrl</span> + click to select several; in the 3D view also on other walls.
            </span>
          </li>
          <li>
            <span class="material-icons" aria-hidden="true">drag_indicator</span>
            <span>Hover a panel or row for its <b>tab</b> (above the panel / left of the wall): it selects the whole panel, or that row on every panel.</span>
          </li>
          <li>
            <span class="material-icons" aria-hidden="true">open_in_full</span>
            <span>
              <b>Drag a grip</b> to resize: the one on a joint between panels moves it, the one on a rail moves the rail. <span class="key">Esc</span> cancels,
              double-click resets.
            </span>
          </li>
          <li>
            <span class="material-icons" aria-hidden="true">lock</span>
            <span>Choosing a panel type <b>locks</b> its width. Hover a panel to see its lock under it; click to lock or unlock.</span>
          </li>
        </ul>
    </div>

    <div v-show="!collapsed" class="body">
      <div ref="box" class="canvas">
        <svg v-if="view && wall" :width="size.w" :height="size.h" @click.self="onBackground">
          <!-- ground line (visual only) -->
          <line class="ground" :x1="view.X(0) - 14" :x2="view.X(wall.length) + 14" :y1="view.Y(0)" :y2="view.Y(0)" />
          <polygon :points="outline" class="wall-outline" :class="{ on: lvl === 'wall' }" @click="onBackground" />
          <g
            v-for="pp in panels"
            :key="pp.k"
            class="panel"
            :class="{ on: selKs.includes(pp.k), dim: selKs.length > 0 && !selKs.includes(pp.k), bad: pp.bad, preview: preview?.col === pp.k }"
            :data-panel="pp.k"
            @pointerenter="hoverPanel = pp.k"
            @pointerleave="hoverPanel === pp.k && (hoverPanel = -1)"
          >
            <!-- frame area (receivers, rails, verticals): selects the panel, no row -->
            <polygon :points="pp.frame" class="frame" @click="onClick($event, pp.k, null)" @dblclick="onDbl(pp.k, null)" />
            <polygon
              v-for="r in pp.rows"
              :key="r.role"
              :points="r.poly"
              class="row"
              :class="[r.fill, { sel: isSel(pp.k, r.role), preview: previewCell(pp.k, r.role) }]"
              @click="onClick($event, pp.k, r.role)"
              @dblclick="onDbl(pp.k, r.role)"
              @pointerenter="hoverRole = r.role"
              @pointerleave="hoverRole === r.role && (hoverRole = null)"
            />
            <!-- operation marks (visual only) -->
            <template v-for="r in pp.rows" :key="'m' + r.role">
              <line v-if="MAIN_ROLES.includes(r.role) && pp.p.type === 'slider'" class="mark" :x1="r.cx" :x2="r.cx" :y1="r.yb" :y2="r.yt" />
              <polyline
                v-if="MAIN_ROLES.includes(r.role) && pp.p.type === 'casement'"
                class="mark"
                :points="pts([[pp.x1, r.yb], [pp.x0, r.cy], [pp.x1, r.yt]])"
              />
              <circle v-if="r.role === 'door'" class="handle" :cx="pp.x1 - 4" :cy="r.cy" r="2.2" />
            </template>
            <rect v-for="rl in pp.rails" :key="rl.name" class="rail" :class="{ custom: rl.custom }" :x="pp.x0" :y="rl.y" :width="pp.x1 - pp.x0" :height="Math.max(rl.h, 1.5)" />
            <text v-for="r in pp.rows.filter((r) => r.hPx > 13 && pp.x1 - pp.x0 > 34)" :key="'t' + r.role" class="rlabel" :x="r.cx" :y="r.cy + 4">
              {{ r.text }}
            </text>
            <g class="pchip" :class="{ on: selKs.includes(pp.k) }">
              <rect :x="pp.x0 + 1" :y="view.Y(Math.max(wall.topLeft, wall.topRight)) - 19" :width="String(pp.k + 1).length * 6.5 + 13" height="14" rx="4" />
              <text class="pnum" :x="pp.x0 + 6.5" :y="view.Y(Math.max(wall.topLeft, wall.topRight)) - 8.5">P{{ pp.k + 1 }}</text>
            </g>
            <!-- width badge: the lock shows on locked panels, and on any panel while it is hovered; click locks / unlocks -->
            <g
              class="wbadge"
              :class="{ locked: pp.p.locked, door: pp.p.door, show: hoverPanel === pp.k }"
              :role="pp.p.door ? null : 'button'"
              :aria-label="pp.p.door ? null : pp.p.locked ? `Unlock panel ${pp.k + 1} width` : `Lock panel ${pp.k + 1} width`"
              @click.stop="toggleWidthLock(pp)"
              @dblclick.stop
            >
              <title>{{ lockTitle(pp) }}</title>
              <rect class="wb-hit" :x="pp.x0" :y="view.Y(0)" :width="pp.x1 - pp.x0" height="24" />
              <rect class="wb-pill" :x="pp.cx - badgeW(pp) / 2" :y="view.Y(0) + 5" :width="badgeW(pp)" height="16" rx="5" />
              <g class="wb-icon" :transform="`translate(${pp.cx - badgeW(pp) / 2 + 9}, ${view.Y(0) + 13})`">
                <path class="wb-shackle" :d="pp.p.locked || pp.p.door ? 'M-2.2,-1 V-3 a2.2,2.2 0 0 1 4.4,0 V-1' : 'M-2.2,-1 V-3 a2.2,2.2 0 0 1 4.4,0 V-2.2'" />
                <rect class="wb-body" x="-3.6" y="-1" width="7.2" height="5.4" rx="1" />
              </g>
              <text class="pwidth" :class="{ locked: pp.p.locked }" :x="pp.cx + 6" :y="view.Y(0) + 16.5">{{ exact(pp.p.width) }}</text>
            </g>
          </g>

          <!-- panel tabs: shown while the panel is hovered; click selects the panel, Ctrl + click adds / removes it -->
          <g
            v-for="pp in panels"
            :key="'ct' + pp.k"
            class="tab col-tab"
            :class="{ show: hoverPanel === pp.k, on: colOn(pp.k) }"
            role="button"
            :aria-label="`Select panel ${pp.k + 1}`"
            @click.stop="onColTab($event, pp.k)"
            @dblclick.stop
            @pointerenter="preview = { col: pp.k }"
            @pointerleave="preview = null"
          >
            <title>Select panel {{ pp.k + 1 }} · Ctrl + click to add or remove it</title>
            <rect class="tab-hit" :x="pp.cx - Math.min(16, (pp.x1 - pp.x0) / 2)" :y="colTabY - 10" :width="Math.min(32, pp.x1 - pp.x0)" height="20" />
            <rect class="tab-pill" :x="pp.cx - 12" :y="colTabY - 6" width="24" height="12" rx="4" />
            <circle v-for="(d, j) in DOTS_H" :key="j" class="tab-dot" :cx="pp.cx + d[0]" :cy="colTabY + d[1]" r="1.1" />
          </g>
          <!-- row tabs: shown while a row of that band is hovered; click selects the row on every panel that has it -->
          <g
            v-for="b in rowTabs"
            :key="'rt' + b.role"
            class="tab row-tab"
            :class="{ show: hoverRole === b.role, on: rowOn(b) }"
            role="button"
            :aria-label="`Select every ${b.label.toLowerCase()} row`"
            @click.stop="onRowTab($event, b)"
            @dblclick.stop
            @pointerenter="preview = { role: b.role }"
            @pointerleave="preview = null"
          >
            <title>Select every {{ b.label.toLowerCase() }} row ({{ b.cells.length }}) · Ctrl + click to add or remove them</title>
            <rect class="tab-hit" :x="rowTabX - 10" :y="b.y - 16" width="20" height="32" />
            <rect class="tab-pill" :x="rowTabX - 6" :y="b.y - 12" width="12" height="24" rx="4" />
            <circle v-for="(d, j) in DOTS_V" :key="j" class="tab-dot" :cx="rowTabX + d[0]" :cy="b.y + d[1]" r="1.1" />
          </g>

          <!-- resize grips (arrows, unlike the dotted selection tabs): drag the joint between two panels, or a knee / transom rail -->
          <g
            v-for="g in jointGrips"
            :key="'jg' + g.k"
            class="grip joint-grip"
            :class="{ show: hoverPanel === g.k || hoverPanel === g.k + 1, drag: dragging('j' + g.k) }"
            role="button"
            tabindex="0"
            :aria-label="`Resize panels ${g.k + 1} and ${g.k + 2}`"
            @pointerdown.stop.prevent="startJoint($event, g)"
            @keydown="rz.keyJoint($event, g.k)"
            @click.stop
            @dblclick.stop="rz.resetJoint(g.k)"
          >
            <title>{{ rz.jointTitle(g.k) }}</title>
            <rect class="grip-hit" :x="g.x - 14" :y="g.y - 12" width="28" height="24" />
            <circle class="grip-pill" :cx="g.x" :cy="g.y" r="12" />
            <path class="grip-arrow" :transform="`translate(${g.x}, ${g.y}) rotate(90)`" :d="ARROW_D" />
          </g>
          <g
            v-for="g in railGrips"
            :key="'rg' + g.k + g.name"
            class="grip rail-grip"
            :class="{ show: hoverPanel === g.k, drag: dragging('r' + g.k + g.name) }"
            role="button"
            tabindex="0"
            :aria-label="`Move the ${RAIL_LABEL[g.name].toLowerCase()} of panel ${g.k + 1}`"
            @pointerdown.stop.prevent="startRail($event, g)"
            @keydown="rz.keyRail($event, g.k, g.name)"
            @click.stop
            @dblclick.stop="rz.resetRail(g.k, g.name)"
          >
            <title>{{ rz.railTitle(g.k, g.name) }}</title>
            <rect class="grip-hit" :x="g.x - Math.max(g.w / 2, 12)" :y="g.y - 15" :width="Math.max(g.w, 24)" height="30" />
            <circle class="grip-pill" :cx="g.x" :cy="g.y" r="12" />
            <path class="grip-arrow" :transform="`translate(${g.x}, ${g.y})`" :d="ARROW_D" />
          </g>
          <g v-if="bubble" class="bubble" :class="{ error: bubble.error }">
            <rect :x="bubble.x - bubble.w / 2" :y="bubble.y - 9" :width="bubble.w" height="18" rx="5" />
            <text :x="bubble.x" :y="bubble.y + 4">{{ bubble.text }}</text>
          </g>

          <!-- ---- copy formatting mode: the copied cell, apply marks (click pastes), the cell just pasted ---- -->
          <template v-if="copying">
            <polygon v-if="copySrcRow" class="copy-src" :points="copySrcRow.poly" />
            <g
              v-for="t in copyMarks"
              :key="'cp' + t.panel"
              class="copy-mark"
              role="button"
              :aria-label="`Paste here: ${t.title}`"
              @click.stop="copy.paste(t)"
              @dblclick.stop
            >
              <title>{{ t.title }}</title>
              <circle :cx="t.row.cx" :cy="t.row.cy" r="11" />
              <path :transform="`translate(${t.row.cx}, ${t.row.cy})`" :d="CHECK_D" />
            </g>
            <g v-for="t in blockedMarks" :key="'cb' + t.panel" class="copy-mark blocked" role="button" :aria-label="t.title" @click.stop="copy.paste(t)" @dblclick.stop>
              <title>{{ t.title }}</title>
              <circle :cx="t.row.cx" :cy="t.row.cy" r="9" />
              <path :transform="`translate(${t.row.cx}, ${t.row.cy})`" d="M-3.5,-3.5 L3.5,3.5" />
            </g>
            <g v-if="copyLastRow" :key="'done' + copyState.last.id" class="copy-last">
              <circle :cx="copyLastRow.cx" :cy="copyLastRow.cy" r="11" />
              <path :transform="`translate(${copyLastRow.cx}, ${copyLastRow.cy})`" :d="CHECK_D" />
            </g>
          </template>
        </svg>
        <p v-if="wall && !wall.panels.length" class="empty">{{ wall.error || 'This wall has no panel layout yet.' }}</p>
        <p v-else-if="!wall" class="empty">The house wall has no panels.</p>
      </div>

    </div>

    <div v-if="dockMsg" class="dock-msg">
      <p v-if="multiWall" class="others">
        <span class="material-icons" aria-hidden="true">library_add</span>
        <span class="others-text">{{ othersSummary }}</span>
        <button class="mini dv-act sm" :title="`Keep only the ${wall ? wall.name + ' wall' : 'drawn wall'} selected`" @click="dropOthers">Only this wall</button>
      </p>
      <p v-if="actionError" class="error">{{ actionError }}</p>
      <p v-if="noticeText" class="notice">{{ noticeText }}</p>
    </div>

  </section>
</template>

<style scoped>
.elev {
  display: flex;
  flex-direction: column;
  height: 340px;
  font: var(--fs-body) / 1.45 var(--font);
  color: var(--text-2);
  overflow: hidden;
}
.bar {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 6px 0 12px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}
.bar-ico {
  font-size: 18px;
  color: var(--brand-ink);
}
.title {
  letter-spacing: 0.08em;
  padding-right: 10px;
  border-right: 1px solid var(--border-soft);
}
.icon.close:hover {
  background: var(--danger-bg, var(--border-soft));
  color: var(--danger-ink-2);
}
.title {
  white-space: nowrap;
}
.crumbs {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.crumb {
  border: none;
  background: none;
  padding: 2px 6px;
  border-radius: 6px;
  font: inherit;
  font-size: var(--fs-body);
  color: var(--brand-ink);
  cursor: pointer;
  white-space: nowrap;
}
.crumb:hover {
  background: var(--brand-tint-06);
}
.others {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 8px;
  padding: 5px 6px 5px 8px;
  border-radius: 8px;
  background: var(--brand-tint-06);
  color: var(--text);
}
.others .material-icons {
  font-size: 15px;
  color: var(--brand-ink);
}
.others-text {
  flex: 1;
  min-width: 0;
}
.crumb.cur {
  color: var(--text);
  font-weight: 600;
  cursor: default;
}
.sep {
  color: var(--text-faint);
  font-size: 16px;
}
.spacer {
  flex: 1;
}
.view-note {
  font-size: var(--fs-label);
  color: var(--text-muted);
  white-space: nowrap;
}
.icon {
  width: 28px;
  height: 28px;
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
.icon:hover {
  background: var(--border-soft);
  color: var(--text-2);
}
.elev.collapsed {
  height: auto;
}
.fold .material-icons {
  transition: transform 0.2s;
}
.collapsed .fold .material-icons {
  transform: rotate(180deg);
}
.body {
  flex: 1;
  min-height: 0;
  display: flex;
}
.canvas {
  position: relative;
  flex: 1;
  min-width: 0;
  /* drafting-paper dots, so the wall reads as a drawing on a surface */
  background-color: var(--paper);
  background-image: radial-gradient(var(--paper-dot) 1px, transparent 1px);
  background-size: 16px 16px;
}
.ground {
  stroke: #6b7280;
  stroke-width: 2;
  stroke-linecap: round;
  pointer-events: none;
}
.canvas svg {
  position: absolute;
  inset: 0;
  user-select: none;
}
.side {
  flex: 0 0 300px;
  border-left: 1px solid var(--border);
  background: var(--surface);
  padding: 14px 16px 16px;
  overflow-y: auto;
  scrollbar-width: thin;
}
/* desktop, wall level: a message under the drawing (stays in the dock) */
.dock-msg {
  flex: 0 0 auto;
  max-height: 84px;
  overflow-y: auto;
  padding: 6px 12px 8px;
  border-top: 1px solid var(--border-soft);
}
.dock-msg > p {
  margin: 0;
}
.dock-msg > p + p {
  margin-top: 4px;
}
.dock-msg .others {
  margin: 0;
}
@keyframes quick-in {
  from {
    opacity: 0;
    transform: translateY(-4px);
  }
}
.tips-pop {
  position: absolute;
  top: 48px;
  right: 12px;
  width: min(310px, calc(100% - 24px));
  max-height: calc(100% - 56px); /* under the title bar: the card scrolls inside the dock */
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  z-index: 6;
  padding: 10px 14px 14px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
}
.tips-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
  color: var(--text);
}
.icon.help.on {
  background: var(--brand-tint-06);
  color: var(--brand-ink);
}
.tips {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.tips li {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  color: var(--text-muted);
}
.tips li > .material-icons {
  flex: none;
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border-radius: 6px;
  background: var(--border-soft);
  color: var(--brand-ink);
  font-size: 14px;
}
.tips li b {
  color: var(--text-2);
  font-weight: 600;
}
.key {
  display: inline-block;
  padding: 1px 4px;
  border: 1px solid var(--line-key);
  border-bottom-width: 2px;
  border-radius: 3px;
  background: var(--key-bg);
  color: var(--ink-3);
  font: 600 10px/1.2 var(--font);
}
.wall-outline {
  fill: var(--wall-fill);
  stroke: var(--line-2);
  stroke-width: 1;
}
.wall-outline.on {
  stroke: var(--acc-ink);
  stroke-width: 2;
}
.frame {
  fill: var(--frame-fill);
  stroke: var(--line-4);
  stroke-width: 1;
  cursor: pointer;
}
.row {
  stroke: var(--line-4);
  stroke-width: 0.75;
  cursor: pointer;
}
.row.glass {
  fill: var(--glass-fill);
}
.row.door {
  fill: var(--door-fill);
}
.row.solid {
  fill: var(--solid-fill);
}
.row:hover {
  fill: var(--row-hover);
}
.panel.dim {
  opacity: 0.55;
}
.panel.on .frame {
  fill: var(--acc-mid);
  stroke: var(--acc-ink);
  stroke-width: 2;
}
.panel.bad .frame {
  stroke: var(--danger-ink-2);
  stroke-width: 2;
}
/* what a hovered tab would select */
.row.preview {
  fill: var(--row-hover);
}
.panel.preview .frame {
  stroke: var(--acc-ink);
  stroke-width: 1.5;
}
.row.sel {
  fill: var(--sel-fill);
  stroke: var(--sel-line);
  stroke-width: 2;
}
/* selection tabs (spreadsheet-style handles): hidden until their panel / row is hovered */
.tab {
  cursor: pointer;
}
.tab-hit {
  fill: transparent;
  pointer-events: all;
}
.tab-pill {
  fill: var(--surface);
  stroke: var(--line-2);
  stroke-width: 1;
}
.tab-dot {
  fill: var(--ink-3);
  pointer-events: none;
}
.tab-pill,
.tab-dot {
  opacity: 0;
  transition: opacity 0.12s;
}
.tab.show .tab-pill,
.tab.show .tab-dot,
.tab.on .tab-pill,
.tab.on .tab-dot,
.tab:hover .tab-pill,
.tab:hover .tab-dot {
  opacity: 1;
}
.tab:hover .tab-pill {
  fill: var(--acc-soft);
  stroke: var(--acc-ink);
}
.col-tab.on .tab-pill {
  fill: var(--acc-fill);
  stroke: var(--acc-fill);
}
.col-tab.on .tab-dot {
  fill: #fff;
}
.row-tab.on .tab-pill {
  fill: var(--sel-fill);
  stroke: var(--sel-line);
}
/* resize grips: dark round buttons with a white double arrow (the selection tabs are light and dotted) */
.grip {
  touch-action: none;
  outline: none;
}
.joint-grip {
  cursor: ew-resize;
}
.rail-grip {
  cursor: ns-resize;
}
.grip-hit {
  fill: transparent;
  pointer-events: all;
}
.grip-pill {
  fill: rgba(34, 34, 34, 0.92);
  stroke: none;
  filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.35));
  transition: opacity 0.12s, fill 0.12s;
}
.grip-arrow {
  fill: none;
  stroke: #fff;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
  transition: opacity 0.12s;
}
.grip:not(.show):not(.drag) .grip-pill,
.grip:not(.show):not(.drag) .grip-arrow {
  opacity: 0;
}
.grip:hover .grip-pill,
.grip:hover .grip-arrow,
.grip:focus-visible .grip-pill,
.grip:focus-visible .grip-arrow {
  opacity: 1;
}
.grip:hover .grip-pill {
  fill: #000;
}
.grip:focus-visible .grip-pill {
  stroke: var(--acc-ink);
  stroke-width: 2;
}
.grip.drag .grip-pill {
  fill: var(--acc-fill);
}
.bubble {
  pointer-events: none;
}
.bubble rect {
  fill: var(--acc-fill);
}
.bubble.error rect {
  fill: var(--danger-ink-2);
}
.bubble text {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  text-anchor: middle;
  fill: #fff;
}
/* touch screens have no hover: keep the tabs and grips visible */
@media (hover: none) {
  .grip:not(.show):not(.drag) .grip-pill,
  .grip:not(.show):not(.drag) .grip-arrow {
    opacity: 0.8;
  }
  .tab-pill,
  .tab-dot {
    opacity: 0.7;
  }
}
.rail {
  fill: var(--rail-fill);
  pointer-events: none;
}
.mark {
  fill: none;
  stroke: var(--ink-3);
  stroke-width: 1;
  stroke-dasharray: 4 3;
  pointer-events: none;
}
.handle {
  fill: var(--ink-3);
  pointer-events: none;
}
.rlabel {
  font-size: 11px;
  text-anchor: middle;
  fill: var(--ink-2);
  pointer-events: none;
}
.pnum {
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.02em;
  fill: var(--acc-ink);
  pointer-events: none;
}
.pchip rect {
  fill: var(--acc-soft);
  pointer-events: none;
  transition: fill 0.12s;
}
.pchip.on rect {
  fill: var(--acc-fill);
}
.pchip.on .pnum {
  fill: #fff;
}
.pwidth {
  font-size: 11px;
  text-anchor: middle;
  fill: var(--ink-3);
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}
.empty {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  margin: 0;
  padding: 16px;
  color: var(--danger-ink-2);
  text-align: center;
}
.error {
  margin: 6px 0;
  font-size: var(--fs-label);
  line-height: 1.5;
}
.rail.custom {
  fill: var(--rail-custom);
}
.pwidth.locked {
  fill: var(--lock-ink);
  font-weight: 600;
}
/* width badge under each panel: lock shown on locked panels; the pill and lock appear on hover */
.wbadge {
  cursor: pointer;
}
.wbadge.door {
  cursor: default;
}
.wb-hit {
  fill: transparent;
  pointer-events: all;
}
.wb-pill {
  fill: var(--surface);
  stroke: var(--line-2);
  stroke-width: 1;
  opacity: 0;
  transition: opacity 0.12s;
  pointer-events: none;
}
.wb-icon {
  opacity: 0;
  transition: opacity 0.12s;
  pointer-events: none;
}
.wb-body {
  fill: var(--ink-3);
}
.wb-shackle {
  fill: none;
  stroke: var(--ink-3);
  stroke-width: 1.3;
}
.wbadge.locked .wb-icon,
.wbadge.show .wb-icon,
.wbadge.show .wb-pill {
  opacity: 1;
}
.wbadge.locked .wb-body {
  fill: var(--lock-ink);
}
.wbadge.locked .wb-shackle {
  stroke: var(--lock-ink);
}
.wbadge.locked.show .wb-pill {
  fill: var(--acc-soft);
  stroke: var(--acc-mid);
}
.wbadge:not(.door):hover .wb-pill {
  stroke: var(--acc-ink);
}
/* touch screens have no hover: keep the lock visible */
@media (hover: none) {
  .wb-icon {
    opacity: 0.7;
  }
}
.mini {
  height: 24px;
}
.notice {
  margin: 4px 0;
  font-size: 11px;
  color: var(--ok-ink-2);
}
.error {
  color: var(--danger-ink-2);
}

/* ---- copy formatting mode: normal handles off, apply marks on ---- */
.elev.copying svg {
  pointer-events: none;
}
.elev.copying .tab,
.elev.copying .grip,
.elev.copying .wbadge,
.elev.copying .bubble {
  display: none;
}
.elev.copying .panel.dim {
  opacity: 1;
}
.copy-src {
  fill: none;
  stroke: var(--acc-ink);
  stroke-width: 2;
  stroke-dasharray: 5 3;
  pointer-events: none;
}
.copy-mark {
  pointer-events: all;
  cursor: pointer;
}
.copy-mark circle {
  fill: #2e7d32;
  stroke: #fff;
  stroke-width: 2;
  filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.35));
}
.copy-mark.blocked {
  cursor: help;
}
.copy-mark.blocked circle,
.copy-mark.blocked:hover circle {
  fill: #6b7280;
}
.copy-mark:not(.blocked):hover circle {
  fill: #1b5e20;
}
.copy-mark path,
.copy-last path {
  fill: none;
  stroke: #fff;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.copy-last {
  pointer-events: none;
  animation: copy-fade 1.6s ease-out forwards;
}
.copy-last circle {
  fill: #2e7d32;
}
@keyframes copy-fade {
  70% {
    opacity: 1;
  }
  100% {
    opacity: 0;
  }
}

/* phone: stack the drawing above the side controls */
@media (max-width: 768px), (pointer: coarse) and (max-height: 500px) {
  .elev:not(.collapsed) {
    height: 240px;
  }
  .body {
    flex-direction: column;
  }
  .canvas {
    flex: 1 1 0;
    min-height: 110px;
  }
  .side {
    flex: 0 1 auto;
    max-height: 50%;
    border-left: none;
    border-top: 1px solid var(--border-soft);
  }
  .view-note {
    display: none;
  }
}
</style>
