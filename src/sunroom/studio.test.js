/**
 * A-frame roof (gable, ridge square to the house wall; stored key 'studio', called "Studio" until the
 * supplier's naming correction of 2026-12-11). Decision 2026-12-07 (user): built on the
 * 4-Season profiles on ASSUMED values AF-1..3 (ST-1..3 before rules v7; spec studio), peak = straight panel joint, eave +
 * pitch defaults 96" @ 3/12 (drawing M40294), exportable with every dependent row flagged.
 * Lean-to (supplier "Studio") plans carry no roof key and must lay out exactly as before.
 */
import { describe, expect, it } from 'vitest'
import { computeLayout } from './layout.js'
import { SPEC_4SEASON as S, SECTIONS_4SEASON } from './spec4season.js'
import { computeCutList, CUTLIST_RULES_VERSION } from './cutlist.js'
import { buildSunroom } from './build3d.js'
import { applyStudioRoof, placePeakJoints } from './studio.js'
import { createDefaultPlan } from '../floorplan/defaults.js'
import {
  chamferCorner, clonePlan, interiorAngle, moveVertex, setPanelOption, setRoofStyle, setStudioHeights, splitWallAt,
} from '../floorplan/geometry.js'

const ok = (r) => {
  if (!r.ok) throw new Error(r.error)
  return r.plan
}
/** w x d from (0, 0); house wall = wall 0 (top), front = wall 2; walls as the default plan */
const rect = (w, d) => {
  const p = createDefaultPlan()
  p.vertices = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: d }, { x: 0, y: d }]
  return p
}
const studioOf = (p) => ok(applyStudioRoof(p, S))
const byName = (lay) => Object.fromEntries(lay.walls.map((w) => [w.name, w]))
// M40294: 192" front, 144" sides, 96" eave, 120" at the peak
const m40294 = () => studioOf(rect(192, 144))
// M40467 floor: 136" wide, 168" deep, 18" set-back 45° corners at the front
const m40467 = () => {
  let p = rect(136, 168)
  p = ok(chamferCorner(p, 2, 18))
  p = ok(chamferCorner(p, 4, 18))
  return studioOf(p)
}

describe('studio spec', () => {
  it('is assumed (decision 2026-12-07), defaults 96" eave and 3" per foot from M40294', () => {
    expect(S.studio.status).toBe('assumed')
    expect(S.studio.decided).toBe('2026-12-07')
    expect(S.studio.eaveHeight).toBe(96)
    expect(S.studio.pitchPerFoot).toBe(3)
    expect(S.studio.assumptions.map((a) => a.id)).toEqual(['AF-1', 'AF-2', 'AF-3'])
    expect(CUTLIST_RULES_VERSION).toBe(7)
  })
})

describe('plan: roof style, Studio heights, split at a point', () => {
  it('a lean-to plan has no roof key; Studio adds one; lean-to removes it again', () => {
    const p = rect(192, 144)
    expect('roof' in p).toBe(false)
    expect('roof' in clonePlan(p)).toBe(false)
    const s = ok(setRoofStyle(p, 'studio'))
    expect(s.roof).toEqual({ style: 'studio', eave: null, pitch: null })
    expect(clonePlan(s).roof).toEqual(s.roof)
    const back = ok(setRoofStyle(s, 'leanto'))
    expect('roof' in back).toBe(false)
    expect(back).toEqual(p)
    expect(setRoofStyle(p, 'hip').ok).toBe(false)
  })

  it('Studio heights: numbers > 0 or null, only on a Studio plan; switching to Studio again keeps them', () => {
    const s = ok(setRoofStyle(rect(192, 144), 'studio'))
    expect(ok(setStudioHeights(s, 100, 4)).roof).toEqual({ style: 'studio', eave: 100, pitch: 4 })
    expect(setStudioHeights(s, 0, 4).ok).toBe(false)
    expect(setStudioHeights(s, 100, -1).ok).toBe(false)
    expect(setStudioHeights(s, NaN, null).ok).toBe(false)
    expect(setStudioHeights(rect(192, 144), 100, 4).ok).toBe(false)
    const kept = ok(setRoofStyle(ok(setStudioHeights(s, 100, 4)), 'studio'))
    expect(kept.roof).toEqual({ style: 'studio', eave: 100, pitch: 4 })
  })

  it('splitWallAt: a point on the wall, halves keep the orientation, refuses points off the wall', () => {
    const p = rect(192, 144)
    const s = ok(splitWallAt(p, 2, { x: 96, y: 144 }))
    expect(s.vertices.length).toBe(5)
    expect(s.vertices[3]).toEqual({ x: 96, y: 144 })
    expect(s.walls[2].orientation).toBe('h')
    expect(s.walls[3].orientation).toBe('h')
    expect(interiorAngle(s, 3)).toBeCloseTo(180, 9)
    expect(splitWallAt(p, 2, { x: 96, y: 143 }).ok).toBe(false)
    expect(splitWallAt(p, 2, { x: 0.5, y: 144 }).ok).toBe(false)
    expect(splitWallAt(p, 0, { x: 96, y: 0 }).ok).toBe(false) // house wall
  })
})

describe('layout: front wall not yet split', () => {
  const p = ok(setRoofStyle(rect(192, 144), 'studio'))
  const lay = computeLayout(p, S)

  it('the front crosses the ridge: error, not built; the side walls are level at the eave', () => {
    expect(lay.ok).toBe(false)
    const w = byName(lay)
    expect(w.Front.buildable).toBe(false)
    expect(w.Front.ridgeCrossing.s).toBeCloseTo(96, 9)
    expect(w.Front.error).toMatch(/crosses the A-frame roof ridge 96" from its left end/)
    expect(lay.studio.crossings).toHaveLength(1)
    for (const side of [w.Left, w.Right]) {
      expect(side.buildable).toBe(true)
      expect(side.topLeft).toBe(96)
      expect(side.topRight).toBe(96)
      expect(side.slope).toBe(0)
    }
  })
})

describe('layout: M40294 (192 x 144, defaults)', () => {
  const p = m40294()
  const lay = computeLayout(p, S)
  const w = byName(lay)

  it('Studio applied: front split at the ridge (x = 96), every wall built', () => {
    expect(p.roof).toEqual({ style: 'studio', eave: null, pitch: null })
    expect(p.vertices).toContainEqual({ x: 96, y: 144 })
    expect(lay.ok).toBe(true)
    expect(lay.walls.every((x) => x.buildable)).toBe(true)
    expect(Object.keys(w).sort()).toEqual(['Front 1', 'Front 2', 'Left', 'Right'])
  })

  it('heights as drawing M40294: 96" side walls, 120" peak; front halves rise 3" per foot', () => {
    expect(lay.house).toMatchObject({ style: 'studio', eaveHeight: 96, pitchPerFoot: 3, slope: 0.25, ridgeAlong: 96, ridgeHeight: 120, heightAtHouse: 120, frontHeight: null, customHeights: false })
    const [f1, f2] = [w['Front 1'], w['Front 2']]
    expect([f1.topLeft, f1.topRight, f1.slope]).toEqual([96, 120, 0.25])
    expect([f2.topLeft, f2.topRight, f2.slope]).toEqual([120, 96, -0.25])
    for (const side of [w.Left, w.Right]) expect([side.topLeft, side.topRight, side.slope]).toEqual([96, 96, 0])
  })

  it('the peak is a straight panel joint, flagged AF-3; the halves are mirror images', () => {
    const peak = lay.corners.find((c) => c.peakJoint)
    expect(peak.kind).toBe('180')
    expect(lay.studio.peakJoints).toHaveLength(1)
    expect(lay.studio.ids).toEqual(['AF-1', 'AF-2'])
    const [f1, f2] = [w['Front 1'], w['Front 2']]
    expect(f1.rightEnd.peakJoint).toBe(true)
    expect(f2.leftEnd.peakJoint).toBe(true)
    expect(f1.panelSize).toBeCloseTo(f2.panelSize, 12)
    expect(f1.count).toBe(f2.count)
    const msgs = lay.warnings.map((x) => x.message)
    expect(msgs.filter((m) => /A-frame roof: built with the 4-Season profiles on ASSUMED values \(AF-1, AF-2, decided 2026-12-07\)/.test(m))).toHaveLength(1)
    expect(msgs.filter((m) => /A-frame peak between the Front 1 and Front 2 walls: .*AF-3/.test(m))).toHaveLength(1)
  })

  it('entered eave and pitch: no AF-2; ridge = eave + pitch/12 * half width', () => {
    const lay2 = computeLayout(ok(setStudioHeights(p, 100, 4)), S)
    expect(lay2.studio.ids).toEqual(['AF-1'])
    expect(lay2.house.ridgeHeight).toBeCloseTo(100 + (4 / 12) * 96, 12)
    expect(lay2.house.customHeights).toBe(true)
    expect(lay2.warnings.some((x) => /AF-2/.test(x.message))).toBe(false)
  })

  it('A-frame not available (status off): a layout error, nothing built', () => {
    const OFF = { ...S, studio: { ...S.studio, status: 'off' } }
    const l = computeLayout(p, OFF)
    expect(l.ok).toBe(false)
    expect(l.errors[0].message).toMatch(/A-frame roof: not available/)
    // the same plan as a lean-to still lays out
    expect(computeLayout(ok(setRoofStyle(p, 'leanto')), OFF).ok).toBe(true)
  })
})

describe('layout: M40467 floor (136 x 168, 18" 45° corners)', () => {
  const p = m40467()
  const lay = computeLayout(p, S)
  const w = byName(lay)

  it('front (100") split at the ridge; diagonals rise at pitch * cos 45° along their length', () => {
    expect(lay.house.ridgeAlong).toBe(68)
    expect(lay.ok).toBe(true)
    const diag = lay.walls.filter((x) => /^Front (left|right)/.test(x.name))
    expect(diag).toHaveLength(2)
    for (const d of diag) {
      expect(Math.abs(d.slope)).toBeCloseTo(0.25 * Math.SQRT1_2, 12)
      expect(Math.min(d.topLeft, d.topRight)).toBeCloseTo(96, 12)
      expect(Math.max(d.topLeft, d.topRight)).toBeCloseTo(96 + 0.25 * 18, 12)
    }
    const fronts = lay.walls.filter((x) => /^Front \d$/.test(x.name))
    expect(fronts).toHaveLength(2)
    for (const f of fronts) expect(Math.max(f.topLeft, f.topRight)).toBeCloseTo(96 + 0.25 * 68, 12)
    expect(w.Left.slope).toBe(0)
    expect(w.Right.slope).toBe(0)
  })
})

describe('cut list of a Studio room', () => {
  const lay = computeLayout(m40294(), S)
  const cl = computeCutList(lay, SECTIONS_4SEASON)

  it('exportable, rules v7, every row names AF-1 and AF-2; only the front halves name AF-3', () => {
    expect(cl.ok).toBe(true)
    expect(cl.blocked).toBeNull()
    expect(cl.rulesVersion).toBe(7)
    expect(cl.rows.length).toBeGreaterThan(0)
    for (const r of cl.rows) {
      expect(r.assumption).toMatch(/AF-1 \(A-frame roof shape\), AF-2 \(A-frame default heights\)/)
      const front = /^Front \d$/.test(r.wallName)
      expect(/AF-3/.test(r.assumption)).toBe(front)
      if (front) expect(r.assumption).toMatch(/S180-1/)
    }
    for (const id of ['AF-1', 'AF-2', 'AF-3']) expect(cl.notes.filter((n) => n.startsWith(`ASSUMED ${id} `))).toHaveLength(1)
  })

  it('the two front halves have the same channels, receivers and rails (mirror images)', () => {
    // verticals differ by hand (panels are M-F left -> right, M-M at the corner), so only the
    // members whose cut does not depend on the hand are compared
    const sig = (name) => cl.rows
      .filter((r) => r.wallName === name && ['T05', 'T04'].includes(r.part) || (r.wallName === name && /receiver/.test(r.partName)))
      .map((r) => [r.part, r.partName, r.runningLength.toFixed(6), r.shortPoint.toFixed(6), [r.angle1, r.angle2].map((a) => a.toFixed(6)).sort().join('/')].join('|'))
      .sort()
    expect(sig('Front 1').length).toBeGreaterThan(4)
    expect(sig('Front 1')).toEqual(sig('Front 2'))
  })

  it('top channels at the peak are cut plumb on the same plane (S180-3), raked 3/12', () => {
    const tc = cl.rows.filter((r) => r.partName === 'Top channel' && /^Front \d$/.test(r.wallName))
    expect(tc).toHaveLength(2)
    const rake = 90 - (Math.atan(0.25) * 180) / Math.PI // plumb cut on a 3/12 rake
    // peak end: end 2 of Front 1, end 1 of Front 2
    const f1 = tc.find((r) => r.wallName === 'Front 1')
    const f2 = tc.find((r) => r.wallName === 'Front 2')
    expect(f1.end2.orientation).toBe('Height')
    expect(f1.angle2).toBeCloseTo(rake, 9)
    expect(f2.angle1).toBeCloseTo(rake, 9)
  })

  it('entered heights: rows name AF-1 only (plus AF-3 at the peak)', () => {
    const l2 = computeLayout(ok(setStudioHeights(m40294(), 100, 4)), S)
    const c2 = computeCutList(l2, SECTIONS_4SEASON)
    expect(c2.rows.every((r) => /AF-1/.test(r.assumption) && !/AF-2/.test(r.assumption))).toBe(true)
    expect(c2.notes.some((n) => n.startsWith('ASSUMED AF-2 '))).toBe(false)
  })
})

describe('peak joint follows the ridge', () => {
  it('after the room is widened, the existing joint is moved onto the ridge (panel choices kept)', () => {
    let p = m40294()
    const lay = computeLayout(p, S)
    const f1 = lay.walls.find((w) => w.name === 'Front 1')
    p = ok(setPanelOption(p, f1.index, 0, { type: 'slider', transom: false }, f1.count))
    // widen the room on the right: the right wall moves out by 24", the ridge moves to x = 108
    p = ok(moveVertex(p, 1, { x: 216, y: 0 }))
    expect(p.vertices[2]).toEqual({ x: 216, y: 144 })
    const before = computeLayout(p, S)
    expect(before.ok).toBe(false)
    expect(before.studio.crossings).toHaveLength(1)
    const r = placePeakJoints(p, S)
    expect(r.ok).toBe(true)
    expect(r.notice).toMatch(/moved onto the ridge/)
    expect(r.plan.vertices.length).toBe(p.vertices.length) // moved, not split again
    const after = computeLayout(r.plan, S)
    expect(after.ok).toBe(true)
    expect(after.studio.peakJoints).toHaveLength(1)
    expect(r.plan.walls[f1.index].windows?.[0]?.type).toBe('slider')
  })

  it('nothing to do: same plan, no notice', () => {
    const p = m40294()
    const r = placePeakJoints(p, S)
    expect(r.ok).toBe(true)
    expect(r.notice).toBeNull()
    expect(r.plan).toEqual(p)
  })
})

describe('3D: Studio roof (visual only)', () => {
  const lay = computeLayout(m40294(), S)
  const { group, notes } = buildSunroom(lay, SECTIONS_4SEASON)
  const roof = group.getObjectByName('roof')
  const names = roof.children.map((m) => m.name)

  it('two halves of panels, gutters on both eaves, front fascias, a stand-in ridge cap; no back channel', () => {
    expect(names).toContain('gutter-left')
    expect(names).toContain('gutter-right')
    expect(names).toContain('fascia-front-left')
    expect(names).toContain('fascia-front-right')
    expect(names).toContain('ridge-cap')
    expect(names).not.toContain('back-channel')
    expect(names.filter((n) => /^roof-left-p\d+-foam$/.test(n)).length).toBeGreaterThan(0)
    expect(names.filter((n) => /^roof-left-p\d+-foam$/.test(n)).length).toBe(names.filter((n) => /^roof-right-p\d+-foam$/.test(n)).length)
    expect(names.filter((n) => n.startsWith('wedge-wall-'))).toHaveLength(2) // both level side walls
    expect(notes.some((n) => /A-frame roof \(visual only\)/.test(n))).toBe(true)
  })

  it('the roof is symmetric about the ridge (x = 96) and its panels meet at the ridge', async () => {
    const THREE = await import('three')
    const box = (o) => new THREE.Box3().setFromObject(o)
    group.updateMatrixWorld(true)
    const all = box(roof)
    expect((all.min.x + all.max.x) / 2).toBeCloseTo(96, 3)
    const left = box(roof.getObjectByName('roof-left-p1-foam'))
    const right = box(roof.getObjectByName('roof-right-p1-foam'))
    expect(left.max.x).toBeCloseTo(96, 4)
    expect(right.min.x).toBeCloseTo(96, 4)
    expect(left.max.y).toBeCloseTo(right.max.y, 4)
  })
})

describe('lean-to plans are unchanged', () => {
  it('a plan with no roof key and the same plan set back to lean-to give identical layouts and cut lists', () => {
    const p = rect(216, 144)
    const viaStudio = ok(setRoofStyle(ok(setRoofStyle(p, 'studio')), 'leanto'))
    const strip = (l) => {
      const { planRef, spec, ...rest } = l
      return rest
    }
    const a = computeLayout(p, S)
    const b = computeLayout(viaStudio, S)
    expect(strip(b)).toEqual(strip(a))
    expect(a.house.style).toBe('leanto')
    expect('studio' in a).toBe(false)
    expect(a.walls.every((w) => !('peakJoint' in w.leftEnd) && !('peakJoint' in w.rightEnd))).toBe(true)
    const ca = computeCutList(a, SECTIONS_4SEASON)
    expect(computeCutList(b, SECTIONS_4SEASON)).toEqual(ca)
    expect(ca.rows.some((r) => /(ST|AF)-\d/.test(r.assumption ?? ''))).toBe(false)
    expect(ca.notes.some((n) => /(ST|AF)-\d/.test(n))).toBe(false)
  })
})
