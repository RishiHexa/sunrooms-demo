/**
 * Where the roof's drag handles sit and what each one measures. Pure: from the layout and
 * computeRoof(layout), never from rendered geometry. World: x = plan x, y up, z = plan y, inches.
 * Each handle is { key, at, dir, value, scale }: moving it t inches along the unit vector dir
 * changes the value by scale * t.
 *   Studio   left, right, front (overhangs), frontHeight, backHeight
 *   A-frame  eave, front (overhangs), wallHeight, pitch (value = rise in inches per foot)
 */

/** World point at `a` along the house wall, `t` out from it, `y` up. */
export function roofPoint(house, a, t, y) {
  const { origin: o, ea, eout } = house
  return { x: o.x + ea.x * a + eout.x * t, y, z: o.y + ea.y * a + eout.y * t }
}

/** +1 when the plan's 'left' edge is the a-min end (the same test as roofPanels.js). */
const leftSign = (house) => (house.ea.x * house.eout.y - house.ea.y * house.eout.x > 0 ? 1 : -1)

export function roofHandles(layout, roof) {
  const h = layout?.house
  if (!h || !roof?.overhang) return []
  const { amin, amax, depth } = h
  const ov = roof.overhang
  const top = roof.panel.thickness // the handles of the edges sit on the panels, not under them
  const at = (a, t, y) => roofPoint(h, a, t, y)
  const s = leftSign(h)
  const aLeft = s > 0 ? amin : amax // wall line of the left side
  const aRight = s > 0 ? amax : amin
  const toLeft = { x: -s * h.ea.x, y: 0, z: -s * h.ea.y }
  const toRight = { x: s * h.ea.x, y: 0, z: s * h.ea.y }
  const out = { x: h.eout.x, y: 0, z: h.eout.y }
  const up = { x: 0, y: 1, z: 0 }
  const item = (key, point, dir, value, scale = 1) => ({ key, at: point, dir, value, scale })

  if (h.style === 'studio') {
    const half = (amax - amin) / 2
    const mid = h.ridgeAlong
    const eaveY = h.eaveHeight - h.slope * ov.left + top
    const list = [
      item('eave', at(aLeft - s * ov.left, (depth + ov.front) / 2, eaveY), toLeft, ov.left),
      // on the left rake of the gable, clear of the pitch handle at the ridge
      item('front', at((mid + aLeft) / 2, depth + ov.front, (h.eaveHeight + h.ridgeHeight) / 2 + top), out, ov.front),
      item('wallHeight', at(aRight, depth, h.eaveHeight), up, h.eaveHeight),
    ]
    if (half > 0) list.push(item('pitch', at(mid, depth, h.ridgeHeight + top), up, h.pitchPerFoot, 12 / half))
    return list
  }

  const roofY = (t) => h.frontHeight + h.slope * (depth - t) + top
  const midT = (depth + ov.front) / 2
  const midA = (aLeft - s * ov.left + aRight + s * ov.right) / 2
  return [
    item('left', at(aLeft - s * ov.left, midT, roofY(midT)), toLeft, ov.left),
    item('right', at(aRight + s * ov.right, midT, roofY(midT)), toRight, ov.right),
    item('front', at(midA, depth + ov.front, roofY(depth + ov.front)), out, ov.front),
    item('frontHeight', at(aLeft, depth, h.frontHeight), up, h.frontHeight),
    item('backHeight', at(aLeft, 0, h.heightAtHouse), up, h.heightAtHouse),
  ]
}
