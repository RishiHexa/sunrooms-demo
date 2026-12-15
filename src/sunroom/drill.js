/**
 * Drill-down selection of the wall elevation and the 3D view: wall -> panel(s) -> row(s).
 * Pure state transitions; UI only (nothing here is stored on the plan).
 *
 * Shape: { wall, panels, cells, others }
 *   wall    wall index of the PRIMARY (focused, last touched) wall, -1 = nothing selected
 *   panels  selected panels of that wall, ascending (panel level)
 *   cells   selected rows as { panel, role }, ascending by panel (row level); rows may come
 *           from several panels. At most one of panels / cells is non-empty.
 *   others  sub-selections on OTHER walls, [{ wall, panels, cells }] with the same per-wall
 *           normalisation, sorted by wall, never containing the primary wall; [] when the
 *           selection is on one wall. Every part is at the same level as the primary (all
 *           wall-level, all panel-level or all row-level).
 * wall / panels / cells keep their single-wall meaning: the elevation, the Dimensions panel's wall
 * editor and the resize grips work on the primary wall. level / selectedPanels / rolesOf /
 * isCellSelected describe the primary wall; wallParts / partOf / isMultiWall cover every wall.
 *
 *   click        selects a wall. On the selected wall it keeps the current level (so the two
 *                clicks of a double-click do not reset it), returns to the wall level when it
 *                lands on a panel outside the selection, narrows a multi-selection to the
 *                clicked panel / row, and at the row level selects the clicked row. A plain click
 *                always drops the other walls.
 *   Ctrl + click (additive) toggles at the current level: panels at the panel level, rows (of
 *                any panel of the wall) at the row level, on the selected wall or on ANOTHER wall
 *                (which joins the selection and becomes the primary). At the wall level a Ctrl +
 *                click on another wall adds that wall; with several walls selected it adds /
 *                removes walls; on the one selected wall it starts a panel selection (on a panel's
 *                frame) or a row selection (on a row). Toggling off the last panel / row of a wall
 *                removes that wall; of the primary, the first other wall (wall order) becomes the
 *                primary. On one wall, the last row toggled off leaves its panel selected and the
 *                last panel toggled off leaves the wall selected, as before.
 *   double-click drills one level on the clicked wall: wall -> panel under the pointer -> row
 *                under the pointer (other walls dropped).
 *   tabs         selectColumn: the tab above a panel selects that panel;
 *                selectRow: the tab beside a row band selects that row on every panel that has it.
 *                With Ctrl they add to / remove from the selection, also on another wall (pass
 *                the tab's wall).
 *   up           (Esc) row -> panel(s) -> wall -> nothing, every wall together.
 *
 * A hit is { wall, panel, role }: wall index (-1 = empty space), panel index (-1 = not on a
 * panel, e.g. a corner post or the house wall), row role or null (on a rail / frame).
 */
import { panelRows } from './rows.js'

export const NO_SELECTION = Object.freeze({ wall: -1, panels: Object.freeze([]), cells: Object.freeze([]), others: Object.freeze([]) })

const LEVELS = ['wall', 'panel', 'row']

/** One wall's part, normalised: unique panels ascending; unique cells ascending by panel (click order kept within a panel). */
function part(wall, panels = [], cells = []) {
  const seen = new Set()
  const cs = []
  for (const c of cells) {
    const key = `${c.panel}:${c.role}`
    if (seen.has(key)) continue
    seen.add(key)
    cs.push({ panel: c.panel, role: c.role })
  }
  cs.sort((a, b) => a.panel - b.panel)
  const ps = cs.length ? [] : [...new Set(panels)].sort((a, b) => a - b)
  return { wall, panels: ps, cells: cs }
}
const partLevel = (p) => (p.cells.length ? 'row' : p.panels.length ? 'panel' : 'wall')
/** The part brought up to level lv (never down): rows -> their panels, anything -> the wall. */
function raise(p, lv) {
  if (lv === 'wall') return p.panels.length || p.cells.length ? part(p.wall) : p
  if (lv === 'panel' && p.cells.length) return part(p.wall, selectedPanels(p))
  return p
}

/**
 * Normalised selection (see the shape above). Backward compatible: without `others` it is the
 * single-wall selection with others = []. Other parts on the primary wall or on no wall are
 * dropped; a wall given twice keeps the later part; parts finer than the primary are brought up
 * to its level, coarser ones (a whole wall next to a panel selection) are dropped.
 */
export function makeSelection(wall, panels = [], cells = [], others = []) {
  const primary = part(wall, panels, cells)
  if (wall < 0 || !others?.length) return { ...primary, others: [] }
  const lv = LEVELS.indexOf(partLevel(primary))
  const byWall = new Map()
  for (const o of others) {
    if (!o || o.wall == null || o.wall < 0 || o.wall === wall) continue
    const q = part(o.wall, o.panels ?? [], o.cells ?? [])
    if (LEVELS.indexOf(partLevel(q)) < lv) continue
    byWall.set(q.wall, raise(q, LEVELS[lv]))
  }
  return { ...primary, others: [...byWall.values()].sort((a, b) => a.wall - b.wall) }
}
const at = makeSelection

export function level(sel) {
  if (sel.wall < 0) return 'none'
  if (sel.cells.length) return 'row'
  return sel.panels.length ? 'panel' : 'wall'
}

/** Panels the selection touches: the selected panels, or the panels of the selected rows. Ascending. */
export function selectedPanels(sel) {
  return sel.cells.length ? [...new Set(sel.cells.map((c) => c.panel))] : sel.panels
}

/** Selected row roles of panel k. */
export const rolesOf = (sel, k) => sel.cells.filter((c) => c.panel === k).map((c) => c.role)

export const isCellSelected = (sel, k, role) => sel.cells.some((c) => c.panel === k && c.role === role)

// ---- several walls ------------------------------------------------------------------------------
const othersOf = (sel) => sel.others ?? []

/** True when parts of more than one wall are selected. */
export const isMultiWall = (sel) => sel.wall >= 0 && othersOf(sel).length > 0

/** The primary wall's part { wall, panels, cells }. */
export const primaryPart = (sel) => ({ wall: sel.wall, panels: sel.panels, cells: sel.cells })

/** Every wall's part { wall, panels, cells }, the primary included, in wall order; [] when nothing is selected. */
export function wallParts(sel) {
  if (sel.wall < 0) return []
  return [primaryPart(sel), ...othersOf(sel)].sort((a, b) => a.wall - b.wall)
}

/** The part of wall w ({ wall, panels, cells }), or null when that wall is not selected. */
export function partOf(sel, w) {
  if (w == null || w < 0) return null
  if (w === sel.wall) return primaryPart(sel)
  return othersOf(sel).find((o) => o.wall === w) ?? null
}

/** The primary wall alone (other walls dropped); the same object when there are none. */
const only = (sel) => (othersOf(sel).length ? at(sel.wall, sel.panels, sel.cells) : sel)
/** p becomes the primary; the previous primary (if another wall) joins the others. */
function focus(sel, p) {
  const rest = wallParts(sel).filter((q) => q.wall !== p.wall)
  return at(p.wall, p.panels, p.cells, rest)
}
/** The selection without wall w's part (the primary's removal promotes the first other part); null when nothing is left. */
function without(sel, w) {
  const rest = wallParts(sel).filter((q) => q.wall !== w)
  if (!rest.length) return null
  const primary = w === sel.wall ? rest[0] : primaryPart(sel)
  return at(primary.wall, primary.panels, primary.cells, rest.filter((q) => q.wall !== primary.wall))
}

const toggle = (list, v) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
const sameCell = (a, b) => a.panel === b.panel && a.role === b.role

/** Ctrl + click that involves several walls (on another wall, or anywhere while several are selected). */
function additiveAcross(sel, hit) {
  const lv = level(sel)
  const mine = partOf(sel, hit.wall)
  if (lv === 'wall') return mine ? (without(sel, hit.wall) ?? NO_SELECTION) : focus(sel, part(hit.wall))
  if (hit.panel == null || hit.panel < 0) return sel
  if (lv === 'panel') {
    const ps = toggle(mine?.panels ?? [], hit.panel)
    return ps.length ? focus(sel, part(hit.wall, ps)) : (without(sel, hit.wall) ?? NO_SELECTION)
  }
  if (!hit.role) return sel
  const c = { panel: hit.panel, role: hit.role }
  const cur = mine?.cells ?? []
  const cells = cur.some((x) => sameCell(x, c)) ? cur.filter((x) => !sameCell(x, c)) : [...cur, c]
  return cells.length ? focus(sel, part(hit.wall, [], cells)) : (without(sel, hit.wall) ?? NO_SELECTION)
}

export function click(sel, hit, additive = false) {
  if (!hit || hit.wall < 0) return NO_SELECTION
  if (additive && sel.wall >= 0 && (hit.wall !== sel.wall || isMultiWall(sel))) return additiveAcross(sel, hit)
  sel = only(sel)
  if (hit.wall !== sel.wall) return at(hit.wall)
  const w = sel.wall
  const lv = level(sel)
  const onPanel = hit.panel != null && hit.panel >= 0
  if (additive) {
    if (!onPanel) return sel
    if (lv === 'wall') return hit.role ? at(w, [], [{ panel: hit.panel, role: hit.role }]) : at(w, [hit.panel])
    if (lv === 'panel') {
      const ps = toggle(sel.panels, hit.panel)
      return ps.length ? at(w, ps) : at(w)
    }
    if (!hit.role) return sel
    const cells = isCellSelected(sel, hit.panel, hit.role)
      ? sel.cells.filter((c) => !(c.panel === hit.panel && c.role === hit.role))
      : [...sel.cells, { panel: hit.panel, role: hit.role }]
    return cells.length ? at(w, [], cells) : at(w, [hit.panel]) // last row off: back to its panel
  }
  if (lv === 'wall') return sel
  if (!onPanel || !selectedPanels(sel).includes(hit.panel)) return at(w)
  if (lv === 'panel') return sel.panels.length > 1 ? at(w, [hit.panel]) : sel
  if (!hit.role) return sel
  return at(w, [], [{ panel: hit.panel, role: hit.role }])
}

export function doubleClick(sel, hit) {
  if (!hit || hit.wall < 0) return sel
  sel = only(sel)
  if (hit.panel == null || hit.panel < 0) return hit.wall === sel.wall ? sel : at(hit.wall)
  if (hit.wall !== sel.wall || !selectedPanels(sel).includes(hit.panel)) return at(hit.wall, [hit.panel])
  return hit.role ? at(sel.wall, [], [{ panel: hit.panel, role: hit.role }]) : sel
}

/**
 * Tab above panel k of wall `wall` (default: the primary wall): select that panel; additive
 * toggles it in a panel selection (on that wall, which joins the selection if it was not in it).
 */
export function selectColumn(sel, k, additive = false, wall = sel.wall) {
  if (wall < 0) return sel
  if (!additive || level(sel) !== 'panel') return at(wall, [k])
  const ps = toggle(partOf(sel, wall)?.panels ?? [], k)
  if (ps.length) return focus(sel, part(wall, ps))
  return without(sel, wall) ?? at(wall)
}

/**
 * Tab beside a row band of wall `wall` (default: the primary wall): select that row on every panel
 * that has it.
 * @param cells the band's rows, { panel, role }[] (from the layout)
 * Additive: adds the band to a row selection, or removes it when all of it is already selected
 * (on that wall, which joins the selection if it was not in it).
 */
export function selectRow(sel, cells, additive = false, wall = sel.wall) {
  if (wall < 0 || !cells.length) return sel
  if (!additive || level(sel) !== 'row') return at(wall, [], cells)
  const cur = partOf(sel, wall)?.cells ?? []
  const all = cells.every((c) => cur.some((x) => sameCell(x, c)))
  if (!all) return focus(sel, part(wall, [], [...cur, ...cells]))
  const rest = cur.filter((c) => !cells.some((x) => sameCell(x, c)))
  if (rest.length) return focus(sel, part(wall, [], rest))
  return without(sel, wall) ?? at(wall)
}

/** Esc: every selected wall goes up one level together (row -> panel(s) -> wall -> nothing). */
export function up(sel) {
  const lv = level(sel)
  if (lv === 'none' || lv === 'wall') return NO_SELECTION
  const to = lv === 'row' ? 'panel' : 'wall'
  const p = raise(primaryPart(sel), to)
  return at(p.wall, p.panels, p.cells, othersOf(sel).map((o) => raise(o, to)))
}

/** One wall's part against the layout (the single-wall rules below); the same object when nothing changed. */
function reconcilePart(p, layout) {
  if (!p.panels.length && !p.cells.length) return p
  const w = layout.walls.find((x) => x.index === p.wall)
  if (!w) return part(p.wall)
  if (p.panels.length) {
    const ps = p.panels.filter((k) => w.panels[k])
    return ps.length === p.panels.length ? p : part(p.wall, ps)
  }
  const roles = new Map()
  const rolesAt = (k) => {
    if (!roles.has(k)) roles.set(k, new Set(panelRows(w, w.panels[k], layout.spec).rows.map((r) => r.role)))
    return roles.get(k)
  }
  const cells = p.cells.filter((c) => w.panels[c.panel] && rolesAt(c.panel).has(c.role))
  if (cells.length === p.cells.length) return p
  if (cells.length) return part(p.wall, [], cells)
  return part(p.wall, selectedPanels(p).filter((k) => w.panels[k]))
}

/**
 * Drop the parts of a selection the current layout no longer has (panel removed, rows merged,
 * house wall, wall not laid out). Rows that all vanish fall back to their panels that still
 * exist. Returns the same object when nothing changed.
 * Several walls: every wall is reconciled the same way. Another wall that is no longer laid out
 * (removed, or now the house wall), or that lost all its panels / rows, leaves the selection. If
 * the primary wall is not laid out (house wall) it stays selected alone (it is the wall editor's
 * open wall). When a wall falls back a level (rows gone -> panels), every wall goes to that level
 * so they stay at one level.
 */
export function reconcile(sel, layout) {
  const others = othersOf(sel)
  const prim = primaryPart(sel)
  const rp = reconcilePart(prim, layout)
  if (!others.length || sel.wall < 0) return rp === prim ? sel : at(rp.wall, rp.panels, rp.cells)
  const laidOut = (i) => layout.walls.some((x) => x.index === i)
  if (!laidOut(sel.wall)) return at(sel.wall)
  let changed = rp !== prim
  const kept = []
  for (const o of others) {
    if (!laidOut(o.wall)) {
      changed = true
      continue
    }
    const ro = reconcilePart(o, layout)
    if (ro === o) {
      kept.push(o)
      continue
    }
    changed = true
    if (partLevel(ro) !== 'wall') kept.push(ro) // every panel of it gone: that wall leaves the selection
  }
  if (!changed) return sel
  const lv = LEVELS[Math.min(...[rp, ...kept].map((q) => LEVELS.indexOf(partLevel(q))))]
  const p = raise(rp, lv)
  return at(p.wall, p.panels, p.cells, kept.map((q) => raise(q, lv)))
}
