/**
 * Extract member cross-sections for the 4-Season (GF50) system from the supplier's solved
 * room model, so the configurator reuses the supplier's orientation of every profile
 * instead of re-deriving it.
 *
 *   node scripts/extract-sections4.mjs
 *
 * Inputs (supplier data, read-only):
 *   Extracted/Sunroom-Drawings/sunroom_build/season4/members4.json  (wall members, world coords)
 *   Extracted/Sunroom-Drawings/sunroom_build/season4/roof4.json     (roof members, world coords)
 *   Supplier world: X along front wall 0->216, Y front exterior (0) -> house (144), Z up, inches.
 *   Extracted/john-sunrooms-28-Nov/gs4.json                          (glass stops, supplier output)
 *   Extracted/john-sunrooms-28-Nov/4SeasonParts-All.dxf             (45 degree corner assemblies)
 *   Extracted/john-sunrooms-28-Nov/AS35877-45Cornerpost.dxf         (45 degree corner skin die)
 *
 * Output: src/sunroom/data/sections4.json
 *   Each section is a list of loops; each loop is a list of segments
 *   ['line', a, b] or ['arc', a, mid, b] with 2D points in the section's LOCAL frame
 *   (documented per entry in `frame`). `depth` = nesting depth (even = solid, odd = hole).
 *
 * Only rigid translations / axis swaps are applied here. No values are rounded.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyT, areaCentroid, chainLoops, fitRigid, invertT, loopPolyline, readSegments } from './lib/dxf2d.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC = path.join(ROOT, 'Extracted/Sunroom-Drawings/sunroom_build/season4')
const OUT = path.join(ROOT, 'src/sunroom/data/sections4.json')

const members = JSON.parse(readFileSync(path.join(SRC, 'members4.json'), 'utf8'))
const roof = JSON.parse(readFileSync(path.join(SRC, 'roof4.json'), 'utf8'))
const byName = new Map([...members.members, ...roof.members].map((m) => [m.name, m]))

function get(name) {
  const m = byName.get(name)
  if (!m) throw new Error(`member not found: ${name}`)
  return m
}

/** Map every point of a member's loops through f(p3) -> [u, v]. */
function mapLoops(m, f) {
  return m.loops.map((L) => ({
    depth: L.depth,
    segs: L.segs.map((s) => [s[0], ...s.slice(1).map((p) => f(p).map((v) => v))]),
  }))
}

function bounds(loops) {
  let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity
  for (const L of loops) for (const s of L.segs) for (const [u, v] of s.slice(1)) {
    minU = Math.min(minU, u); maxU = Math.max(maxU, u)
    minV = Math.min(minV, v); maxV = Math.max(maxV, v)
  }
  return { minU, minV, maxU, maxV }
}

function assertPlanar(m, axis, value, tol = 1e-6) {
  for (const L of m.loops) for (const s of L.segs) for (const p of s.slice(1)) {
    if (Math.abs(p[axis] - value) > tol) throw new Error(`${m.name}: section not planar on axis ${axis}`)
  }
}

const layout = members.layout
const Z0 = layout.z0 // vertical member bottom (seat on bottom channel), inches
const sections = {}

// ---------------------------------------------------------------------------
// Vertical members (plan sections). Supplier FRONT wall: X = along wall (left->right seen
// from outside), Y = depth from exterior plane. Local frame: u = s (along wall), v = d (depth).
// ---------------------------------------------------------------------------
function plan(name, key, sOrigin, note) {
  const m = get(name)
  assertPlanar(m, 2, Z0)
  const loops = mapLoops(m, (p) => [p[0] - sOrigin(m), p[1]])
  sections[key] = { source: name, part: m.part, frame: 'plan: u = along wall (s), v = depth from exterior plane (d)', note, loops, bounds: bounds(loops) }
}
const minX = (m) => Math.min(...m.loops.flatMap((L) => L.segs.flatMap((s) => s.slice(1).map((p) => p[0]))))
const maxX = (m) => Math.max(...m.loops.flatMap((L) => L.segs.flatMap((s) => s.slice(1).map((p) => p[0]))))

// Corner pieces: corner = plan origin; u along the wall whose outside-LEFT end is the corner.
plan('CORNER CP_L', 'cornerPost', () => 0, 'u along the wall leaving the corner, v = that wall inward')
plan('CORNER IC_L', 'insideCorner', () => 0, 'same frame as cornerPost')
// Panel verticals: male as LEFT vertical (leg tip at u=0, body toward -s side i.e. u in [0, 1.0])
plan('FRONT M0', 'maleLeft', minX, 'left vertical of a panel; leg tip at u=0')
// Female as RIGHT vertical (leg tip at u=0, profile extends to -u)
plan('FRONT MU1_F', 'femaleRight', maxX, 'right vertical of a panel; leg tip at u=0')

// Wall channel at the house: supplier LEFT wall has X = depth, Y = along wall toward the house.
{
  const m = get('LEFT WC')
  // vertical, but extruded with a top cut; base plane z = Z0
  for (const L of m.loops) for (const s of L.segs) for (const p of s.slice(1)) if (Math.abs(p[2] - Z0) > 1e-6) throw new Error('WC not planar')
  const loops = mapLoops(m, (p) => [p[1] - 144.0, p[0]])
  sections.wallChannelRight = {
    source: 'LEFT WC', part: m.part,
    frame: 'plan: u = s measured from the house line (house end on the RIGHT, u <= 0), v = depth',
    loops, bounds: bounds(loops),
  }
}

// ---------------------------------------------------------------------------
// Horizontal members (wall sections). Supplier FRONT wall: Y = depth, Z = height.
// Local frame: u = d (depth from exterior), v = h (height relative to the reference stated).
// ---------------------------------------------------------------------------
function wallSection(name, key, hRef, note) {
  const m = get(name)
  const x0 = m.loops[0].segs[0][1][0]
  assertPlanar(m, 0, x0)
  const loops = mapLoops(m, (p) => [p[1], p[2] - hRef(m)])
  sections[key] = { source: name, part: m.part, frame: `wall section: u = depth from exterior (d), v = ${note}`, loops, bounds: bounds(loops) }
}
const minZ = (m) => Math.min(...m.loops.flatMap((L) => L.segs.flatMap((s) => s.slice(1).map((p) => p[2]))))
const maxZ = (m) => Math.max(...m.loops.flatMap((L) => L.segs.flatMap((s) => s.slice(1).map((p) => p[2]))))

wallSection('FRONT P1_HLO', 'rail', minZ, 'height above the die origin (bottom of profile)')
wallSection('FRONT P1_RCV_B', 'receiverBottom', minZ, 'height above the bottom seat line (leg tips at 0)')
wallSection('FRONT P1_RCV_T', 'receiverTop', maxZ, 'height relative to the top seat line (leg tips at 0, v <= 0)')
wallSection('FRONT BC', 'channelBottom', minZ, 'height above the channel underside')
wallSection('FRONT TC', 'channelTop', maxZ, 'height relative to the channel top surface (v <= 0)')

// ---------------------------------------------------------------------------
// Roof (supplier lean-to frame: Y = distance inward from the low wall's exterior line,
// Z = absolute height with the low wall top-of-channel at 84).
// ---------------------------------------------------------------------------
const H_LOW_MODEL = 84.0
const DP_MODEL = 144.0
{
  const m = get('ROOF BackChannel')
  assertPlanar(m, 0, m.loops[0].segs[0][1][0])
  const loops = mapLoops(m, (p) => [p[1] - DP_MODEL, p[2] - (H_LOW_MODEL + layout.tan * DP_MODEL)])
  sections.roofBackChannel = { source: m.name, part: m.part, frame: 'roof section, house-anchored: u = Y - house Y, v = Z - house height', loops, bounds: bounds(loops) }
}
{
  const m = get('ROOF Gutter')
  assertPlanar(m, 0, m.loops[0].segs[0][1][0])
  const loops = mapLoops(m, (p) => [p[1], p[2] - H_LOW_MODEL])
  sections.roofGutter = { source: m.name, part: m.part, frame: 'roof section, low-edge-anchored: u = Y, v = Z - low wall height', loops, bounds: bounds(loops) }
}
{
  // Fascia section lies in the plane perpendicular to the slope direction t = (0, COS, SIN).
  const m = get('ROOF FasciaL')
  const COS = 1 / Math.sqrt(1 + layout.tan ** 2), SIN = layout.tan * COS
  const X0 = -16.0
  let tMin = Infinity, tMax = -Infinity
  const loops = mapLoops(m, (p) => {
    const y = p[1], z = p[2] - H_LOW_MODEL
    const tc = y * COS + z * SIN
    tMin = Math.min(tMin, tc); tMax = Math.max(tMax, tc)
    return [p[0] - X0, -y * SIN + z * COS]
  })
  if (tMax - tMin > 1e-6) throw new Error('fascia section not perpendicular to slope')
  sections.roofFasciaLeft = {
    source: m.name, part: m.part,
    frame: 'roof fascia: u = along eave from roof start X0 (outward = -u), v = along roof normal (Y,Z-84).n; section lies at slope coordinate tOffset',
    tOffset: tMin, extrude: m.extrude, loops, bounds: bounds(loops),
  }
}

// ---------------------------------------------------------------------------
// Glass stop ACE-339 (supplier delivery 2026-11-28: gs4.py / gs4.json, die drawing ACE-339-4125.dxf).
// Taken from the supplier's own placement in gs4.json, the same way the frame sections come from
// members4.json. Frame: u = depth from exterior (d), v = distance from the frame face the stop clips
// against, positive INTO the opening (v < 0 = the clip behind the face).
//
// Reference faces (gs4.py): FRONT P1_S2_GS_B sits on the low rail's top face, z = RAIL_TOPS[0] =
// 24.0 (members4.py line 89). The other faces are recovered from gs4.json and checked here:
//   bottom receiver face = z0 + BODY, BODY = 1.04462 (gs4.py)      -> asserted
//   rail bottom face     = rail top face - T04 body                -> measured, stored
// ---------------------------------------------------------------------------
{
  const GS_DIR = path.join(ROOT, 'Extracted/john-sunrooms-28-Nov')
  const gs = JSON.parse(readFileSync(path.join(GS_DIR, 'gs4.json'), 'utf8'))
  const gsBy = new Map(gs.members.map((m) => [m.name, m]))
  const g = (n) => {
    const m = gsBy.get(n)
    if (!m) throw new Error(`glass stop not found: ${n}`)
    return m
  }
  const RAIL_TOP_MODEL = 24.0 // members4.py RAIL_TOPS[0]
  const GS_BODY = 1.04462 // gs4.py BODY: receiver leg tips -> face the stop clips against
  const ref = g('FRONT P1_S2_GS_B')
  assertPlanar(ref, 0, ref.loops[0].segs[0][1][0])
  const loops = mapLoops(ref, (p) => [p[1], p[2] - RAIL_TOP_MODEL])
  const pts = (m) => m.loops.flatMap((L) => L.segs.flatMap((s) => s.slice(1)))
  const refPts = pts(ref)
  /** face height of a level stop: z = face + o*v for every point (o = +1 up, -1 down). */
  const faceOf = (m, o) => {
    const ps = pts(m)
    if (ps.length !== refPts.length) throw new Error(`${m.name}: point count differs from the reference stop`)
    const faces = ps.map((p, i) => p[2] - o * (refPts[i][2] - RAIL_TOP_MODEL))
    const f = faces[0]
    for (const [i, x] of faces.entries()) {
      if (Math.abs(x - f) > 1e-9) throw new Error(`${m.name}: not the reference stop shape`)
      if (Math.abs(ps[i][1] - refPts[i][1]) > 1e-9) throw new Error(`${m.name}: depth differs from the reference stop`)
    }
    return f
  }
  const recvFace = faceOf(g('FRONT P1_S1_GS_B'), 1)
  if (Math.abs(recvFace - (layout.z0 + GS_BODY)) > 1e-9) throw new Error(`bottom receiver face ${recvFace} != z0 + BODY`)
  const railBottom = faceOf(g('FRONT P1_S1_GS_T'), -1)
  // rail die origin (v = 0 of sections.rail) in the model: same member the rail section comes from
  const hlo = get('FRONT P1_HLO')
  const railOrigin = minZ(hlo)
  const reach = Math.max(...loops.flatMap((L) => L.segs.flatMap((s) => s.slice(1).map((p) => p[1]))))
  // vertical stops start one reach above the face below (gs4.py: v0 = zb + REACH)
  const v0 = g('FRONT P1_S2_GS_L').loops[0].segs[0][1][2]
  if (Math.abs(v0 - (RAIL_TOP_MODEL + reach)) > 1e-4) throw new Error(`vertical stop start ${v0} != rail top + reach ${RAIL_TOP_MODEL + reach}`)
  sections.glassStop = {
    source: 'gs4.json FRONT P1_S2_GS_B',
    part: ref.part,
    die: 'ACE-339-4125',
    frame: 'stop section: u = depth from exterior (d), v = distance from the frame face it clips against, + into the opening',
    faces: {
      receiverFromLegTips: GS_BODY, // gs4.py BODY, measured perpendicular to the receiver
      railTopAboveDieOrigin: RAIL_TOP_MODEL - railOrigin,
      railBottomAboveDieOrigin: railBottom - railOrigin,
      // vertical faces: members4 body face = fin tip - FIN (gs4.py s0, s1 = a - FIN, b + FIN)
      verticalFaceFromFinTip: layout.fin,
    },
    reach, // how far the stop stands out of the face (max v)
    loops,
    bounds: bounds(loops),
  }
}

// Panel top end on the underside line, measured from the house (house-anchored).
{
  const m = get('ROOF P1 SkinBottom')
  const maxY = Math.max(...m.loops[0].segs.flatMap((s) => s.slice(1).map((p) => p[1])))
  sections.roofPanelTopFromHouse = DP_MODEL - maxY
}

// ---------------------------------------------------------------------------
// 45 degree corner (supplier delivery 2026-11-28: 4SeasonParts-All.dxf "45 Degree corner",
// AS35877-45Cornerpost.dxf). PROVISIONAL: the supplier has not given a corner allowance for it.
//
// The parts sheet draws two 45 degree corner assemblies (two T02 male verticals, the AS35877 skin
// and an inside clip with no die number) and two 90 degree corners (5.125" post + two T02 males).
// Our T02 section (maleLeft) and corner post are fitted onto the drawn loops (rigid: 45 degree
// rotation steps, mirror, translation; the fit must be exact). In each male's frame the plan
// vertex (where the two walls' exterior planes meet) gives the allowance C = maleBody - u(vertex).
// The 90 degree assemblies measure C a few thousandths away from the documented 5.514
// (PanelCalcs-4Season.dxf), differently on the two sides; that drawing offset is taken off the
// 45 degree measurement, side by side, and both sides must then agree.
// ---------------------------------------------------------------------------
const corner45 = (() => {
  const C90_DOCUMENTED = 5.514 // PanelCalcs-4Season.dxf "C= 5.514 (corner side)"
  const MALE_BODY = 1.0 // panel_builder.py BODY_THICKNESS T02 (spec maleBody)
  const DIR = path.join(ROOT, 'Extracted/john-sunrooms-28-Nov')
  const drawn = chainLoops(readSegments(path.join(DIR, '4SeasonParts-All.dxf')))
  const info = drawn.map((l, k) => {
    const pl = loopPolyline(l.segs)
    return { k, l, pl, ...(l.closed ? areaCentroid(pl) : { area: 0, c: pl[0] }) }
  })
  const polys = (sec, idx) => sec.loops.filter((_, i) => !idx || idx.includes(i)).map((L) => loopPolyline(L.segs))
  const byArea = (area, near, r) =>
    info
      .filter((x) => x.l.closed && Math.abs(x.area - area) < 2e-3 && (!near || Math.hypot(x.c[0] - near[0], x.c[1] - near[1]) < r))
      .sort((a, b) => (near ? Math.hypot(a.c[0] - near[0], a.c[1] - near[1]) - Math.hypot(b.c[0] - near[0], b.c[1] - near[1]) : a.k - b.k))
  const male = polys(sections.maleLeft)
  const maleArea = (i) => areaCentroid(male[i]).area
  // maleLeft loops: 0 = hole, 1 = thermal strut, 2 and 3 = aluminium shells
  const maleFit = (strut) => {
    const hole = byArea(maleArea(0), strut.c, 2.6)[0]
    const shells = [byArea(maleArea(2), strut.c, 2.6)[0], byArea(maleArea(3), strut.c, 2.6)[0]]
    if (!hole || shells.some((s) => !s)) throw new Error(`T02 loops not found around drawn loop ${strut.k}`)
    const f = fitRigid({
      src: male.flat(), dst: [strut.pl, hole.pl, ...shells.map((s) => s.pl)],
      srcAnchor: areaCentroid(male[0]).c, dstAnchor: hole.c, refineSrc: [...male[0], ...male[1]], refineDst: [hole.pl, strut.pl],
    })
    if (f.err > 1e-4) throw new Error(`T02 does not fit drawn loop ${strut.k} (${f.err})`)
    return f.T
  }
  const extLine = (T) => {
    const p0 = applyT(T, [0, 0]), p1 = applyT(T, [1, 0])
    return [p0, [p1[0] - p0[0], p1[1] - p0[1]]]
  }
  const meet = ([p, d], [q, e]) => {
    const den = d[0] * e[1] - d[1] * e[0]
    const t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den
    return [p[0] + t * d[0], p[1] + t * d[1]]
  }
  /** C on each side: leaving = wall whose outside-left end is the corner (male not mirrored). */
  const measure = (struts, vertex) => {
    const T = struts.map(maleFit)
    const leaving = T.find((t) => !t.mir), arriving = T.find((t) => t.mir)
    if (!leaving || !arriving) throw new Error('expected one plain and one mirrored T02 at a corner')
    const V = vertex ?? meet(extLine(leaving), extLine(arriving))
    const [uL, vL] = invertT(leaving, V), [uA, vA] = invertT(arriving, V)
    const a = (t) => Math.atan2(extLine(t)[1][1], extLine(t)[1][0])
    const between = ((((a(leaving) - a(arriving)) * 180) / Math.PI) % 360 + 540) % 360 - 180
    return { V, leaving, arriving, cLeaving: MALE_BODY - uL, cArriving: MALE_BODY - uA, offPlane: [vL, vA], between }
  }
  // 90 degree corners: the vertex is the post's outside corner
  const posts = byArea(areaCentroid(polys(sections.cornerPost)[0]).area)
  if (posts.length !== 2) throw new Error(`expected two 90 degree posts in the parts sheet, found ${posts.length}`)
  const m90 = posts.map((p) => {
    const f = fitRigid({ src: polys(sections.cornerPost).flat(), dst: [p.pl], srcAnchor: areaCentroid(polys(sections.cornerPost)[0]).c, dstAnchor: p.c })
    if (f.err > 1e-4) throw new Error(`corner post does not fit drawn loop ${p.k}`)
    return measure(byArea(maleArea(1), p.c, 5.5).slice(0, 2), applyT(f.T, [0, 0]))
  })
  // 45 degree corners: the vertex is where the two exterior planes meet
  const dieLoops = chainLoops(readSegments(path.join(DIR, 'AS35877-45Cornerpost.dxf'))).filter((l) => l.closed)
  if (dieLoops.length !== 1) throw new Error(`AS35877-45Cornerpost.dxf: expected one closed outline, found ${dieLoops.length}`)
  const die = loopPolyline(dieLoops[0].segs)
  const skins = byArea(areaCentroid(die).area)
  if (skins.length !== 2) throw new Error(`expected two AS35877 skins in the parts sheet, found ${skins.length}`)
  const m45 = skins.map((s) => ({ skin: s, ...measure(byArea(maleArea(1), s.c, 4.5).slice(0, 2)) }))
  for (const m of m45) if (Math.abs(Math.abs(m.between) - 135) > 1e-6) throw new Error(`45 degree assembly: walls at ${m.between}`)
  for (const m of [...m90, ...m45]) if (Math.max(...m.offPlane.map(Math.abs)) > 0.01) throw new Error('drawn male off the exterior plane')
  const same = (xs, tol, what) => { if (Math.max(...xs) - Math.min(...xs) > tol) throw new Error(`${what} differ: ${xs}`) }
  same(m90.map((m) => m.cLeaving), 1e-6, '90 degree assemblies (leaving)')
  same(m90.map((m) => m.cArriving), 1e-6, '90 degree assemblies (arriving)')
  same(m45.map((m) => m.cLeaving), 1e-6, '45 degree assemblies (leaving)')
  same(m45.map((m) => m.cArriving), 1e-6, '45 degree assemblies (arriving)')
  for (const c of [m90[0].cLeaving, m90[0].cArriving]) if (Math.abs(c - C90_DOCUMENTED) > 0.01) throw new Error(`90 degree drawing C ${c} far from ${C90_DOCUMENTED}`)
  const calLeaving = m45[0].cLeaving - (m90[0].cLeaving - C90_DOCUMENTED)
  const calArriving = m45[0].cArriving - (m90[0].cArriving - C90_DOCUMENTED)
  same([calLeaving, calArriving], 2e-4, 'calibrated 45 degree allowances')

  // AS35877 skin: the drawn assembly loop must be the die drawing's shape
  const dieFit = fitRigid({ src: die, dst: [m45[0].skin.pl], srcAnchor: areaCentroid(die).c, dstAnchor: m45[0].skin.c })
  if (dieFit.err > 1e-3) throw new Error(`AS35877 die drawing does not match the drawn skin (${dieFit.err})`)

  // Skin and clip of the first assembly, in the cornerPost frame: origin = plan vertex,
  // u along the wall leaving the corner, v = that wall inward. Arcs stay 3-point arcs.
  const m = m45[0]
  const [uV, vV] = invertT(m.leaving, m.V)
  const toFrame = (p) => { const [u, v] = invertT(m.leaving, p); return [u - uV, v - vV] }
  const mapSegs = (segs) => segs.map((s) => [s[0], ...s.slice(1).map(toFrame)])
  // inside clip: the open chain beside the skin, closed by a short arc; drafted with a gap
  const clipParts = info.filter((x) => !x.l.closed && Math.hypot(x.pl[0][0] - m.V[0], x.pl[0][1] - m.V[1]) < 6 && x.pl.length < 400)
  const clipChain = chainLoops(clipParts.flatMap((x) => x.l.segs), 5e-3).filter((l) => l.closed)
  if (clipChain.length !== 1) throw new Error(`inside clip: expected one loop within 0.005" gaps, found ${clipChain.length}`)
  const skinLoops = [{ depth: 0, segs: mapSegs(m.skin.l.segs) }]
  const clipLoops = [{ depth: 0, segs: mapSegs(clipChain[0].segs) }]
  // the second assembly must give the same pieces in this frame
  const m2 = m45[1]
  const [uV2, vV2] = invertT(m2.leaving, m2.V)
  const skin2 = loopPolyline(m2.skin.l.segs).map((p) => { const [u, v] = invertT(m2.leaving, p); return [u - uV2, v - vV2] })
  const err2 = Math.max(...skin2.map((p) => Math.min(...loopPolyline(skinLoops[0].segs).map((q) => Math.hypot(p[0] - q[0], p[1] - q[1])))))
  if (err2 > 0.01) throw new Error(`the two 45 degree assemblies place the skin differently (${err2})`)

  sections.cornerSkin45 = {
    source: '4SeasonParts-All.dxf (2026-11-28) "45 Degree corner" assembly', part: 'AS35877', die: 'AS35877',
    frame: 'same as cornerPost: origin = plan vertex (exterior planes meet), u along the wall leaving the corner, v = that wall inward',
    loops: skinLoops, bounds: bounds(skinLoops),
  }
  sections.cornerClip45 = {
    source: '4SeasonParts-All.dxf (2026-11-28) "45 Degree corner" assembly', part: null, die: null,
    note: 'inside clip with no die number in the supplier drawing; outline drafted open by < 0.005" and closed here',
    frame: 'same as cornerPost', loops: clipLoops, bounds: bounds(clipLoops),
  }
  const r = (x) => Number(x.toFixed(6))
  return {
    status: 'provisional',
    source: '4SeasonParts-All.dxf (supplier delivery 2026-11-28), measured: the supplier has not given a 45 degree corner allowance',
    interiorAngle: 135,
    method: 'T02 male and corner post fitted onto the drawn assemblies (exact fit); C = maleBody - u(vertex) in each male frame; 45 degree values corrected by the 90 degree drawing offset from PanelCalcs C = 5.514, per side',
    measured90: { leaving: r(m90[0].cLeaving), arriving: r(m90[0].cArriving), documented: C90_DOCUMENTED },
    measured45: { leaving: r(m45[0].cLeaving), arriving: r(m45[0].cArriving) },
    corrected45: { leaving: r(calLeaving), arriving: r(calArriving) },
    allowance: r((calLeaving + calArriving) / 2),
  }
})()

const out = {
  system: '4season-gf50',
  sources: ['members4.json', 'roof4.json', 'john-sunrooms-28-Nov/gs4.json', 'john-sunrooms-28-Nov/4SeasonParts-All.dxf', 'john-sunrooms-28-Nov/AS35877-45Cornerpost.dxf'],
  units: 'inch',
  modelLayout: layout,
  corner45,
  sections,
}
mkdirSync(path.dirname(OUT), { recursive: true })
writeFileSync(OUT, JSON.stringify(out))
for (const [k, v] of Object.entries(sections)) {
  if (typeof v === 'number') { console.log(k.padEnd(22), v.toFixed(4)); continue }
  const b = v.bounds
  console.log(k.padEnd(22), `${v.source.padEnd(18)} loops ${v.loops.length}  u ${b.minU.toFixed(4)}..${b.maxU.toFixed(4)}  v ${b.minV.toFixed(4)}..${b.maxV.toFixed(4)}`)
}
