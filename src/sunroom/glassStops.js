/**
 * Glass stops (die ACE-339-4125) of every glazed opening — pure, deterministic numeric logic
 * (INCHES). Inputs: the numeric layout (layout.js) and the glass stop section (sections4.json,
 * extracted from the supplier's gs4.json). The cut list measures these members; the 3D builder
 * only draws them.
 *
 * Source: supplier delivery 2026-11-28 (Extracted/john-sunrooms-28-Nov/gs4.py, gs4.json), with
 * the rules written in gs4.py:
 *   - every glazed opening gets four stops, clipped to the frame faces around it;
 *   - horizontal stops run between the vertical frame faces, butt (square) cut;
 *   - vertical stops fit between the horizontal stops: they start and end one stop "reach"
 *     (how far the stop stands out of its face) inside the horizontal faces;
 *   - a top stop under a raked top receiver follows the rake, is cut plumb at the vertical faces,
 *     and the vertical stops under it are cut on the rake, one reach below its face.
 * Reference faces (gs4.py, members4.py; numbers stored with the section, checked at extraction):
 *   receivers  BODY = 1.04462" from the leg tips (the seat line), measured square to the receiver
 *   T04 rails  top face 1.6696" / bottom face 0.625" above the die origin
 *   verticals  the model's body face = fin tip - FIN (0.5804"); our openings are body faces to
 *              panel_builder's fin (0.625"), so the stop face is (0.625 - 0.5804)" inside them.
 *
 * Which openings get stops (supplier email 2026-11-28: "used on openings that have glass";
 * gs4.py: every opening except the door itself):
 *   fixed: every opening.  door: only the opening above a raked door header.  solid: none.
 *   slider / casement: knee and transom openings; the MAIN opening holds the sash and is
 *   ASSUMED to get stops too (gs4.py has no sashes) — those members carry `assumption`.
 */
import { panelTopAt, wallPoint } from './layout.js'

const V = (x, y, z) => ({ x, y, z })
const add = (a, b) => V(a.x + b.x, a.y + b.y, a.z + b.z)
const sub = (a, b) => V(a.x - b.x, a.y - b.y, a.z - b.z)
const mul = (a, k) => V(a.x * k, a.y * k, a.z * k)
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z
const unit = (a) => mul(a, 1 / Math.sqrt(dot(a, a)))
const flat = (p, z = 0) => V(p.x, p.y, z)
const UP = V(0, 0, 1)

export const GLASS_STOP_PART = 'ACE-339'

export const ASSUMED_SASH_STOPS =
  'Assumed: the supplier has not said whether a slider or casement opening gets glass stops in the frame; gs4.py puts them in every opening except doors.'

const OPENING = {
  knee: { code: 'K', label: 'knee opening' },
  main: { code: 'M', label: 'main opening' },
  transom: { code: 'T', label: 'transom opening' },
  'above-door': { code: 'AD', label: 'opening above the door' },
}
const SIDE = { B: 'bottom', T: 'top', L: 'left', R: 'right' }

/**
 * Openings of a panel, bottom to top, with their role (same split as the 3D lites).
 * Returns [] when a rail does not fit (the layout reports that error).
 */
export function panelOpenings(panel) {
  if (panel.rails.some((r) => !r.fits)) return []
  const n = panel.rails.length + 1
  const hasKnee = panel.rails.some((r) => r.name === 'knee')
  return Array.from({ length: n }, (_, j) => {
    let role
    if (panel.door) role = j === 0 ? 'door' : 'above-door'
    else if (panel.type === 'solid') role = 'solid'
    else if (hasKnee) role = ['knee', 'main', 'transom'][j]
    else role = ['main', 'transom'][j]
    return { index: j, role, below: j === 0 ? null : panel.rails[j - 1], above: j === n - 1 ? null : panel.rails[j] }
  })
}

/** Whether an opening gets glass stops, and the assumption behind it (null = supplier rule). */
export function openingGetsStops(panel, role) {
  if (role === 'door' || role === 'solid') return { stops: false, assumption: null }
  if (role === 'knee' && panel.kneeSolid) return { stops: false, assumption: null } // solid knee fill (SK-1): no glass in that opening
  if (role === 'main' && (panel.type === 'slider' || panel.type === 'casement')) return { stops: true, assumption: ASSUMED_SASH_STOPS }
  return { stops: true, assumption: null }
}

/**
 * @param layout computeLayout result
 * @param sections SECTIONS_4SEASON (must contain glassStop)
 * @returns {{ members: object[], problems: object[] }}
 *   members[i] = { wall, panel, opening, side, mark, name, partName, assumption, member }
 *   member = { origin, t, ex, ey, loops, mirrorU, depthAxis, hAxis, vertical, followsRake,
 *              start, end, length } — plan x, plan y, z up; profile (u, v) at origin + u ex + v ey.
 *   problems: openings too small for their stops (not built).
 */
export function computeGlassStops(layout, sections) {
  const gs = sections.glassStop
  if (!gs) throw new Error('The glass stop section is missing: run npm run assets:sections.')
  const spec = layout.spec
  const Z0 = spec.seatBottom
  const F = gs.faces
  const reach = gs.reach
  const inset = spec.finHeight - F.verticalFaceFromFinTip
  const members = []
  const problems = []

  for (const wall of layout.walls) {
    if (!wall.buildable) continue
    const r = flat(wall.right)
    const inw = flat(wall.inward)
    const k = wall.slope
    const stretch = Math.sqrt(1 + k * k)
    const t = unit(add(r, mul(UP, k)))
    const upPerp = unit(sub(UP, mul(r, k)))
    const at = (s, z) => flat(wallPoint(wall, s, 0), z)
    // top receiver face (follows the rake), vertical height at wall-local s
    const topFaceAt = (s) => panelTopAt(wall, s, spec) - F.receiverFromLegTips * stretch
    const W = wall.name.toUpperCase()

    for (const p of wall.panels) {
      const sL = p.s0 + inset
      const sR = p.s1 - inset
      for (const o of panelOpenings(p)) {
        const rule = openingGetsStops(p, o.role)
        if (!rule.stops) continue
        const railOrigin = (rl) => rl.bodyTop - spec.railBodyTop
        // bottom face (level): bottom receiver or the rail below
        const zb = o.below ? railOrigin(o.below) + F.railTopAboveDieOrigin : Z0 + F.receiverFromLegTips
        // top face: the rail above (level) or the top receiver (raked)
        const zt = o.above ? railOrigin(o.above) + F.railBottomAboveDieOrigin : null
        const v0 = zb + reach
        const vTop = (s) => (zt != null ? zt - reach : topFaceAt(s) - reach * stretch)
        const op = OPENING[o.role]
        const where = `${W}-P${p.number}-GS-${op.code}`
        if (Math.min(vTop(sL), vTop(sR)) - v0 <= 1e-6 || sR - sL <= 2 * reach) {
          problems.push({
            wall: wall.index,
            panel: p.number,
            message: `Panel ${p.number}: the ${op.label} is too small for glass stops (they would overlap).`,
          })
          continue
        }
        const add1 = (side, member, position) =>
          members.push({
            wall: wall.index,
            panel: p.number,
            opening: o.role,
            side,
            mark: `${where}-${side}`,
            name: `p${p.number}-gs-${op.code.toLowerCase()}-${side.toLowerCase()}`,
            partName: `Glass stop (${position})`,
            detail: `${op.label}, ${SIDE[side]}`,
            assumption: rule.assumption,
            member: { loops: gs.loops, mirrorU: false, depthAxis: inw, ...member },
          })

        // bottom stop: on the level face, standing up into the opening
        add1('B', { origin: at(sL, zb), t: r, ex: inw, ey: UP, hAxis: UP, vertical: false, start: null, end: null, length: sR - sL }, 'horizontal')
        // top stop
        if (zt != null) {
          add1('T', { origin: at(sL, zt), t: r, ex: inw, ey: mul(UP, -1), hAxis: UP, vertical: false, start: null, end: null, length: sR - sL }, 'horizontal')
        } else {
          add1(
            'T',
            {
              origin: at(sL - 1, topFaceAt(sL - 1)), t, ex: inw, ey: mul(upPerp, -1), hAxis: upPerp, vertical: false, followsRake: true,
              start: { point: at(sL, 0), normal: r }, end: { point: at(sR, 0), normal: r }, length: (sR - sL + 2) * stretch,
            },
            Math.abs(k) > 1e-9 ? 'raked' : 'horizontal',
          )
        }
        // vertical stops between the horizontal ones
        for (const [side, s, dir] of [['L', sL, 1], ['R', sR, -1]]) {
          const end = zt != null ? null : { point: at(s, vTop(s)), normal: upPerp }
          add1(side, {
            origin: at(s, v0), t: UP, ex: inw, ey: mul(r, dir), hAxis: r, vertical: true,
            start: null, end, length: zt != null ? zt - reach - v0 : null,
          }, 'vertical')
        }
      }
    }
  }
  return { members, problems }
}
