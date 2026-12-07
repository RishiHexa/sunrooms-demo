import { describe, expect, it } from 'vitest'
import { computeLayout } from './layout.js'
import { SPEC_4SEASON as S } from './spec4season.js'
import { createDefaultPlan } from '../floorplan/defaults.js'
import { orderedWalls, wallLabel, wallNumbers } from './wallNumbers.js'

const plan = (v) => ({
  vertices: v,
  walls: v.map((_, i) => ({ orientation: null, locked: false, house: i === 0, panels: null, windows: null, sizes: null })),
  heights: { front: null, back: null },
})
const labels = (lay) => orderedWalls(lay.walls).map((w, i) => wallLabel(i + 1, w.name))

describe('wall display numbers', () => {
  it('default room: Left, Front, Right', () => {
    expect(labels(computeLayout(createDefaultPlan(), S))).toEqual(['Wall 1 (Left)', 'Wall 2 (Front)', 'Wall 3 (Right)'])
  })

  it('five walls (45° corners), whichever way the plan is drawn', () => {
    const want = ['Wall 1 (Left)', 'Wall 2 (Front left)', 'Wall 3 (Front)', 'Wall 4 (Front right)', 'Wall 5 (Right)']
    const cw = plan([{ x: 0, y: 0 }, { x: 168, y: 0 }, { x: 168, y: 118 }, { x: 150, y: 136 }, { x: 18, y: 136 }, { x: 0, y: 118 }])
    const ccw = plan([{ x: 168, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 118 }, { x: 18, y: 136 }, { x: 150, y: 136 }, { x: 168, y: 118 }])
    expect(labels(computeLayout(cw, S))).toEqual(want)
    expect(labels(computeLayout(ccw, S))).toEqual(want)
  })

  it('does not change wall names or the layout', () => {
    const lay = computeLayout(createDefaultPlan(), S)
    const before = lay.walls.map((w) => [w.index, w.name])
    wallNumbers(lay.walls)
    expect(lay.walls.map((w) => [w.index, w.name])).toEqual(before)
  })

  it('map is keyed by wall index', () => {
    const lay = computeLayout(createDefaultPlan(), S)
    const nums = wallNumbers(lay.walls)
    expect(nums.get(lay.walls.find((w) => w.name === 'Front').index)).toBe(2)
  })

  it('falls back to name order when the walls do not chain from the house', () => {
    const w = (index, name) => ({ index, name, leftEnd: { kind: 'corner' }, rightEnd: { kind: 'corner' } })
    expect(orderedWalls([w(0, 'Right'), w(1, 'Front'), w(2, 'Left')]).map((x) => x.name)).toEqual(['Left', 'Front', 'Right'])
  })

  it('label without a name', () => {
    expect(wallLabel(4, '')).toBe('Wall 4')
  })
})
