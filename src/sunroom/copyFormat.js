/**
 * Copy formatting ("format painter"): copy the cells of one panel and paste them onto other panels,
 * on any wall and of ANY size. Pure logic; the mode itself is UI state only
 * (sunroom/useCopyFormat.js) and nothing about it is stored on the plan.
 *
 * WHAT IS COPIED (copySourceOf). Selecting one panel, or any single cell of one panel (knee / main /
 * transom / header / door / solid), copies that PANEL:
 *   option       { type, transom, kneeSolid } as panelOption(plan.walls[i], k, spec) gives it: the
 *                type and the panel's rows.
 *   sizes        the STORED rail overrides (null = supplier height) of the rails the panel has:
 *                kneeTop above the panel bottom, transomClear below the top.
 *   transomTop   where the transom rail really is: its laid-out body top (absolute height), null
 *                without a transom. This is what makes copies line up from panel to panel, also
 *                under a sloped top, where the same clearance gives a different height.
 * The WIDTH is not copied: every target keeps its own.
 * A rail the copied panel does not have is not part of the payload, so a paste leaves the target's
 * own stored value of that field untouched (the layout ignores it, as after a manual type change).
 *
 * PASTE (pasteFormat) = one all-or-nothing edit, through the documented functions only:
 *   1. The option. The first of these that gives a valid wall is used:
 *        a. as it is: no width and no panel count changes (a door always takes its fixed width);
 *        b. the target's width goes to the nearest limit of the copied type (e.g. a casement on a
 *           panel wider than its maximum) and is locked there; the other panels take up the rest;
 *        c. the target's lock is released and an AUTOMATIC panel count may change, exactly as the
 *           manual type choice does.
 *        d. a panel count the plan stores (any earlier type choice pins it) moves to the nearest valid
 *           one that keeps every stored panel.
 *        e. a to d again with the other panels' locked widths on that wall released (choosing a type
 *           locks a width, so a wall is often fully locked).
 *      b to e come back with a notice. When the panel count stays, the other panels' transoms keep
 *      their height.
 *   2. The rails: knee height as stored, transom at the copied panel's height. If that does not fit
 *      the target (a lower wall), the copied clearance below the top is used, then the supplier
 *      heights, with a notice.
 *   3. Whole-paste check: the result may not add a layout error anywhere, and the pasted panel must
 *      be laid out with the copied rows. Otherwise refused.
 * Any refusal returns { ok: false, error } and nothing is stored; the input plan is never mutated.
 * What is left to refuse are product rules, not sizes: a second door on a wall, or a wall on which
 * no panel count keeps every panel within its limits.
 *
 * TARGETS (pasteOffers): every panel of every laid-out, non-house wall, except the source, that the
 * paste changes: `targets` where the real paste succeeds, `blocked` (with the reason) where not.
 *
 * Labels and change descriptions use formatInches (display only, 1/16"); sizes are never read
 * back from text, 3D geometry or the DOM.
 */
import { computeLayout, panelOption, panelSizeOverride, supportsTransom } from './layout.js'
import { MAIN_ROLES, panelRows } from './rows.js'
import { choosePanelOption, choosePanelSize, holdTransoms } from './panelOptions.js'
import { effectivePanelSpec } from './panelLimits.js'
import { setPanelCount, setPanelOption, setPanelSize } from '../floorplan/geometry.js'
import { formatInches } from '../floorplan/units.js'

const wallOf = (layout, i) => layout.walls.find((w) => w.index === i) ?? null
const sameOption = (a, b) => a.type === b.type && !!a.transom === !!b.transom && !!a.kneeSolid === !!b.kneeSolid
const typeLabelOf = (spec, id) => spec.panelTypes.find((t) => t.id === id)?.label ?? null
const RAIL_FIELDS = ['kneeTop', 'transomClear']
/** Laid-out body top (absolute height) of the panel's transom, or null when it has none that fits. */
const transomTopOf = (p) => p?.rails.find((r) => r.name === 'transom' && r.fits)?.bodyTop ?? null
/**
 * Two size values are the same: both null, or numbers within 1e-9". Only decides whether a paste
 * would change anything. Stored values are never rounded.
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
 * @returns {{ wall, panel, role, option: { type, transom, kneeSolid }, sizes: { kneeTop?, transomClear? },
 *   transomTop: number|null, door: boolean, typeLabel, label } | null}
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
  if (p.kneeTop != null) sizes.kneeTop = stored.kneeTop
  if (p.transomClear != null) sizes.transomClear = stored.transomClear

  const parts = [typeLabel]
  if (option.transom) parts.push('transom')
  if (option.kneeSolid) parts.push('solid knee')
  if (sizes.kneeTop != null) parts.push(`knee ${formatInches(sizes.kneeTop)}`)
  if (sizes.transomClear != null) parts.push(`transom ${formatInches(sizes.transomClear)} below top`)
  return {
    wall: i,
    panel: k,
    role: row.role,
    option,
    sizes,
    transomTop: transomTopOf(p),
    door,
    typeLabel,
    label: parts.join(' · '),
  }
}

/** What the paste changed on the panel: laid-out panel before -> after (display text only). */
function describeChanges(p0, p1, source, spec) {
  const out = []
  if (p0.type !== p1.type) out.push(`${typeLabelOf(spec, p0.type) ?? p0.type} → ${source.typeLabel}`)
  if (supportsTransom(p1.type)) {
    if (!!p0.transom !== !!p1.transom) out.push(p1.transom ? 'add transom' : 'remove transom')
    if (!!p0.kneeSolid !== !!p1.kneeSolid) out.push(p1.kneeSolid ? 'solid knee' : 'glass knee')
  }
  if (p0.kneeTop != null && p1.kneeTop != null && !sameSize(p0.kneeTop, p1.kneeTop)) out.push(`knee rail at ${formatInches(p1.kneeTop)}`)
  const t1 = transomTopOf(p1)
  if (t1 != null && !sameSize(transomTopOf(p0), t1)) out.push(sameSize(t1, source.transomTop) ? 'transom in line with the copied panel' : `transom ${formatInches(p1.transomClear)} below top`)
  const from = formatInches(p0.width)
  const to = formatInches(p1.width)
  if (from !== to) out.push(`width ${from} → ${to}`)
  return out
}

/** Layout errors of `plan` that lay0 does not have. */
function newErrors(plan, lay0, spec) {
  const before = new Set(lay0.errors.map((e) => e.message))
  return computeLayout(plan, spec).errors.map((e) => e.message).filter((m) => !before.has(m))
}

/** Step 1 of a paste: the copied option on panel k, see the header (a to e). */
function pasteOption(plan, lay0, lw, k, source, spec) {
  const r = placeOption(plan, lay0, lw, k, source, spec)
  const others = lw.panels.map((_, j) => j).filter((j) => j !== k && panelSizeOverride(plan.walls[lw.index], j).width != null)
  if (r.ok || !others.length) return r
  let free = plan
  for (const j of others) free = setPanelSize(free, lw.index, j, { width: null }, lw.count).plan
  free.walls[lw.index].panels = plan.walls[lw.index].panels // as in c
  const r2 = placeOption(free, lay0, lw, k, source, spec)
  if (!r2.ok) return r
  return { ...r2, notice: [r2.notice, `The other panels' locked widths on the ${lw.name} wall were released to make room.`].filter(Boolean).join(' ') }
}

/** Steps a to d of the header. */
function placeOption(plan, lay0, lw, k, source, spec) {
  const i = lw.index
  const option = { type: source.option.type, transom: !!source.option.transom, kneeSolid: !!source.option.kneeSolid }
  const lp = lw.panels[k]
  // a door does not use its stored width: a leftover one must not come back to life under a window
  let base = plan
  if (lp.door && !source.door && panelSizeOverride(plan.walls[i], k).width != null) {
    const r = setPanelSize(plan, i, k, { width: null }, lw.count)
    if (!r.ok) return r
    base = r.plan
  }
  const stored = setPanelOption(base, i, k, option, lw.count)
  if (!stored.ok) return stored
  const finish = (p, notice) => {
    const held = holdTransoms(lw, p, i, spec, [k])
    // a neighbour whose transom cannot stay put keeps its clearance instead: the paste still counts
    const q = held.ok && !newErrors(held.plan, lay0, spec).length ? held.plan : p
    const err = newErrors(q, lay0, spec)
    return err.length ? { ok: false, error: err[0] } : { ok: true, plan: q, notice }
  }
  // a. nothing else changes. The rails are set in step 2, so the option is checked with the
  // target's own rail overrides cleared (they may belong to another type).
  const cleared = setPanelSize(stored.plan, i, k, { kneeTop: null, transomClear: null }, lw.count)
  if (!cleared.ok) return cleared
  const keepUnused = (p) => {
    // fields the copied panel has no rail for stay as they were stored
    const st = panelSizeOverride(plan.walls[i], k)
    const patch = Object.fromEntries(RAIL_FIELDS.filter((f) => !(f in source.sizes)).map((f) => [f, st[f]]))
    return Object.values(patch).some((v) => v != null) ? setPanelSize(p, i, k, patch, lw.count).plan : p
  }
  const asIs = finish(keepUnused(cleared.plan), null)
  if (asIs.ok) return asIs
  // b. the nearest width the copied type is made in
  const lim = effectivePanelSpec(plan, spec).panelLimits[option.type]
  if (lim && !source.door) {
    const width = Math.min(lim.max, Math.max(lim.min, lp.width))
    const r = setPanelSize(keepUnused(cleared.plan), i, k, { width }, lw.count)
    const fit = r.ok ? finish(r.plan, `Panel ${k + 1} is now ${formatInches(width)} wide: ${lim.label.toLowerCase()} must be ${lim.min}"–${lim.max}".`) : r
    if (fit.ok) return fit
  }
  // c. the manual type choice, with the target's lock released
  const free = setPanelSize(plan, i, k, { width: null, kneeTop: null, transomClear: null }, lw.count)
  if (!free.ok) return free
  free.plan.walls[i].panels = plan.walls[i].panels // setPanelSize pins an automatic count: leave it automatic
  const r = choosePanelOption(free.plan, i, k, option, spec)
  if (!r.ok) return r
  const n = r.plan.walls[i].panels
  if (!(Number.isInteger(n) && k < n) || !sameOption(panelOption(r.plan.walls[i], k, spec), source.option)) {
    return { ok: false, error: `Changing the type would move or remove panel ${k + 1} of the ${lw.name} wall. Set the wall's panel count first, then paste again.` }
  }
  const chosen = finish(keepUnused(r.plan), r.notice)
  if (chosen.ok || plan.walls[i].panels == null) return chosen
  // d. the nearest count that works, never one that drops a panel with stored options or sizes
  const w = r.plan.walls[i]
  const least = Math.max(k + 1, w.windows?.length ?? 0, w.sizes?.length ?? 0)
  const counts = (wallOf(computeLayout(r.plan, spec), i)?.countRange?.counts ?? []).filter((x) => x >= least && x !== n)
  counts.sort((x, y) => Math.abs(x - n) - Math.abs(y - n) || y - x)
  for (const x of counts) {
    const m = setPanelCount(keepUnused(r.plan), i, x)
    const fit = m.ok ? finish(m.plan, `The ${lw.name} wall now has ${x} panels instead of ${n}, so that every panel fits its width limits.`) : m
    if (fit.ok) return fit
  }
  return chosen
}

/** Step 2 of a paste: the copied rails on panel k, see the header. */
function pasteRails(plan, i, k, source, spec) {
  const fields = RAIL_FIELDS.filter((f) => f in source.sizes)
  if (!fields.length) return { ok: true, plan, notice: null }
  const p = wallOf(computeLayout(plan, spec), i)?.panels?.[k]
  const now = p?.rails.find((r) => r.name === 'transom')
  const pick = (kneeTop, transomClear) => Object.fromEntries(fields.map((f) => [f, f === 'kneeTop' ? kneeTop : transomClear]))
  const { kneeTop = null, transomClear = null } = source.sizes
  const tries = []
  if (now && source.transomTop != null) {
    const clear = p.transomClear + now.bodyTop - source.transomTop // same absolute height, from this panel's own top
    tries.push({ patch: pick(kneeTop, Math.abs(clear - spec.transomClearFin) < EPS ? null : clear), notice: null })
  }
  const lower = 'The copied transom height does not fit this panel, so it has the copied distance below the top instead.'
  tries.push({ patch: pick(kneeTop, transomClear), notice: tries.length ? lower : null })
  tries.push({ patch: pick(null, null), notice: 'The copied rail heights do not fit this panel, so it has the standard heights.' })
  let first = null
  for (const t of tries) {
    const st = panelSizeOverride(plan.walls[i], k)
    if (fields.every((f) => sameSize(st[f], t.patch[f])) && p?.rails.every((r) => r.fits)) return { ok: true, plan, notice: t.notice }
    const r = choosePanelSize(plan, i, k, t.patch, spec)
    if (r.ok) return { ok: true, plan: r.plan, notice: t.notice }
    first ??= r
  }
  return first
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

  const same = { ok: false, same: true, error: `Panel ${k + 1} of the ${lw.name} wall already has this formatting.` }
  const optionSame = sameOption(panelOption(plan.walls[i], k, spec), source.option)
  const st = panelSizeOverride(plan.walls[i], k)
  const railsSame =
    (!('kneeTop' in source.sizes) || sameSize(st.kneeTop, source.sizes.kneeTop)) &&
    (!('transomClear' in source.sizes) || (source.transomTop != null ? sameSize(transomTopOf(lp), source.transomTop) : sameSize(st.transomClear, source.sizes.transomClear)))
  if (optionSame && railsSame) return same

  let cur = plan
  const notices = []
  // 1. the option
  if (!optionSame) {
    const r = pasteOption(plan, lay0, lw, k, source, spec)
    if (!r.ok) return { ok: false, error: r.error }
    cur = r.plan
    notices.push(r.notice)
  }
  // 2. the rails
  const rails = pasteRails(cur, i, k, source, spec)
  if (!rails.ok) return { ok: false, error: rails.error }
  cur = rails.plan
  notices.push(rails.notice)
  if (cur === plan) return same // e.g. pasted before, at the fallback height
  // 3. the whole paste
  const added = newErrors(cur, lay0, spec)
  if (added.length) return { ok: false, error: added[0] }
  const lw1 = wallOf(computeLayout(cur, spec), i)
  const p1 = lw1?.panels?.[k]
  if (!p1) return { ok: false, error: `Panel ${k + 1} of the ${lw.name} wall has no layout after the paste.` }
  if (p1.door !== source.door || (p1.kneeTop != null) !== ('kneeTop' in source.sizes) || (p1.transomClear != null) !== ('transomClear' in source.sizes)) {
    return { ok: false, error: `Panel ${k + 1} of the ${lw.name} wall does not come out with the copied rows; nothing was pasted.` }
  }
  const changes = describeChanges(lp, p1, source, spec)
  if (lw1.count !== lw.count) changes.push(`wall ${lw.count} → ${lw1.count} panels`)
  return { ok: true, plan: cur, notice: notices.filter(Boolean).join(' ') || null, changes }
}

/**
 * Every panel the copied formatting would change, except the source: `targets` where the real paste
 * (pasteFormat) succeeds on `plan`, `blocked` where it is refused, with the reason.
 * @returns {{ targets: { wall, panel, role, count, changes: string[], title: string }[],
 *             blocked: { wall, panel, role, count, error: string, title: string }[] }}
 *   role = the target's main cell (where the mark goes); count = the wall's panel count when
 *   offered (a paste after a count change is refused as stale).
 */
export function pasteOffers(plan, source, spec) {
  const targets = []
  const blocked = []
  if (!source) return { targets, blocked }
  const lay0 = computeLayout(plan, spec)
  for (const lw of lay0.walls) {
    const i = lw.index
    if (!plan.walls[i] || plan.walls[i].house || !lw.panels.length) continue
    lw.panels.forEach((p, k) => {
      if (i === source.wall && k === source.panel) return
      const row = mainRowOf(lw, k, spec)
      if (!row) return
      const t = { wall: i, panel: k, role: row.role, count: lw.count }
      const r = pasteOn(plan, lay0, t, source, spec)
      if (r.ok) targets.push({ ...t, changes: r.changes, title: `Panel ${k + 1}: ${r.changes.join(', ') || 'paste'}` })
      else if (!r.same) blocked.push({ ...t, error: r.error, title: `Panel ${k + 1} cannot take it: ${r.error}` })
    })
  }
  return { targets, blocked }
}

/** Panels the copied formatting can be pasted onto (the `targets` of pasteOffers). */
export const pasteTargets = (plan, _layout, source, spec) => pasteOffers(plan, source, spec).targets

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
