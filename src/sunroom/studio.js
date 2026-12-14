/**
 * A-frame roof plan steps (pure; plans in, plans out). The file and function names keep the old
 * name "Studio" (stored key 'studio'); the supplier calls this room the A-frame (2026-12-11).
 * The heights and their assumptions live in
 * layout.js / spec.studio; this file only puts the peak joint where the layout needs it.
 *
 * A Studio room's walls each keep one straight rake, so a wall that crosses the ridge is an error
 * in the layout (layout.studio.crossings). placePeakJoints resolves each crossing:
 *   - if one end of that wall is already a straight joint (180°) that is not on the ridge (e.g. the
 *     room was resized after the joint was placed), that joint is moved onto the ridge, so the two
 *     halves keep their stored panel choices;
 *   - otherwise the wall is split at the ridge (geometry splitWallAt: both halves keep the wall's
 *     orientation; panel choices of a split wall are not carried over, as splitWall).
 * The joint is then built as the A-frame peak joint (AF-3, a straight panel joint).
 */
import { clonePlan, interiorAngle, moveVertex, setRoofStyle, splitWallAt } from '../floorplan/geometry.js'
import { computeLayout } from './layout.js'

const ANGLE_TOL_DEG = 1e-4

/** Switch the plan to a Studio roof and put peak joints on the ridge. */
export function applyStudioRoof(plan, spec) {
  const r = setRoofStyle(plan, 'studio')
  if (!r.ok) return r
  return placePeakJoints(r.plan, spec)
}

/**
 * Resolve every wall that crosses the Studio ridge (see the file comment).
 * @returns {{ ok: true, plan, notice: string|null } | { ok: false, error: string }}
 */
export function placePeakJoints(plan, spec) {
  if (plan.roof?.style !== 'studio') return { ok: false, error: 'The roof is not an A-frame roof.' }
  let p = clonePlan(plan)
  const done = []
  // each pass resolves one crossing (indices change after a split); a room has very few
  for (let pass = 0; pass < plan.vertices.length + 2; pass++) {
    const lay = computeLayout(p, spec)
    const c = lay.studio?.crossings?.[0]
    if (!c) return { ok: true, plan: p, notice: done.length ? done.join(' ') : null }
    const name = lay.walls.find((w) => w.index === c.wall)?.name ?? 'A'
    const n = p.vertices.length
    // an existing straight joint at either end of the crossing wall, off the ridge: move it
    let moved = null
    for (const v of [c.wall, (c.wall + 1) % n]) {
      if (Math.abs(interiorAngle(p, v) - 180) > ANGLE_TOL_DEG) continue
      const m = moveVertex(p, v, c.point)
      if (!m.ok) continue
      const after = computeLayout(m.plan, spec)
      // the move must keep the joint straight and leave no wall crossing where this one did
      if (Math.abs(interiorAngle(m.plan, v) - 180) > ANGLE_TOL_DEG) continue
      if ((after.studio?.crossings?.length ?? 0) >= lay.studio.crossings.length) continue
      moved = m.plan
      break
    }
    if (moved) {
      p = moved
      done.push(`The straight joint at the end of the ${name} wall was moved onto the ridge.`)
      continue
    }
    const hadChoices = !!(p.walls[c.wall].windows || p.walls[c.wall].sizes || p.walls[c.wall].panels != null)
    const s = splitWallAt(p, c.wall, c.point)
    if (!s.ok) return { ok: false, error: `${name} wall: ${s.error}` }
    p = s.plan
    done.push(`The ${name} wall was split at the ridge (peak joint)${hadChoices ? '; its panel choices were cleared' : ''}.`)
  }
  return { ok: false, error: 'Could not put the peak joints on the ridge.' }
}
