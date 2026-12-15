/**
 * Copy formatting ("format painter"): copy the fill of one cell and paste it onto other cells,
 * on any wall. Pure logic; the mode itself is UI state only (sunroom/useCopyFormat.js) and nothing
 * about it is stored on the plan.
 *
 * What a cell's "formatting" is: only the main lite of a panel has a stored, documented fill — the
 * panel option plan.walls[i].windows[k] = { type, transom } (sunroom/rows.js). Knee / transom /
 * header rows have no documented fill (setRowType refuses them), so they are never copied and
 * never pasted onto. The copied formatting is therefore the panel TYPE of the source's main cell.
 *
 * Pasting is exactly the wall elevation's manual type choice on the target's main row:
 *   setRowType(storedOption, targetRole, type)          (keeps the target's transom where the type supports it)
 *   choosePanelProduct(plan, wall, panel, option, spec)  (locks the width; may change an AUTOMATIC
 *                                                         count with a notice, or refuse)
 * No sizing or option logic of its own. Applicability is typeAvailability (panelOptions.js), the
 * same check that disables a type button in the elevation (e.g. a second door on a wall).
 */
import { computeLayout, panelOption } from './layout.js'
import { MAIN_ROLES, panelRows, setRowType } from './rows.js'
import { choosePanelProduct, typeAvailability } from './panelOptions.js'

const wallOf = (layout, i) => layout.walls.find((w) => w.index === i) ?? null

/** The main-lite row (role in MAIN_ROLES) of laid-out panel k, or null when the panel does not exist. */
function mainRowOf(lw, k, spec) {
  const p = lw?.panels?.[k]
  if (!p) return null
  return panelRows(lw, p, spec).rows.find((r) => MAIN_ROLES.includes(r.role)) ?? null
}

/**
 * What a selection would copy, or null when it is not copyable.
 * Copyable: exactly one main-role cell (row level), or exactly one panel (panel level, taken as
 * its main cell), on a laid-out, non-house wall. A selection spanning several walls (a non-empty
 * `others`, when the selection model has it) is not copyable.
 * @param selection { wall, panels, cells, others? } (sunroom/drill.js)
 * @returns {{ wall, panel, role, type, label } | null}
 */
export function copySourceOf(selection, plan, layout, spec) {
  if (!selection || !(selection.wall >= 0)) return null
  if (selection.others?.length) return null
  const i = selection.wall
  if (!plan.walls[i] || plan.walls[i].house) return null
  const lw = wallOf(layout, i)
  if (!lw || !lw.panels.length) return null
  const cells = selection.cells ?? []
  const panels = selection.panels ?? []
  let k
  let role
  if (cells.length) {
    if (cells.length !== 1 || !MAIN_ROLES.includes(cells[0].role)) return null
    k = cells[0].panel
    role = cells[0].role
  } else if (panels.length === 1) {
    k = panels[0]
    role = null // the panel's main cell
  } else {
    return null
  }
  const row = mainRowOf(lw, k, spec)
  if (!row || (role && row.role !== role)) return null
  const type = panelOption(plan.walls[i], k, spec).type
  const label = spec.panelTypes.find((t) => t.id === type)?.label
  if (!label) return null // not a documented panel type: nothing to copy
  return { wall: i, panel: k, role: row.role, type, label }
}

/**
 * Cells the copied formatting can be pasted onto: the main cell of every panel of every laid-out,
 * non-house wall, except the source itself and panels that already have the copied type.
 * Knee / transom / header cells are never targets.
 * @returns {{ wall, panel, role, ok, reason }[]}  ok false (with the reason) where
 *   typeAvailability refuses the type (no buildable count, a second door on the wall, ...)
 */
export function pasteTargets(plan, layout, source, spec) {
  if (!source) return []
  const out = []
  for (const lw of layout.walls) {
    const i = lw.index
    if (!plan.walls[i] || plan.walls[i].house || !lw.panels.length) continue
    lw.panels.forEach((p, k) => {
      if (i === source.wall && k === source.panel) return
      const row = mainRowOf(lw, k, spec)
      if (!row) return
      if (panelOption(plan.walls[i], k, spec).type === source.type) return
      const a = typeAvailability(plan, i, k, spec)[source.type]
      out.push({
        wall: i,
        panel: k,
        role: row.role,
        ok: !!a?.ok,
        reason: a ? a.reason : `${source.label} is not a panel type of this system.`,
      })
    })
  }
  return out
}

/**
 * Paste the copied formatting onto one target cell, through the elevation's manual type path.
 * The target is checked against the plan as it is now (a list of targets can be stale after a
 * paste changed a panel count, or after undo): a panel or main row that is gone is refused.
 * @param target { wall, panel, role } (from pasteTargets)
 * @param source { wall, panel, role, type, label } (from copySourceOf)
 * @returns {{ ok: true, plan, notice: string|null } | { ok: false, error: string }}  (choosePanelProduct's result)
 */
export function pasteFormat(plan, target, source, spec) {
  if (!target || !source) return { ok: false, error: 'Nothing is copied.' }
  const i = target.wall
  const k = target.panel
  if (!plan.walls[i]) return { ok: false, error: 'That wall no longer exists. Pick another cell.' }
  if (plan.walls[i].house) return { ok: false, error: 'The house wall has no panels.' }
  const lw = wallOf(computeLayout(plan, spec), i)
  if (!lw || !lw.panels.length) return { ok: false, error: `${lw ? `The ${lw.name} wall` : 'This wall'} has no panel layout now. Pick another cell.` }
  const row = mainRowOf(lw, k, spec)
  if (!row) return { ok: false, error: `Panel ${k + 1} no longer exists on the ${lw.name} wall (its panel count changed). Pick another cell.` }
  if (row.role !== target.role) return { ok: false, error: `Panel ${k + 1} of the ${lw.name} wall has changed since it was offered. Pick the cell again.` }
  if (i === source.wall && k === source.panel) return { ok: false, error: 'This is the copied cell.' }
  const option = panelOption(plan.walls[i], k, spec)
  if (option.type === source.type) return { ok: false, error: `Panel ${k + 1} of the ${lw.name} wall is already ${source.label}.` }
  const set = setRowType(option, target.role, source.type)
  if (!set.ok) return set
  return choosePanelProduct(plan, i, k, set.option, spec)
}
