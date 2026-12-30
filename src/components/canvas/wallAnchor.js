/**
 * Where the canvas controls of a plan wall sit, in world coordinates ({ x, y: up, z: plan y },
 * inches). Pure.
 */
import { outwardNormal, wallEndpoints } from '../../floorplan/geometry.js'

// as the 3D viewer draws its own size label (SunroomViewer3D DIM_OFFSET_IN / DIM_HEIGHT_IN)
const LABEL_OFFSET_IN = 30
const LABEL_HEIGHT_IN = 0.5

/** Middle of wall i at height y. */
export function wallMiddle(plan, i, y = 0) {
  const [a, b] = wallEndpoints(plan, i)
  return { x: (a.x + b.x) / 2, y, z: (a.y + b.y) / 2 }
}

/** The wall's size-label point: outside the wall; inside the room for the house wall. */
export function wallLabelPoint(plan, i) {
  const m = wallMiddle(plan, i, LABEL_HEIGHT_IN)
  const n = outwardNormal(plan, i)
  const k = plan.walls[i].house ? -LABEL_OFFSET_IN : LABEL_OFFSET_IN
  return { x: m.x + n.x * k, y: m.y, z: m.z + n.y * k }
}
