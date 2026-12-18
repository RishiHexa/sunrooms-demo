/**
 * Walk-through tour of the 3D viewer (VISUAL ONLY): where a visitor can stand inside the room, where
 * the walk starts and the stops of the guided tour.
 *
 * Nothing here is product data and nothing here feeds the layout, cut list, parts list, pricing,
 * drawings or any stored value. It READS the numeric layout (plan outline, house frame) and returns
 * viewing positions. Every distance below is a display choice.
 *
 * Plan coordinates (inches): x, y as in the plan; the viewer maps plan (x, y) to world (X, Z).
 * yaw: heading in plan, the view direction is (sin yaw, cos yaw), as furnish.js.
 */
import { wallEndpoints } from '../floorplan/geometry.js'

export const TOUR = Object.freeze({
  eyeHeight: 63, // standing eye height above the floor (5'3")
  wallClear: 14, // closest the eye comes to a wall's plan line (the walls are ~4.4" deep)
  houseClear: 10, // to the house wall (its plan line is the siding face)
  startFromHouse: 30, // the walk starts this far out from the house wall, looking out
  walkSpeed: 50, // inches per second (about a slow walk)
  turnSpeed: 1.6, // radians per second (keyboard / buttons)
})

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

/** The room outline for walking: { poly, segs: [{ a, b, clear }] }, or null without a valid layout. */
export function roomOutline(layout) {
  const plan = layout?.planRef
  if (!layout?.ok || !plan?.vertices?.length || plan.vertices.length < 3) return null
  const segs = plan.walls.map((w, i) => {
    const [a, b] = wallEndpoints(plan, i)
    return { a, b, clear: w.house ? TOUR.houseClear : TOUR.wallClear }
  })
  return { poly: plan.vertices, segs }
}

/** true when the eye can stand at plan point p: inside the room and clear of every wall. */
export function canStand(p, outline) {
  if (!outline || !Number.isFinite(p?.x) || !Number.isFinite(p?.y)) return false
  if (!pointInPolygon(p, outline.poly)) return false
  return outline.segs.every((s) => distPointSeg(p, s.a, s.b) >= s.clear - 1e-9)
}

/**
 * One walking step from p by (dx, dy): the whole step when it is clear, else the step slid along
 * the blocking wall (one axis only), else no move. Returns the new point.
 */
export function stepWalk(p, dx, dy, outline) {
  const tries = [
    { x: p.x + dx, y: p.y + dy },
    { x: p.x + dx, y: p.y },
    { x: p.x, y: p.y + dy },
  ]
  return tries.find((q) => canStand(q, outline)) ?? { x: p.x, y: p.y }
}

/** Area centroid of a polygon (falls back to the vertex mean for a degenerate one). */
export function centroid(poly) {
  let a = 0
  let cx = 0
  let cy = 0
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const f = poly[j].x * poly[i].y - poly[i].x * poly[j].y
    a += f
    cx += (poly[j].x + poly[i].x) * f
    cy += (poly[j].y + poly[i].y) * f
  }
  if (Math.abs(a) < 1e-9) {
    const n = poly.length
    return { x: poly.reduce((s, p) => s + p.x, 0) / n, y: poly.reduce((s, p) => s + p.y, 0) / n }
  }
  return { x: cx / (3 * a), y: cy / (3 * a) }
}

const yawOf = (f) => Math.atan2(f.x, f.y)

/**
 * Where the walk starts: in front of the middle of the house wall, looking out into the room.
 * { x, y, yaw }, or null when nowhere in the room is clear to stand (room too small).
 */
export function startPose(layout, outline = roomOutline(layout)) {
  if (!outline) return null
  const h = layout.house
  const c = centroid(outline.poly)
  const cands = []
  if (h) {
    const u = (h.amin + h.amax) / 2
    for (const v of [TOUR.startFromHouse, TOUR.startFromHouse * 0.6, (h.depth ?? 0) / 2]) {
      cands.push({ x: h.origin.x + h.ea.x * u + h.eout.x * v, y: h.origin.y + h.ea.y * u + h.eout.y * v })
    }
  }
  cands.push(c)
  const p = cands.find((q) => canStand(q, outline))
  if (!p) return null
  const yaw = h ? yawOf(h.eout) : 0
  return { x: p.x, y: p.y, yaw }
}

/**
 * Stops of the guided tour, in order: the start (looking out from the house), then from the middle
 * of the room a look at every glass wall in turn, then back toward the house.
 * [{ x, y, yaw, wall? }]: wall is the plan wall index a stop looks at (the viewer labels it).
 */
export function tourStops(layout, outline = roomOutline(layout)) {
  const start = startPose(layout, outline)
  if (!start) return []
  const plan = layout.planRef
  const c = centroid(outline.poly)
  const mid = canStand(c, outline) ? c : { x: start.x, y: start.y }
  const stops = [start]
  // walls in plan order starting after the house wall, so the look sweeps round the room
  const n = plan.walls.length
  const hi = Math.max(0, plan.walls.findIndex((w) => w.house))
  for (let k = 1; k < n; k++) {
    const i = (hi + k) % n
    const [a, b] = wallEndpoints(plan, i)
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const f = { x: m.x - mid.x, y: m.y - mid.y }
    if (Math.hypot(f.x, f.y) < 1e-6) continue
    stops.push({ x: mid.x, y: mid.y, yaw: yawOf(f), wall: i })
  }
  if (layout.house) {
    const back = { x: -layout.house.eout.x, y: -layout.house.eout.y }
    stops.push({ x: mid.x, y: mid.y, yaw: yawOf(back), wall: plan.walls[hi]?.house ? hi : undefined })
  }
  return stops
}

/** Shortest signed turn from yaw a to yaw b (radians, -PI..PI). */
export function turnBetween(a, b) {
  let d = (b - a) % (2 * Math.PI)
  if (d > Math.PI) d -= 2 * Math.PI
  if (d < -Math.PI) d += 2 * Math.PI
  return d
}

/** Plan direction of a heading. */
export const headingOf = (yaw) => ({ x: Math.sin(yaw), y: Math.cos(yaw) })
/** Plan direction to the viewer's right for a heading (world forward x up). */
export const rightOf = (yaw) => ({ x: -Math.cos(yaw), y: Math.sin(yaw) })

