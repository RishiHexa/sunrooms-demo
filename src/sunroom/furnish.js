/**
 * Furniture staging for the 3D view (VISUAL ONLY). Places the interior props (public/props/*.glb,
 * docs/props) inside the room so a customer can picture it furnished.
 *
 * Nothing here is product data and nothing here feeds the layout, cut list, parts list, pricing,
 * drawings or any stored value: it READS the numeric layout (house frame, plan walls, door panels)
 * and returns where to draw each prop. Every size and clearance below is a display choice.
 *
 * Deterministic: same layout -> same arrangement. A prop that does not fit (inside the walls, clear
 * of the other props and of the door approaches) is left out, never squeezed or scaled.
 *
 * Plan coordinates (inches): x, y as in the plan; the viewer maps plan (x, y) to world (X, Z).
 * yaw: world rotation about +Y that turns the prop's front (+Z) to its facing direction f, i.e.
 * f = (sin yaw, cos yaw) in plan (x, y).
 */
import { wallEndpoints } from '../floorplan/geometry.js'
import { wallPoint } from './layout.js'

/** Prop sizes in inches, width x height x depth (from docs/props/props-manifest.json bbox_in). */
export const PROP_SIZE = Object.freeze({
  int_loveseat: [60, 33.82, 33.19],
  int_armchair: [30.08, 33.82, 32],
  int_coffee_table: [35.83, 18.19, 35.83],
  int_side_table: [18.11, 22.01, 18.11],
  int_rug: [96.06, 0.51, 59.84],
  int_plant_floor: [24.73, 65.44, 23.87],
  int_floor_lamp: [14.17, 61.91, 14.17],
  int_ceiling_fan: [52, 11.81, 52], // footprint = the 52" blade sweep, not the 5-blade bbox
  int_bistro_table: [29.92, 29.92, 29.92],
  int_bistro_chair: [18.07, 33.89, 20.01],
  int_console: [48.03, 29.96, 15.96],
  int_plant_table: [8.01, 11.72, 7.76],
  int_plant_hanging: [13.95, 29.16, 14.09],
  int_cushion: [18.11, 5.91, 18.11],
  int_throw: [23.7, 3.82, 17.72],
})

/** Every prop file the stager can use (the viewer loads these). */
export const PROP_IDS = Object.freeze(Object.keys(PROP_SIZE))

/** Props hung from the ceiling: origin at the mounting point, the prop hangs in -Y. */
export const CEILING_PROPS = Object.freeze(['int_ceiling_fan', 'int_plant_hanging'])

const M = 39.3701 // inches per metre (props are authored in metres)

// Display clearances (inches). Plan lines are the walls' OUTSIDE lines; the 4-Season wall is about
// 4.4" deep (spec.channelInnerDepth), so 8" keeps a prop ~3.5" off the glass.
export const CLEAR = Object.freeze({
  wall: 8, // from a glass wall's plan line
  house: 2, // from the house wall (its plan line is the siding face)
  between: 2, // between two standing props
  doorApproach: 36, // kept free inside a door panel
  backToHouse: 10, // loveseat back from the house wall line
  fanHeadroom: 78, // lowest blade tip above the floor, else no fan
})

// Seat geometry of int_loveseat / int_armchair (from the GLB, metres): cushion top, back cushion face.
const SEAT_TOP = 0.389 * M
const BACK_FACE = -0.185 * M
const CUSHION_TILT = (70 * Math.PI) / 180 // leaning back against the back cushion
// bistro chair centre from the table centre: 15" table radius + 3" + half the chair depth
const BISTRO_CHAIR = 28

const dot = (a, b) => a.x * b.x + a.y * b.y

/**
 * @param layout computeLayout result
 * @returns {{ id: string, key: string, x: number, y: number, z: number, yaw: number, tilt?: number,
 *   mount: 'floor'|'on'|'ceiling', ceilingEstimate?: number }[]}
 *   x, y plan position (inches); z elevation of the prop origin (floor items 0, 'on' items the
 *   surface they sit on); ceiling items carry ceilingEstimate (wall-top line height there) and the
 *   viewer hangs them from the roof underside it finds above (x, y).
 */
export function planFurniture(layout) {
  if (!layout?.ok || !layout.house || !layout.planRef) return []
  const h = layout.house
  const plan = layout.planRef

  // room frame: u along the house wall (ea), v out of the house into the room (eout)
  const P = (u, v) => ({ x: h.origin.x + h.ea.x * u + h.eout.x * v, y: h.origin.y + h.ea.y * u + h.eout.y * v })
  const yawOf = (f) => Math.atan2(f.x, f.y)
  const OUT = h.eout // facing away from the house (toward the view)
  const ALONG = h.ea
  const BACK = { x: -ALONG.x, y: -ALONG.y }

  const segs = plan.walls.map((w, i) => {
    const [a, b] = wallEndpoints(plan, i)
    return { a, b, clear: w.house ? CLEAR.house : CLEAR.wall }
  })

  // door approaches: a rectangle inside every door panel, kept free of standing props
  const doorZones = []
  for (const wall of layout.walls) {
    if (!wall.buildable) continue
    for (const p of wall.panels) {
      if (p.type !== 'door') continue
      const depth = CLEAR.wall + CLEAR.doorApproach
      const c = wallPoint(wall, (p.s0 + p.s1) / 2, depth / 2)
      doorZones.push(rect(c, wall.inward, (p.s1 - p.s0) / 2 + 4, depth / 2))
    }
  }

  const ceilingAt = (pt) => {
    const u = dot({ x: pt.x - h.origin.x, y: pt.y - h.origin.y }, h.ea)
    const v = dot({ x: pt.x - h.origin.x, y: pt.y - h.origin.y }, h.eout)
    if (h.style === 'studio') return h.eaveHeight + h.slope * ((h.amax - h.amin) / 2 - Math.abs(u - h.ridgeAlong))
    return h.frontHeight + h.slope * (h.depth - v)
  }

  /** Try one arrangement; returns { items, score }. */
  function arrange(uc, bistroU) {
    const items = []
    const solids = [] // footprints of standing props
    const ceilingSolids = []
    let score = 0
    const fits = (r) => rectInRoom(r, plan, segs)
    const free = (r, list) => !list.some((o) => rectsOverlap(r, o, CLEAR.between))
    const placeFloor = (id, key, c, f, weight, { solid = true, avoidDoors = true } = {}) => {
      const [w, , d] = PROP_SIZE[id]
      const r = rect(c, f, w / 2, d / 2)
      if (!fits(r)) return null
      if (solid && (!free(r, solids) || (avoidDoors && !free(r, doorZones)))) return null
      if (solid) solids.push(r)
      const it = { id, key, x: c.x, y: c.y, z: 0, yaw: yawOf(f), mount: 'floor' }
      items.push(it)
      score += weight
      return it
    }
    const placeCeiling = (id, key, c, weight) => {
      const [w, hgt, d] = PROP_SIZE[id]
      const r = rect(c, OUT, w / 2, d / 2)
      if (!fits(r) || !free(r, ceilingSolids)) return null
      const est = ceilingAt(c)
      if (id === 'int_ceiling_fan' && est - hgt < CLEAR.fanHeadroom) return null
      // a hanging planter must also clear the tall standing props below it
      if (id === 'int_plant_hanging' && !free(r, solids)) return null
      ceilingSolids.push(r)
      const it = { id, key, x: c.x, y: c.y, z: est, yaw: yawOf(OUT), mount: 'ceiling', ceilingEstimate: est }
      items.push(it)
      score += weight
      return it
    }
    /** a prop resting on another one, at local (lx, lz) of the host's frame, `top` inches up */
    const placeOn = (id, key, host, lx, lz, top, { yaw = 0, tilt } = {}) => {
      const c = local(host, lx, lz)
      const it = { id, key, x: c.x, y: c.y, z: top, yaw: host.yaw + yaw, mount: 'on' }
      if (tilt != null) it.tilt = tilt
      items.push(it)
      return it
    }

    // living group, back to the house, facing out ------------------------------------------
    const vb = CLEAR.backToHouse
    const [lsW, , lsD] = PROP_SIZE.int_loveseat
    const loveseat = placeFloor('int_loveseat', 'loveseat', P(uc, vb + lsD / 2), OUT, 10)
    const coffee = placeFloor('int_coffee_table', 'coffee-table', P(uc, vb + 64), OUT, 4)
    if (loveseat || coffee) placeFloor('int_rug', 'rug', P(uc, vb + 56), OUT, 3, { solid: false })
    const armOff = PROP_SIZE.int_coffee_table[0] / 2 + 12 + PROP_SIZE.int_armchair[2] / 2
    placeFloor('int_armchair', 'armchair-left', P(uc - armOff, vb + 64), ALONG, 5)
    placeFloor('int_armchair', 'armchair-right', P(uc + armOff, vb + 64), BACK, 5)
    const side = placeFloor('int_side_table', 'side-table', P(uc - (lsW / 2 + 3 + PROP_SIZE.int_side_table[0] / 2), vb + 10), OUT, 2)
    placeFloor('int_floor_lamp', 'floor-lamp', P(uc + lsW / 2 + 4 + PROP_SIZE.int_floor_lamp[0] / 2, vb + 8), OUT, 2)

    // bistro set ----------------------------------------------------------------------------
    if (bistroU != null) {
      const vt = Math.max(vb + 64, h.depth - CLEAR.wall - 15 - 18)
      const table = placeFloor('int_bistro_table', 'bistro-table', P(bistroU, vt), OUT, 3)
      if (table) {
        placeFloor('int_bistro_chair', 'bistro-chair-left', P(bistroU - BISTRO_CHAIR, vt), ALONG, 2)
        placeFloor('int_bistro_chair', 'bistro-chair-right', P(bistroU + BISTRO_CHAIR, vt), BACK, 2)
      }
    }

    // console against the house wall, then a floor plant in a corner ------------------------
    const cD = PROP_SIZE.int_console[2]
    const cW = PROP_SIZE.int_console[0]
    let consoleIt = null
    for (const u of [h.amax - CLEAR.wall - cW / 2 - 2, h.amin + CLEAR.wall + cW / 2 + 2]) {
      consoleIt = placeFloor('int_console', 'console', P(u, CLEAR.house + 1 + cD / 2), OUT, 2)
      if (consoleIt) break
    }
    const pr = Math.max(PROP_SIZE.int_plant_floor[0], PROP_SIZE.int_plant_floor[2]) / 2
    const inset = CLEAR.wall + pr + 2
    let plantU = null
    for (const [u, v] of [
      [h.amin + inset, h.depth - inset],
      [h.amax - inset, h.depth - inset],
      [h.amin + inset, CLEAR.house + pr + 2],
      [h.amax - inset, CLEAR.house + pr + 2],
    ]) {
      if (placeFloor('int_plant_floor', 'plant-floor', P(u, v), OUT, 2)) {
        plantU = u
        break
      }
    }

    // small things on the furniture ---------------------------------------------------------
    if (side) placeOn('int_plant_table', 'plant-table', side, 0, 0, PROP_SIZE.int_side_table[1])
    else if (consoleIt) placeOn('int_plant_table', 'plant-table', consoleIt, cW / 2 - 10, 0, PROP_SIZE.int_console[1])
    else if (coffee) placeOn('int_plant_table', 'plant-table', coffee, 6, -4, PROP_SIZE.int_coffee_table[1])
    if (loveseat) {
      // pillows leaning on the back cushion at both ends; the throw folded on the right seat
      const t = PROP_SIZE.int_cushion[0] / 2
      const lz = BACK_FACE + t * Math.cos(CUSHION_TILT)
      const z = SEAT_TOP - 0.8 + t * Math.sin(CUSHION_TILT)
      placeOn('int_cushion', 'cushion-left', loveseat, -0.55 * M, lz, z, { yaw: 0.14, tilt: CUSHION_TILT })
      placeOn('int_cushion', 'cushion-right', loveseat, 0.55 * M, lz, z, { yaw: -0.14, tilt: CUSHION_TILT })
      placeOn('int_throw', 'throw', loveseat, 0.3 * M, 0.08 * M, SEAT_TOP - 0.4, { yaw: 0.12 })
    }

    // ceiling -----------------------------------------------------------------------------------
    // fan over the coffee table (or in front of the loveseat)
    if (coffee) placeCeiling('int_ceiling_fan', 'ceiling-fan', coffee, 2)
    else if (loveseat) placeCeiling('int_ceiling_fan', 'ceiling-fan', P(uc, vb + 40), 2)
    // hanging planter in a front corner, the one away from the floor plant first
    const hpInset = CLEAR.wall + PROP_SIZE.int_plant_hanging[0] / 2 + 6
    let hangCorners = [h.amax - hpInset, h.amin + hpInset]
    if (plantU != null && Math.abs(hangCorners[1] - plantU) > Math.abs(hangCorners[0] - plantU)) hangCorners = hangCorners.reverse()
    for (const u of hangCorners) if (placeCeiling('int_plant_hanging', 'plant-hanging', P(u, h.depth - hpInset), 1)) break

    return { items, score }
  }

  // candidate arrangements: living centred; or living to one side with the bistro set beside it
  const mid = (h.amin + h.amax) / 2
  const livingHalf = PROP_SIZE.int_coffee_table[0] / 2 + 12 + PROP_SIZE.int_armchair[2] + CLEAR.between
  const bistroHalf = BISTRO_CHAIR + PROP_SIZE.int_bistro_chair[2] / 2 + CLEAR.between
  const left = h.amin + CLEAR.wall + livingHalf
  const right = h.amax - CLEAR.wall - livingHalf
  const candidates = [
    [mid, null],
    [left, h.amax - CLEAR.wall - bistroHalf],
    [right, h.amin + CLEAR.wall + bistroHalf],
  ]
  let best = null
  for (const [uc, bu] of candidates) {
    const r = arrange(uc, bu)
    if (!best || r.score > best.score) best = r // ties keep the earlier (centred) one
  }
  return best.items
}

// ---------------------------------------------------------------------------------------------
// geometry helpers (plan inches)
// ---------------------------------------------------------------------------------------------

/** oriented rectangle: centre c, facing f (unit), half width hw (across f), half depth hd (along f) */
export function rect(c, f, hw, hd) {
  const r = { x: f.y, y: -f.x }
  const pts = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ].map(([a, b]) => ({ x: c.x + r.x * a + f.x * b, y: c.y + r.y * a + f.y * b }))
  return { c, f, r, hw, hd, pts }
}

/** point at local (lx, lz) of a placed prop (its +X right, +Z front), plan coordinates */
function local(it, lx, lz) {
  const s = Math.sin(it.yaw)
  const c = Math.cos(it.yaw)
  // world rotation about +Y by yaw: local (lx, lz) -> world (lx c + lz s, -lx s + lz c) = plan (x, y)
  return { x: it.x + lx * c + lz * s, y: it.y - lx * s + lz * c }
}

function pointInPolygon(p, poly) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]
    const b = poly[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

function distPointSeg(p, a, b) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const L2 = dx * dx + dy * dy
  const t = L2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

function segsCross(a, b, c, d) {
  const o = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
  const d1 = o(c, d, a)
  const d2 = o(c, d, b)
  const d3 = o(a, b, c)
  const d4 = o(a, b, d)
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
}

function pointInRect(p, R) {
  const dx = p.x - R.c.x
  const dy = p.y - R.c.y
  return Math.abs(dx * R.r.x + dy * R.r.y) <= R.hw && Math.abs(dx * R.f.x + dy * R.f.y) <= R.hd
}

/** distance from a wall segment to a rectangle (0 when they touch or cross) */
function distSegRect(a, b, R) {
  if (pointInRect(a, R) || pointInRect(b, R)) return 0
  let d = Infinity
  for (let i = 0; i < 4; i++) {
    const p = R.pts[i]
    const q = R.pts[(i + 1) % 4]
    if (segsCross(a, b, p, q)) return 0
    d = Math.min(d, distPointSeg(p, a, b), distPointSeg(a, p, q), distPointSeg(b, p, q))
  }
  return d
}

/** rectangle fully inside the room and at least each wall's clearance from it */
export function rectInRoom(R, plan, segs) {
  const poly = plan.vertices
  if (!pointInPolygon(R.c, poly)) return false
  if (!R.pts.every((p) => pointInPolygon(p, poly))) return false
  return segs.every((s) => distSegRect(s.a, s.b, R) >= s.clear - 1e-9)
}

/** separating-axis test with a gap: true when the two rectangles are closer than `gap` */
export function rectsOverlap(A, B, gap = 0) {
  for (const axis of [A.r, A.f, B.r, B.f]) {
    const proj = (R) => {
      const c = R.c.x * axis.x + R.c.y * axis.y
      const e = R.hw * Math.abs(R.r.x * axis.x + R.r.y * axis.y) + R.hd * Math.abs(R.f.x * axis.x + R.f.y * axis.y)
      return [c - e, c + e]
    }
    const [a0, a1] = proj(A)
    const [b0, b1] = proj(B)
    if (a1 + gap <= b0 || b1 + gap <= a0) return false
  }
  return true
}
