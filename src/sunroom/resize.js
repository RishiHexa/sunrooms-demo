/**
 * What the elevation's drag handles change. Pure, INCHES. Nothing new is stored: a handle only
 * produces the same per-panel size overrides the Width / Knee rail / Transom fields set
 * (plan.walls[i].sizes[k] = { width, kneeTop, transomClear }), which then go through
 * choosePanelSizeEdits / choosePanelSizes (sunroom/panelOptions.js) so a drag can never leave the
 * wall broken.
 */

/** Drag / key step: 1/8" in inches, 1 mm in millimetres. */
export const stepFor = (unit) => (unit === 'mm' ? 1 / 25.4 : 1 / 8)

export const snapTo = (v, step) => Math.round(v / step) * step

const EPS = 1e-9

/**
 * Size edits that move the joint between panels k and k + 1 of a laid-out wall by `d` inches
 * (+ = towards the right). Both panels change by equal and opposite amounts and become locked, so
 * the panels after them do not move. A door has a fixed width: next to one, only the other panel
 * changes (and the unlocked panels share what is left). With `d` that snaps back to the current
 * widths there is nothing to store (so a click on a handle never locks anything).
 * @returns {{ ok: true, edits: { k, patch }[] } | { ok: false, error: string }}
 */
export function jointEdits(wall, k, d, step) {
  const a = wall.panels[k]
  const b = wall.panels[k + 1]
  if (!a || !b) return { ok: false, error: 'There is no joint here.' }
  if (a.door && b.door) return { ok: false, error: 'Both panels are doors: a door has a fixed width.' }
  const edits = []
  if (a.door) {
    edits.push({ k: k + 1, width: snapTo(b.width - d, step), was: b.width })
  } else if (b.door) {
    edits.push({ k, width: snapTo(a.width + d, step), was: a.width })
  } else {
    const wa = snapTo(a.width + d, step)
    edits.push({ k, width: wa, was: a.width }, { k: k + 1, width: a.width + b.width - wa, was: b.width })
  }
  if (edits.every((e) => Math.abs(e.width - e.was) < EPS)) return { ok: true, edits: [] }
  return { ok: true, edits: edits.map((e) => ({ k: e.k, patch: { width: e.width } })) }
}

/** Edits that unlock the panels either side of a joint (double-click on its handle). */
export function jointUnlockEdits(wall, k) {
  return [k, k + 1].filter((j) => wall.panels[j] && !wall.panels[j].door && wall.panels[j].locked).map((j) => ({ k: j, patch: { width: null } }))
}

/**
 * Size patch after dragging a rail `dz` inches up (+). The knee height is measured up from the
 * panel bottom, the transom clearance down from the top, so raising the transom shrinks it.
 * A value back at the supplier standard clears the override (null) instead of storing the
 * standard as a "non-standard" size. `null` = nothing to change.
 * @param name 'knee' | 'transom'
 * @param start the value at the start of the drag (what the layout showed)
 * @param snaps values that line up with other panels (railSnapTargets)
 * @param reach how near (inches) a snap value must be to win over the grid
 */
export function railPatch(name, start, dz, step, spec, snaps = [], reach = SNAP_REACH) {
  const field = name === 'knee' ? 'kneeTop' : 'transomClear'
  const standard = name === 'knee' ? spec.kneeRailTopAbovePanelBottom : spec.transomClearFin
  const raw = name === 'knee' ? start + dz : start - dz
  let next = snapTo(raw, step)
  // a rail of another panel (same level, in wall terms) within reach wins over the grid
  let best = null
  for (const c of snaps) {
    const dist = Math.abs(c - raw)
    if (dist <= reach && (best == null || dist < best.dist)) best = { v: c, dist }
  }
  if (best) next = best.v
  if (Math.abs(next - start) < EPS) return null
  return { [field]: Math.abs(next - standard) < EPS ? null : next }
}

/**
 * Size edits for a rail drag / nudge on panels ks (k is the panel being dragged, among ks). Knee
 * rails are level and measured from the same bottom, so one value fits all. Transom clearance is
 * measured from each panel's own top, so on a raked wall the same value would put the transoms at
 * different heights: the dragged panel's new height is applied to the others as the same absolute
 * height (clearance = that panel's reference top - height), keeping them aligned.
 * @returns {{ k, patch }[] | null} null = nothing to change
 */
export function railEdits(wall, ks, k, name, start, dz, step, spec, snaps = [], reach = SNAP_REACH) {
  const patch = railPatch(name, start, dz, step, spec, snaps, reach)
  if (!patch) return null
  if (name !== 'transom' || ks.length < 2) return ks.map((j) => ({ k: j, patch }))
  const tr = (p) => p?.rails.find((r) => r.name === 'transom' && r.fits)
  const me = wall.panels[k]
  const clearNew = patch.transomClear ?? spec.transomClearFin
  const target = tr(me).bodyTop + me.transomClear - clearNew // new body top of the dragged transom
  const edits = []
  for (const j of ks) {
    const p = wall.panels[j]
    const clear = j === k ? clearNew : p.transomClear + tr(p).bodyTop - target
    edits.push({ k: j, patch: { transomClear: Math.abs(clear - spec.transomClearFin) < EPS ? null : clear } })
  }
  return edits
}

/**
 * A rail drag snaps to the same rail of another panel when within this many inches of it. That is
 * the least: on a small drawing the reach grows to SNAP_PX on screen, up to SNAP_REACH_MAX.
 * Pointer feel only, not product values.
 */
export const SNAP_REACH = 1.5
export const SNAP_REACH_MAX = 4
export const SNAP_PX = 12

/** Snap reach in inches where SNAP_PX on screen cover `inches` of the wall (null = not known). */
export const snapReach = (inches) => (Number.isFinite(inches) ? Math.min(SNAP_REACH_MAX, Math.max(SNAP_REACH, Math.abs(inches))) : SNAP_REACH)

/** Numbers (from 1) of the other panels whose rail `name` is drawn at the same height as panel k's. */
export function railInLine(wall, k, name) {
  const top = (p) => p?.rails.find((r) => r.name === name && r.fits)?.bodyTop
  const mine = top(wall.panels[k])
  if (mine == null) return []
  return wall.panels.flatMap((p, j) => (j !== k && top(p) != null && Math.abs(top(p) - mine) < 1e-6 ? [j + 1] : []))
}

/**
 * Size edits that keep every transom where it was after panel widths changed. The stored clearance
 * is measured down from the panel's own top, so under a sloped top a joint that moves would take the
 * transom up or down with it. Under a level top there is nothing to do.
 * @param before the laid-out wall before the change
 * @param after  the laid-out wall after it (same panel count, else nothing is held)
 * @param skip   panels whose transom is not held (it was set on purpose)
 * @returns {{ k, patch: { transomClear } }[]}
 */
export function transomHoldEdits(before, after, spec, skip = []) {
  if (!before || !after || before.panels.length !== after.panels.length) return []
  const edits = []
  after.panels.forEach((p, k) => {
    if (skip.includes(k)) return
    const was = before.panels[k].rails.find((r) => r.name === 'transom' && r.fits)
    const now = p.rails.find((r) => r.name === 'transom')
    if (!was || !now || Math.abs(now.bodyTop - was.bodyTop) < EPS) return
    const clear = p.transomClear + now.bodyTop - was.bodyTop
    edits.push({ k, patch: { transomClear: Math.abs(clear - spec.transomClearFin) < EPS ? null : clear } })
  })
  return edits
}

/**
 * Field values (kneeTop / transomClear of panel k) that put this panel's rail at the same height
 * as the same rail on another panel of the wall, for drag snapping. Heights are compared as the
 * rails' laid-out body tops (absolute z), so on a raked wall the stored clearance differs per panel
 * while the rails line up. Only rails that are drawn (fit) count; panels in `skip` are the ones
 * being dragged.
 * @param wall laid-out wall (layout.walls entry)
 */
export function railSnapTargets(wall, k, name, spec, skip = [k]) {
  const me = wall.panels[k]
  const mine = me?.rails.find((r) => r.name === name)
  if (!mine) return []
  const out = []
  wall.panels.forEach((p, j) => {
    if (skip.includes(j)) return
    const r = p.rails.find((x) => x.name === name && x.fits)
    if (!r) return
    out.push(name === 'knee' ? r.bodyTop - spec.seatBottom : me.transomClear + mine.bodyTop - r.bodyTop)
  })
  return out
}

/**
 * Size edits that put the transoms of panels ks at one height across the wall (new transoms from
 * a split). The target is the transom of a panel NOT in ks when the wall has one (stored panels
 * are never moved); otherwise the lowest transom of ks, which keeps the supplier clearance there
 * and gives the others more. A panel already at the target is left alone; a panel that lands on the
 * supplier standard has its override cleared (null).
 * @returns {{ k, patch: { transomClear } }[]}
 */
export function transomAlignEdits(wall, ks, spec) {
  const has = (p) => p?.rails.find((r) => r.name === 'transom' && r.fits)
  const mine = ks.filter((k) => has(wall.panels[k]))
  if (!mine.length) return []
  const ref = wall.panels.find((p, j) => !ks.includes(j) && has(p))
  const target = ref ? has(ref).bodyTop : Math.min(...mine.map((k) => has(wall.panels[k]).bodyTop))
  const edits = []
  for (const k of mine) {
    const p = wall.panels[k]
    const body = has(p).bodyTop
    if (Math.abs(body - target) < EPS) continue
    const clear = p.transomClear + body - target
    edits.push({ k, patch: { transomClear: Math.abs(clear - spec.transomClearFin) < EPS ? null : clear } })
  }
  return edits
}
