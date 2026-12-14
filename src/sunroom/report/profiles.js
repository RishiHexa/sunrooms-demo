/**
 * Die profiles for the drawing set: section loops (sections4.json) as page paths, placed the way
 * the 3D builder and the cut list place them, plus the parts catalogue text.
 *
 * Arcs are written as cubic Béziers (exact to ~1e-4 of the radius), not flattened, and every
 * mapping used here is affine, so a placed profile is the die outline itself.
 */

// ---- loops -> path ------------------------------------------------------------------------------

function circleThrough(a, m, b) {
  const [ax, ay] = a
  const [bx, by] = m
  const [cx, cy] = b
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
  if (Math.abs(d) < 1e-12) return null
  const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d
  const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d
  return { ux, uy, r: Math.hypot(ax - ux, ay - uy) }
}

/** Arc start -> mid -> end as cubic Bézier pieces [[c1, c2, end], ...] in section coordinates. */
export function arcBeziers(p0, pm, p1) {
  const c = circleThrough(p0, pm, p1)
  if (!c) return [[p0, p1, p1]]
  const { ux, uy, r } = c
  const norm = (t) => ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  const t0 = Math.atan2(p0[1] - uy, p0[0] - ux)
  const tm = Math.atan2(pm[1] - uy, pm[0] - ux)
  const t1 = Math.atan2(p1[1] - uy, p1[0] - ux)
  // sweep from t0 to t1 through tm (same rule as build3d.js / cutlist.js)
  let sweep = norm(t1 - t0)
  if (norm(tm - t0) > sweep) sweep -= 2 * Math.PI
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9))
  const step = sweep / n
  const k = (4 / 3) * Math.tan(step / 4)
  const out = []
  for (let i = 0; i < n; i++) {
    const a = t0 + i * step
    const b = a + step
    const P = (t) => [ux + r * Math.cos(t), uy + r * Math.sin(t)]
    const T = (t) => [-Math.sin(t), Math.cos(t)]
    const pa = P(a)
    const pb = i === n - 1 ? p1 : P(b)
    const ta = T(a)
    const tb = T(b)
    out.push([
      [pa[0] + k * r * ta[0], pa[1] + k * r * ta[1]],
      [pb[0] - k * r * tb[0], pb[1] - k * r * tb[1]],
      pb,
    ])
  }
  return out
}

/**
 * Path commands for every loop of a profile, mapped through `map(u, v) -> [x, y]` (page points).
 * Holes come out as separate subpaths: paint with evenOdd.
 */
export function profilePath(loops, map, mirrorU = false) {
  const mu = mirrorU ? -1 : 1
  const m = (p) => map(mu * p[0], p[1])
  const cmds = []
  for (const L of loops) {
    if (!L.segs.length) continue
    cmds.push(['M', ...m(L.segs[0][1])])
    for (const s of L.segs) {
      if (s[0] === 'arc') {
        for (const [c1, c2, e] of arcBeziers([mu * s[1][0], s[1][1]], [mu * s[2][0], s[2][1]], [mu * s[3][0], s[3][1]])) {
          cmds.push(['C', ...map(...c1), ...map(...c2), ...map(...e)])
        }
      } else {
        cmds.push(['L', ...m(s[s.length - 1])])
      }
    }
    cmds.push(['Z'])
  }
  return cmds
}

/** Section bounds after an optional mirror (u negated). */
export function profileBounds(section, mirrorU = false) {
  const b = section.bounds
  return mirrorU ? { minU: -b.maxU, maxU: -b.minU, minV: b.minV, maxV: b.maxV } : { ...b }
}

// ---- placements -------------------------------------------------------------------------------
// A placed member: section point (u, v) -> plan/3D point origin + u*ex + v*ey (u negated when
// mirrorU), extruded along t. Vectors are { x, y, z } (plan x, plan y, z up), as in cutlist.js.

const V = (x, y, z = 0) => ({ x, y, z })
const dot3 = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z

/**
 * Plan section (horizontal cut) of a vertical member: (u, v) -> plan point. Vertical members are
 * prisms along z with ex, ey horizontal, so the cut is the section itself.
 */
export function planPlacement(origin, ex, ey, mirrorU = false) {
  return { origin: V(origin.x, origin.y), ex: V(ex.x, ex.y), ey: V(ey.x, ey.y), mirrorU }
}

/** (u, v) -> plan {x, y} of a plan placement. */
export function planPoint(pl, u, v) {
  const uu = pl.mirrorU ? -u : u
  return { x: pl.origin.x + uu * pl.ex.x + v * pl.ey.x, y: pl.origin.y + uu * pl.ex.y + v * pl.ey.y }
}

/**
 * Vertical cut of a horizontal (or raked) member at wall position s: (u, v) -> { d, z } in the
 * wall section (d = depth from the exterior line, z = height). Exact for any prism: the section
 * point is slid along the extrusion axis t onto the cut plane.
 *   wall: layout wall; m: { origin, ex, ey, t, mirrorU } (3D, as cutlist.js / glassStops.js members)
 */
export function wallCut(wall, m, s) {
  const right = V(wall.right.x, wall.right.y)
  const inward = V(wall.inward.x, wall.inward.y)
  const o = V(wall.origin.x, wall.origin.y)
  const tr = dot3(m.t, right)
  if (Math.abs(tr) < 1e-9) return null // the member runs across the cut: not sliced here
  return (u, v) => {
    const uu = m.mirrorU ? -u : u
    const P = V(m.origin.x + uu * m.ex.x + v * m.ey.x, m.origin.y + uu * m.ex.y + v * m.ey.y, m.origin.z + uu * m.ex.z + v * m.ey.z)
    const along = (P.x - o.x) * right.x + (P.y - o.y) * right.y
    const tau = (s - along) / tr
    const Q = V(P.x + tau * m.t.x, P.y + tau * m.t.y, P.z + tau * m.t.z)
    return { d: (Q.x - o.x) * inward.x + (Q.y - o.y) * inward.y, z: Q.z }
  }
}

// ---- parts catalogue -------------------------------------------------------------------------
// Text from the supplier sources the code already follows (panel_builder.py, members4.py, gs4.py,
// PanelCalcs-4Season.dxf, the 2026-11-28 delivery) and the recorded project decisions. Nothing
// here adds a rule: it describes what the layout, cut list and 3D builder do.

/**
 * Parts shown in the catalogue, in order. `section` = key in sections4.json, drawn in `view`:
 *   'plan'  section in plan (u along the wall, v = depth inward; exterior at the bottom)
 *   'wall'  section in the wall (u = depth from the exterior, v = height; exterior on the left)
 */
export const CATALOGUE = Object.freeze([
  {
    part: 'T05',
    name: 'Top / bottom channel',
    section: 'channelBottom',
    view: 'wall',
    uses: ['Bottom channel: on the floor, full wall length; removed across a door opening', 'Top channel: under the roof, full wall length, follows the rake (same die, turned over)'],
    connects:
      'The panel frames stand between the two channels: vertical members and receivers seat on the channel seat lines. Ends are mitred through an outside corner on the bisector, cut on the house line, or cut square at a straight joint.',
  },
  {
    part: 'T01',
    name: 'Wall channel',
    section: 'wallChannelRight',
    view: 'plan',
    uses: ['Fixed to the house wall at each end of a wall that meets the house'],
    connects: 'Takes the male vertical of the panel next to the house. House allowance W = 1.5" from the house line to the first opening (PanelCalcs).',
  },
  {
    part: 'T02',
    name: 'Male',
    section: 'maleLeft',
    view: 'plan',
    uses: [
      'Left vertical of every panel; also the right vertical of the last panel of a run (M-M)',
      'Bottom receiver and top receiver of every panel (same die)',
    ],
    connects:
      'A vertical male enters the female of the panel to its left, a corner post or a wall channel. Receivers run body face to body face across the opening and are coped round the vertical fins; a door has no bottom receiver.',
  },
  {
    part: 'T03',
    name: 'Female',
    section: 'femaleRight',
    view: 'plan',
    uses: ['Right vertical of a panel (M-F)'],
    connects: 'Takes the male of the next panel. Openings either side of the joint are P = 1.5" apart (PanelCalcs). At a straight joint it takes the next wall\'s first male (S180-2).',
  },
  {
    part: 'T04',
    name: 'Horizontal',
    section: 'rail',
    view: 'wall',
    uses: ['Knee rail: top of body 25.125" above the panel bottom', '3V transom rail: top fin 10" below the top receiver fin', 'Raked door header: 1" below the top receiver fin'],
    connects: 'Runs body face to body face between the panel verticals and is coped round their fins (panel_builder.py). Splits the panel into its lites.',
  },
  {
    part: 'CornerPost',
    name: 'Corner post (90°)',
    section: 'cornerPost',
    view: 'plan',
    uses: ['Outside post at every 90° corner'],
    connects: 'Takes the male verticals of both walls. Corner allowance C = 5.514" from the outside corner to the first opening on each wall (PanelCalcs). Cut flat at the lower top seat line of the two walls.',
  },
  {
    part: 'InsideCorner',
    name: 'Inside corner (90°)',
    section: 'insideCorner',
    view: 'plan',
    uses: ['Inside of every 90° corner, with the corner post'],
    connects: 'Closes the room side of the corner post; same length as the post.',
  },
  {
    part: 'AS35877',
    name: '45° corner skin',
    section: 'cornerSkin45',
    view: 'plan',
    uses: ['Outside skin of a 45° corner (135° between the walls)'],
    connects: 'Takes the male verticals of both walls, with the inside clip. Allowance and lengths are ASSUMED (A45-1, A45-4): see the notes.',
  },
  {
    part: 'Clip45',
    name: '45° corner inside clip',
    section: 'cornerClip45',
    view: 'plan',
    uses: ['Inside of a 45° corner, with the AS35877 skin'],
    connects: 'Shown in the supplier assembly drawing without a die number; "Clip45" is a placeholder (A45-2).',
  },
  {
    part: 'ACE-339',
    name: 'Glass stop',
    section: 'glassStop',
    view: 'wall',
    uses: ['Four stops around every glazed opening (gs4.py); none on solid panels or the door itself'],
    connects:
      'Clips against the frame faces round the opening. Horizontal stops run between the vertical faces, butt cut; vertical stops fit between the horizontal stops; under a raked top receiver the top stop follows the rake.',
  },
])

/** Roof edge members: drawn for reference only (the roof is not in the cut list yet). */
export const ROOF_CATALOGUE = Object.freeze([
  { part: 'A64048', name: 'Roof back channel', section: 'roofBackChannel', view: 'roof', uses: ['Along the house wall, under the high end of the roof panels'], connects: 'Holds the roof panels at the house. Roof members are not in the cut list yet.' },
  { part: 'GF50', name: 'Gutter', section: 'roofGutter', view: 'roof', uses: ['Along the low (front) edge of a Studio (single-slope) roof; the eaves of an A-frame roof'], connects: 'Takes the low end of the roof panels. Roof members are not in the cut list yet.' },
  { part: 'A66048', name: 'Roof fascia', section: 'roofFasciaLeft', view: 'roof', uses: ['Along the roof sides, over the panel edges'], connects: 'Covers the side edge of the roof panel run. Roof members are not in the cut list yet.' },
])
