<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useFloorPlan } from '../floorplan/useFloorPlan.js'
import {
  alignTransoms,
  choosePanelOption,
  choosePanelOptions,
  choosePanelProduct,
  choosePanelProducts,
  choosePanelSize,
  choosePanelSizes,
  chooseAcrossWalls,
  typeAvailability,
  typeAvailabilityAcrossWalls,
  typeAvailabilityMany,
} from '../sunroom/panelOptions.js'
import LengthField from './LengthField.vue'
import { formatMm } from '../floorplan/units.js'
import { panelOption, panelTopAt } from '../sunroom/layout.js'
import { MAIN_ROLES, ROW_LABELS, mainRoleOf, mergeRows, panelRows, rowBands, setRowType, splitRow } from '../sunroom/rows.js'
import { click, doubleClick, isCellSelected, isMultiWall, level, makeSelection, rolesOf, selectColumn, selectRow, selectedPanels, wallParts } from '../sunroom/drill.js'
import { RAIL_FIELD, RAIL_LABEL, useResizeGrips } from '../sunroom/useResizeGrips.js'
import { copySourceOf } from '../sunroom/copyFormat.js'
import { useCopyFormat } from '../sunroom/useCopyFormat.js'
import { useIsPhone } from '../useMedia.js'
import { useCanvasUi } from '../useCanvasUi.js'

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
  slidable: { type: Array, default: () => [] }, // `${wall}:${panel}` of sliders the 3D view can open
  slideGoals: { type: Object, default: () => ({}) }, // key -> open
  quickTarget: { type: Object, default: null }, // HTMLElement at the selected cell in the 3D view (quick type dropdown)
})
const emit = defineEmits(['select', 'slide'])

const { plan, commit } = useFloorPlan()
const spec = computed(() => props.layout.spec)
const exact = (v) => (props.unit === 'mm' ? formatMm(v) : `${parseFloat(v.toFixed(4))}"`)
const typeLabel = (id) => spec.value.panelTypes.find((t) => t.id === id)?.label ?? id

const wall = computed(() => props.layout.walls.find((w) => w.index === props.selection.wall) ?? null)
const planWall = computed(() => plan.value.walls[props.selection.wall] ?? null)
const lvl = computed(() => level(props.selection))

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
const selKs = computed(() => selectedPanels(props.selection))
const colOn = (k) => lvl.value === 'panel' && props.selection.panels.includes(k)
const rowOn = (band) => lvl.value === 'row' && band.cells.every((c) => isSel(c.panel, c.role))

// ---- several walls (selection.others) ---------------------------------------------------------
const multiWall = computed(() => isMultiWall(props.selection))
const others = computed(() => props.selection.others ?? [])
const layoutWall = (i) => props.layout.walls.find((w) => w.index === i) ?? null
const wallName = (i) => layoutWall(i)?.name ?? `${i + 1}`
/** "+ 3 panels on Left, Right walls" (what is selected besides the drawn wall). */
const othersSummary = computed(() => {
  const os = others.value
  if (!os.length) return ''
  const names = os.map((o) => wallName(o.wall))
  const walls = `${names.join(', ')} wall${names.length > 1 ? 's' : ''}`
  if (lvl.value === 'wall') return `+ ${walls}`
  const rows = lvl.value === 'row'
  const n = os.reduce((a, o) => a + (rows ? o.cells.length : o.panels.length), 0)
  return `+ ${n} ${rows ? 'row' : 'panel'}${n === 1 ? '' : 's'} on ${walls}`
})
/** Keep only the drawn wall's part of the selection. */
const dropOthers = () => emit('select', makeSelection(props.selection.wall, props.selection.panels, props.selection.cells))
/** Every wall's part brought up to level lv ('wall' | 'panel'), for the breadcrumbs. */
function allAt(lv) {
  const keep = (p) => (lv === 'panel' ? selectedPanels(p) : [])
  return makeSelection(props.selection.wall, keep(props.selection), [], others.value.map((o) => ({ wall: o.wall, panels: keep(o) })))
}
const ONE_WALL = (what) => `Select ${what} on one wall to use this (several walls are selected).`

// ---- the selected panel(s) / rows ---------------------------------------------------------------
const selPanels = computed(() => selKs.value.map((k) => panels.value[k]).filter(Boolean))
const multi = computed(() => selPanels.value.length > 1 || multiWall.value)
/** The one selected panel; null when none or several (also on several walls) are selected. */
const selPanel = computed(() => (!multiWall.value && selPanels.value.length === 1 ? selPanels.value[0] : null))
const option = computed(() => (selPanel.value ? panelOption(planWall.value, selPanel.value.k, spec.value) : null))
const selRoles = computed(() => (selPanel.value ? rolesOf(props.selection, selPanel.value.k) : []))
const selRows = computed(() => (selPanel.value ? selPanel.value.rows.filter((r) => selRoles.value.includes(r.role)) : []))
const singleRow = computed(() => (selRows.value.length === 1 ? selRows.value[0] : null))
const mergeCheck = computed(() => (selRows.value.length >= 2 ? mergeRows(option.value, selPanel.value.rows, selRoles.value) : null))
const splitCheck = computed(() => (singleRow.value ? splitRow(option.value, singleRow.value.role) : null))

const actionError = ref('')
watch(() => [props.selection, plan.value], () => (actionError.value = ''))
// notice from the last edit (e.g. panel count changed); shown only while that plan is current
const notice = shallowRef(null) // { text, plan } — shallow, so .plan stays the raw plan object for the identity check
const noticeText = computed(() =>
  notice.value && notice.value.plan === plan.value && notice.value.wall === props.selection.wall ? notice.value.text : '',
)
/** Show the type picker: at panel level, or on a main row (the panel type is the main lite's fill). */
const typePicker = computed(() => lvl.value === 'panel' || (!!singleRow.value && MAIN_ROLES.includes(singleRow.value.role)))
// types that cannot be chosen for the selected panel (no buildable count, second door)
const availability = computed(() =>
  selPanel.value && typePicker.value
    ? typeAvailability(plan.value, props.selection.wall, selPanel.value.k, spec.value)
    : {},
)

const rowSel = (k, roles) => makeSelection(props.selection.wall, [], roles.map((role) => ({ panel: k, role })))
/**
 * @param nextRows rows of the panel to select afterwards; null = keep the panel selected (panel level)
 * @param choose choosePanelOption (merge / split) or choosePanelProduct (a type is chosen: the width locks)
 */
function apply(res, nextRows, choose = choosePanelOption, align = false) {
  if (!res.ok) {
    actionError.value = res.error
    return
  }
  const out = choose(plan.value, props.selection.wall, selPanel.value.k, res.option, spec.value)
  if (!out.ok) {
    actionError.value = out.error
    return
  }
  actionError.value = ''
  // a split lines the new transom up with the other transoms of the wall
  const al = align ? alignTransoms(out.plan, props.selection.wall, [selPanel.value.k], spec.value) : { plan: out.plan, skipped: null }
  commit(al.plan)
  const text = [out.notice, al.skipped].filter(Boolean).join(' ')
  notice.value = text ? { text, plan: al.plan, wall: props.selection.wall } : null
  const k = selPanel.value.k
  emit('select', nextRows ? rowSel(k, nextRows) : makeSelection(props.selection.wall, [k]))
}
const doMerge = () => apply(mergeCheck.value, ['main'])
const doSplit = () => apply(splitCheck.value, ['main'], choosePanelOption, true)
/**
 * Same edit as on the main row (setRowType: transom kept where the new type supports it). At panel
 * level the panel stays selected. Choosing a product locks the panel's width (choosePanelProduct).
 */
function doType(type) {
  if (lvl.value === 'panel') apply(setRowType(option.value, mainRoleOf(option.value.type), type), null, choosePanelProduct)
  else apply(setRowType(option.value, singleRow.value.role, type), [mainRoleOf(type)], choosePanelProduct)
}

/** Knee row fill (glass / solid, stored kneeSolid; no width lock: the panel type is unchanged). */
const KNEE_CHOICES = [
  { id: 'glass', label: 'Glass' },
  { id: 'solid', label: 'Solid' },
]
const kneeFill = computed(() => (option.value?.kneeSolid ? 'solid' : 'glass'))
function doKneeFill(fill) {
  apply(setRowType(option.value, 'knee', fill), ['knee'], choosePanelOption)
}

// ---- several panels: rows grouped by panel, all-or-nothing edits ------------------------------
/**
 * [{ wall, pp, option, rows }] per selected panel (rows = its selected rows, bottom -> top), on every
 * selected wall in wall order. pp is the drawn panel on the drawn wall; on another wall it is
 * { k, p, rows } from that wall's layout (layout values only, nothing measured).
 */
const groups = computed(() => {
  const out = []
  for (const part of wallParts(props.selection)) {
    const mine = part.wall === props.selection.wall
    const lw = layoutWall(part.wall)
    const pw = plan.value.walls[part.wall]
    if (!lw || !pw) continue
    for (const k of selectedPanels(part)) {
      const pp = mine ? panels.value[k] : lw.panels[k] ? { k, p: lw.panels[k], rows: panelRows(lw, lw.panels[k], spec.value).rows } : null
      if (!pp) continue
      out.push({ wall: part.wall, pp, option: panelOption(pw, k, spec.value), rows: pp.rows.filter((r) => isCellSelected(part, k, r.role)) })
    }
  }
  return out
})
const pList = (ks) => ks.map((k) => `P${k + 1}`).join(', ')
/** Selected panels per wall: "Front: P1, P2 · Left: P3" (several walls) or "P1, P2". */
const panelsList = computed(() =>
  multiWall.value ? wallParts(props.selection).map((p) => `${wallName(p.wall)}: ${pList(selectedPanels(p))}`).join(' · ') : pList(selKs.value),
)
const rowsByRole = (cells) => {
  const byRole = new Map()
  for (const c of cells) byRole.set(c.role, [...(byRole.get(c.role) ?? []), c.panel])
  return [...byRole].map(([role, ks]) => `${ROW_LABELS[role] ?? role}: ${pList(ks)}`).join(' · ')
}
/** "Main: P1, P2 · Knee: P3" (several walls: "Front: Main: P1 · Left: Main: P2") */
const cellSummary = computed(() =>
  multiWall.value
    ? wallParts(props.selection).map((p) => `${wallName(p.wall)}: ${rowsByRole(p.cells)}`).join(' · ')
    : rowsByRole(props.selection.cells),
)
const cellCount = computed(() => wallParts(props.selection).reduce((a, p) => a + p.cells.length, 0))
/** "Fixed ×2 · Slider ×1" */
const typeSummary = computed(() => {
  const n = new Map()
  for (const g of groups.value) {
    const key = typeLabel(g.option.type) + (g.option.transom ? ' + transom' : '')
    n.set(key, (n.get(key) ?? 0) + 1)
  }
  return [...n].map(([t, c]) => `${t} ×${c}`).join(' · ')
})
/** Every selected row is a main lite (one per panel): the panel type can be set for all of them. */
const multiMain = computed(() => multi.value && lvl.value === 'row' && groups.value.every((g) => g.rows.length === 1 && MAIN_ROLES.includes(g.rows[0].role)))
/** Every selected row is a knee row (one per panel): their fill (glass / solid) can be set for all of them. */
const multiKnee = computed(() => multi.value && lvl.value === 'row' && groups.value.every((g) => g.rows.length === 1 && g.rows[0].role === 'knee'))
const multiKneeFill = computed(() => {
  const s = new Set(groups.value.map((g) => (g.option.kneeSolid ? 'solid' : 'glass')))
  return s.size === 1 ? [...s][0] : null
})
/** Several panels with a type picker: panel level, or their main rows. */
const multiTypes = computed(() => multiMain.value || (multi.value && lvl.value === 'panel'))
const multiAvailability = computed(() => {
  if (!multiTypes.value) return {}
  if (multiWall.value) return typeAvailabilityAcrossWalls(plan.value, wallParts(props.selection).map((p) => ({ wall: p.wall, ks: selectedPanels(p) })), spec.value)
  return typeAvailabilityMany(plan.value, props.selection.wall, selKs.value, spec.value)
})
const multiType = computed(() => {
  const ts = new Set(groups.value.map((g) => g.option.type))
  return ts.size === 1 ? [...ts][0] : null
})
/** Merge on several panels: two or more rows on every one of them, each a documented merge. */
const multiMerge = computed(() => {
  if (multiWall.value) return null // one wall only (see multiWallRowTools)
  if (!multi.value || lvl.value !== 'row' || !groups.value.some((g) => g.rows.length >= 2)) return null
  if (groups.value.some((g) => g.rows.length < 2)) return { ok: false, error: 'To merge rows on several panels, select two or more rows on each of them.' }
  const edits = []
  for (const g of groups.value) {
    const r = mergeRows(g.option, g.pp.rows, g.rows.map((x) => x.role))
    if (!r.ok) return { ok: false, error: `Panel ${g.pp.k + 1}: ${r.error}` }
    edits.push({ k: g.pp.k, option: r.option })
  }
  return { ok: true, edits }
})
/** Split (add transom) on several main rows; panels that already have a transom are left as they are. */
const multiSplit = computed(() => {
  if (multiWall.value) return null // one wall only: a split also lines the transoms up across the wall (see multiWallRowTools)
  if (!multi.value || lvl.value !== 'row' || !groups.value.every((g) => g.rows.length === 1 && g.rows[0].role === 'main')) return null
  const edits = []
  const skipped = []
  for (const g of groups.value) {
    if (g.option.transom) {
      skipped.push(g.pp.k)
      continue
    }
    const r = splitRow(g.option, 'main')
    if (!r.ok) return { ok: false, error: `Panel ${g.pp.k + 1}: ${r.error}` }
    edits.push({ k: g.pp.k, option: r.option })
  }
  return edits.length ? { ok: true, edits, skipped } : null
})
/** Several walls at row level: merge / split are per wall, so they are shown disabled with the reason. */
const multiWallRowTools = computed(() => {
  if (!multiWall.value || lvl.value !== 'row') return null
  return {
    merge: groups.value.some((g) => g.rows.length >= 2),
    split: groups.value.every((g) => g.rows.length === 1 && g.rows[0].role === 'main'),
  }
})

/**
 * @param nextCells rows to select afterwards; null = keep the panels selected (panel level)
 * @param choose choosePanelOptions (merge / split) or choosePanelProducts (types chosen: widths lock)
 */
function applyMany(res, nextCells, choose = choosePanelOptions, align = false) {
  if (multiWall.value) {
    actionError.value = ONE_WALL('panels') // safeguard: the per-wall edits below would only touch the drawn wall
    return
  }
  if (!res.ok) {
    actionError.value = res.error
    return
  }
  const out = choose(plan.value, props.selection.wall, res.edits, spec.value)
  if (!out.ok) {
    actionError.value = out.error
    return
  }
  actionError.value = ''
  const al = align && out.plan !== plan.value ? alignTransoms(out.plan, props.selection.wall, res.edits.map((e) => e.k), spec.value) : { plan: out.plan, skipped: null }
  const text = [out.notice, al.skipped].filter(Boolean).join(' ')
  notice.value = text && al.plan !== plan.value ? { text, plan: al.plan, wall: props.selection.wall } : null
  if (al.plan !== plan.value) commit(al.plan)
  emit('select', nextCells ? makeSelection(props.selection.wall, [], nextCells) : makeSelection(props.selection.wall, selKs.value))
}
/**
 * Several walls: one chooseAcrossWalls change (every wall through its own per-wall function, all or
 * nothing, counts kept), then the same parts selected again.
 * @param steps one per selected wall, in wall order (see chooseAcrossWalls)
 * @param next selection afterwards; null = keep it
 */
function applyAcross(steps, next = null) {
  const out = chooseAcrossWalls(plan.value, steps, spec.value)
  if (!out.ok) {
    actionError.value = out.error
    return
  }
  actionError.value = ''
  notice.value = out.notice && out.plan !== plan.value ? { text: out.notice, plan: out.plan, wall: props.selection.wall } : null
  if (out.plan !== plan.value) commit(out.plan)
  if (next) emit('select', next)
}
/** groups of one wall, in wall order: [[wall, groups]] */
const groupsByWall = () => {
  const m = new Map()
  for (const g of groups.value) m.set(g.wall, [...(m.get(g.wall) ?? []), g])
  return [...m]
}
/** Each panel gets the same edit as on its main row (setRowType); their widths lock (choosePanelProducts). */
function doTypeMany(type) {
  if (multiWall.value) {
    const steps = groupsByWall().map(([wall, gs]) => ({
      wall,
      kind: 'products',
      edits: gs.map((g) => ({ k: g.pp.k, option: setRowType(g.option, mainRoleOf(g.option.type), type).option })),
    }))
    let next = null
    if (lvl.value === 'row') {
      const cellsOf = (w) => groups.value.filter((g) => g.wall === w).map((g) => ({ panel: g.pp.k, role: mainRoleOf(type) }))
      next = makeSelection(props.selection.wall, [], cellsOf(props.selection.wall), others.value.map((o) => ({ wall: o.wall, cells: cellsOf(o.wall) })))
    }
    applyAcross(steps, next)
    return
  }
  const edits = groups.value.map((g) => ({ k: g.pp.k, option: setRowType(g.option, mainRoleOf(g.option.type), type).option }))
  const next = lvl.value === 'panel' ? null : groups.value.map((g) => ({ panel: g.pp.k, role: mainRoleOf(type) }))
  applyMany({ ok: true, edits }, next, choosePanelProducts)
}
function doKneeFillMany(fill) {
  const rs = groups.value.map((g) => ({ g, r: setRowType(g.option, 'knee', fill) }))
  const bad = rs.find((x) => !x.r.ok)
  if (bad) {
    actionError.value = `Panel ${bad.g.pp.k + 1}: ${bad.r.error}`
    return
  }
  if (multiWall.value) {
    const steps = groupsByWall().map(([wall, gs]) => ({ wall, kind: 'options', edits: rs.filter((x) => gs.includes(x.g)).map((x) => ({ k: x.g.pp.k, option: x.r.option })) }))
    applyAcross(steps)
    return
  }
  applyMany({ ok: true, edits: rs.map((x) => ({ k: x.g.pp.k, option: x.r.option })) }, groups.value.map((g) => ({ panel: g.pp.k, role: 'knee' })), choosePanelOptions)
}
const doMergeMany = () => applyMany(multiMerge.value, groups.value.map((g) => ({ panel: g.pp.k, role: 'main' })))
const doSplitMany = () => applyMany(multiSplit.value, groups.value.map((g) => ({ panel: g.pp.k, role: 'main' })), choosePanelOptions, true)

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

// ---- panel sizes (width lock, rail heights) ---------------------------------------------------
// Stored as per-panel overrides (plan.walls[i].sizes) through choosePanelSize(s), which refuse a
// change that would break the wall. Not supplier standards: the layout flags every override.
function setSize(patch) {
  if (multiWall.value) {
    // every selected wall, all or nothing (choosePanelSizes per wall)
    return applyAcross(wallParts(props.selection).map((p) => ({ wall: p.wall, kind: 'sizes', ks: selectedPanels(p), patch })))
  }
  const out = choosePanelSizes(plan.value, props.selection.wall, selKs.value, patch, spec.value)
  if (!out.ok) {
    actionError.value = out.error
    return
  }
  actionError.value = ''
  notice.value = null
  if (out.plan !== plan.value) commit(out.plan)
}
const sp = computed(() => selPanel.value?.p ?? null)
/** Layout panels of the selection (one or several, on every selected wall). */
const sps = computed(() => groups.value.map((g) => g.pp.p))
/** Lock at the current width: for an unlocked panel that is the shared size X itself. */
const lockNow = () => setSize({ width: wall.value.panelSize ?? sp.value.width })
/** The value every selected panel shares, or null when they differ (shown as an empty field). */
function common(field) {
  const vs = sps.value.map((p) => p[field])
  return vs.length && vs.every((v) => v != null && Math.abs(v - vs[0]) < 1e-9) ? vs[0] : null
}
const anyDoor = computed(() => sps.value.some((p) => p.door))
const anyLocked = computed(() => sps.value.some((p) => p.locked))
const railCustom = (name) => sps.value.some((p) => !!p.rails.find((r) => r.name === name)?.custom)
const RAILS_OF_ROLE = { knee: ['knee'], main: ['knee', 'transom'], transom: ['transom'] }
/**
 * Rails editable here: all rails at panel level; at row level the ones bounding the selected row
 * (one row per panel; several rows of one panel is merge mode, no sizes). Only rails every
 * selected panel has.
 */
const editRails = computed(() => {
  const ps = sps.value
  if (!ps.length) return []
  let names = ['knee', 'transom']
  if (lvl.value === 'row') {
    if (groups.value.some((g) => g.rows.length !== 1)) return []
    for (const g of groups.value) names = names.filter((n) => (RAILS_OF_ROLE[g.rows[0].role] ?? []).includes(n))
  }
  const has = { knee: (p) => p.kneeTop != null, transom: (p) => p.transomClear != null }
  return names.filter((n) => ps.every(has[n]))
})

// slider open / close (visual, animated by the 3D view)
const slideKey = computed(() => (selPanel.value ? `${props.selection.wall}:${selPanel.value.k}` : ''))
const isSlider = computed(() => selPanel.value?.p.type === 'slider')
const canSlide = computed(() => isSlider.value && props.slidable.includes(slideKey.value))
const isOpen = computed(() => !!props.slideGoals[slideKey.value])

// ---- width lock badge (hover) -----------------------------------------------------------------
/** Badge width: the lock icon plus the width text (estimated from its length, 10px tabular digits). */
const badgeW = (pp) => exact(pp.p.width).length * 6.3 + 22
function lockTitle(pp) {
  if (pp.p.door) return `Door: fixed ${exact(spec.value.doorWidth)} (supplier size)`
  if (pp.p.locked) return `Width locked at ${exact(pp.p.width)}: other panels take up wall changes · click to unlock`
  return `Width shared with the other unlocked panels · click to lock at ${exact(pp.p.width)}`
}
/** Lock panel k at its current width, or unlock it (choosePanelSize: refused if it would break the wall). */
function toggleWidthLock(pp) {
  if (pp.p.door) return
  const out = choosePanelSize(plan.value, props.selection.wall, pp.k, { width: pp.p.locked ? null : pp.p.width }, spec.value)
  if (!out.ok) {
    actionError.value = out.error
    return
  }
  actionError.value = ''
  notice.value = null
  commit(out.plan)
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

const collapsed = ref(false)
const showTips = ref(false) // the how-to tips live behind the ? button

// The side panel holds actions for a selected panel or cell (and copy mode / several walls). With
// just the wall selected it only repeated the panel count and size shown in the sidebar, so the
// drawing gets the whole dock instead. It still opens at wall level for a message from an edit made
// on the drawing (width lock badge, resize grips): errors must never be hidden.
const showSide = computed(() => copying.value || multiWall.value || lvl.value !== 'wall' || !!actionError.value || !!noticeText.value)

// Desktop: the dock is the drawing only; its side panel (the controls for what is selected) is
// rendered into the sidebar's selection area (#cfg-inspector in ConfigSidebar.vue) through a
// Teleport. Same component, same state and handlers: only where it is drawn changes. Phones keep
// it inside the dock, under the drawing (the sidebar is a closed drawer there).
const isPhone = useIsPhone()
// The canvas shell has no sidebar, so there too it stays in the dock.
const { canvasUi } = useCanvasUi()
const docked = computed(() => !isPhone.value && !canvasUi.value)
// What goes to the sidebar: the controls for a selection (and the paste panel). A message from an
// edit made on the drawing itself with only the wall selected (lock badge, resize grip, several
// walls) stays in the dock, next to where it happened, instead of appearing in the sidebar.
const sideShown = computed(() => showSide.value && (!docked.value || copying.value || lvl.value !== 'wall'))
const dockMsg = computed(() => docked.value && !copying.value && lvl.value === 'wall' && (multiWall.value || !!actionError.value || !!noticeText.value))

// ---- dropdown choices (panel type / knee fill) -------------------------------------------------
// A <select> keeps showing what was picked even when the edit is refused; after the edit it is set
// back to the stored value (`current`), so it always shows the plan.
function pick(e, fn, current) {
  fn(e.target.value)
  nextTick(() => {
    e.target.value = current() ?? ''
  })
}
/** "Not available here: Door (reason) · Slider (reason)" or '' (the dropdown greys these out). */
const unavailableText = (avail) => {
  const off = spec.value.panelTypes.filter((t) => avail[t.id] && !avail[t.id].ok)
  return off.length ? `Not available here: ${off.map((t) => (avail[t.id].reason ? `${t.label} (${avail[t.id].reason})` : t.label)).join(' · ')}` : ''
}

// ---- quick type dropdown in the 3D view, at the one selected cell (quickTarget: an element the
// viewer places there). Same choices, checks and edits as the side panel; nothing new is stored. ----
const quick = computed(() => {
  if (!props.quickTarget || copying.value || multiWall.value || lvl.value !== 'row' || !singleRow.value || !option.value) return null
  if (MAIN_ROLES.includes(singleRow.value.role)) return { kind: 'type' }
  if (singleRow.value.role === 'knee') return { kind: 'knee' }
  return null
})

// ---- copy formatting mode (sunroom/copyFormat.js + useCopyFormat.js; UI only) -----------------
// Normal mode: "Copy formatting" in the side panel when the selection is copyable (one panel, or
// one cell of one panel: the whole panel's configuration is copied), the same condition as the 3D
// view's copy button. Copy mode (shared with the 3D view): tabs, grips, lock badges and the edit
// actions are hidden, clicks on the drawing do nothing, and every panel of this wall the copied
// configuration can be pasted onto (pasteTargets) gets an apply mark at the centre of its main
// cell, with a tooltip saying what will change; a click pastes it (one undo step). Panels it
// cannot go on get no mark.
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
const copySrcRow = computed(() => (copying.value && onThisWall(copyState.source) ? cellRow(copyState.source.panel, copyState.source.role) : null))
const copyLastRow = computed(() => (onThisWall(copyState.last) ? cellRow(copyState.last.panel, copyState.last.role) : null))
const copyOkHere = computed(() => copyMarks.value.length)
const copyOkElsewhere = computed(() => copy.targets.value.filter((t) => !onThisWall(t)).length)
const CHECK_D = 'M-4.5,0.5 L-1.5,3.5 L4.5,-3'
</script>

<template>
  <section class="elev dv-panel" :class="{ collapsed, copying, narrow: docked || !showSide }" @pointerdown.stop>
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
      <button class="icon fold" :title="collapsed ? 'Show elevation' : 'Hide elevation'" :aria-expanded="!collapsed" @click="collapsed = !collapsed">
        <span class="material-icons" aria-hidden="true">keyboard_arrow_down</span>
      </button>
      <button class="icon close" title="Close elevation (deselect the wall)" aria-label="Close elevation" @click="emit('select', makeSelection(-1))">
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
            <g v-if="copyLastRow" :key="'done' + copyState.last.id" class="copy-last">
              <circle :cx="copyLastRow.cx" :cy="copyLastRow.cy" r="11" />
              <path :transform="`translate(${copyLastRow.cx}, ${copyLastRow.cy})`" :d="CHECK_D" />
            </g>
          </template>
        </svg>
        <p v-if="wall && !wall.panels.length" class="empty">{{ wall.error || 'This wall has no panel layout yet.' }}</p>
        <p v-else-if="!wall" class="empty">The house wall has no panels.</p>
      </div>

      <Teleport to="#cfg-inspector" defer :disabled="!docked">
      <!-- ---- copy formatting mode: the side panel is the paste panel ---- -->
      <aside v-if="copying && copyState.source" class="side" :class="{ docked }">
        <p class="lead copy-lead"><span class="material-icons" aria-hidden="true">content_copy</span>Copying {{ copyState.source.label }}</p>
        <p v-if="copyOkHere || copyOkElsewhere" class="hint">
          Click <span class="material-icons copy-inline" aria-hidden="true">check_circle</span> on a panel to paste.
        </p>
        <p v-else class="hint">No other panel can take it.</p>
        <p v-if="copyState.applied.length" class="sub">{{ copyState.applied.length }} applied</p>
        <p v-if="copyState.message" :class="copyState.message.kind === 'error' ? 'error' : 'notice'">{{ copyState.message.text }}</p>
        <button class="act dv-act" @click="copy.stop()">Done applying</button>
      </aside>
      <aside v-else-if="sideShown" class="side" :class="{ docked }">
        <!-- in the sidebar: say where this comes from, and a way to let go of the selection -->
        <div v-if="docked" class="dock-head">
          <span class="material-icons" aria-hidden="true">ads_click</span>
          <span class="dock-title">Selected in the wall drawing</span>
          <button class="dock-x" type="button" title="Clear the selection (the wall stays selected)" aria-label="Clear the selection" @click="onBackground">
            <span class="material-icons" aria-hidden="true">close</span>
          </button>
        </div>
        <!-- several walls (Ctrl + click in the 3D view): the drawn wall is the primary one -->
        <div v-if="multiWall" class="others">
          <span class="material-icons" aria-hidden="true">library_add</span>
          <span class="others-text">{{ othersSummary }}</span>
          <button class="mini dv-act sm" :title="`Keep only the ${wall ? wall.name + ' wall' : 'drawn wall'} selected`" @click="dropOthers">Only this wall</button>
        </div>

        <!-- one panel -->
        <template v-if="lvl === 'panel' && selPanel">
          <p class="lead">Panel {{ selPanel.k + 1 }} · {{ typeLabel(selPanel.p.type) }}<span v-if="selPanel.p.transom"> + transom</span></p>
          <label class="pick">
            <span class="pick-label">Type</span>
            <select class="dv-input" :value="option.type" @change="pick($event, doType, () => option?.type)">
              <option v-for="t in spec.panelTypes" :key="t.id" :value="t.id" :disabled="availability[t.id] && !availability[t.id].ok">{{ t.label }}</option>
            </select>
          </label>
          <p v-if="unavailableText(availability)" class="why">{{ unavailableText(availability) }}</p>
        </template>

        <!-- several panels (on one wall or on several walls) -->
        <template v-else-if="lvl === 'panel' && multi">
          <p class="lead">{{ groups.length }} panels · {{ panelsList }}</p>
          <label class="pick">
            <span class="pick-label">Type</span>
            <select class="dv-input" :value="multiType ?? ''" @change="pick($event, doTypeMany, () => multiType)">
              <option v-if="!multiType" value="" disabled>Mixed</option>
              <option v-for="t in spec.panelTypes" :key="t.id" :value="t.id" :disabled="multiAvailability[t.id] && !multiAvailability[t.id].ok">{{ t.label }}</option>
            </select>
          </label>
          <p v-if="!multiType" class="sub">Mixed: {{ typeSummary }}</p>
          <p v-if="unavailableText(multiAvailability)" class="why">{{ unavailableText(multiAvailability) }}</p>
        </template>

        <template v-else-if="lvl === 'row' && selPanel">
          <template v-if="singleRow">
            <p class="lead">{{ singleRow.label }} row · Panel {{ selPanel.k + 1 }}</p>
            <template v-if="MAIN_ROLES.includes(singleRow.role)">
              <label class="pick">
                <span class="pick-label">Type</span>
                <select class="dv-input" :value="option.type" @change="pick($event, doType, () => option?.type)">
                  <option v-for="t in spec.panelTypes" :key="t.id" :value="t.id" :disabled="availability[t.id] && !availability[t.id].ok">{{ t.label }}</option>
                </select>
              </label>
              <p v-if="unavailableText(availability)" class="why">{{ unavailableText(availability) }}</p>
            </template>
            <template v-else-if="singleRow.role === 'knee'">
              <label class="pick">
                <span class="pick-label">Knee row fill</span>
                <select class="dv-input" :value="kneeFill" @change="pick($event, doKneeFill, () => kneeFill)">
                  <option v-for="f in KNEE_CHOICES" :key="f.id" :value="f.id">{{ f.label }}</option>
                </select>
              </label>
            </template>
            <button v-if="splitCheck?.ok" class="act dv-act" title="Add a 3V transom rail 10&quot; below the top" @click="doSplit">Split: add transom</button>
          </template>
          <template v-else>
            <p class="lead">{{ selRows.length }} rows · Panel {{ selPanel.k + 1 }}</p>
            <p class="sub">{{ selRows.map((r) => r.label).join(' + ') }}</p>
            <button class="act dv-act" :disabled="!mergeCheck?.ok" @click="doMerge">Merge rows</button>
            <p v-if="mergeCheck && !mergeCheck.ok" class="why">{{ mergeCheck.error }}</p>
          </template>
        </template>

        <!-- rows on several panels -->
        <template v-else-if="lvl === 'row' && multi">
          <p class="lead">{{ cellCount }} rows · {{ groups.length }} panels</p>
          <p class="sub">{{ cellSummary }}</p>
          <template v-if="multiMain">
            <label class="pick">
              <span class="pick-label">Type</span>
              <select class="dv-input" :value="multiType ?? ''" @change="pick($event, doTypeMany, () => multiType)">
                <option v-if="!multiType" value="" disabled>Mixed</option>
                <option v-for="t in spec.panelTypes" :key="t.id" :value="t.id" :disabled="multiAvailability[t.id] && !multiAvailability[t.id].ok">{{ t.label }}</option>
              </select>
            </label>
            <p v-if="!multiType" class="sub">Mixed types: {{ typeSummary }}</p>
            <p v-if="unavailableText(multiAvailability)" class="why">{{ unavailableText(multiAvailability) }}</p>
          </template>
          <template v-else-if="multiKnee">
            <label class="pick">
              <span class="pick-label">Knee row fill</span>
              <select class="dv-input" :value="multiKneeFill ?? ''" @change="pick($event, doKneeFillMany, () => multiKneeFill)">
                <option v-if="!multiKneeFill" value="" disabled>Mixed</option>
                <option v-for="f in KNEE_CHOICES" :key="f.id" :value="f.id">{{ f.label }}</option>
              </select>
            </label>
            <p v-if="!multiKneeFill" class="sub">Mixed: glass and solid.</p>
          </template>
          <p v-else-if="groups.every((g) => g.rows.length === 1)" class="sub">Select main rows only, or knee rows only, to change them.</p>
          <p v-if="multiSplit && !multiSplit.ok" class="why">{{ multiSplit.error }}</p>
          <template v-else-if="multiSplit">
            <button class="act dv-act" title="Add a 3V transom rail 10&quot; below the top" @click="doSplitMany">
              Split: add transom to {{ multiSplit.edits.length }} panel{{ multiSplit.edits.length > 1 ? 's' : '' }}
            </button>
            <p v-if="multiSplit.skipped.length" class="sub">{{ pList(multiSplit.skipped) }} already {{ multiSplit.skipped.length > 1 ? 'have' : 'has' }} a transom.</p>
          </template>
          <template v-if="multiMerge">
            <button class="act dv-act" :disabled="!multiMerge.ok" @click="doMergeMany">Merge rows on {{ selPanels.length }} panels</button>
            <p v-if="!multiMerge.ok" class="why">{{ multiMerge.error }}</p>
          </template>
          <!-- several walls: merge / split (and the transom alignment of a split) are per wall -->
          <template v-if="multiWallRowTools">
            <button v-if="multiWallRowTools.split" class="act dv-act" disabled :title="ONE_WALL('main rows')">Split: add transom</button>
            <button v-if="multiWallRowTools.merge" class="act dv-act" disabled :title="ONE_WALL('rows')">Merge rows</button>
            <p v-if="multiWallRowTools.split || multiWallRowTools.merge" class="why">Select rows on one wall to merge or split them.</p>
          </template>
        </template>

        <!-- copy formatting: copy this panel's configuration to paste it on other panels (same condition as the 3D copy button) -->
        <button
          v-if="copySrc"
          class="act dv-act sm ghost copy-act"
          :title="`Copy this panel's formatting (${copySrc.label}) and paste it on other panels${copySrc.widthNote ? `. ${copySrc.widthNote}` : ''}`"
          @click="copy.start(copySrc)"
        >
          <span class="material-icons" aria-hidden="true">content_copy</span>Copy formatting
        </button>

        <!-- sizes of the selected panel(s) / row(s) (per-panel overrides, flagged as non-standard) -->
        <div v-if="sp && (lvl === 'panel' || singleRow)" class="sizes">
          <template v-if="lvl === 'panel'">
            <LengthField
              label="Width"
              :value="sp.width"
              :unit="unit"
              :disabled="sp.door"
              :hint="sp.door ? 'A door has a fixed width' : ''"
              @change="(v) => setSize({ width: v })"
            />
            <div v-if="!sp.door" class="size-tools">
              <button v-if="sp.locked" class="mini dv-act sm" @click="setSize({ width: null })">Unlock</button>
              <button v-else class="mini dv-act sm" @click="lockNow">Lock at this width</button>
              <span v-if="sp.locked" class="tag">Non-standard</span>
            </div>
          </template>
          <template v-for="name in editRails" :key="name">
            <LengthField
              v-if="name === 'knee'"
              label="Knee rail height"
              :value="sp.kneeTop"
              :unit="unit"
              @change="(v) => setSize({ kneeTop: v })"
            />
            <LengthField
              v-else
              label="Transom below top"
              :value="sp.transomClear"
              :unit="unit"
              @change="(v) => setSize({ transomClear: v })"
            />
            <div v-if="railCustom(name)" class="size-tools">
              <button class="mini dv-act sm" @click="setSize(name === 'knee' ? { kneeTop: null } : { transomClear: null })">Reset to standard</button>
              <span class="tag">Non-standard</span>
            </div>
          </template>
        </div>
        <div v-else-if="multi && (lvl === 'panel' || editRails.length)" class="sizes">
          <template v-if="lvl === 'panel'">
            <LengthField
              label="Width"
              :value="common('width')"
              :unit="unit"
              :disabled="anyDoor"
              :hint="anyDoor ? 'A door has a fixed width: select windows only' : common('width') == null ? 'Mixed' : ''"
              @change="(v) => setSize({ width: v })"
            />
            <div v-if="!anyDoor && anyLocked" class="size-tools">
              <button class="mini dv-act sm" @click="setSize({ width: null })">Unlock all</button>
              <span class="tag">Non-standard</span>
            </div>
          </template>
          <template v-for="name in editRails" :key="name">
            <LengthField
              v-if="name === 'knee'"
              label="Knee rail height"
              :value="common('kneeTop')"
              :unit="unit"
              :hint="common('kneeTop') == null ? 'Mixed' : ''"
              @change="(v) => setSize({ kneeTop: v })"
            />
            <LengthField
              v-else
              label="Transom below top"
              :value="common('transomClear')"
              :unit="unit"
              :hint="common('transomClear') == null ? 'Mixed' : ''"
              @change="(v) => setSize({ transomClear: v })"
            />
            <div v-if="railCustom(name)" class="size-tools">
              <button class="mini dv-act sm" @click="setSize(name === 'knee' ? { kneeTop: null } : { transomClear: null })">Reset all to standard</button>
              <span class="tag">Non-standard</span>
            </div>
          </template>
        </div>

        <template v-if="isSlider && lvl !== 'wall'">
          <button v-if="canSlide" class="act dv-act" :class="{ on: isOpen }" @click="emit('slide', slideKey, !isOpen)">
            {{ isOpen ? 'Close window' : 'Open window' }}
          </button>
          <p v-else class="sub">Add a transom to open this window in the preview.</p>
        </template>
        <template v-for="g in groups" :key="'err' + g.wall + ':' + g.pp.k">
          <p v-for="(e, i) in g.pp.p.errors" :key="'e' + i" class="error">{{ multiWall ? `${wallName(g.wall)} P${g.pp.k + 1}: ` : multi ? `P${g.pp.k + 1}: ` : '' }}{{ e }}</p>
        </template>
        <p v-if="actionError" class="error">{{ actionError }}</p>
        <p v-if="noticeText" class="notice">{{ noticeText }}</p>
      </aside>
      </Teleport>
    </div>

    <!-- desktop, only the wall selected: a message from an edit made on the drawing (lock badge,
         resize grip) or several walls; it stays here, under the drawing it is about -->
    <div v-if="dockMsg && !collapsed" class="dock-msg">
      <p v-if="multiWall" class="others">
        <span class="material-icons" aria-hidden="true">library_add</span>
        <span class="others-text">{{ othersSummary }}</span>
        <button class="mini dv-act sm" :title="`Keep only the ${wall ? wall.name + ' wall' : 'drawn wall'} selected`" @click="dropOthers">Only this wall</button>
      </p>
      <p v-if="actionError" class="error">{{ actionError }}</p>
      <p v-if="noticeText" class="notice">{{ noticeText }}</p>
    </div>

    <!-- 3D view: a small dropdown on the one selected cell, to change its type in place -->
    <Teleport v-if="quickTarget" :to="quickTarget">
      <label v-if="quick" class="quick" @pointerdown.stop @dblclick.stop>
        <span class="quick-label">{{ singleRow.label }} · P{{ selPanel.k + 1 }}</span>
        <select
          v-if="quick.kind === 'type'"
          class="quick-sel"
          :value="option.type"
          :aria-label="`Type of panel ${selPanel.k + 1}`"
          @change="pick($event, doType, () => option?.type)"
        >
          <option v-for="t in spec.panelTypes" :key="t.id" :value="t.id" :disabled="availability[t.id] && !availability[t.id].ok">{{ t.label }}</option>
        </select>
        <select v-else class="quick-sel" :value="kneeFill" :aria-label="`Knee row fill of panel ${selPanel.k + 1}`" @change="pick($event, doKneeFill, () => kneeFill)">
          <option v-for="f in KNEE_CHOICES" :key="f.id" :value="f.id">{{ f.label }}</option>
        </select>
      </label>
    </Teleport>
  </section>
</template>

<style scoped>
.elev {
  display: flex;
  flex-direction: column;
  height: 340px; /* with the side panel: type row, copy, width field and its lock all fit unscrolled */
  font: var(--fs-body) / 1.45 var(--font);
  color: var(--text-2);
  overflow: hidden;
}
.elev.narrow {
  height: 260px; /* the drawing alone: a wall is wide and low */
}
.elev.collapsed {
  height: auto;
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
.collapsed .bar {
  border-bottom: none;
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
/* only the fold chevron turns over when the dock is folded (it used to turn the help and close icons too) */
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
/* desktop: the side panel sits in the sidebar's Cells section (#cfg-inspector, CellsSection.vue),
   in line with the section's own content; the sidebar column scrolls, not the panel */
.side.docked {
  flex: none;
  border-left: none;
  background: none;
  padding: 12px 0 8px;
  overflow: visible;
}
/* in the sidebar: what this block is, and the clear-selection button */
.dock-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 10px;
  padding: 0 0 8px;
  border-bottom: 1px solid var(--border-soft);
  color: var(--brand-ink);
  font-size: var(--fs-label);
  font-weight: 600;
}
.dock-head > .material-icons {
  font-size: 16px;
}
.dock-title {
  flex: 1;
}
.dock-x {
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  padding: 0;
  border: none;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.dock-x .material-icons {
  font-size: 18px;
}
.dock-x:hover {
  background: var(--border-soft);
  color: var(--text);
}
.dock-x:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: 1px;
}
/* panel type / knee fill: always a dropdown */
.pick {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 6px 0 4px;
}
.pick-label {
  font-size: var(--fs-label);
  color: var(--text-muted);
}
.pick .dv-input {
  width: 100%;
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
/* 3D view: the quick dropdown on the selected cell (teleported into the viewer's label layer;
   below the cell centre, so it never covers the copy-formatting button placed there) */
.quick {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 3px;
  margin-top: 46px;
  padding: 5px 6px 6px;
  border-radius: 8px;
  background: var(--canvas-btn);
  box-shadow: var(--q-shadow);
  color: #fff;
  pointer-events: auto;
  animation: quick-in 0.16s ease-out;
}
@keyframes quick-in {
  from {
    opacity: 0;
    transform: translateY(-4px);
  }
}
.quick-label {
  padding: 0 2px;
  font: 600 11px var(--font);
  opacity: 0.8;
  white-space: nowrap;
}
.quick-sel {
  min-width: 120px;
  height: 30px;
  padding: 0 6px;
  border: 1px solid rgba(255, 255, 255, 0.25);
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
  font: 500 13px var(--font);
  cursor: pointer;
}
.quick-sel option {
  color: #1f2937; /* the open list is drawn by the system on white */
}
.quick-sel:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 1px;
}
/* copy formatting: a quiet secondary action under the type dropdown, not a boxed button */
.side .copy-act {
  margin: 2px 0 0 -8px;
}
.side .copy-act .material-icons {
  font-size: 16px;
}
.side .sizes {
  margin-top: 10px;
  padding-top: 8px;
}
.side .size-tools {
  margin: 0 0 4px;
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
.lead {
  margin: 0 0 6px;
  font-size: var(--fs-lead);
  font-weight: 600;
  color: var(--text);
}
.sub,
.hint,
.foot,
.why,
.error {
  margin: 6px 0;
  font-size: var(--fs-label);
  line-height: 1.5;
}
.sub,
.hint,
.foot {
  color: var(--text-muted);
}
.foot {
  margin-top: 12px;
  padding-top: 8px;
  border-top: 1px dashed var(--border);
  color: var(--text-faint);
}
.why {
  color: var(--why-ink);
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
.sizes {
  margin: 8px 0 4px;
  padding-top: 4px;
  border-top: 1px solid var(--border-soft);
}
.size-tools {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: -2px 0 6px;
}
.mini {
  height: 24px;
}
.tag {
  padding: 2px 6px;
  border-radius: 6px;
  background: var(--amber-bg);
  color: var(--amber-ink);
  font-family: var(--font-mono);
  font-size: 10px;
}
.notice {
  margin: 4px 0;
  font-size: 11px;
  color: var(--ok-ink-2);
}
.error {
  color: var(--danger-ink-2);
}
.act {
  margin: 6px 0 2px;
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
.copy-mark:hover circle {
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
.copy-lead,
.copy-act {
  display: flex;
  align-items: center;
  gap: 6px;
}
.copy-lead .material-icons,
.copy-act .material-icons {
  font-size: 16px;
}
.copy-inline {
  font-size: 14px;
  vertical-align: -3px;
  color: #2e7d32;
}

/* phone: stack the drawing above the side controls */
@media (max-width: 768px), (pointer: coarse) and (max-height: 500px) {
  .elev {
    height: min(340px, calc(100dvh - 210px));
  }
  .elev.narrow {
    height: min(240px, calc(100dvh - 210px));
  }
  .elev.collapsed {
    height: auto;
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
