/**
 * Client ticket 2026-12-21 (Sunroom Fixes 12-21):
 *   deleteWall      remove a wall, the walls on either side extend to meet (also undoes a 45° corner)
 *   growPanelCount  panels added with the stepper copy an existing panel's style
 */
import { describe, expect, it } from 'vitest'
import { createDefaultPlan } from './defaults.js'
import { canDeleteWall, chamferCorner, deleteWall, growPanelCount, interiorAngle, setPanelCount, splitWallAt } from './geometry.js'

const ok = (r) => {
  if (!r.ok) throw new Error(r.error)
  return r.plan
}
/** Default 81" x 55" plan (house = wall 0, the back) */
const base = () => createDefaultPlan()
/** Same, without a house wall */
function plain() {
  const p = createDefaultPlan()
  p.walls.forEach((w) => (w.house = false))
  return p
}
const RECT = [{ x: 0, y: 0 }, { x: 81, y: 0 }, { x: 81, y: 55 }, { x: 0, y: 55 }]

describe('deleteWall', () => {
  it('deleting a 45° corner wall brings the square corner back', () => {
    const p = base()
    const c = ok(chamferCorner(p, 2, 18)) // front-right corner: corner wall is wall 2
    expect(c.vertices.length).toBe(5)
    const d = ok(deleteWall(c, 2))
    expect(d.vertices).toEqual(RECT)
    expect(d.walls.map((w) => w.orientation)).toEqual(['h', 'v', 'h', 'v'])
    expect(d.walls[0].house).toBe(true)
    expect(interiorAngle(d, 2)).toBeCloseTo(90, 9)
  })
  it('a wall in line with its neighbour: the neighbour takes its length', () => {
    const s = ok(splitWallAt(base(), 2, { x: 60, y: 55 })) // front: (81,55)->(60,55) and (60,55)->(0,55)
    const a = ok(deleteWall(s, 2)) // the right-hand piece: the left-hand piece extends to the corner
    expect(a.vertices).toEqual(RECT)
    const b = ok(deleteWall(s, 3)) // the left-hand piece: the right-hand piece extends
    expect(b.vertices).toEqual(RECT)
  })
  it('the last wall (it closes the polygon on vertex 0)', () => {
    const c = ok(chamferCorner(plain(), 3, 18)) // [v0, v1, v2, (18,55), (0,37)]; wall 4 = (0,37) -> v0
    const d = ok(deleteWall(c, 4))
    expect(d.vertices.length).toBe(4)
    expect(d.vertices[0].x).toBeCloseTo(-37, 9) // the corner wall runs on until it meets the back wall's line
    expect(d.vertices[0].y).toBe(0)
    expect(d.vertices.slice(1)).toEqual([{ x: 81, y: 0 }, { x: 81, y: 55 }, { x: 18, y: 55 }])
    expect(d.walls.length).toBe(4)
  })
  it('refused: house wall, parallel neighbours, neighbours that would turn back, 3 walls', () => {
    expect(deleteWall(base(), 0)).toMatchObject({ ok: false, error: expect.stringMatching(/house wall/) })
    expect(deleteWall(base(), 1)).toMatchObject({ ok: false, error: expect.stringMatching(/parallel/) })
    const trap = plain()
    trap.vertices = [{ x: 20, y: 0 }, { x: 80, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }] // widening to the front
    trap.walls.forEach((w) => (w.orientation = null))
    expect(deleteWall(trap, 2)).toMatchObject({ ok: false, error: expect.stringMatching(/turn back/) })
    const tri = ok(deleteWall(ok(chamferCorner(base(), 2, 18)), 2))
    const t3 = { ...tri, vertices: tri.vertices.slice(0, 3), walls: tri.walls.slice(0, 3) }
    expect(deleteWall(t3, 1)).toMatchObject({ ok: false, error: expect.stringMatching(/at least 3/) })
  })
  it('canDeleteWall: not the house wall, not below 4 walls', () => {
    expect(canDeleteWall(base(), 0)).toBe(false)
    expect(canDeleteWall(base(), 2)).toBe(true)
    expect(canDeleteWall(base(), 9)).toBe(false)
  })
  it('keeps the neighbours\' stored data and does not mutate the input', () => {
    const c = ok(chamferCorner(base(), 2, 18))
    c.walls[3].windows = [{ type: 'slider', transom: true }]
    c.walls[3].panels = 2
    const before = JSON.stringify(c)
    const d = ok(deleteWall(c, 2))
    expect(JSON.stringify(c)).toBe(before)
    expect(d.walls[2].windows).toEqual([{ type: 'slider', transom: true }])
    expect(d.walls[2].panels).toBe(2)
  })
})

describe('growPanelCount', () => {
  const FRONT = 2
  function withFront(windows, sizes, panels) {
    const p = base()
    Object.assign(p.walls[FRONT], { windows, sizes, panels })
    return p
  }
  it('one panel: the new panel copies its option and knee / transom heights, not its width', () => {
    const p = withFront([{ type: 'slider', transom: true, kneeSolid: true }], [{ width: 40, kneeTop: 20, transomClear: 12 }], 1)
    const q = ok(growPanelCount(p, FRONT, 2, 1))
    expect(q.walls[FRONT].panels).toBe(2)
    expect(q.walls[FRONT].windows).toEqual([
      { type: 'slider', transom: true, kneeSolid: true },
      { type: 'slider', transom: true, kneeSolid: true },
    ])
    expect(q.walls[FRONT].sizes).toEqual([
      { width: 40, kneeTop: 20, transomClear: 12 },
      { width: null, kneeTop: 20, transomClear: 12 },
    ])
  })
  it('several panels: the nearest panel to the left that is not a door', () => {
    const p = withFront([{ type: 'casement', transom: false }, { type: 'door', transom: false }], null, 2)
    const q = ok(growPanelCount(p, FRONT, 4, 2))
    expect(q.walls[FRONT].windows).toEqual([
      { type: 'casement', transom: false },
      { type: 'door', transom: false },
      { type: 'casement', transom: false },
      { type: 'casement', transom: false },
    ])
  })
  it('automatic count: grows from the laid-out count', () => {
    const p = withFront([null, null, { type: 'fixed', transom: true }], null, null)
    const q = ok(growPanelCount(p, FRONT, 4, 3))
    expect(q.walls[FRONT].windows[3]).toEqual({ type: 'fixed', transom: true })
  })
  it('entries left beyond the old count are replaced by the copy', () => {
    const p = withFront([null, null, { type: 'door', transom: false }], null, 2) // stale door from a 3-panel count
    const q = ok(growPanelCount(p, FRONT, 3, 2))
    expect(q.walls[FRONT].windows).toBe(null) // panel 2 copies panel 1 (default): trailing nulls dropped
  })
  it('same as setPanelCount: shrinking, automatic, only doors, nothing stored to copy', () => {
    const doors = withFront([{ type: 'door', transom: false }], null, 1)
    expect(growPanelCount(doors, FRONT, 2, 1)).toEqual(setPanelCount(doors, FRONT, 2))
    const two = withFront([{ type: 'slider', transom: false }, null], null, 2)
    expect(growPanelCount(two, FRONT, 1, 2)).toEqual(setPanelCount(two, FRONT, 1))
    expect(growPanelCount(two, FRONT, null, 2)).toEqual(setPanelCount(two, FRONT, null))
    const empty = withFront(null, null, 2)
    expect(growPanelCount(empty, FRONT, 3, 2)).toEqual(setPanelCount(empty, FRONT, 3))
    expect(growPanelCount(base(), 0, 2, 1).ok).toBe(false) // house wall
  })
  it('does not mutate the input', () => {
    const p = withFront([{ type: 'slider', transom: true }], [{ width: null, kneeTop: 20, transomClear: null }], 1)
    const before = JSON.stringify(p)
    growPanelCount(p, FRONT, 3, 1)
    expect(JSON.stringify(p)).toBe(before)
  })
})
