/**
 * One-step 45° corner (geometry.js chamferCorner): a square corner between two sunroom walls is
 * replaced by a corner wall with two exact 135° corners, which the layout builds as 45° corners.
 */
import { describe, expect, it } from 'vitest'
import { canChamferCorner, chamferCorner, interiorAngle, moveVertex, setWallLength, wallLength } from '../floorplan/geometry.js'
import { createDefaultPlan } from '../floorplan/defaults.js'
import { computeLayout } from './layout.js'
import { SPEC_4SEASON as S, SECTIONS_4SEASON } from './spec4season.js'
import { computeCutList } from './cutlist.js'

const ok = (r) => {
  if (!r.ok) throw new Error(r.error)
  return r.plan
}
// 168 x 136 like the supplier's studio floor (M40467), house wall = wall 0 (top)
const room = () => {
  let p = createDefaultPlan()
  p = ok(setWallLength(p, 2, 168)) // front
  p = ok(setWallLength(p, 1, 136)) // right
  return p
}
const angles = (p) => p.vertices.map((_, i) => interiorAngle(p, i))

describe('chamferCorner', () => {
  it('front-right corner, 18" set-back: two exact 135° corners, a 25.456" corner wall', () => {
    const p0 = room()
    expect(canChamferCorner(p0, 2)).toBe(true)
    const p = ok(chamferCorner(p0, 2, 18))
    expect(p.vertices.length).toBe(5)
    expect(angles(p).map((a) => Math.round(a * 1e9) / 1e9)).toEqual([90, 90, 135, 135, 90])
    expect(wallLength(p, 2)).toBeCloseTo(18 * Math.SQRT2, 12) // 25 7/16" on the supplier drawing
    expect(wallLength(p, 1)).toBeCloseTo(136 - 18, 12)
    expect(wallLength(p, 3)).toBeCloseTo(168 - 18, 12)
    // the corner wall is locked; the shortened walls keep their constraints
    expect(p.walls[2]).toMatchObject({ locked: true, orientation: null, house: false, panels: null })
    expect(p.walls[1].orientation).toBe('v')
    expect(p.walls[3].orientation).toBe('h')
    expect(p.walls[0].house).toBe(true)
  })

  it('both front corners give the studio shape: 5 sunroom walls, all built, 45° corners', () => {
    let p = ok(chamferCorner(room(), 2, 18)) // front-right
    p = ok(chamferCorner(p, 4, 18)) // front-left (moved to index 4)
    expect(angles(p).map((a) => Math.round(a * 1e9) / 1e9)).toEqual([90, 90, 135, 135, 135, 135])
    const lay = computeLayout(p, S)
    expect(lay.errors).toEqual([])
    expect(lay.walls.length).toBe(5)
    expect(lay.corners.map((c) => c.kind)).toEqual(['45', '45', '45', '45'])
    for (const w of lay.walls) expect(w.buildable).toBe(true)
    const cl = computeCutList(lay, SECTIONS_4SEASON)
    expect(cl.blocked).toBeNull() // corner45 status 'assumed' (decision 2026-12-07)
  })

  it('corner at index 0 (wrap-around) keeps every wall on its own side', () => {
    // rotate the default plan so the front-right corner is vertex 0 and the house is the last wall
    const p0 = createDefaultPlan()
    const k = 2
    const rot = {
      ...p0,
      vertices: [...p0.vertices.slice(k), ...p0.vertices.slice(0, k)],
      walls: [...p0.walls.slice(k), ...p0.walls.slice(0, k)],
    }
    expect(rot.walls[3].house).toBe(false)
    expect(rot.walls[2].house).toBe(true)
    const p = ok(chamferCorner(rot, 0, 10))
    expect(angles(p).map((a) => Math.round(a * 1e9) / 1e9)).toEqual([135, 135, 90, 90, 90])
    expect(p.walls[0].locked).toBe(true)
    expect(p.walls[3].house).toBe(true)
    expect(computeLayout(p, S).corners.filter((c) => c.kind === '45').length).toBe(2)
  })

  it('refuses house corners, non-square corners and set-backs that use up a wall', () => {
    const p = room()
    expect(canChamferCorner(p, 0)).toBe(false) // house corners
    expect(canChamferCorner(p, 1)).toBe(false)
    expect(chamferCorner(p, 1, 10).error).toMatch(/house wall must stay square/)
    const c = ok(chamferCorner(p, 2, 18))
    expect(canChamferCorner(c, 2)).toBe(false) // 135°
    expect(chamferCorner(c, 2, 5).error).toMatch(/Only a square/)
    expect(chamferCorner(p, 2, 0).error).toMatch(/greater than 0/)
    expect(chamferCorner(p, 2, Number.NaN).error).toMatch(/greater than 0/)
    expect(chamferCorner(p, 2, 136).error).toMatch(/at most 135"/)
  })

  it('does not change its input, and the 135° corners survive a later wall-length edit', () => {
    const p0 = room()
    const before = JSON.stringify(p0)
    const p = ok(chamferCorner(p0, 2, 18))
    expect(JSON.stringify(p0)).toBe(before)
    const q = ok(setWallLength(p, 3, 200)) // widen the front
    expect(angles(q).map((a) => Math.round(a * 1e6) / 1e6)).toEqual([90, 90, 135, 135, 90])
    expect(wallLength(q, 2)).toBeCloseTo(18 * Math.SQRT2, 9)
    // dragging the free corner wall's end is refused or keeps it straight (it is locked)
    const r = moveVertex(q, 2, { x: q.vertices[2].x + 5, y: q.vertices[2].y })
    if (r.ok) expect(wallLength(r.plan, 2)).toBeCloseTo(18 * Math.SQRT2, 9)
  })
})
