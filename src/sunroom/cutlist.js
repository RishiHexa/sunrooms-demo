/**
 * Cut list (parts list) of the wall frame — pure, deterministic numeric logic (INCHES, degrees).
 *
 * Inputs: the numeric layout (layout.js) and the supplier die sections (sections4.json loops).
 * Nothing here reads 3D meshes, rendered geometry or UI state; the 3D viewer only consumes the
 * result (to isolate a part and draw its dimension).
 *
 * Each member is described the way the 3D builder places it (same origin, axis and end planes,
 * which follow the supplier sources), and its cut is computed from the exact die profile:
 *   - fibre length  = distance along the member axis between the two end planes, for a point of
 *                     the profile. The profile's extremes are found exactly (vertices and arc
 *                     extremes), never from a bounding box.
 *   - Running length = longest fibre (long point to long point); Short point = shortest fibre.
 *   - Angle (saw style): 90° = square cut. Measured on the profile face it shows on:
 *       'Depth'    angle runs across the wall depth (plan mitre, e.g. channels at a corner)
 *       'Height'   angle runs in the wall plane (rake bevel, e.g. vertical tops, raked receivers)
 *       'Compound' both: Angle = depth-face angle, Bevel = height-face angle
 *       'Square'   90°
 *   - End 1 = bottom of a vertical member; LEFT end (seen from outside) of a horizontal or
 *     raked member. End 2 = top / right end.
 *
 * Sources of the member rules (see spec4season.js for the constants):
 *   panel_builder.py   receivers and T04 rails run body face to body face (= opening width) and are
 *                      coped round the vertical fins; a raked top receiver is cut plumb at both
 *                      body faces; vertical tops are cut to the rake; bottoms are square.
 *   members4.py        channels are mitred through the outside corner (plan bisector) and cut on
 *                      the house line; the bottom channel is removed across a door opening;
 *                      corner post / inside corner are cut flat.
 *   gs4.py             glass stops (ACE-339) of every glazed opening: see glassStops.js.
 * Members of walls that are not buildable are not listed (the layout reports those errors).
 * The roof is not in this list yet.
 */
import { panelTopAt, wallPoint, wallTopAt } from './layout.js'
import { overrideNotes } from './panelLimits.js'
import { ASSUMED_SASH_STOPS, computeGlassStops, GLASS_STOP_PART } from './glassStops.js'

/**
 * Version of the cut-list rules, shown on the parts list and in the export, so a sheet can be
 * traced to the rules that produced it.
 *   1  2026-12-02  wall frame members, corners
 *   2  2026-12-03  + glass stops (ACE-339, gs4.py); frame rows unchanged
 *   3  2026-12-03  + 45° corners (AS35877 skin, inside clip): PROVISIONAL, the list is blocked
 *                  for export while any corner is provisional; rooms with only 90° corners
 *                  give the same rows as v2
 *   4  2026-12-07  45° corners on ASSUMED values (spec corner45.status 'assumed', decision
 *                  2026-12-07): exportable; every row that depends on an assumption names its id
 *                  (A45-n) in Assumption, the full text is in the notes. Lengths and angles are
 *                  the same as v3; rooms with only 90° corners give the same rows as v3.
 *                  status 'provisional' still blocks the export exactly as in v3.
 *   5  2026-12-07  + straight joints (180°, spec straightJoint, decision 2026-12-07): two walls in
 *                  line joined as a panel joint, no post; channels cut square at the joint; rows
 *                  on those walls name S180-n in Assumption. Rooms without a 180° joint give the
 *                  same rows as v4 (before v5 such rooms were refused, nothing was listed).
 *   6  2026-12-07  + Studio roof (plan.roof.style 'studio', spec studio, decision 2026-12-07):
 *                  wall heights follow the gable (side walls level, front rising to the ridge),
 *                  the peak is a straight panel joint; every row of a Studio room names ST-1 (and
 *                  ST-2 while the default heights are used), rows on the walls meeting at the peak
 *                  also ST-3. The members and their cut rules are the same as v5. Lean-to rooms give
 *                  the same rows as v5 (before v6 a Studio room did not exist).
 *   7  2026-12-14  Naming only (supplier correction 2026-12-11): the room built in v6 as "Studio"
 *                  is the supplier's A-frame. Its assumption ids ST-1, ST-2, ST-3 are now AF-1,
 *                  AF-2, AF-3 with the same values, and its row and note texts say "A-frame". Lengths,
 *                  angles, quantities and parts are the same as v6 for every room; lean-to rooms
 *                  (the supplier's "Studio") give the same rows as v6.
 *   8  2026-12-17  + solid knee fill (stored option kneeSolid, assumption SK-1): the knee opening of
 *                  that panel is filled solid and gets no glass stops. ONLY a plan with at least one
 *                  solid knee is labelled v8 (CUTLIST_RULES_VERSION_SOLID_KNEE); every other plan gives
 *                  the same rows AND the same v7 label as before. Frame members are unchanged.
 *   (no new version for per-plan panel width limit overrides, plan.panelLimits: a plan without an
 *   override gives the same rows AND the same version label as before; a plan with one carries a
 *   "CHANGED PANEL WIDTH LIMIT" note in the cut list notes instead.)
 */
export const CUTLIST_RULES_VERSION = 7
/** Label of a cut list whose plan has a solid knee fill (see the version table). */
export const CUTLIST_RULES_VERSION_SOLID_KNEE = 8

/** Part id of the 45° corner's inside clip: the supplier drawing gives it no die number. */
export const CLIP45_PART = 'Clip45'

const EPS = 1e-9
const SQUARE_TOL_DEG = 1e-6

// ---- 3D vectors (plan x, plan y, z up) --------------------------------------------------------
const V = (x, y, z) => ({ x, y, z })
const add = (a, b) => V(a.x + b.x, a.y + b.y, a.z + b.z)
const sub = (a, b) => V(a.x - b.x, a.y - b.y, a.z - b.z)
const mul = (a, k) => V(a.x * k, a.y * k, a.z * k)
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z
const len = (a) => Math.sqrt(dot(a, a))
const unit = (a) => mul(a, 1 / len(a))
const flat = (p, z = 0) => V(p.x, p.y, z) // plan point/direction -> 3D
const UP = V(0, 0, 1)
const deg = (rad) => (rad * 180) / Math.PI

// ---- exact extremes of a linear function over a die profile -----------------------------------

/**
 * Min / max of a*u + b*v over every loop of a profile (line ends and true arc extremes), with the
 * profile point (u, v) where each is reached (u already negated when mirrorU).
 */
export function profileExtremes(loops, a, b, mirrorU = false) {
  const mu = mirrorU ? -1 : 1
  let min = Infinity
  let max = -Infinity
  let minAt = null
  let maxAt = null
  const take = (u, v) => {
    const val = a * u + b * v
    if (val < min) [min, minAt] = [val, [u, v]]
    if (val > max) [max, maxAt] = [val, [u, v]]
  }
  for (const L of loops) {
    for (const s of L.segs) {
      for (const p of s.slice(1)) take(mu * p[0], p[1])
      if (s[0] === 'arc') {
        const m = (p) => [mu * p[0], p[1]]
        for (const [u, v] of arcExtremePoints(m(s[1]), m(s[2]), m(s[3]), a, b)) take(u, v)
      }
    }
  }
  return { min, max, minAt, maxAt }
}

/** Points of the arc (start, mid, end) where a*u + b*v is extreme (interior of the sweep only). */
function arcExtremePoints(p0, pm, p1, a, b) {
  const [ax, ay] = p0
  const [bx, by] = pm
  const [cx, cy] = p1
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
  if (Math.abs(d) < 1e-12) return [] // collinear: the end points already count
  const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d
  const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d
  const r = Math.hypot(ax - ux, ay - uy)
  const norm = (t) => ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  const t0 = Math.atan2(ay - uy, ax - ux)
  const tm = Math.atan2(by - uy, bx - ux)
  const t1 = Math.atan2(cy - uy, cx - ux)
  // sweep from t0 to t1 through tm (same rule as the 3D section builder)
  let sweep = norm(t1 - t0)
  if (norm(tm - t0) > sweep) sweep -= 2 * Math.PI
  const onArc = (t) => (sweep >= 0 ? norm(t - t0) <= sweep + 1e-12 : norm(t0 - t) <= -sweep + 1e-12)
  if (Math.hypot(a, b) < 1e-15) return []
  return [Math.atan2(b, a), Math.atan2(-b, -a)].filter(onArc).map((t) => [ux + r * Math.cos(t), uy + r * Math.sin(t)])
}

// ---- one member ---------------------------------------------------------------------------------

/**
 * Cut of a prismatic member.
 * m = { origin, t, ex, ey, loops, mirrorU, length, start, end, hAxis, vertical }
 *   profile point (u, v) sits at origin + u*ex + v*ey (u negated when mirrorU), extruded along t.
 *   start / end: cut plane {point, normal}, or null = square at 0 / `length` along t.
 *   hAxis: in-wall-plane section axis used to name the height-face long point.
 */
export function memberCut(m) {
  const w = m.depthAxis
  const h = m.hAxis
  // tau(u, v) = c + a*u + b*v  for each end
  const endLinear = (plane, fallback) => {
    if (!plane) return { c: fallback, a: 0, b: 0, n: null }
    const nt = dot(plane.normal, m.t)
    if (Math.abs(nt) < 1e-9) throw new Error('Cut plane is parallel to the member axis.')
    return {
      c: dot(plane.normal, sub(plane.point, m.origin)) / nt,
      a: -dot(plane.normal, m.ex) / nt,
      b: -dot(plane.normal, m.ey) / nt,
      n: plane.normal,
    }
  }
  const s = endLinear(m.start, 0)
  const e = endLinear(m.end, m.length)
  const fibre = profileExtremes(m.loops, e.a - s.a, e.b - s.b, m.mirrorU)
  const c = e.c - s.c
  const running = c + fibre.max
  const short = c + fibre.min
  if (!(short > 0)) throw new Error('Member has no positive length.')

  const describe = (end, isStart) => {
    if (!end.n) return { orientation: 'Square', angle: 90, bevel: null, longPoint: null }
    let n = end.n
    if (dot(n, m.t) < 0) n = mul(n, -1)
    const nt = dot(n, m.t)
    const nw = dot(n, w)
    const nh = dot(n, h)
    const dDev = deg(Math.atan2(Math.abs(nw), nt))
    const hDev = deg(Math.atan2(Math.abs(nh), nt))
    const hasD = dDev > SQUARE_TOL_DEG
    const hasH = hDev > SQUARE_TOL_DEG
    // tau grows with depth when d(tau)/dw > 0; the start's long point is at the smallest tau,
    // the end's long point at the largest.
    const dTauDw = -nw / nt
    const dTauDh = -nh / nt
    const sideW = (dTauDw > 0) === isStart ? 'exterior' : 'interior'
    const hPos = (dTauDh > 0) !== isStart
    const sideH = m.vertical ? (hPos ? 'right' : 'left') : hPos ? 'top' : 'bottom'
    const lp = [hasD ? sideW : null, hasH ? sideH : null].filter(Boolean).join(' + ')
    if (hasD && hasH) return { orientation: 'Compound', angle: 90 - dDev, bevel: 90 - hDev, longPoint: lp }
    if (hasD) return { orientation: 'Depth', angle: 90 - dDev, bevel: null, longPoint: lp }
    if (hasH) return { orientation: 'Height', angle: 90 - hDev, bevel: null, longPoint: lp }
    return { orientation: 'Square', angle: 90, bevel: null, longPoint: null }
  }
  const end1 = describe(s, true)
  const end2 = describe(e, false)
  const orientation = end1.orientation === end2.orientation
    ? end1.orientation
    : end1.orientation === 'Square' ? end2.orientation
      : end2.orientation === 'Square' ? end1.orientation
        : `${end1.orientation} / ${end2.orientation}`

  // the long-point fibre itself, for the 3D dimension line (visual consumer)
  const [lu, lv] = fibre.maxAt
  const p = add(add(m.origin, mul(m.ex, lu)), mul(m.ey, lv))
  return {
    runningLength: running,
    shortPoint: short,
    end1,
    end2,
    orientation,
    line: { from: add(p, mul(m.t, s.c + s.a * lu + s.b * lv)), to: add(p, mul(m.t, e.c + e.a * lu + e.b * lv)) },
  }
}

// ---- the list -------------------------------------------------------------------------------------

const PART_NAMES = {
  T01: 'Wall channel',
  T02: 'Male',
  T03: 'Female',
  T04: 'Horizontal',
  T05: 'Top / bottom channel',
  CornerPost: 'Corner post',
  InsideCorner: 'Inside corner',
  AS35877: '45° corner skin',
  [CLIP45_PART]: '45° corner inside clip (no die number)',
  [GLASS_STOP_PART]: 'Glass stop',
}

/**
 * @param layout computeLayout result
 * @param sections SECTIONS_4SEASON (die loops)
 * @returns {{ ok: boolean, blocked: string|null, rows: object[], notes: string[] }}
 *   rows: one per physical piece, in wall order, End 1 / End 2 as documented above.
 */
export function computeCutList(layout, sections) {
  const spec = layout.spec
  const rows = []
  const notes = [
    'Roof members (panels, gutter, back channel, fascias, wedge) are not in this list yet.',
    'Receivers and T04 rails run body face to body face (the opening width) and are coped round the vertical fins at both ends (panel_builder.py); the cope is not an angle and is not shown in the angles.',
    'Compound ends: Angle is measured on the depth face, Bevel on the height face. The saw setting depends on how the profile is laid on the saw; confirm with the supplier.',
  ]
  if (!layout.house) return { ok: false, blocked: 'The layout has no house wall.', rows, notes, rulesVersion: CUTLIST_RULES_VERSION }
  const plan = layout.planRef
  const Z0 = spec.seatBottom
  const stops = computeGlassStops(layout, sections)
  notes.push(
    'Glass stops (ACE-339) follow gs4.py (supplier, 2026-11-28): horizontal stops run between the vertical frame faces, butt cut; vertical stops fit between them; a raked top stop is cut plumb and the vertical stops under it are cut on the rake.',
    'Solid panels and door openings get no glass stops; the opening above a raked door header does (gs4.py).',
  )
  for (const o of overrideNotes(spec)) notes.push(`CHANGED PANEL WIDTH LIMIT, not the supplier value: ${o}. Panel counts and widths in this list follow from it; confirm with the supplier.`)
  if (stops.members.some((m) => m.assumption)) notes.push(`${ASSUMED_SASH_STOPS} Rows marked "assumed".`)
  const solidKnees = layout.walls.flatMap((w) => w.panels.filter((p) => p.kneeSolid).map((p) => `${w.name} wall panel ${p.number}`))
  if (solidKnees.length) {
    notes.push(
      `SK-1 (assumed): the knee opening of ${solidKnees.join(', ')} is filled solid, as a Solid panel is, and gets no glass stops. The supplier files have no part or price for a solid knee fill; confirm with the supplier. Frame members are unchanged. Cut list rules v${CUTLIST_RULES_VERSION_SOLID_KNEE}.`,
    )
  }
  for (const pr of stops.problems) notes.push(`${layout.walls.find((w) => w.index === pr.wall)?.name ?? 'Wall'} wall, ${pr.message}`)
  const provisional = layout.provisional ?? []
  if (layout.corners.some((c) => c.kind === '45')) {
    notes.push(
      '45° corners: AS35877 skin and inside clip (no die number) from the supplier assembly drawing (2026-11-28). They run from the bottom seat line to the lower top seat line of the two walls, the rule used for the 90° corner post; not confirmed for 45°.',
      '45° corners: bottom and top channels are mitred through the corner on the bisector, as at 90° corners; how the channels finish at a 45° corner is not confirmed by the supplier.',
    )
  }
  for (const pv of provisional) notes.push(`NOT FOR PRODUCTION. ${pv.message}`)
  // Assumed 45° corners: the register (spec.corner45.assumptions) in full, once per sheet.
  const c45 = spec.corner45
  const anyAssumed = layout.corners.some((c) => c.assumed)
  if (anyAssumed) {
    for (const a of c45.assumptions) notes.push(`ASSUMED ${a.id} (${a.topic}; decided ${c45.decided}, review with the supplier): ${a.text}`)
  }
  /** Assumption cell text for the given A45 ids. */
  const assumed45 = (ids) =>
    `Assumed ${ids.map((id) => `${id} (${c45.assumptions.find((a) => a.id === id)?.topic ?? 'see notes'})`).join(', ')}: 45° corner values not given by the supplier; see notes.`
  const joinAssumptions = (...xs) => xs.filter(Boolean).join(' ') || null
  // Assumed straight joints (180°): the register (spec.straightJoint.assumptions), once per sheet.
  const sj = spec.straightJoint
  if (layout.corners.some((c) => c.kind === '180' && c.straightAssumed)) {
    for (const a of sj.assumptions) notes.push(`ASSUMED ${a.id} (${a.topic}; decided ${sj.decided}, review with the supplier): ${a.text}`)
  }
  /** Assumption cell text for the given S180 ids. */
  const assumed180 = (ids) =>
    `Assumed ${ids.map((id) => `${id} (${sj.assumptions.find((a) => a.id === id)?.topic ?? 'see notes'})`).join(', ')}: straight (180°) joint values not given by the supplier; see notes.`
  // A-frame roof on assumed values (spec.studio): the register once per sheet; AF ids per row.
  const st = layout.studio?.assumed ? spec.studio : null
  if (st) {
    for (const a of st.assumptions) {
      if (a.id === 'AF-2' && !layout.studio.ids.includes('AF-2')) continue // heights entered: not used
      if (a.id === 'AF-3' && !layout.studio.peakJoints.length) continue // no peak joint in this room
      notes.push(`ASSUMED ${a.id} (${a.topic}; decided ${st.decided}, review with the supplier): ${a.text}`)
    }
  }
  /** Assumption cell text for the given AF ids. */
  const assumedAF = (ids) =>
    `Assumed ${ids.map((id) => `${id} (${st.assumptions.find((a) => a.id === id)?.topic ?? 'see notes'})`).join(', ')}: A-frame roof values not given by the supplier; see notes.`

  /** End plane of a wall at a corner (mitre through the outside corner) or the house line. */
  function endPlane(wall, which) {
    const end = which === 'left' ? wall.leftEnd : wall.rightEnd
    if (end.kind === 'house') {
      const h = layout.house
      return { point: flat(h.origin), normal: flat({ x: -h.eout.x, y: -h.eout.y }) }
    }
    // straight joint (180°): square cut through the plan corner (S180-3)
    if (end.cornerKind === '180') return { point: flat(plan.vertices[end.vertex]), normal: flat(wall.right) }
    const n = plan.vertices.length
    const Vx = plan.vertices[end.vertex]
    const P = plan.vertices[(end.vertex - 1 + n) % n]
    const N = plan.vertices[(end.vertex + 1) % n]
    const u1 = unit(flat({ x: P.x - Vx.x, y: P.y - Vx.y }))
    const u2 = unit(flat({ x: N.x - Vx.x, y: N.y - Vx.y }))
    const b = unit(add(u1, u2))
    return { point: flat(Vx), normal: V(-b.y, b.x, 0) }
  }

  const wallPush = new Map() // wall index -> its row pusher (glass stops are listed after the corners)
  const sortedWalls = [...layout.walls].sort((a, b) => wallOrder(a.name) - wallOrder(b.name) || a.name.localeCompare(b.name))
  for (const wall of sortedWalls) {
    if (!wall.buildable) continue
    const r = flat(wall.right)
    const inw = flat(wall.inward)
    const k = wall.slope
    const stretch = Math.sqrt(1 + k * k)
    const t = unit(add(r, mul(UP, k))) // along the rake
    const upPerp = unit(sub(UP, mul(r, k)))
    const at = (s, z) => flat(wallPoint(wall, s, 0), z)
    const raked = Math.abs(k) > 1e-9
    const leftCut = endPlane(wall, 'left')
    const rightCut = endPlane(wall, 'right')
    const topSeat = { point: at(0, panelTopAt(wall, 0, spec)), normal: unit(sub(UP, mul(r, k))) }
    const floor = { point: at(0, Z0), normal: UP }
    const W = wall.name.toUpperCase()
    const EXT = 8 // start the axis outside the wall, the end planes do the cutting

    // Walls ending at an assumed 45° corner: every opening width depends on the allowance
    // (A45-1); a member cut by the corner's mitre plane also depends on the channel finish (A45-3).
    const assumedLeft = wall.leftEnd.kind === 'corner' && wall.leftEnd.assumed
    const assumedRight = wall.rightEnd.kind === 'corner' && wall.rightEnd.assumed
    // Walls ending at an assumed straight joint: every opening width depends on S180-1; a member
    // cut at the joint on S180-3; the vertical that meets the next wall's panel on S180-2.
    const straightLeft = wall.leftEnd.cornerKind === '180' && wall.leftEnd.straightAssumed
    const straightRight = wall.rightEnd.cornerKind === '180' && wall.rightEnd.straightAssumed
    const jointVerticals = new Set([
      ...(straightLeft && wall.panels.length ? [`wall-${wall.index}/p${wall.panels[0].number}-left-male`] : []),
      ...(straightRight && wall.panels.length ? [`wall-${wall.index}/p${wall.panels[wall.panels.length - 1].number}-right-female`] : []),
    ])
    const push = (row, member) => {
      const cut = memberCut(member)
      let extra = {}
      if (assumedLeft || assumedRight) {
        const atCorner = (assumedLeft && member.start === leftCut) || (assumedRight && member.end === rightCut)
        extra = { assumption: joinAssumptions(row.assumption, assumed45(atCorner ? ['A45-1', 'A45-3'] : ['A45-1'])) }
      }
      if (straightLeft || straightRight) {
        const atJoint = (straightLeft && member.start === leftCut) || (straightRight && member.end === rightCut)
        const ids = ['S180-1', ...(jointVerticals.has(row.meshKey) ? ['S180-2'] : []), ...(atJoint ? ['S180-3'] : [])]
        extra = { assumption: joinAssumptions(extra.assumption ?? row.assumption, assumed180(ids)) }
      }
      if (st) {
        // every row of an A-frame room (AF-1, AF-2); walls at the peak joint: opening widths (AF-3)
        const ids = [...layout.studio.ids, ...(wall.leftEnd.peakJoint || wall.rightEnd.peakJoint ? ['AF-3'] : [])]
        extra = { assumption: joinAssumptions(extra.assumption ?? row.assumption, assumedAF(ids)) }
      }
      rows.push({
        wall: wall.index,
        wallName: wall.name,
        qty: 1,
        ...row,
        ...extra,
        position: member.vertical ? 'Vertical' : raked && member.followsRake ? 'Raked' : 'Horizontal',
        runningLength: cut.runningLength,
        shortPoint: cut.shortPoint,
        angle1: cut.end1.angle,
        angle2: cut.end2.angle,
        bevel1: cut.end1.bevel,
        bevel2: cut.end2.bevel,
        orientation: cut.orientation,
        end1: cut.end1,
        end2: cut.end2,
        // visual consumers only (3D dimension line): the long-point fibre, plan x/y + z up
        line: cut.line,
      })
    }
    const horizontalMember = (o, along, upAxis, loops, extra) => ({
      origin: o, t: along, ex: inw, ey: upAxis, loops, mirrorU: false, depthAxis: inw, hAxis: upAxis, vertical: false, ...extra,
    })
    const verticalMember = (s, loops, mirrorU, extra) => ({
      origin: at(s, Z0), t: UP, ex: r, ey: inw, loops, mirrorU, depthAxis: inw, hAxis: r, vertical: true,
      start: floor, end: topSeat, ...extra,
    })

    // bottom channel: one piece, or pieces either side of each door opening
    {
      const cuts = [[-EXT, leftCut], ...wall.bottomChannelGaps.flatMap(([g0, g1]) => [[g0, null], [g1, null]]), [wall.length + EXT, rightCut]]
      const pieces = []
      for (let j = 0; j < cuts.length; j += 2) if (cuts[j + 1][0] - cuts[j][0] >= 1e-6) pieces.push([cuts[j], cuts[j + 1]])
      pieces.forEach(([[a, aCut], [b, bCut]], j) => {
        const sq = (s) => ({ point: at(s, 0), normal: r })
        push(
          {
            mark: `${W}-BC${pieces.length > 1 ? `-${j + 1}` : ''}`,
            part: 'T05',
            partName: pieces.length > 1 ? `Bottom channel (piece ${j + 1} of ${pieces.length})` : 'Bottom channel',
            panel: null,
            meshKey: `wall-${wall.index}/${pieces.length > 1 ? `bottom-channel-${j + 1}` : 'bottom-channel'}`,
          },
          horizontalMember(at(a, 0), r, UP, sections.channelBottom.loops, { start: aCut ?? sq(a), end: bCut ?? sq(b), length: b - a }),
        )
      })
    }
    // top channel (follows the rake)
    push(
      { mark: `${W}-TC`, part: 'T05', partName: 'Top channel', panel: null, meshKey: `wall-${wall.index}/top-channel` },
      horizontalMember(at(-EXT, wallTopAt(wall, -EXT)), t, upPerp, sections.channelTop.loops, {
        start: leftCut, end: rightCut, length: (wall.length + 2 * EXT) * stretch, followsRake: true,
      }),
    )

    // house-end wall channels
    for (const which of ['left', 'right']) {
      const end = which === 'left' ? wall.leftEnd : wall.rightEnd
      if (end.kind !== 'house') continue
      push(
        {
          mark: `${W}-WC-${which === 'left' ? 'L' : 'R'}`,
          part: 'T01',
          partName: `Wall channel (${which})`,
          panel: null,
          meshKey: `wall-${wall.index}/wall-channel-${which}`,
        },
        verticalMember(which === 'left' ? 0 : wall.length, sections.wallChannelRight.loops, which === 'left', {}),
      )
    }

    // panels
    for (const p of wall.panels) {
      const n = p.number
      const P = `${W}-P${n}`
      const key = (name) => `wall-${wall.index}/p${n}-${name}`
      push(
        { mark: `${P}-ML`, part: 'T02', partName: 'Left male vertical', panel: n, meshKey: key('left-male') },
        verticalMember(p.s0 - spec.maleBody, sections.maleLeft.loops, false, {}),
      )
      if (p.right === 'T02') {
        push(
          { mark: `${P}-MR`, part: 'T02', partName: 'Right male vertical', panel: n, meshKey: key('right-male') },
          verticalMember(p.s1 + spec.maleBody, sections.maleLeft.loops, true, {}),
        )
      } else {
        push(
          { mark: `${P}-FR`, part: 'T03', partName: 'Right female vertical', panel: n, meshKey: key('right-female') },
          verticalMember(p.s1 + spec.femaleBody, sections.femaleRight.loops, false, {}),
        )
      }
      if (p.bottomReceiver) {
        push(
          { mark: `${P}-RCV-B`, part: 'T02', partName: 'Bottom receiver', panel: n, meshKey: key('receiver-bottom'), coped: true },
          horizontalMember(at(p.s0, Z0), r, UP, sections.receiverBottom.loops, { start: null, end: null, length: p.s1 - p.s0 }),
        )
      }
      // top receiver: along the rake, cut plumb at both body faces
      push(
        { mark: `${P}-RCV-T`, part: 'T02', partName: 'Top receiver', panel: n, meshKey: key('receiver-top'), coped: true },
        horizontalMember(at(p.s0 - 1, panelTopAt(wall, p.s0 - 1, spec)), t, upPerp, sections.receiverTop.loops, {
          start: { point: at(p.s0, 0), normal: r },
          end: { point: at(p.s1, 0), normal: r },
          length: (p.s1 - p.s0 + 2) * stretch,
          followsRake: true,
        }),
      )
      const railLabel = { knee: 'Knee rail', transom: 'Transom rail', 'door-header': 'Door header' }
      const railMark = { knee: 'KR', transom: 'TR', 'door-header': 'DH' }
      for (const rl of p.rails) {
        if (!rl.fits) continue // reported as a layout error; not built
        push(
          { mark: `${P}-${railMark[rl.name]}`, part: 'T04', partName: railLabel[rl.name], panel: n, meshKey: key(`${rl.name}-rail`), coped: true },
          horizontalMember(at(p.s0, rl.bodyTop - spec.railBodyTop), r, UP, sections.rail.loops, { start: null, end: null, length: p.s1 - p.s0 }),
        )
      }
    }

    wallPush.set(wall.index, push)
  }

  // corners: post + inside corner, cut flat at the lower of the two walls' top seat lines
  for (const c of layout.corners) {
    if (!c.supported || c.kind === '180') continue // a straight joint has no post (S180-2)
    const wb = layout.walls.find((w) => w.index === c.wallRight)
    const wa = layout.walls.find((w) => w.index === c.wallLeft)
    if (!wb?.buildable || !wa?.buildable) continue
    const top = Math.min(panelTopAt(wb, 0, spec), panelTopAt(wa, wa.length, spec))
    const name = `${wa.name} / ${wb.name}`
    const mk = `${wa.name}-${wb.name}`.toUpperCase().replace(/\s+/g, '')
    const pieces =
      c.kind === '45'
        ? [
            ['AS35877', '45° corner skin', 'corner-skin-45', sections.cornerSkin45.loops, 'SK'],
            [CLIP45_PART, '45° corner inside clip', 'corner-clip-45', sections.cornerClip45.loops, 'CL'],
          ]
        : [
            ['CornerPost', 'Corner post', 'corner-post', sections.cornerPost.loops, 'CP'],
            ['InsideCorner', 'Inside corner', 'inside-corner', sections.insideCorner.loops, 'IC'],
          ]
    const provisionalNote = c.provisional ? provisional.find((pv) => pv.vertex === c.vertex)?.message ?? 'Provisional corner.' : undefined
    for (const [part, partName, mesh, loops, code] of pieces) {
      // assumed 45° corner: skin A45-1 + A45-4; the clip also A45-2 (no die number)
      const assumption45 = provisionalNote ?? (c.assumed ? assumed45(part === CLIP45_PART ? ['A45-1', 'A45-2', 'A45-4'] : ['A45-1', 'A45-4']) : undefined)
      // A-frame room: the post height follows the A-frame heights (AF-1, AF-2)
      const assumption = st ? joinAssumptions(assumption45, assumedAF(layout.studio.ids)) : assumption45
      const cut = memberCut({
        origin: flat(c.point, Z0), t: UP, ex: flat(wb.right), ey: flat(wb.inward), loops, mirrorU: false,
        depthAxis: flat(wb.inward), hAxis: flat(wb.right), vertical: true, start: null, end: null, length: top - Z0,
      })
      rows.push({
        wall: null,
        wallName: name,
        corner: c.vertex,
        qty: 1,
        mark: `CORNER-${mk}-${code}`,
        part,
        partName,
        panel: null,
        meshKey: `corner-${c.vertex}/${mesh}`,
        position: 'Vertical',
        runningLength: cut.runningLength,
        shortPoint: cut.shortPoint,
        angle1: cut.end1.angle,
        angle2: cut.end2.angle,
        bevel1: null,
        bevel2: null,
        orientation: cut.orientation,
        end1: cut.end1,
        end2: cut.end2,
        line: cut.line,
        ...(assumption ? { assumption } : {}),
      })
    }
  }

  // glass stops (glassStops.js), after every rule-v1 row so earlier item numbers do not move
  for (const wall of sortedWalls) {
    const push = wallPush.get(wall.index)
    if (!push) continue
    for (const g of stops.members) {
      if (g.wall !== wall.index) continue
      push(
        { mark: g.mark, part: GLASS_STOP_PART, partName: g.partName, panel: g.panel, meshKey: `wall-${wall.index}/${g.name}`, opening: g.opening, detail: g.detail, assumption: g.assumption },
        g.member,
      )
    }
  }

  rows.forEach((row, i) => {
    row.item = i + 1
    row.profile = PART_NAMES[row.part] ?? row.part
  })
  const blocked = !layout.ok
    ? 'The layout has errors: fix them before exporting the parts list (walls with errors are not listed).'
    : provisional.length
      ? `Not for production: this room has 45° corners (${provisional.length}), whose corner allowance is measured from the supplier's drawing, not given by the supplier. The parts list is shown for review only; export is blocked until the supplier confirms the 45° corner allowance.`
      : stops.problems.length
        ? `Some openings are too small for their glass stops: ${stops.problems.map((p) => p.message).join(' ')}`
        : null
  return { ok: layout.ok && !provisional.length && !stops.problems.length, blocked, rows, notes, rulesVersion: solidKnees.length ? CUTLIST_RULES_VERSION_SOLID_KNEE : CUTLIST_RULES_VERSION }
}

function wallOrder(name) {
  return ['Left', 'Front left', 'Front', 'Front right', 'Right', 'Back'].findIndex((n) => name.startsWith(n))
}

/**
 * Pieces grouped for cutting: same part, profile cut (length, short point, angles, orientation,
 * long-point sides) and coping. Values are compared at 1e-6" / 1e-6° so only identical cuts merge.
 */
export function summarizeCutList(rows) {
  const groups = new Map()
  const q = (v) => (v == null ? '' : Math.round(v * 1e6))
  for (const r of rows) {
    const key = [r.part, r.partName.replace(/ \(piece .*\)$/, ''), q(r.runningLength), q(r.shortPoint), q(r.angle1), q(r.angle2), q(r.bevel1), q(r.bevel2), r.orientation, r.end1.longPoint, r.end2.longPoint, !!r.coped, r.assumption ?? ''].join('|')
    const g = groups.get(key)
    if (g) {
      g.qty += r.qty
      g.marks.push(r.mark)
    } else {
      groups.set(key, { ...r, partName: r.partName.replace(/ \(piece .*\)$/, ''), qty: r.qty, marks: [r.mark] })
    }
  }
  return [...groups.values()].sort((a, b) => a.part.localeCompare(b.part) || a.partName.localeCompare(b.partName) || b.runningLength - a.runningLength)
}
