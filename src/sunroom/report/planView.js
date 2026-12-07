/**
 * Plan geometry for the drawing set (pure): the plan turned so the house wall is at the top of
 * the page and the front at the bottom (the 2D editor's default view), the wall band (frame depth)
 * of every sunroom wall, and the roof outline. Nothing here changes a layout value.
 */
import { wallEndpoints } from '../../floorplan/geometry.js'
import { wallPoint } from '../layout.js'

const dot = (a, b) => a.x * b.x + a.y * b.y

/**
 * Page axes for the plan: R = page right, F = page down, as plan directions. With a house wall,
 * F runs from the house into the room, so the house is at the top; without one, the plan as stored.
 */
export function planAxes(layout) {
  const h = layout.house
  if (!h) return { R: { x: 1, y: 0 }, F: { x: 0, y: 1 } }
  return { R: { x: h.eout.y, y: -h.eout.x }, F: { x: h.eout.x, y: h.eout.y } }
}

/** Plan point -> plan-view coordinates (inches, x right, y down the page). */
export function toView(axes, p) {
  return { x: dot(p, axes.R), y: dot(p, axes.F) }
}

/** Bounds (view inches) of a list of view points. */
export function viewBounds(pts) {
  const xs = pts.map((p) => p.x)
  const ys = pts.map((p) => p.y)
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) }
}

/**
 * Fit view inches into a page box at scale k (points per inch), centred.
 * @returns (p: plan point) -> [x, y] page points
 */
export function planToPage(axes, bounds, k, box) {
  const cx = box.x + box.w / 2 - ((bounds.minX + bounds.maxX) / 2) * k
  const cy = box.y + box.h / 2 - ((bounds.minY + bounds.maxY) / 2) * k
  const P = (p) => {
    const v = toView(axes, p)
    return [cx + v.x * k, cy + v.y * k]
  }
  /** View inches -> page points. */
  P.view = (x, y) => [cx + x * k, cy + y * k]
  return P
}

/**
 * Inner line of the wall band: every sunroom wall offset inward by `depth`, the house wall by 0,
 * consecutive lines intersected (parallel lines, e.g. a straight joint, keep the offset vertex).
 * @returns plan points, one per plan vertex
 */
export function bandInner(plan, layout, depth) {
  const n = plan.vertices.length
  const lines = plan.walls.map((w, i) => {
    const [a, b] = wallEndpoints(plan, i)
    const lw = layout.walls.find((x) => x.index === i)
    const inward = lw?.inward ?? (() => {
      // house wall: inward = the room side
      const h = layout.house
      return h ? h.eout : { x: 0, y: 0 }
    })()
    const d = w.house ? 0 : depth
    return { p: { x: a.x + inward.x * d, y: a.y + inward.y * d }, q: { x: b.x + inward.x * d, y: b.y + inward.y * d } }
  })
  const out = []
  for (let v = 0; v < n; v++) {
    const L1 = lines[(v - 1 + n) % n]
    const L2 = lines[v]
    const d1 = { x: L1.q.x - L1.p.x, y: L1.q.y - L1.p.y }
    const d2 = { x: L2.q.x - L2.p.x, y: L2.q.y - L2.p.y }
    const den = d1.x * d2.y - d1.y * d2.x
    if (Math.abs(den) < 1e-9) {
      out.push({ ...L2.p })
      continue
    }
    const t = ((L2.p.x - L1.p.x) * d2.y - (L2.p.y - L1.p.y) * d2.x) / den
    out.push({ x: L1.p.x + d1.x * t, y: L1.p.y + d1.y * t })
  }
  return out
}

/** Quad of a wall band between wall-local s0..s1, depth d0..d1 (plan points). */
export function wallQuad(wall, s0, s1, d0, d1) {
  return [wallPoint(wall, s0, d0), wallPoint(wall, s1, d0), wallPoint(wall, s1, d1), wallPoint(wall, s0, d1)]
}

/**
 * Roof outline in plan (overhangs included) from computeRoof, and the ridge line on a Studio
 * roof. null when there is no roof result.
 */
export function roofOutline(layout, roof) {
  const h = layout.house
  if (!h || !roof?.overhang || !roof.footprint) return null
  const ov = roof.overhang
  const P = (a, d) => ({ x: h.origin.x + h.ea.x * a + h.eout.x * d, y: h.origin.y + h.ea.y * a + h.eout.y * d })
  let a0
  let a1
  if (roof.style === 'studio') {
    a0 = h.amin - ov.left
    a1 = h.amax + ov.right
  } else {
    a0 = roof.footprint.x0
    a1 = roof.footprint.x0 + roof.footprint.span
  }
  const d1 = h.depth + ov.front
  const outline = [P(a0, 0), P(a1, 0), P(a1, d1), P(a0, d1)]
  const ridge = roof.style === 'studio' && h.ridgeAlong != null ? [P(h.ridgeAlong, 0), P(h.ridgeAlong, d1)] : null
  return { outline, ridge }
}

/**
 * Every roof panel in plan (its horizontal projection), from computeRoof's panel run; the same
 * placement build3d.js uses. [] when there is no roof result.
 *   lean-to: panel i from a = x to x + width, from roofPanelTopFromHouse (the back channel) to the
 *            front roof edge.
 *   Studio:  panel i from the house (start) to start + width along the run, one per half, from the
 *            eave edge to the ridge.
 * @returns {{ panel, half: 'left'|'right'|null, mark: string, quad: object[] }[]}
 *   half is the page side (house at the top of the page), not the a-min / a-max end.
 */
export function roofPanelQuads(layout, roof, sections) {
  const h = layout.house
  if (!h || !roof?.panel || !roof.footprint || !roof.overhang) return []
  const P = (a, d) => ({ x: h.origin.x + h.ea.x * a + h.eout.x * d, y: h.origin.y + h.ea.y * a + h.eout.y * d })
  const quad = (a0, a1, d0, d1) => [P(a0, d0), P(a1, d0), P(a1, d1), P(a0, d1)]
  if (roof.style === 'studio') {
    const R = planAxes(layout).R
    const aminIsLeft = dot(h.ea, R) > 0
    const out = []
    for (const end of ['amin', 'amax']) {
      const half = (end === 'amin') === aminIsLeft ? 'left' : 'right'
      const aEdge = end === 'amin' ? h.amin - roof.overhang[aminIsLeft ? 'left' : 'right'] : h.amax + roof.overhang[aminIsLeft ? 'right' : 'left']
      for (const p of roof.panels) {
        out.push({ panel: p, half, mark: `RP${p.index}${half === 'left' ? 'L' : 'R'}`, quad: quad(aEdge, h.ridgeAlong, p.start, p.start + p.width) })
      }
    }
    return out
  }
  const d0 = sections.roofPanelTopFromHouse
  const d1 = h.depth + roof.overhang.front
  return roof.panels.map((p) => ({ panel: p, half: null, mark: `RP${p.index}`, quad: quad(p.x, p.x + p.width, d0, d1) }))
}
