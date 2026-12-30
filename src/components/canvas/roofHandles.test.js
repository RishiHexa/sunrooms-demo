import { describe, expect, it } from 'vitest'
import { roofHandles } from './roofHandles.js'
import { createDefaultPlan } from '../../floorplan/defaults.js'
import { setRoofStyle, setStudioHeights } from '../../floorplan/geometry.js'
import { computeLayout } from '../../sunroom/layout.js'
import { computeRoof, setRoofOverhang } from '../../sunroom/roofPanels.js'
import { SECTIONS_4SEASON, SPEC_4SEASON } from '../../sunroom/spec4season.js'

const solve = (plan) => {
  const layout = computeLayout(plan, SPEC_4SEASON)
  const roof = computeRoof(layout, SECTIONS_4SEASON)
  const list = roofHandles(layout, roof)
  return { layout, roof, byKey: Object.fromEntries(list.map((h) => [h.key, h])), list }
}
const unitLength = (d) => Math.hypot(d.x, d.y, d.z)
const moved = (h, t) => h.value + h.scale * t

describe('roofHandles', () => {
  const base = createDefaultPlan()

  it('Studio: values are the layout values and directions are unit vectors', () => {
    const { layout, roof, byKey, list } = solve(base)
    expect(list.map((h) => h.key)).toEqual(['left', 'right', 'front', 'frontHeight', 'backHeight'])
    expect(byKey.left.value).toBe(roof.overhang.left)
    expect(byKey.right.value).toBe(roof.overhang.right)
    expect(byKey.front.value).toBe(roof.overhang.front)
    expect(byKey.frontHeight.value).toBe(layout.house.frontHeight)
    expect(byKey.backHeight.value).toBe(layout.house.heightAtHouse)
    for (const h of list) expect(unitLength(h.dir)).toBeCloseTo(1, 9)
  })

  it('Studio: moving an overhang handle t along dir gives value + t, and the handle follows', () => {
    const before = solve(base)
    for (const key of ['left', 'right', 'front']) {
      const h = before.byKey[key]
      const res = setRoofOverhang(base, key, moved(h, 6), SPEC_4SEASON)
      const after = solve(res.plan).byKey[key]
      expect(after.value).toBeCloseTo(h.value + 6, 9)
      expect((after.at.x - h.at.x) * h.dir.x + (after.at.z - h.at.z) * h.dir.z).toBeCloseTo(6, 9)
    }
  })

  it('A-frame: values, unit directions, and pitch scale raising the ridge by t', () => {
    const plan = setRoofStyle(base, 'studio').plan
    const { layout, roof, byKey, list } = solve(plan)
    expect(list.map((h) => h.key)).toEqual(['eave', 'front', 'wallHeight', 'pitch'])
    expect(byKey.eave.value).toBe(roof.overhang.left)
    expect(byKey.front.value).toBe(roof.overhang.front)
    expect(byKey.wallHeight.value).toBe(layout.house.eaveHeight)
    expect(byKey.pitch.value).toBe(layout.house.pitchPerFoot)
    for (const h of list) expect(unitLength(h.dir)).toBeCloseTo(1, 9)

    const next = setStudioHeights(plan, null, moved(byKey.pitch, 3)).plan
    expect(solve(next).layout.house.ridgeHeight).toBeCloseTo(layout.house.ridgeHeight + 3, 9)
    for (const [key, edge] of [['eave', 'eave'], ['front', 'front']]) {
      const after = solve(setRoofOverhang(plan, edge, moved(byKey[key], 4), SPEC_4SEASON).plan).byKey[key]
      expect(after.value).toBeCloseTo(byKey[key].value + 4, 9)
    }
  })
})
