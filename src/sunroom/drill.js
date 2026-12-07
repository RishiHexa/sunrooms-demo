/**
 * Drill-down selection of the wall elevation and the 3D view: wall -> panel(s) -> row(s).
 * Pure state transitions; UI only (nothing here is stored on the plan).
 *
 * Shape: { wall, panels, cells }
 *   wall    wall index, -1 = nothing selected
 *   panels  selected panels of that wall, ascending (panel level)
 *   cells   selected rows as { panel, role }, ascending by panel (row level); rows may come
 *           from several panels. At most one of panels / cells is non-empty.
 *
 *   click        selects a wall. On the selected wall it keeps the current level (so the two
 *                clicks of a double-click do not reset it), returns to the wall level when it
 *                lands on a panel outside the selection, narrows a multi-selection to the
 *                clicked panel / row, and at the row level selects the clicked row.
 *   Ctrl + click (additive) toggles at the current level: panels at the panel level, rows (of
 *                any panel of the wall) at the row level. At the wall level it starts a panel
 *                selection (on a panel's frame) or a row selection (on a row).
 *   double-click drills one level: wall -> panel under the pointer -> row under the pointer.
 *   tabs         selectColumn: the tab above a panel selects that panel;
 *                selectRow: the tab beside a row band selects that row on every panel that has it.
 *                With Ctrl they add to / remove from the selection.
 *   up           (Esc) row -> panel(s) -> wall -> nothing.
 *
 * A hit is { wall, panel, role }: wall index (-1 = empty space), panel index (-1 = not on a
 * panel, e.g. a corner post or the house wall), row role or null (on a rail / frame).
 */
import { panelRows } from './rows.js'

export const NO_SELECTION = Object.freeze({ wall: -1, panels: Object.freeze([]), cells: Object.freeze([]) })

/** Normalised selection: unique panels ascending; unique cells ascending by panel (click order kept within a panel). */
export function makeSelection(wall, panels = [], cells = []) {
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

const toggle = (list, v) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])

export function click(sel, hit, additive = false) {
  if (!hit || hit.wall < 0) return NO_SELECTION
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
  if (hit.panel == null || hit.panel < 0) return hit.wall === sel.wall ? sel : at(hit.wall)
  if (hit.wall !== sel.wall || !selectedPanels(sel).includes(hit.panel)) return at(hit.wall, [hit.panel])
  return hit.role ? at(sel.wall, [], [{ panel: hit.panel, role: hit.role }]) : sel
}

/** Tab above panel k: select that panel; additive toggles it in a panel selection. */
export function selectColumn(sel, k, additive = false) {
  if (sel.wall < 0) return sel
  if (!additive || level(sel) !== 'panel') return at(sel.wall, [k])
  const ps = toggle(sel.panels, k)
  return ps.length ? at(sel.wall, ps) : at(sel.wall)
}

/**
 * Tab beside a row band: select that row on every panel that has it.
 * @param cells the band's rows, { panel, role }[] (from the layout)
 * Additive: adds the band to a row selection, or removes it when all of it is already selected.
 */
export function selectRow(sel, cells, additive = false) {
  if (sel.wall < 0 || !cells.length) return sel
  if (!additive || level(sel) !== 'row') return at(sel.wall, [], cells)
  const all = cells.every((c) => isCellSelected(sel, c.panel, c.role))
  if (!all) return at(sel.wall, [], [...sel.cells, ...cells])
  const rest = sel.cells.filter((c) => !cells.some((x) => x.panel === c.panel && x.role === c.role))
  return rest.length ? at(sel.wall, [], rest) : at(sel.wall)
}

export function up(sel) {
  if (sel.cells.length) return at(sel.wall, selectedPanels(sel))
  if (sel.panels.length) return at(sel.wall)
  return NO_SELECTION
}

/**
 * Drop the parts of a selection the current layout no longer has (panel removed, rows merged,
 * house wall, wall not laid out). Rows that all vanish fall back to their panels that still
 * exist. Returns the same object when nothing changed.
 */
export function reconcile(sel, layout) {
  if (!sel.panels.length && !sel.cells.length) return sel
  const w = layout.walls.find((x) => x.index === sel.wall)
  if (!w) return at(sel.wall)
  if (sel.panels.length) {
    const ps = sel.panels.filter((k) => w.panels[k])
    return ps.length === sel.panels.length ? sel : at(sel.wall, ps)
  }
  const roles = new Map()
  const rolesAt = (k) => {
    if (!roles.has(k)) roles.set(k, new Set(panelRows(w, w.panels[k], layout.spec).rows.map((r) => r.role)))
    return roles.get(k)
  }
  const cells = sel.cells.filter((c) => w.panels[c.panel] && rolesAt(c.panel).has(c.role))
  if (cells.length === sel.cells.length) return sel
  if (cells.length) return at(sel.wall, [], cells)
  return at(sel.wall, selectedPanels(sel).filter((k) => w.panels[k]))
}
