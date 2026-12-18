/**
 * Walk-through tour (tour.js) and outside views (scenery.js): visual only. The tour reads the
 * layout and never changes it; standing spots stay inside the glass, clear of every wall; every
 * outside view has its HDRI file.
 */
import { describe, expect, it } from 'vitest'
import { computeLayout } from './layout.js'
import { SPEC_4SEASON as S } from './spec4season.js'
import { createDefaultPlan } from '../floorplan/defaults.js'
import { TOUR, canStand, centroid, roomOutline, startPose, stepWalk, tourStops, turnBetween } from './tour.js'
import { existsSync } from 'node:fs'
import { SCENES, sceneById } from './scenery.js'

const plan = createDefaultPlan()
const lay = computeLayout(plan, S)
const outline = roomOutline(lay)

const distPointSeg = (p, a, b) => {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const L2 = dx * dx + dy * dy
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

describe('tour', () => {
  it('the default room is valid and has an outline', () => {
    expect(lay.ok).toBe(true)
    expect(outline.segs).toHaveLength(plan.walls.length)
  })

  it('reading the layout does not change it', () => {
    const before = JSON.stringify(plan)
    startPose(lay)
    tourStops(lay)
    expect(JSON.stringify(plan)).toBe(before)
  })

  it('the start is inside, clear of the walls, near the house and looking out of it', () => {
    const p = startPose(lay)
    expect(p).not.toBeNull()
    expect(canStand(p, outline)).toBe(true)
    const h = lay.house
    const v = (p.x - h.origin.x) * h.eout.x + (p.y - h.origin.y) * h.eout.y
    expect(v).toBeCloseTo(TOUR.startFromHouse, 6)
    expect(Math.sin(p.yaw)).toBeCloseTo(h.eout.x, 9)
    expect(Math.cos(p.yaw)).toBeCloseTo(h.eout.y, 9)
  })

  it('canStand: outside the room or too close to a wall is refused', () => {
    const c = centroid(outline.poly)
    expect(canStand(c, outline)).toBe(true)
    expect(canStand({ x: 1e6, y: 1e6 }, outline)).toBe(false)
    expect(canStand({ x: NaN, y: 0 }, outline)).toBe(false)
    expect(canStand(c, null)).toBe(false)
    // a point 5" inside the middle of a glass wall
    const i = plan.walls.findIndex((w) => !w.house)
    const a = plan.vertices[i]
    const b = plan.vertices[(i + 1) % plan.vertices.length]
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const toC = { x: c.x - m.x, y: c.y - m.y }
    const n = Math.hypot(toC.x, toC.y)
    expect(canStand({ x: m.x + (toC.x / n) * 5, y: m.y + (toC.y / n) * 5 }, outline)).toBe(false)
  })

  it('walking into a wall stops at the clearance: never through the glass', () => {
    let p = startPose(lay)
    const dir = { x: Math.sin(p.yaw), y: Math.cos(p.yaw) }
    for (let k = 0; k < 2000; k++) p = stepWalk(p, dir.x * 2, dir.y * 2, outline)
    expect(canStand(p, outline)).toBe(true)
    const nearest = Math.min(...outline.segs.map((s) => distPointSeg(p, s.a, s.b) - s.clear))
    expect(nearest).toBeGreaterThanOrEqual(-1e-9)
    expect(nearest).toBeLessThan(2.01) // walked right up to it
  })

  it('a blocked diagonal step slides along the wall', () => {
    const p = startPose(lay)
    const h = lay.house
    // toward the house (blocked soon) and along it (free): keeps moving along
    let q = p
    for (let k = 0; k < 40; k++) q = stepWalk(q, -h.eout.x * 2 + h.ea.x * 2, -h.eout.y * 2 + h.ea.y * 2, outline)
    const along = (q.x - p.x) * h.ea.x + (q.y - p.y) * h.ea.y
    const fromHouse = (q.x - h.origin.x) * h.eout.x + (q.y - h.origin.y) * h.eout.y
    // the diagonal part reached the house clearance after (30 - 10) / 2 steps; then it slid on along
    expect(fromHouse).toBeCloseTo(TOUR.houseClear, 6)
    expect(along).toBeGreaterThan(TOUR.startFromHouse - TOUR.houseClear + 2)
    expect(canStand(q, outline)).toBe(true)
  })

  it('guided tour: starts at the start pose, every stop is standable, one look per glass wall', () => {
    const stops = tourStops(lay)
    expect(stops[0]).toEqual(startPose(lay))
    expect(stops.length).toBe(1 + (plan.walls.length - 1) + 1)
    for (const s of stops) {
      expect(canStand(s, outline)).toBe(true)
      expect(Number.isFinite(s.yaw)).toBe(true)
    }
  })

  it('no valid layout: no tour', () => {
    expect(roomOutline({ ok: false })).toBeNull()
    expect(startPose({ ok: false })).toBeNull()
    expect(tourStops({ ok: false })).toEqual([])
  })

  it('turnBetween takes the short way round', () => {
    expect(turnBetween(0, Math.PI / 2)).toBeCloseTo(Math.PI / 2)
    expect(turnBetween(0.1, 2 * Math.PI - 0.1)).toBeCloseTo(-0.2)
    expect(turnBetween(3, -3)).toBeCloseTo(2 * Math.PI - 6)
  })
})

describe('outside view', () => {
  it('plain has no photo; every other view has its HDRI in public/hdri', () => {
    expect(sceneById('plain').hdri).toBeUndefined()
    for (const sc of SCENES.filter((x) => x.id !== 'plain')) expect(existsSync(new URL(`../../public/hdri/${sc.hdri}`, import.meta.url))).toBe(true)
  })
  it('unknown ids fall back to plain', () => {
    expect(sceneById('mars').id).toBe('plain')
  })
})
