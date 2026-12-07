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
 */
export function railPatch(name, start, dz, step, spec) {
  const field = name === 'knee' ? 'kneeTop' : 'transomClear'
  const standard = name === 'knee' ? spec.kneeRailTopAbovePanelBottom : spec.transomClearFin
  const next = snapTo(name === 'knee' ? start + dz : start - dz, step)
  if (Math.abs(next - start) < EPS) return null
  return { [field]: Math.abs(next - standard) < EPS ? null : next }
}
