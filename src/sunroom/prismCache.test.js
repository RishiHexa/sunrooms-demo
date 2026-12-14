/**
 * build3d.js reuses a member's geometry when its section and placement are exactly the same as in
 * an earlier build (visual only; a drag then rebuilds only what moved). The reuse must never hand
 * back a geometry for a member that changed, and the 3D carries no manufacturing value.
 */
import { describe, expect, it } from 'vitest'
import { computeLayout } from './layout.js'
import { SPEC_4SEASON as S, SECTIONS_4SEASON } from './spec4season.js'
import { buildSunroom } from './build3d.js'
import { createDefaultPlan } from '../floorplan/defaults.js'
import { choosePanelSizeEdits } from './panelOptions.js'
import { jointEdits } from './resize.js'

const plan3 = () => {
  const p = createDefaultPlan()
  p.walls.forEach((w) => { if (!w.house) w.panels = 3 })
  return p
}
const byName = (group) => {
  const m = new Map()
  group.traverse((o) => o.isMesh && m.set(`${o.parent?.name}/${o.name}`, o.geometry))
  return m
}
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i])

describe('member geometry reuse', () => {
  const planA = plan3()
  const layoutA = computeLayout(planA, S)
  const wall = layoutA.walls.find((w) => w.panels.length === 3)
  const je = jointEdits(wall, 0, 1.5, 0.125)
  const r = choosePanelSizeEdits(planA, wall.index, je.edits, S)
  const layoutB = computeLayout(r.plan, S)

  it('the joint edit really moved the joint', () => {
    expect(je.ok && r.ok).toBe(true)
    expect(layoutB.walls[wall.index].panels[0].width).not.toBe(wall.panels[0].width)
  })

  it('an unchanged member comes back as the same geometry, a changed one does not', () => {
    const a = byName(buildSunroom(layoutA, SECTIONS_4SEASON).group)
    const b = byName(buildSunroom(layoutB, SECTIONS_4SEASON).group)
    const w = `wall-${wall.index}`
    // panel 3 of the dragged wall and the house wall's members did not move
    expect(b.get(`${w}/p3-receiver-top`)).toBe(a.get(`${w}/p3-receiver-top`))
    expect(b.get('wall-0/top-channel')).toBe(a.get('wall-0/top-channel'))
    // panel 1 and 2 changed length: new geometry with different positions
    for (const n of ['p1-receiver-top', 'p2-receiver-top']) {
      const ga = a.get(`${w}/${n}`)
      const gb = b.get(`${w}/${n}`)
      expect(gb).not.toBe(ga)
      expect(same(gb.attributes.position.array, ga.attributes.position.array)).toBe(false)
    }
  })

  it('rebuilding the same layout gives identical geometry', () => {
    const a = byName(buildSunroom(layoutB, SECTIONS_4SEASON).group)
    const b = byName(buildSunroom(layoutB, SECTIONS_4SEASON).group)
    expect(a.size).toBeGreaterThan(20)
    for (const [k, g] of a) expect(same(b.get(k).attributes.position.array, g.attributes.position.array)).toBe(true)
  })
})
