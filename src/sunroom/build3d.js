/**
 * 3D sunroom builder (visual only). Consumes the numeric layout from layout.js and the
 * supplier cross-sections; produces a THREE.Group. Nothing here feeds back into sizing.
 *
 * World: X = plan x, Z = plan y, Y = up. 1 unit = 1 inch.
 */
import * as THREE from 'three'
import { panelTopAt, wallPoint, wallTopAt } from './layout.js'
import { SLIDER_MOTION, sliderTravel } from './slider.js'
import { computeGlassStops } from './glassStops.js'
import { computeRoof } from './roofPanels.js'
import { computeFloor } from './floor.js'
import { buildFloor3d } from './floor3d.js'

// VISUAL ONLY — infill placeholders. No GF50 sash, slider, casement or door-leaf profiles are in
// the supplier files, so these sizes are display choices, not product data. The glass stops
// (ACE-339) ARE supplier data: they are drawn from glassStops.js, the same members as the cut list.
const VIS = {
  glassThickness: 0.75,
  // centre of the glass in the wall depth when there is no glass stop section; with one, the glass
  // is drawn against the outer edge of the stops (display choice)
  glassDepth: 2.245,
  sashWidth: 1.75, // sash frame face width
  sashDepth: 1.0,
  doorStile: 3.0,
  sliderOverlap: 1.0,
  handle: [0.6, 5, 1.2], // width, height, projection
}

// ---------------------------------------------------------------------------
// Section preparation (2D loops -> triangulated contours), cached per key
// ---------------------------------------------------------------------------
const ARC_STEP = Math.PI / 16

function arcPoints(a, m, b) {
  // circle through 3 points
  const ax = a[0], ay = a[1], bx = m[0], by = m[1], cx = b[0], cy = b[1]
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
  if (Math.abs(d) < 1e-12) return [a] // collinear: treat as a line
  const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d
  const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d
  const r = Math.hypot(ax - ux, ay - uy)
  const t0 = Math.atan2(ay - uy, ax - ux)
  const tm = Math.atan2(by - uy, bx - ux)
  const t1 = Math.atan2(cy - uy, cx - ux)
  const norm = (t) => ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  // sweep from t0 to t1 in the direction that passes through tm
  let sweep = norm(t1 - t0)
  if (norm(tm - t0) > sweep) sweep = sweep - 2 * Math.PI
  const steps = Math.max(2, Math.ceil(Math.abs(sweep) / ARC_STEP))
  const pts = []
  for (let i = 0; i < steps; i++) {
    const t = t0 + (sweep * i) / steps
    pts.push([ux + r * Math.cos(t), uy + r * Math.sin(t)])
  }
  return pts
}

function loopPoints(loop) {
  const pts = []
  for (const s of loop.segs) {
    if (s[0] === 'arc') pts.push(...arcPoints(s[1], s[2], s[3]))
    else pts.push(s[1])
  }
  // drop consecutive duplicates (incl. closing point)
  const out = []
  for (const p of pts) {
    const q = out[out.length - 1]
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-7) out.push(p)
  }
  if (out.length > 2 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 1e-7) out.pop()
  return out
}

const area2 = (pts) => {
  let s = 0
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    s += a[0] * b[1] - b[0] * a[1]
  }
  return s / 2
}

function pointInPoly(pt, poly) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** loops: [{depth, segs}] -> [{contours: [outer, ...holes], faces}] with outer CCW, holes CW. */
function prepareSection(loops) {
  const items = loops.map((L) => ({ depth: L.depth, pts: loopPoints(L) })).filter((l) => l.pts.length >= 3)
  const groups = []
  for (const outer of items.filter((l) => l.depth % 2 === 0)) {
    const holes = items.filter((h) => h.depth === outer.depth + 1 && pointInPoly(h.pts[0], outer.pts))
    const o = area2(outer.pts) < 0 ? [...outer.pts].reverse() : outer.pts
    const hs = holes.map((h) => (area2(h.pts) > 0 ? [...h.pts].reverse() : h.pts))
    const faces = THREE.ShapeUtils.triangulateShape(
      o.map((p) => new THREE.Vector2(p[0], p[1])),
      hs.map((h) => h.map((p) => new THREE.Vector2(p[0], p[1]))),
    )
    groups.push({ contours: [o, ...hs], faces })
  }
  return groups
}

const sectionCache = new Map()
// ids of the cached (shared, immutable) sections, so prism() can key its geometry cache by them
const sectionIds = new WeakMap()
let sectionSeq = 0
function section(key, loops, mirrorU = false) {
  const k = mirrorU ? key + ':mirror' : key
  if (!sectionCache.has(k)) {
    const src = mirrorU
      ? loops.map((L) => ({ depth: L.depth, segs: L.segs.map((s) => [s[0], ...s.slice(1).map((p) => [-p[0], p[1]])]) }))
      : loops
    const groups = prepareSection(src)
    sectionIds.set(groups, ++sectionSeq)
    sectionCache.set(k, groups)
  }
  return sectionCache.get(k)
}

/** Section given directly as one polygon [[u,v],...] (roof slabs, wedge). */
function polySection(poly) {
  return prepareSection([{ depth: 0, segs: poly.map((p, i) => ['line', p, poly[(i + 1) % poly.length]]) }])
}

// ---------------------------------------------------------------------------
// Prism builder: section (u,v) -> origin + u*ex + v*ey, extruded `length` along ez.
// Optional cut planes {point, normal} replace the start/end caps by projecting the cap
// vertices along ez onto the plane (exact for planar cuts).
// UVs (visual only, for surface maps in look.js; 1 unit = 1 inch): sides u = distance along ez,
// v = distance around the section perimeter; caps (u, v) = section coordinates.
// ---------------------------------------------------------------------------
// Geometry cache (visual only, render side). A member's geometry is a pure function of its section
// and its placement, and a drag or edit changes only a few members: the others come back from here
// as the very same BufferGeometry, so the rebuild after a change builds only what moved. The key is
// every input to the build, exactly (full-precision numbers, no rounding), so a hit returns what a
// rebuild would have produced bit for bit. Geometries are never mutated after creation and
// disposing one only frees its GPU copy (three re-uploads it on next use), so sharing is safe.
// Only sections from section() are cached (polySection builds a fresh one per call).
const PRISM_CACHE_MAX = 500
const prismCache = new Map()
const keyV = (v) => `${v.x},${v.y},${v.z}`
const keyCut = (c) => (c ? `${keyV(c.point)}|${keyV(c.normal)}` : '-')
function prism(groups, opts) {
  const id = sectionIds.get(groups)
  if (id == null) return buildPrism(groups, opts)
  const { origin, ex, ey, ez, length, startCut = null, endCut = null } = opts
  const key = `${id}|${keyV(origin)}|${keyV(ex)}|${keyV(ey)}|${keyV(ez)}|${length}|${keyCut(startCut)}|${keyCut(endCut)}`
  const hit = prismCache.get(key)
  if (hit) {
    prismCache.delete(key) // most recently used goes last
    prismCache.set(key, hit)
    return hit
  }
  const geo = buildPrism(groups, opts)
  prismCache.set(key, geo)
  if (prismCache.size > PRISM_CACHE_MAX) prismCache.delete(prismCache.keys().next().value)
  return geo
}

function buildPrism(groups, { origin, ex, ey, ez, length, startCut = null, endCut = null }) {
  // Hot path (every member of every rebuild): scalar maths into preallocated typed arrays, no
  // per-vertex Vector3 / array allocation. The arithmetic and its ORDER are those of the
  // original Vector3 version (copy / sub / dot / addScaledVector), so the geometry is bit-identical.
  const det = new THREE.Vector3().crossVectors(ex, ey).dot(ez)
  const flip = det < 0
  const ezLen2 = ez.lengthSq()
  const ox = origin.x, oy = origin.y, oz = origin.z
  const exx = ex.x, exy = ex.y, exz = ex.z
  const eyx = ey.x, eyy = ey.y, eyz = ey.z
  const ezx = ez.x, ezy = ez.y, ezz = ez.z
  let nTri = 0
  for (const g of groups) {
    nTri += g.faces.length * 2
    for (const c of g.contours) nTri += c.length * 2
  }
  const pos = new Float32Array(nTri * 9)
  const uvs = new Float32Array(nTri * 6)
  let pi = 0
  let ui = 0
  // one corner of a triangle: point i of P (x,y,z packed), uv (tu, tv)
  const vtx = (P, i, tu, tv) => {
    pos[pi++] = P[i * 3]
    pos[pi++] = P[i * 3 + 1]
    pos[pi++] = P[i * 3 + 2]
    uvs[ui++] = tu
    uvs[ui++] = tv
  }
  const pushTri = (Pa, ia, tau, tav, Pb, ib, tbu, tbv, Pc, ic, tcu, tcv) => {
    vtx(Pa, ia, tau, tav)
    if (flip) {
      vtx(Pc, ic, tcu, tcv)
      vtx(Pb, ib, tbu, tbv)
    } else {
      vtx(Pb, ib, tbu, tbv)
      vtx(Pc, ic, tcu, tcv)
    }
  }
  // the cut's plane data, read once
  const cutData = (cut) => {
    if (!cut) return null
    const denom = ezx * cut.normal.x + ezy * cut.normal.y + ezz * cut.normal.z
    if (Math.abs(denom) < 1e-9) return null // parallel: the point stays where it is
    return { px: cut.point.x, py: cut.point.y, pz: cut.point.z, nx: cut.normal.x, ny: cut.normal.y, nz: cut.normal.z, denom }
  }
  const sc = cutData(startCut)
  const ec = cutData(endCut)
  const project = (P, i, c) => {
    if (!c) return
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2]
    const t = ((c.px - x) * c.nx + (c.py - y) * c.ny + (c.pz - z) * c.nz) / c.denom
    P[i * 3] = x + ezx * t
    P[i * 3 + 1] = y + ezy * t
    P[i * 3 + 2] = z + ezz * t
  }
  for (const g of groups) {
    const flat = g.contours.flat()
    const n = flat.length
    const start = new Float64Array(n * 3)
    const end = new Float64Array(n * 3)
    const sAlong = new Float64Array(n)
    const eAlong = new Float64Array(n)
    for (let m = 0; m < n; m++) {
      const u = flat[m][0], v = flat[m][1]
      const x = ox + exx * u + eyx * v
      const y = oy + exy * u + eyy * v
      const z = oz + exz * u + eyz * v
      start[m * 3] = x
      start[m * 3 + 1] = y
      start[m * 3 + 2] = z
      end[m * 3] = x + ezx * length
      end[m * 3 + 1] = y + ezy * length
      end[m * 3 + 2] = z + ezz * length
      project(start, m, sc)
      project(end, m, ec)
      sAlong[m] = ((start[m * 3] - ox) * ezx + (start[m * 3 + 1] - oy) * ezy + (start[m * 3 + 2] - oz) * ezz) / ezLen2
      eAlong[m] = ((end[m * 3] - ox) * ezx + (end[m * 3 + 1] - oy) * ezy + (end[m * 3 + 2] - oz) * ezz) / ezLen2
    }
    for (const [i, j, k] of g.faces) {
      const a = flat[i], b = flat[j], c = flat[k]
      const ccw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0
      if (ccw) {
        pushTri(end, i, a[0], a[1], end, j, b[0], b[1], end, k, c[0], c[1])
        pushTri(start, i, a[0], a[1], start, k, c[0], c[1], start, j, b[0], b[1])
      } else {
        pushTri(end, i, a[0], a[1], end, k, c[0], c[1], end, j, b[0], b[1])
        pushTri(start, i, a[0], a[1], start, j, b[0], b[1], start, k, c[0], c[1])
      }
    }
    let base = 0
    for (const c of g.contours) {
      let per = 0 // perimeter distance, continuous around the contour (seam at its first vertex)
      for (let m = 0; m < c.length; m++) {
        const p = base + m
        const q = base + ((m + 1) % c.length)
        const n2 = c[(m + 1) % c.length]
        const per2 = per + Math.hypot(n2[0] - c[m][0], n2[1] - c[m][1])
        pushTri(start, p, sAlong[p], per, start, q, sAlong[q], per2, end, q, eAlong[q], per2)
        pushTri(start, p, sAlong[p], per, end, q, eAlong[q], per2, end, p, eAlong[p], per)
        per = per2
      }
      base += c.length
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geo.computeVertexNormals()
  return geo
}

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------
function makeMaterials() {
  return {
    aluminum: new THREE.MeshStandardMaterial({ name: 'aluminum', color: 0xf1f2f0, metalness: 0.25, roughness: 0.5 }),
    channel: new THREE.MeshStandardMaterial({ name: 'channel', color: 0xe6e8e6, metalness: 0.25, roughness: 0.5 }),
    roofSkin: new THREE.MeshStandardMaterial({ name: 'roofSkin', color: 0xf7f7f5, metalness: 0.1, roughness: 0.6 }),
    roofFoam: new THREE.MeshStandardMaterial({ name: 'roofFoam', color: 0xe9e2c4, roughness: 0.9 }),
    wood: new THREE.MeshStandardMaterial({ name: 'wood', color: 0x9a6b3f, roughness: 0.8 }),
    glass: new THREE.MeshPhysicalMaterial({
      name: 'glass', color: 0xbfd9e6, metalness: 0, roughness: 0.05, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide,
    }),
    sash: new THREE.MeshStandardMaterial({ name: 'sash', color: 0xdfe2e0, metalness: 0.25, roughness: 0.45 }),
    solidPanel: new THREE.MeshStandardMaterial({ name: 'solidPanel', color: 0xf4f4f1, roughness: 0.7 }),
    handle: new THREE.MeshStandardMaterial({ name: 'handle', color: 0x3a3d40, metalness: 0.5, roughness: 0.4 }),
    house: new THREE.MeshStandardMaterial({ name: 'house', color: 0xc9c4bb, roughness: 0.95 }),
  }
}

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------
const v3 = (p, z) => new THREE.Vector3(p.x, z, p.y)
const dir3 = (d) => new THREE.Vector3(d.x, 0, d.y)
const UP = new THREE.Vector3(0, 1, 0)

/**
 * @param layout result of computeLayout
 * @param sections SECTIONS_4SEASON
 * @returns {{ group: THREE.Group, notes: string[] }}
 */
export function buildSunroom(layout, sections) {
  const spec = layout.spec
  const mats = makeMaterials()
  const group = new THREE.Group()
  group.name = 'sunroom'
  const notes = []

  const mesh = (geo, mat, name, userData = {}) => {
    const m = new THREE.Mesh(geo, mat)
    m.name = name
    m.castShadow = true
    m.receiveShadow = true
    m.userData = userData
    return m
  }

  const Z0 = spec.seatBottom
  const plan = layout.planRef
  const stops = sections.glassStop ? computeGlassStops(layout, sections).members : []
  const p3 = (p) => new THREE.Vector3(p.x, p.z, p.y) // plan {x, y, z up} -> world
  const glassDepth = sections.glassStop ? sections.glassStop.bounds.minU - VIS.glassThickness / 2 : VIS.glassDepth

  // Cut planes at each wall end ---------------------------------------------------------
  function endPlane(wall, which) {
    const end = which === 'left' ? wall.leftEnd : wall.rightEnd
    if (end.kind === 'house') {
      const h = layout.house
      // plane along the house wall line
      const n = { x: -h.eout.x, y: -h.eout.y }
      return { point: v3(h.origin, 0), normal: dir3(n) }
    }
    // straight joint (180°): square cut through the plan corner (S180-3); the bisector below
    // would be undefined there
    if (end.cornerKind === '180') return { point: v3(plan.vertices[end.vertex], 0), normal: dir3(wall.right) }
    // mitre: vertical plane through the corner along the interior bisector
    const V = plan.vertices[end.vertex]
    const n = plan.vertices.length
    const P = plan.vertices[(end.vertex - 1 + n) % n]
    const N = plan.vertices[(end.vertex + 1) % n]
    const u1 = norm2({ x: P.x - V.x, y: P.y - V.y })
    const u2 = norm2({ x: N.x - V.x, y: N.y - V.y })
    const b = norm2({ x: u1.x + u2.x, y: u1.y + u2.y })
    return { point: v3(V, 0), normal: dir3({ x: -b.y, y: b.x }) }
  }

  // Top cut plane for vertical members of a wall: parallel to the run slope, level across depth.
  function topSeatPlane(wall) {
    const k = wall.slope
    const z0 = wall.topLeft - spec.seatTop * Math.sqrt(1 + k * k)
    const r3 = dir3(wall.right)
    return { point: v3(wall.origin, z0), normal: UP.clone().addScaledVector(r3, -k) }
  }
  const seatTopAt = (wall, s) => panelTopAt(wall, s, spec)

  for (const wall of layout.walls) {
    if (!wall.buildable) continue
    const wg = new THREE.Group()
    wg.name = `wall-${wall.index}`
    const r3 = dir3(wall.right)
    const in3 = dir3(wall.inward)
    const k = wall.slope
    const t = r3.clone().addScaledVector(UP, k).normalize()
    const upPerp = UP.clone().addScaledVector(r3, -k).normalize()
    const stretch = Math.sqrt(1 + k * k)
    const at = (s, z) => v3(wallPoint(wall, s, 0), z)
    const topPlane = topSeatPlane(wall)
    const vertLen = Math.max(wall.topLeft, wall.topRight) + 10 - Z0
    const leftCut = endPlane(wall, 'left')
    const rightCut = endPlane(wall, 'right')
    const EXT = 8 // extrude past the ends, then cut

    // channels --------------------------------------------------------------------------
    // bottom channel, removed across door openings (members4.py DOORS: cut body face to body face)
    {
      const cuts = [[-EXT, leftCut], ...wall.bottomChannelGaps.flatMap(([g0, g1]) => [[g0, null], [g1, null]]), [wall.length + EXT, rightCut]]
      const pieces = []
      for (let j = 0; j < cuts.length; j += 2) if (cuts[j + 1][0] - cuts[j][0] >= 1e-6) pieces.push([cuts[j], cuts[j + 1]])
      pieces.forEach(([[a, aCut], [b, bCut]], j) => {
        // split channel: each piece is its own component (isolation key, matches cutlist.js meshKey)
        const ud = pieces.length > 1 ? { part: 'T05', component: `bottom-channel-${j + 1}` } : { part: 'T05' }
        wg.add(
          mesh(
            prism(section('channelBottom', sections.channelBottom.loops), {
              origin: at(a, 0), ex: in3, ey: UP, ez: r3, length: b - a, startCut: aCut, endCut: bCut,
            }),
            mats.channel, 'bottom-channel', ud,
          ),
        )
      })
    }
    wg.add(
      mesh(
        prism(section('channelTop', sections.channelTop.loops), {
          origin: at(-EXT, wallTopAt(wall, -EXT)), ex: in3, ey: upPerp, ez: t, length: (wall.length + 2 * EXT) * stretch,
          startCut: leftCut, endCut: rightCut,
        }),
        mats.channel, 'top-channel', { part: 'T05' },
      ),
    )

    // panels -----------------------------------------------------------------------------
    // Members come from layout (wall.panels): receivers, rails, hand. Infill is visual only.
    for (const p of wall.panels) {
      const idx = p.index
      const o0 = p.s0
      const o1 = p.s1
      const ud = (part, extra = {}) => ({ part, panel: p.number, panelType: p.type, ...extra })
      const vertical = (key, loops, mirror, s, part, name) =>
        wg.add(
          mesh(
            prism(section(key, loops, mirror), { origin: at(s, Z0), ex: r3, ey: in3, ez: UP, length: vertLen, endCut: topPlane }),
            mats.aluminum, name, ud(part),
          ),
        )
      vertical('maleLeft', sections.maleLeft.loops, false, o0 - spec.maleBody, 'T02', `p${idx + 1}-left-male`)
      if (p.right === 'T02') vertical('maleLeft', sections.maleLeft.loops, true, o1 + spec.maleBody, 'T02', `p${idx + 1}-right-male`)
      else vertical('femaleRight', sections.femaleRight.loops, false, o1 + spec.femaleBody, 'T03', `p${idx + 1}-right-female`)

      // bottom receiver (level, on the bottom seat) — none on a door
      if (p.bottomReceiver) {
        wg.add(
          mesh(
            prism(section('receiverBottom', sections.receiverBottom.loops), { origin: at(o0, Z0), ex: in3, ey: UP, ez: r3, length: o1 - o0 }),
            mats.aluminum, `p${idx + 1}-receiver-bottom`, ud('T02'),
          ),
        )
      }
      // top receiver (follows the rake, leg tips on the top seat line, cut square at the openings)
      wg.add(
        mesh(
          prism(section('receiverTop', sections.receiverTop.loops), {
            origin: at(o0 - 1, seatTopAt(wall, o0 - 1)), ex: in3, ey: upPerp, ez: t, length: (o1 - o0 + 2) * stretch,
            startCut: { point: at(o0, 0), normal: r3 }, endCut: { point: at(o1, 0), normal: r3 },
          }),
          mats.aluminum, `p${idx + 1}-receiver-top`, ud('T02'),
        ),
      )
      // rails (level), positions from the layout
      for (const r of p.rails) {
        if (!r.fits) continue // reported as a layout error
        wg.add(
          mesh(
            prism(section('rail', sections.rail.loops), { origin: at(o0, r.bodyTop - spec.railBodyTop), ex: in3, ey: UP, ez: r3, length: o1 - o0 }),
            mats.aluminum, `p${idx + 1}-${r.name}-rail`, ud('T04', { rail: r.name }),
          ),
        )
      }
      addInfill(wg, wall, p, { at, r3, in3, stretch, Z0, seatTopAt, spec, mats, mesh, ud, glassDepth })
    }

    // glass stops: the cut list's members (glassStops.js), drawn only
    for (const g of stops) {
      if (g.wall !== wall.index) continue
      const m = g.member
      const cut = (c) => (c ? { point: p3(c.point), normal: p3(c.normal) } : null)
      wg.add(
        mesh(
          prism(section('glassStop', m.loops), {
            origin: p3(m.origin), ex: p3(m.ex), ey: p3(m.ey), ez: p3(m.t), length: m.length ?? vertLen,
            startCut: cut(m.start), endCut: cut(m.end),
          }),
          mats.aluminum, g.name, { part: 'ACE-339', panel: g.panel, opening: g.opening, assumption: g.assumption },
        ),
      )
    }

    // house end: wall channel ----------------------------------------------------------------
    for (const which of ['left', 'right']) {
      const end = which === 'left' ? wall.leftEnd : wall.rightEnd
      if (end.kind !== 'house') continue
      const s = which === 'left' ? 0 : wall.length
      wg.add(
        mesh(
          prism(section('wallChannelRight', sections.wallChannelRight.loops, which === 'left'), {
            origin: at(s, Z0), ex: r3, ey: in3, ez: UP, length: vertLen, endCut: topPlane,
          }),
          mats.aluminum, `wall-channel-${which}`, { part: 'T01' },
        ),
      )
    }
    group.add(wg)
  }

  // corners ------------------------------------------------------------------------------------
  for (const c of layout.corners) {
    if (!c.supported || c.kind === '180') continue // a straight joint has no post (S180-2)
    const wb = layout.walls.find((w) => w.index === c.wallRight)
    const wa = layout.walls.find((w) => w.index === c.wallLeft)
    if (!wb?.buildable || !wa?.buildable) continue
    const top = Math.min(seatTopAt(wb, 0), seatTopAt(wa, wa.length))
    const frame = { origin: v3(c.point, Z0), ex: dir3(wb.right), ey: dir3(wb.inward), ez: UP, length: top - Z0 }
    const cg = new THREE.Group()
    cg.name = `corner-${c.vertex}`
    if (c.kind === '45') {
      // 45° corner (provisional or assumed, spec corner45.status): AS35877 skin + inside clip,
      // same frame as the 90° post
      const ud = { provisional: c.provisional, assumed: c.assumed }
      cg.add(mesh(prism(section('cornerSkin45', sections.cornerSkin45.loops), frame), mats.aluminum, 'corner-skin-45', { part: 'AS35877', ...ud }))
      cg.add(mesh(prism(section('cornerClip45', sections.cornerClip45.loops), frame), mats.aluminum, 'corner-clip-45', { part: 'Clip45', ...ud }))
    } else {
      cg.add(mesh(prism(section('cornerPost', sections.cornerPost.loops), frame), mats.aluminum, 'corner-post', { part: 'CornerPost' }))
      cg.add(mesh(prism(section('insideCorner', sections.insideCorner.loops), frame), mats.aluminum, 'inside-corner', { part: 'InsideCorner' }))
    }
    group.add(cg)
  }

  if (layout.walls.some((w) => w.buildable && w.panels.length)) {
    notes.push('Glass, sashes, solid infill and door leaves are visual placeholders: the supplier files have no GF50 glazing, sash, slider, casement or door profiles.')
  }

  // roof ----------------------------------------------------------------------------------------
  if (layout.ok) group.add(layout.house.style === 'studio' ? buildStudioRoof(layout, sections, mats, mesh, notes) : buildRoof(layout, sections, mats, mesh, notes))
  else notes.push('Roof is not built until every wall and corner is valid.')

  // house wall context (visual only)
  // framed floor (floor.js / floor3d.js): only when the plan has one; the walls stay at y = 0
  // (finished floor) and the house wall runs down to grade
  let grade = 0
  if (plan.floor) {
    const floor = computeFloor(plan)
    if (floor.ok) {
      group.add(buildFloor3d(floor))
      grade = floor.levels.grade
    } else notes.push(`Floor not shown: ${floor.error}`)
  }
  group.add(buildHouseContext(layout, mats, grade))

  return { group, notes, materials: mats }
}

/**
 * Visual infill of one panel: glass in every lite, plus a stand-in sash (slider / casement),
 * door leaf or solid panel in the main lite. Lite edges are the fin tips of the frame members
 * from the layout; nothing here is product data. userData.visual marks these meshes.
 */
function addInfill(wg, wall, p, ctx) {
  const { at, r3, in3, stretch, Z0, seatTopAt, spec, mats, mesh, ud, glassDepth } = ctx
  const fin = spec.finHeight
  const a = p.s0
  const b = p.s1
  const topFin = (s) => seatTopAt(wall, s) - (spec.maleBody + fin) * stretch
  // lites bottom -> top, bounded by member fin tips; a door lite starts at the floor
  const rails = p.rails.filter((r) => r.fits)
  const edges = [p.bottomReceiver ? Z0 + spec.maleBody + fin : 0]
  for (const r of rails) edges.push(r.bodyTop - spec.railBodyTop, r.bodyTop + fin)
  const lites = []
  for (let j = 0; j < edges.length; j += 2) {
    const z0 = edges[j]
    const zt = j + 1 < edges.length ? edges[j + 1] : null
    lites.push({ z0, top: zt == null ? topFin : () => zt })
  }
  // main lite: the one above the knee rail; on a door the lowest one (the door itself)
  const main = !p.door && rails.some((r) => r.name === 'knee') ? 1 : 0

  const quad = (s0, s1, z0, zTop) => [[s0, z0], [s1, z0], [s1, zTop(s1)], [s0, zTop(s0)]]
  const place = (groups, depth, thick, mat, name, extra) => {
    const m = mesh(prism(groups, { origin: at(0, 0).addScaledVector(in3, depth - thick / 2), ex: r3, ey: UP, ez: in3, length: thick }),
      mat, name, ud(extra.part, { visual: true, ...extra }))
    if (mat === mats.glass) m.castShadow = false
    wg.add(m)
  }
  const face = (s0, s1, z0, zTop, depth, thick, mat, name, extra) => {
    const q = quad(s0, s1, z0, zTop)
    if (q[2][1] - z0 < 0.05 || q[3][1] - z0 < 0.05 || s1 - s0 < 0.05) return
    place(polySection(q), depth, thick, mat, name, extra)
  }
  const ring = (s0, s1, z0, zTop, w, depth, thick, mat, name, extra) => {
    const outer = quad(s0, s1, z0, zTop)
    const inner = [[s0 + w, z0 + w], [s1 - w, z0 + w], [s1 - w, zTop(s1 - w) - w * stretch], [s0 + w, zTop(s0 + w) - w * stretch]]
    if (inner[2][1] - inner[1][1] < 0.5 || inner[3][1] - inner[0][1] < 0.5 || s1 - s0 < 2 * w + 0.5) return
    const loop = (pts, depthIdx) => ({ depth: depthIdx, segs: pts.map((q, i) => ['line', q, pts[(i + 1) % pts.length]]) })
    place(prepareSection([loop(outer, 0), loop(inner, 1)]), depth, thick, mat, name, extra)
  }
  const handle = (s, z, depthFace, name) => {
    const [hw, hh, hp] = VIS.handle
    face(s - hw / 2, s + hw / 2, z, () => z + hh, depthFace + hp / 2, hp, mats.handle, name, { part: 'handle' })
  }

  const n = p.number
  const gd = glassDepth
  const thin = VIS.glassThickness * 0.5
  lites.forEach((L, j) => {
    const isMain = j === main
    if (p.type === 'solid') {
      face(a, b, L.z0, L.top, gd, VIS.glassThickness, mats.solidPanel, `p${n}-solid-infill`, { part: 'solid-infill' })
    } else if (p.kneeSolid && j === 0 && main === 1) {
      // solid knee fill (SK-1): the lite below the knee rail is solid, like a Solid panel's infill (visual only)
      face(a, b, L.z0, L.top, gd, VIS.glassThickness, mats.solidPanel, `p${n}-solid-infill-knee`, { part: 'solid-infill' })
    } else if (isMain && p.door) {
      // door leaf stand-in: stile ring + glass, handle on the latch (right) side
      const dd = VIS.sashDepth + 0.5
      ring(a, b, L.z0, L.top, VIS.doorStile, gd, dd, mats.sash, `p${n}-door-leaf`, { part: 'door-leaf' })
      face(a, b, L.z0, L.top, gd, thin, mats.glass, `p${n}-glass-${j + 1}`, { part: 'glass' })
      handle(b - VIS.doorStile / 2, L.z0 + 36, gd - dd / 2 - VIS.handle[2], `p${n}-door-handle`)
    } else if (isMain && p.type === 'slider') {
      const mid = (a + b) / 2
      const ov = VIS.sliderOverlap / 2
      const dExt = gd - 0.6 // exterior sash plane (depth runs inward from the exterior)
      const dInt = gd + 0.6 // interior sash plane
      // Arrangement and motion follow the 225 slider macros (sunroom/slider.js): seen from outside
      // the interior sash is on the left and slides right. Its meshes go in their own group so the
      // exploded view (which positions the group) and the slide (which positions the meshes) don't
      // overwrite each other. Only a level-topped lite can slide; a raked one is not animated.
      const slideG = new THREE.Group()
      slideG.name = `p${n}-slider-sash`
      const level = Math.abs(L.top(a) - L.top(b)) < 1e-6
      const travel = level ? sliderTravel(b - a, VIS.sliderOverlap) : 0
      slideG.userData = ud('sash', { visual: true, slide: travel > 0 ? { dir: r3.clone().multiplyScalar(SLIDER_MOTION.direction), travel } : null })
      const before = wg.children.length
      ring(a, mid + ov, L.z0, L.top, VIS.sashWidth, dInt, VIS.sashDepth, mats.sash, `p${n}-sash-interior`, { part: 'sash' })
      face(a, mid + ov, L.z0, L.top, dInt, thin, mats.glass, `p${n}-glass-${j + 1}a`, { part: 'glass' })
      for (const m of wg.children.slice(before)) slideG.add(m)
      wg.add(slideG)
      ring(mid - ov, b, L.z0, L.top, VIS.sashWidth, dExt, VIS.sashDepth, mats.sash, `p${n}-sash-exterior`, { part: 'sash' })
      face(mid - ov, b, L.z0, L.top, dExt, thin, mats.glass, `p${n}-glass-${j + 1}b`, { part: 'glass' })
    } else if (isMain && p.type === 'casement') {
      ring(a, b, L.z0, L.top, VIS.sashWidth, gd, VIS.sashDepth, mats.sash, `p${n}-sash`, { part: 'sash' })
      face(a, b, L.z0, L.top, gd, thin, mats.glass, `p${n}-glass-${j + 1}`, { part: 'glass' })
      const zMid = (L.z0 + Math.min(L.top(a), L.top(b))) / 2
      handle(b - VIS.sashWidth / 2, zMid - VIS.handle[1] / 2, gd - VIS.sashDepth / 2 - VIS.handle[2], `p${n}-sash-handle`)
    } else {
      face(a, b, L.z0, L.top, gd, VIS.glassThickness, mats.glass, `p${n}-glass-${j + 1}`, { part: 'glass' })
    }
  })
}

const fmtIn = (v) => `${parseFloat(v.toFixed(3))}"`

function norm2(a) {
  const l = Math.hypot(a.x, a.y)
  return { x: a.x / l, y: a.y / l }
}

function buildRoof(layout, sections, mats, mesh, notes) {
  const spec = layout.spec
  const h = layout.house
  const rg = new THREE.Group()
  rg.name = 'roof'
  // slope / front height come from the layout (spec defaults, or the entered room heights)
  const TAN = h.slope
  const COS = 1 / Math.sqrt(1 + TAN * TAN)
  const SIN = TAN * COS
  const D = h.depth
  const H_LOW = h.frontHeight
  const ea3 = dir3(h.ea)
  const towardHouse = dir3({ x: -h.eout.x, y: -h.eout.y }) // +Y of the lean-to frame
  // lean-to frame (a, Y, Z) -> world
  const P = (a, Y, Z) => {
    const p = { x: h.origin.x + h.ea.x * a + h.eout.x * (D - Y), y: h.origin.y + h.ea.y * a + h.eout.y * (D - Y) }
    return v3(p, Z)
  }
  // panel run, overhangs, panel depth: roofPanels.js (defaults = the model values, as before)
  const roof = computeRoof(layout, sections)
  const thick = roof.panel.thickness
  const X0 = roof.footprint.x0
  const X1 = X0 + roof.footprint.span
  const W = X1 - X0
  const t2w = towardHouse.clone().multiplyScalar(COS).addScaledVector(UP, SIN) // up the slope
  const n2w = towardHouse.clone().multiplyScalar(-SIN).addScaledVector(UP, COS) // roof normal
  const housePlane = { point: v3(h.origin, 0), normal: dir3({ x: -h.eout.x, y: -h.eout.y }) }
  const yLo = -roof.overhang.front // panel low end (underside corner), lean-to Y
  const sTop = D - sections.roofPanelTopFromHouse // panel top end (underside corner), lean-to Y
  const lip = spec.roofLip

  // Edge members (back channel, gutter, fascia) are supplier sections captured on the room model
  // at spec.roofSectionSlope, where they fit the panel ends. At another slope (entered room
  // heights) each is carried rigidly with the panel end it fits: rotated by the slope change
  // about that end's underside corner, so the fit is the model's. At the model slope this is the
  // identity. Visual only: these meshes feed nothing (the roof is not in the cut list).
  const TAN0 = spec.roofSectionSlope
  if (!Number.isFinite(TAN0)) throw new Error('spec.roofSectionSlope is missing: cannot place the roof edge members.')
  const dA = Math.atan(TAN) - Math.atan(TAN0)
  const cA = Math.cos(dA)
  const sA = Math.sin(dA)
  /** Lean-to (Y, Z) shift of a section's frame origin: corner - R * corner0 (corners relative to that origin). */
  const fitShift = (corner0, corner) => [
    corner[0] - (corner0[0] * cA - corner0[1] * sA),
    corner[1] - (corner0[0] * sA + corner0[1] * cA),
  ]
  const exFit = towardHouse.clone().multiplyScalar(cA).addScaledVector(UP, sA) // R * (towardHouse)
  const eyFit = towardHouse.clone().multiplyScalar(-sA).addScaledVector(UP, cA) // R * (up)

  // back channel at the house: frame origin (Y = D, Z = height at house); panel top end corner
  // at (sTop - D, tan * (sTop + lip - D))
  const topY = sTop - D
  const bShift = fitShift([topY, TAN0 * (topY + lip)], [topY, TAN * (topY + lip)])
  rg.add(mesh(prism(section('roofBackChannel', sections.roofBackChannel.loops), {
    origin: P(X0, D + bShift[0], h.heightAtHouse + bShift[1]), ex: exFit, ey: eyFit, ez: ea3, length: W,
  }), mats.aluminum, 'back-channel', { part: 'A64048' }))

  // gutter along the low edge: frame origin (Y = 0, Z = front height); panel low end corner at
  // (yLo, tan * (yLo + lip)). The fascia fits the same end.
  // The gutter / fascia sections were captured fitting the model's panel low end (-roofOverhangFront);
  // carry them from there to this roof's low end (another overhang and/or slope).
  const yLo0 = -spec.roofOverhangFront
  const lowShift = fitShift([yLo0, TAN0 * (yLo0 + lip)], [yLo, TAN * (yLo + lip)])
  rg.add(mesh(prism(section('roofGutter', sections.roofGutter.loops), {
    origin: P(X0, lowShift[0], H_LOW + lowShift[1]), ex: exFit, ey: eyFit, ez: ea3, length: W,
  }), mats.aluminum, 'gutter', { part: 'GF50' }))

  // panels (roof4.py)
  const zUnder = (y) => H_LOW + TAN * (y + lip)
  const Pyz = (y, hh) => [y + hh * -SIN, zUnder(y) + hh * COS]
  const Lunder = (sTop - yLo) / COS
  const along = (p, d) => [p[0] + COS * d, p[1] + SIN * d]
  const quad = (h0, h1) => {
    const a = Pyz(yLo, h0)
    const b = Pyz(yLo, h1)
    return [a, b, along(b, Lunder), along(a, Lunder)]
  }
  for (const m of [...roof.warnings, ...roof.notes]) notes.push(m)
  // userData.component groups meshes that the viewer isolates/explodes as one piece (visual only)
  const slab = (poly, x, w, mat, name, userData = { part: 'roof-panel' }) =>
    rg.add(mesh(prism(polySection(poly), { origin: P(x, 0, 0), ex: towardHouse, ey: UP, ez: ea3, length: w }), mat, name, userData))
  for (const { index: i, x, width: w, partial } of roof.panels) {
    const ud = (layer) => ({ part: 'roof-panel', component: `roof-p${i}`, roofPanel: i, layer, partial, panelWidth: w, panelLength: roof.panel.length, panelDepth: thick })
    slab(quad(0, spec.roofSkin), x, w, mats.roofSkin, `roof-p${i}-skin-bottom`, ud('skin-bottom'))
    slab(quad(spec.roofSkin, thick - spec.roofSkin), x, w, mats.roofFoam, `roof-p${i}-foam`, ud('foam'))
    slab(quad(thick - spec.roofSkin, thick), x, w, mats.roofSkin, `roof-p${i}-skin-top`, ud('skin-top'))
  }
  // stand-in seams at interior joints
  const sm = spec.roofSeam
  roof.panels.slice(1).map((p) => [p.x]).forEach(([sx], j) => {
    const a = along(Pyz(yLo, thick), sm.cutLow)
    const b = [a[0] - SIN * sm.height, a[1] + COS * sm.height]
    const L = Lunder - sm.cutLow - sm.cutHigh
    // seam j+1 sits between roof panels j+1 and j+2
    slab([a, b, along(b, L), along(a, L)], sx - sm.thickness / 2, sm.thickness, mats.aluminum, 'roof-seam', {
      part: 'roof-seam', component: `roof-seam-${j + 1}`, seamAfter: j + 1,
    })
  })

  // fascia on both sloped edges (section perpendicular to the slope), cut at the house; carried
  // with the panel low end like the gutter (its frame is already along the slope / roof normal)
  const fas = sections.roofFasciaLeft
  const fasLen = (D + spec.fasciaExtraLength - yLo) / COS
  for (const side of ['left', 'right']) {
    const mirror = side === 'right'
    const aStart = mirror ? X1 : X0
    const origin = P(aStart, lowShift[0], H_LOW + lowShift[1]).addScaledVector(t2w, fas.tOffset)
    rg.add(mesh(prism(section('roofFasciaLeft', fas.loops, false), {
      origin, ex: mirror ? ea3.clone().negate() : ea3, ey: n2w, ez: t2w, length: fasLen, endCut: housePlane,
    }), mats.aluminum, `fascia-${side}`, { part: 'A66048' }))
  }

  // wood wedge on level walls facing the house (roof4.py: on the level front top channel)
  for (const wall of layout.walls) {
    if (!wall.buildable || Math.abs(wall.slope) > 1e-9) continue
    const facesHouse = wall.inward.x * -h.eout.x + wall.inward.y * -h.eout.y > 0.999
    if (!facesHouse) continue
    const dIn = spec.channelInnerDepth
    const poly = [[0, 0], [dIn, 0], [dIn, TAN * (dIn + spec.roofLip)], [0, TAN * spec.roofLip]]
    rg.add(mesh(prism(polySection(poly), {
      origin: v3(wall.origin, wall.topLeft), ex: dir3(wall.inward), ey: UP, ez: dir3(wall.right), length: wall.length,
    }), mats.wood, `wedge-wall-${wall.index}`, { part: 'wedge' }))
  }
  return rg
}

/**
 * A-frame roof (gable, ridge square to the house wall; layout.house.style 'studio', the key kept from
 * before the supplier's 2026-12-11 naming correction). VISUAL ONLY,
 * like the lean-to roof: nothing here feeds the layout or the cut list. The supplier files have
 * no Studio roof sections, sizes or overhangs, so each half is built the way the lean-to roof is
 * (roof4.py rules and sections), with the ridge in place of the house wall:
 *   - half frame: Y = horizontal distance from the side wall's exterior line toward the ridge,
 *     Z = height, run = distance from the house wall along the ridge;
 *   - panels from the eave (lean-to front overhang) to the ridge, cut plumb on the ridge line, laid
 *     side by side from the house to the front gable overhang (lean-to side overhang);
 *   - gutter on each eave, fascia on each front gable edge (cut plumb at the ridge), carried to the
 *     roof slope like the lean-to edge members; a wood wedge on each level side wall;
 *   - a stand-in ridge cap (no supplier section). No house flashing / back channel: none exists for
 *     a Studio roof in the supplier files.
 */
function buildStudioRoof(layout, sections, mats, mesh, notes) {
  const spec = layout.spec
  const h = layout.house
  const rg = new THREE.Group()
  rg.name = 'roof'
  const TAN = h.slope
  const COS = 1 / Math.sqrt(1 + TAN * TAN)
  const SIN = TAN * COS
  const H_LOW = h.eaveHeight
  const half = (h.amax - h.amin) / 2
  const lip = spec.roofLip
  // overhangs, panel run and panel depth: roofPanels.js (defaults = the lean-to model values)
  const roof = computeRoof(layout, sections)
  const thick = roof.panel.thickness
  const yLo = -roof.overhang.left // eave overhang (both eaves are one value)
  const runEnd = h.depth + roof.overhang.front // front gable overhang
  const eout3 = dir3(h.eout)
  const TAN0 = spec.roofSectionSlope
  if (!Number.isFinite(TAN0)) throw new Error('spec.roofSectionSlope is missing: cannot place the roof edge members.')
  const dA = Math.atan(TAN) - Math.atan(TAN0)
  const cA = Math.cos(dA)
  const sA = Math.sin(dA)
  const fitShift = (corner0, corner) => [
    corner[0] - (corner0[0] * cA - corner0[1] * sA),
    corner[1] - (corner0[0] * sA + corner0[1] * cA),
  ]
  const zUnder = (y) => H_LOW + TAN * (y + lip)
  const Pyz = (y, hh) => [y + hh * -SIN, zUnder(y) + hh * COS]
  /** point where the line through p along the slope meets the ridge (plumb cut) */
  const atRidge = (p) => [half, p[1] + (half - p[0]) * TAN]
  const quad = (h0, h1) => {
    const a = Pyz(yLo, h0)
    const b = Pyz(yLo, h1)
    return [a, b, atRidge(b), atRidge(a)]
  }
  const Lunder = (half - yLo) / COS
  for (const m of [...roof.warnings, ...roof.notes]) notes.push(m)
  // The gutter / fascia sections were captured fitting the model's panel low end (-roofOverhangFront);
  // carry them from there to this roof's low end (another overhang and/or slope).
  const yLo0 = -spec.roofOverhangFront
  const lowShift = fitShift([yLo0, TAN0 * (yLo0 + lip)], [yLo, TAN * (yLo + lip)])
  const ridgePt = { x: h.origin.x + h.ea.x * h.ridgeAlong, y: h.origin.y + h.ea.y * h.ridgeAlong }

  // panel joints along the run (house -> front gable overhang)
  const runs = roof.panels.map((p) => [p.start, p.width, p])

  for (const side of ['left', 'right']) {
    const sgn = side === 'left' ? 1 : -1 // +ea from the left side wall toward the ridge
    const aSide = side === 'left' ? h.amin : h.amax
    const towardRidge = { x: h.ea.x * sgn, y: h.ea.y * sgn }
    const tr3 = dir3(towardRidge)
    // half frame (run, Y, Z) -> world
    const P = (run, Y, Z) => v3({ x: h.origin.x + h.ea.x * (aSide + sgn * Y) + h.eout.x * run, y: h.origin.y + h.ea.y * (aSide + sgn * Y) + h.eout.y * run }, Z)
    const t2w = tr3.clone().multiplyScalar(COS).addScaledVector(UP, SIN) // up the slope
    const n2w = tr3.clone().multiplyScalar(-SIN).addScaledVector(UP, COS) // roof normal
    const exFit = tr3.clone().multiplyScalar(cA).addScaledVector(UP, sA)
    const eyFit = tr3.clone().multiplyScalar(-sA).addScaledVector(UP, cA)
    const ridgePlane = { point: v3(ridgePt, 0), normal: tr3 }

    // panels
    const slab = (poly, x, w, mat, name, userData) =>
      rg.add(mesh(prism(polySection(poly), { origin: P(x, 0, 0), ex: tr3, ey: UP, ez: eout3, length: w }), mat, name, userData))
    runs.forEach(([x, w, p]) => {
      const i = p.index
      const ud = (layer) => ({ part: 'roof-panel', component: `roof-${side}-p${i}`, roofPanel: i, roofSide: side, layer, partial: p.partial, panelWidth: w, panelLength: roof.panel.length, panelDepth: thick })
      slab(quad(0, spec.roofSkin), x, w, mats.roofSkin, `roof-${side}-p${i}-skin-bottom`, ud('skin-bottom'))
      slab(quad(spec.roofSkin, thick - spec.roofSkin), x, w, mats.roofFoam, `roof-${side}-p${i}-foam`, ud('foam'))
      slab(quad(thick - spec.roofSkin, thick), x, w, mats.roofSkin, `roof-${side}-p${i}-skin-top`, ud('skin-top'))
    })
    // stand-in seams at interior joints, stopping short of both ends as on the lean-to
    const sm = spec.roofSeam
    const along = (p, d) => [p[0] + COS * d, p[1] + SIN * d]
    runs.slice(1).forEach(([sx], j) => {
      const a = along(Pyz(yLo, thick), sm.cutLow)
      const b = [a[0] - SIN * sm.height, a[1] + COS * sm.height]
      const L = Lunder - sm.cutLow - sm.cutHigh
      slab([a, b, along(b, L), along(a, L)], sx - sm.thickness / 2, sm.thickness, mats.aluminum, 'roof-seam', {
        part: 'roof-seam', component: `roof-${side}-seam-${j + 1}`, seamAfter: j + 1, roofSide: side,
      })
    })

    // gutter on the eave (lean-to gutter section, carried to this slope)
    rg.add(mesh(prism(section('roofGutter', sections.roofGutter.loops), {
      origin: P(0, lowShift[0], H_LOW + lowShift[1]), ex: exFit, ey: eyFit, ez: eout3, length: runEnd,
    }), mats.aluminum, `gutter-${side}`, { part: 'GF50', roofSide: side }))

    // fascia on the front gable edge, from the eave up to the ridge, cut plumb there
    const fas = sections.roofFasciaLeft
    const origin = P(runEnd, lowShift[0], H_LOW + lowShift[1]).addScaledVector(t2w, fas.tOffset)
    rg.add(mesh(prism(section('roofFasciaLeft', fas.loops, false), {
      origin, ex: eout3.clone().negate(), ey: n2w, ez: t2w, length: (half + 4 - yLo) / COS, endCut: ridgePlane,
    }), mats.aluminum, `fascia-front-${side}`, { part: 'A66048', roofSide: side }))
  }

  // stand-in ridge cap over the panel tops (no supplier section): visual only
  {
    const top = Pyz(yLo, thick)
    const zTop = atRidge(top)[1]
    const w = 6
    const c = 0.1
    const poly = [[-w, zTop - w * TAN], [0, zTop], [w, zTop - w * TAN], [w, zTop - w * TAN + c], [0, zTop + c], [-w, zTop - w * TAN + c]]
    rg.add(mesh(prism(polySection(poly), { origin: v3(ridgePt, 0), ex: dir3(h.ea), ey: UP, ez: eout3, length: runEnd }),
      mats.aluminum, 'ridge-cap', { part: 'ridge-cap', visual: true }))
  }

  // wood wedge on each level wall the roof slopes across (the side walls), as roof4.py on the
  // lean-to's level front wall: the roof rises inward over the channel depth
  for (const wall of layout.walls) {
    if (!wall.buildable || Math.abs(wall.slope) > 1e-9) continue
    const across = wall.inward.x * h.ea.x + wall.inward.y * h.ea.y // +1 / -1 for a side wall
    if (Math.abs(across) < 0.999) continue
    const a = (wall.origin.x - h.origin.x) * h.ea.x + (wall.origin.y - h.origin.y) * h.ea.y
    if (Math.sign(across) !== Math.sign(h.ridgeAlong - a)) continue // must face the ridge
    const dIn = spec.channelInnerDepth
    const poly = [[0, 0], [dIn, 0], [dIn, TAN * (dIn + spec.roofLip)], [0, TAN * spec.roofLip]]
    rg.add(mesh(prism(polySection(poly), {
      origin: v3(wall.origin, wall.topLeft), ex: dir3(wall.inward), ey: UP, ez: dir3(wall.right), length: wall.length,
    }), mats.wood, `wedge-wall-${wall.index}`, { part: 'wedge' }))
  }

  notes.push(`A-frame roof (visual only): built from the Studio (single-slope) roof sections and rules with the ridge in place of the house wall; overhangs are eave ${fmtIn(roof.overhang.left)} and front gable ${fmtIn(roof.overhang.front)} (single-slope model values unless set). The ridge cap is a stand-in: the supplier files have no A-frame ridge, house flashing or roof sizes.`)
  return rg
}

function buildHouseContext(layout, mats, grade = 0) {
  const h = layout.house
  const len = h.amax - h.amin + 120
  const height = h.heightAtHouse + 36 - grade
  const thick = 8
  const geo = new THREE.BoxGeometry(len, height, thick)
  const m = new THREE.Mesh(geo, mats.house)
  const mid = (h.amin + h.amax) / 2
  const c = { x: h.origin.x + h.ea.x * mid - h.eout.x * (thick / 2 + 0.25), y: h.origin.y + h.ea.y * mid - h.eout.y * (thick / 2 + 0.25) }
  m.position.set(c.x, grade + height / 2, c.y)
  m.rotation.y = -Math.atan2(h.ea.y, h.ea.x)
  m.name = 'house-wall'
  m.receiveShadow = true
  m.castShadow = true
  m.userData = { context: true }
  return m
}

export function disposeGroup(group) {
  group.traverse((o) => {
    if (o.isMesh) o.geometry.dispose()
  })
}
