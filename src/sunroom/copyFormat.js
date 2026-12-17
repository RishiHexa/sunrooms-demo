/**
 * Copy formatting ("format painter"): copy the whole configuration of one panel and paste it onto
 * other panels, on any wall. Pure logic; the mode itself is UI state only (sunroom/useCopyFormat.js)
 * and nothing about it is stored on the plan.
 *
 * WHAT IS COPIED (copySourceOf). Selecting one panel, or any single cell of one panel (knee / main /
 * transom / header / door / solid), copies that PANEL:
 *   option       { type, transom } exactly as panelOption(plan.walls[i], k, spec) gives it (the type
 *                and the 3V transom partition, i.e. the panel's rows).
 *   sizes.width  only for non-door panels: the STORED width when the panel is locked
 *                (plan.walls[i].sizes[k].width); otherwise the wall's shared panel size
 *                (computeLayout(...).walls[..].panelSize, the exact unrounded sizing value an
 *                unlocked panel is laid out at, the same value "Lock at this width" and
 *                panelOptions.js lockChosen store). The target is locked at that width.
 *                DOORS: no width is copied (lockChosen's rule: a door is the fixed supplier door
 *                width, spec.doorWidth; a stored width on a door is not used by the layout).
 *   sizes.kneeTop       the STORED override (null = supplier height), only when the source panel
 *                       has a knee rail (laid-out panel kneeTop != null; doors and solid panels
 *                       have none).
 *   sizes.transomClear  the STORED override (null = supplier clearance), only when the source panel
 *                       has a transom (laid-out panel transomClear != null).
 * Stored overrides are copied as stored, never computed: null stays null, so the target goes back
 * to the supplier value.
 *
 * Fields the copied panel cannot use are NOT part of the payload, so a paste leaves the target's
 * own stored value of that field untouched. This mirrors the elevation's manual size fields: the
 * knee / transom fields are only shown for panels that have that rail (WallElevation editRails)
 * and the width field is disabled for a door, so the manual UI never stores an override a panel
 * cannot use. (The layout does accept such a value without an error: setPanelSize stores it and
 * the layout ignores it with a "not used" note; a manual type change keeps it stored the same way.)
 *
 * PASTE (pasteFormat) = one all-or-nothing edit, through the documented functions only:
 *   1. choosePanelOption(plan, i, k, option)  only if the target's option differs. As with the
 *      manual type choice it may change an AUTOMATIC panel count (with its notice) or refuse.
 *      Options and sizes are stored by panel index and that count rule only picks counts that keep
 *      every stored option (so > k); the result is still checked: if panel k is not on the wall
 *      with the copied option afterwards, the paste is refused rather than guessed.
 *   2. choosePanelSize(plan', i, k, sizes)     with every copied size field, only if one of them
 *      differs from the stored value (beyond 1e-9", see sameSize); it refuses a change that adds a
 *      layout error to the wall.
 *   3. Whole-paste check (stricter than the manual path, for a bulk tool the user does not
 *      inspect panel by panel): the result may not add a layout error anywhere, and the pasted
 *      panel must be laid out with the copied rails. Otherwise refused.
 * Any refusal returns { ok: false, error } and nothing is stored; the input plan is never mutated.
 *
 * TARGETS (pasteTargets): every panel of every laid-out, non-house wall, except the source, where
 * that real paste succeeds on the current plan AND changes something. No separate rules.
 *
 * Labels and change descriptions use formatInches (display only, 1/16"); sizes are never read
 * back from text, 3D geometry or the DOM.
 */
import { computeLayout, panelOption, panelSizeOverride, supportsTransom } from './layout.js'
import { MAIN_ROLES, panelRows } from './rows.js'
import { choosePanelOption, choosePanelSize } from './panelOptions.js'
import { formatInches } from '../floorplan/units.js'

const wallOf = (layout, i) => layout.walls.find((w) => w.index === i) ?? null
const sameOption = (a, b) => a.type === b.type && !!a.transom === !!b.transom && !!a.kneeSolid === !!b.kneeSolid
const typeLabelOf = (spec, id) => spec.panelTypes.find((t) => t.id === id)?.label ?? null
const SIZE_FIELDS = ['width', 'kneeTop', 'transomClear']
/**
 * Two stored size values are the same: both null, or numbers within 1e-9" (the tolerance the
 * elevation uses to show a common value). Only decides whether a paste would change anything:
 * sequential "Lock at this width" choices can store the same shared size with float noise
 * (67.324 vs 67.32399999999998), which is not a change. Stored values are never rounded.
 */
const EPS = 1e-9
const sameSize = (a, b) => (a == null || b == null ? a == null && b == null : Math.abs(a - b) < EPS)

/** The main-lite row (role in MAIN_ROLES) of laid-out panel k, or null when the panel does not exist. */
function mainRowOf(lw, k, spec) {
  const p = lw?.panels?.[k]
  if (!p) return null
  return panelRows(lw, p, spec).rows.find((r) => MAIN_ROLES.includes(r.role)) ?? null
}

/**
 * What a selection would copy, or null when it is not copyable.
 * Copyable: exactly one panel, or exactly one cell (any role the panel has), on a laid-out,
 * non-house wall. A selection spanning several walls (a non-empty `others`) is not copyable.
 * @param selection { wall, panels, cells, others? } (sunroom/drill.js)
 * @returns {{ wall, panel, role, option: { type, transom }, sizes: { width?, kneeTop?, transomClear? },
 *   door: boolean, width: number|null, widthLocked: boolean, typeLabel, label, widthNote: string|null } | null}
 *   role = the selected cell's role (the panel's main role for a panel selection): where the UI
 *   marks the copied cell.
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
    if (cells.length !== 1) return null
    k = cells[0].panel
    role = cells[0].role
  } else if (panels.length === 1) {
    k = panels[0]
    role = null // the panel's main cell
  } else {
    return null
  }
  const p = lw.panels[k]
  if (!p) return null
  const rows = panelRows(lw, p, spec).rows
  const row = role ? rows.find((r) => r.role === role) : rows.find((r) => MAIN_ROLES.includes(r.role))
  if (!row) return null // stale cell: the panel has no such row now

  const o = panelOption(plan.walls[i], k, spec)
  const option = { type: o.type, transom: !!o.transom, kneeSolid: !!o.kneeSolid }
  const typeLabel = typeLabelOf(spec, option.type)
  if (!typeLabel) return null // not a documented panel type: nothing to copy
  const stored = panelSizeOverride(plan.walls[i], k)
  const door = option.type === 'door'
  const sizes = {}
  let width = null
  let widthLocked = false
  if (!door) {
    if (stored.width != null) {
      width = stored.width
      widthLocked = true
    } else if (lw.panelSize != null) {
      width = lw.panelSize
    } else {
      return null // no layout width to copy (contradictory layout): refuse rather than invent one
    }
    sizes.width = width
  }
  if (p.kneeTop != null) sizes.kneeTop = stored.kneeTop
  if (p.transomClear != null) sizes.transomClear = stored.transomClear

  const parts = [typeLabel]
  if (option.transom) parts.push('transom')
  if (option.kneeSolid) parts.push('solid knee')
  parts.push(door ? 'door width fixed' : formatInches(width))
  if (sizes.kneeTop != null) parts.push(`knee ${formatInches(sizes.kneeTop)}`)
  if (sizes.transomClear != null) parts.push(`transom ${formatInches(sizes.transomClear)} below top`)
  return {
    wall: i,
    panel: k,
    role: row.role,
    option,
    sizes,
    door,
    width,
    widthLocked,
    typeLabel,
    label: parts.join(' · '),
    widthNote: door ? `A door's width comes from the door product (fixed ${formatInches(spec.doorWidth)}), so no width is copied.` : null,
  }
}

/** What pasting would change on panel k (display text only). */
function describeChanges(planWall, lp, source, spec) {
  const cur = panelOption(planWall, lp.index, spec)
  const st = panelSizeOverride(planWall, lp.index)
  const out = []
  if (cur.type !== source.option.type) out.push(`${typeLabelOf(spec, cur.type) ?? cur.type} → ${source.typeLabel}`)
  if (supportsTransom(source.option.type) && !!cur.transom !== !!source.option.transom) out.push(source.option.transom ? 'add transom' : 'remove transom')
  if (supportsTransom(source.option.type) && !!cur.kneeSolid !== !!source.option.kneeSolid) out.push(source.option.kneeSolid ? 'solid knee' : 'glass knee')
  const s = source.sizes
  if ('width' in s && !sameSize(st.width, s.width)) {
    const from = formatInches(lp.width)
    const to = formatInches(s.width)
    out.push(from === to ? `lock width at ${to}` : `width ${from} → ${to}`)
  }
  if ('kneeTop' in s && !sameSize(st.kneeTop, s.kneeTop)) out.push(s.kneeTop == null ? 'knee rail to standard height' : `knee rail at ${formatInches(s.kneeTop)}`)
  if ('transomClear' in s && !sameSize(st.transomClear, s.transomClear))
    out.push(s.transomClear == null ? 'transom to standard height' : `transom ${formatInches(s.transomClear)} below top`)
  return out
}

/**
 * Paste on a plan whose layout lay0 is already computed (pasteTargets shares it).
 * @returns {{ ok: true, plan, notice, changes: string[] } | { ok: false, error: string, same?: true }}
 */
function pasteOn(plan, lay0, target, source, spec) {
  if (!target || !source) return { ok: false, error: 'Nothing is copied.' }
  const i = target.wall
  const k = target.panel
  if (!plan.walls[i]) return { ok: false, error: 'That wall no longer exists. Pick another panel.' }
  if (plan.walls[i].house) return { ok: false, error: 'The house wall has no panels.' }
  const lw = wallOf(lay0, i)
  if (!lw || !lw.panels.length) return { ok: false, error: `${lw ? `The ${lw.name} wall` : 'This wall'} has no panel layout now. Pick another panel.` }
  const lp = lw.panels[k]
  if (!lp) return { ok: false, error: `Panel ${k + 1} no longer exists on the ${lw.name} wall (its panel count changed). Pick another panel.` }
  if (target.count != null && lw.count !== target.count) {
    return { ok: false, error: `The ${lw.name} wall's panel count changed from ${target.count} to ${lw.count} since panel ${k + 1} was offered. Pick the panel again.` }
  }
  if (target.role != null && mainRowOf(lw, k, spec)?.role !== target.role) {
    return { ok: false, error: `Panel ${k + 1} of the ${lw.name} wall has changed since it was offered. Pick the panel again.` }
  }
  if (i === source.wall && k === source.panel) return { ok: false, error: 'This is the copied panel.' }
  if (!source.option || !source.sizes) return { ok: false, error: 'The copied formatting is incomplete. Copy the panel again.' }

  const changes = describeChanges(plan.walls[i], lp, source, spec)
  const optionSame = sameOption(panelOption(plan.walls[i], k, spec), source.option)
  const fields = SIZE_FIELDS.filter((f) => f in source.sizes)
  const sizesSame = (p) => {
    const st = panelSizeOverride(p.walls[i], k)
    return fields.every((f) => sameSize(st[f], source.sizes[f]))
  }
  if (optionSame && sizesSame(plan)) return { ok: false, same: true, error: `Panel ${k + 1} of the ${lw.name} wall already has this formatting.` }

  // 1. the option (the manual type choice; may change an automatic count, with its notice)
  let cur = plan
  let notice = null
  if (!optionSame) {
    const r = choosePanelOption(plan, i, k, { type: source.option.type, transom: source.option.transom, kneeSolid: !!source.option.kneeSolid }, spec)
    if (!r.ok) return { ok: false, error: r.error }
    cur = r.plan
    notice = r.notice
    const n = cur.walls[i].panels
    if (!(Number.isInteger(n) && k < n) || !sameOption(panelOption(cur.walls[i], k, spec), source.option)) {
      return { ok: false, error: `Changing the type would move or remove panel ${k + 1} of the ${lw.name} wall. Set the wall's panel count first, then paste again.` }
    }
  }
  // 2. the sizes (refused if they add a layout error to the wall)
  if (fields.length && !sizesSame(cur)) {
    const patch = Object.fromEntries(fields.map((f) => [f, source.sizes[f]]))
    const r = choosePanelSize(cur, i, k, patch, spec)
    if (!r.ok) return { ok: false, error: r.error }
    cur = r.plan
  }
  // 3. the whole paste: no new layout error anywhere, the panel laid out with the copied rails
  const lay1 = computeLayout(cur, spec)
  const before = new Set(lay0.errors.map((e) => e.message))
  const added = lay1.errors.map((e) => e.message).filter((m) => !before.has(m))
  if (added.length) return { ok: false, error: added[0] }
  const p1 = wallOf(lay1, i)?.panels?.[k]
  if (!p1) return { ok: false, error: `Panel ${k + 1} of the ${lw.name} wall has no layout after the paste.` }
  if (p1.door !== source.door || (p1.kneeTop != null) !== fields.includes('kneeTop') || (p1.transomClear != null) !== fields.includes('transomClear') || p1.locked !== fields.includes('width')) {
    return { ok: false, error: `Panel ${k + 1} of the ${lw.name} wall does not come out with the copied rows and sizes; nothing was pasted.` }
  }
  return { ok: true, plan: cur, notice, changes }
}

/**
 * Panels the copied formatting can be pasted onto: every panel of every laid-out, non-house wall,
 * except the source, where the real paste (pasteFormat) succeeds on `plan` and changes something.
 * The layout argument is kept for the callers; the paste itself always runs on computeLayout(plan).
 * @returns {{ wall, panel, role, count, changes: string[], title: string }[]}
 *   role = the target's main cell (where the apply mark goes); count = the wall's panel count when
 *   offered (a paste after a count change is refused as stale).
 */
export function pasteTargets(plan, _layout, source, spec) {
  if (!source) return []
  const lay0 = computeLayout(plan, spec)
  const out = []
  for (const lw of lay0.walls) {
    const i = lw.index
    if (!plan.walls[i] || plan.walls[i].house || !lw.panels.length) continue
    lw.panels.forEach((p, k) => {
      if (i === source.wall && k === source.panel) return
      const row = mainRowOf(lw, k, spec)
      if (!row) return
      const t = { wall: i, panel: k, role: row.role, count: lw.count }
      const r = pasteOn(plan, lay0, t, source, spec)
      if (!r.ok) return
      out.push({ ...t, changes: r.changes, title: `Panel ${k + 1}: ${r.changes.join(', ') || 'paste'}` })
    })
  }
  return out
}

/**
 * Paste the copied panel configuration onto one target panel (all or nothing, see the header).
 * The target is checked against the plan as it is now (a list of targets can be stale after a
 * paste changed a panel count, or after undo): a panel that is gone, a changed count or a changed
 * main row is refused.
 * @param target { wall, panel, role?, count? } (from pasteTargets)
 * @param source (from copySourceOf)
 * @returns {{ ok: true, plan, notice: string|null, changes: string[] } | { ok: false, error: string }}
 */
export function pasteFormat(plan, target, source, spec) {
  return pasteOn(plan, computeLayout(plan, spec), target, source, spec)
}
