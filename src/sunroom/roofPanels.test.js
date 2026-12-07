/**
 * Roof panels (client request 2026-12-07): fixed panel widths laid across the span the 2D plan and
 * the overhangs give; the partial panel goes to either end or the leftover is split between both;
 * overhang common + per edge (per wall); panel type / width / length / depth editable.
 * A plan that never touches any of it must lay out exactly as before.
 */
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { computeLayout } from './layout.js'
import { SPEC_4SEASON as S, SECTIONS_4SEASON } from './spec4season.js'
import { buildSunroom } from './build3d.js'
import {
  computeRoof, defaultOverhangs, fitPanels, resolveOverhangs, resetRoofPanels, roofEdgeOfWall, setRoofFill, setRoofLength, setRoofOverhang, setRoofPanel,
} from './roofPanels.js'
import { applyStudioRoof } from './studio.js'
import { createDefaultPlan } from '../floorplan/defaults.js'
import { clonePlan, setHouseWall, splitWallAt } from '../floorplan/geometry.js'
import { parseConfig, serializeConfig } from '../floorplan/saveLoad.js'

const ok = (r) => {
  if (!r.ok) throw new Error(r.error)
  return r.plan
}
/** w x d from (0, 0); house wall = wall 0 (top), front = wall 2 */
const rect = (w, d) => {
  const p = createDefaultPlan()
  p.vertices = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: d }, { x: 0, y: d }]
  return p
}
const roofOf = (plan) => computeRoof(computeLayout(plan, S), SECTIONS_4SEASON)
const W = S.roofPanelWidth // 46 5/16"

describe('fitPanels: whole panels + the leftover', () => {
  it('counts whole panels and one partial', () => {
    const f = fitPanels(248, W, 'end')
    expect(f.full).toBe(5)
    expect(f.remainder).toBeCloseTo(248 - 5 * W, 9)
    expect(f.panels.map((p) => p.partial)).toEqual([false, false, false, false, false, true])
    expect(f.panels.reduce((a, p) => a + p.width, 0)).toBeCloseTo(248, 9)
  })
  it('puts the partial panel at the start, the end, or splits it between both ends', () => {
    const rem = 248 - 5 * W
    expect(fitPanels(248, W, 'start').panels.map((p) => p.partial)).toEqual([true, false, false, false, false, false])
    expect(fitPanels(248, W, 'start').panels[0].width).toBeCloseTo(rem, 9)
    const s = fitPanels(248, W, 'split').panels
    expect(s.map((p) => p.partial)).toEqual([true, false, false, false, false, false, true])
    expect(s[0].width).toBeCloseTo(rem / 2, 9)
    expect(s[6].width).toBeCloseTo(rem / 2, 9)
    // panels are contiguous
    s.slice(1).forEach((p, k) => expect(p.start).toBeCloseTo(s[k].start + s[k].width, 9))
  })
  it('has no partial panel when the span is whole panels (any fill)', () => {
    for (const fill of ['start', 'end', 'split']) {
      const f = fitPanels(3 * W, W, fill)
      expect(f.panels).toHaveLength(3)
      expect(f.remainder).toBe(0)
      expect(f.fill).toBeNull()
      expect(f.wholeUp).toBe(0)
    }
  })
  it('a span narrower than one panel is a single partial panel, not split', () => {
    const f = fitPanels(30, W, 'split')
    expect(f.panels).toEqual([{ index: 1, start: 0, width: 30, partial: true }])
  })
  it('reports how far the span is from whole panels', () => {
    const f = fitPanels(248, W, 'end')
    expect(f.wholeDown).toBeCloseTo(f.remainder, 9)
    expect(f.wholeUp).toBeCloseTo(W - f.remainder, 9)
  })
})

describe('overhangs: common + per edge', () => {
  it('defaults are the model values (lean-to) and swapped for a Studio', () => {
    expect(defaultOverhangs('leanto', S)).toEqual({ left: 16, right: 16, front: 24 })
    expect(defaultOverhangs('studio', S)).toEqual({ left: 24, right: 24, front: 16 })
  })
  it('a per-edge value wins over the common value, which wins over the default', () => {
    let p = ok(setRoofOverhang(rect(216, 144), 'all', 10, S))
    p = ok(setRoofOverhang(p, 'front', 30, S))
    const o = resolveOverhangs(p.roofPanels, 'leanto', S)
    expect([o.left, o.right, o.front]).toEqual([10, 10, 30])
    expect(o.source).toEqual({ left: 'common', right: 'common', front: 'edge' })
  })
  it('setting the common value again clears the per-edge values', () => {
    let p = ok(setRoofOverhang(rect(216, 144), 'front', 30, S))
    p = ok(setRoofOverhang(p, 'all', 12, S))
    expect(p.roofPanels.overhang).toEqual({ common: 12, left: null, right: null, front: null })
  })
  it('a Studio has one eave value (both side edges)', () => {
    const p = ok(setRoofOverhang(ok(applyStudioRoof(rect(192, 144), S)), 'eave', 30, S))
    const o = resolveOverhangs(p.roofPanels, 'studio', S)
    expect([o.left, o.right]).toEqual([30, 30])
  })
  it('refuses negative or absurd overhangs and leaves the plan alone', () => {
    expect(setRoofOverhang(rect(216, 144), 'left', -1, S).ok).toBe(false)
    expect(setRoofOverhang(rect(216, 144), 'left', 61, S).ok).toBe(false)
    expect(setRoofOverhang(rect(216, 144), 'back', 1, S).ok).toBe(false)
  })
  it('zero is a valid overhang and an unset value goes back to the default', () => {
    const p = ok(setRoofOverhang(rect(216, 144), 'left', 0, S))
    expect(resolveOverhangs(p.roofPanels, 'leanto', S).left).toBe(0)
    expect(ok(setRoofOverhang(p, 'left', null, S)).roofPanels).toBeUndefined()
  })
})

describe('the roof of a plan: footprint + overhang -> span -> panels', () => {
  it('216 x 144 with the default overhangs: 248" span, 5 whole panels + a partial at the end', () => {
    const r = roofOf(rect(216, 144))
    expect(r.footprint.span).toBe(248)
    expect(r.footprint.x0).toBe(-16)
    expect(r.count).toBe(6)
    expect(r.panels.slice(0, 5).every((p) => !p.partial && Math.abs(p.width - W) < 1e-9)).toBe(true)
    expect(r.panels[5].partial).toBe(true)
    expect(r.panels[5].width).toBeCloseTo(248 - 5 * W, 9)
    expect(r.fill).toBe('end')
    expect(r.panel.thickness).toBe(4)
    expect(r.warnings).toEqual([])
  })
  it('the span follows the 2D width and the side overhangs', () => {
    expect(roofOf(rect(200, 144)).footprint.span).toBe(232)
    const p = ok(setRoofOverhang(ok(setRoofOverhang(rect(216, 144), 'left', 2, S)), 'right', 4, S))
    expect(roofOf(p).footprint.span).toBe(222)
  })
  it('a different side overhang moves the panel count and the leftover', () => {
    const r = roofOf(ok(setRoofOverhang(rect(216, 144), 'all', 20, S)))
    expect(r.footprint.span).toBe(256)
    expect(r.full).toBe(5)
    expect(r.remainder).toBeCloseTo(256 - 5 * W, 9)
  })
  it('the panel length comes from the depth, the front overhang and the slope', () => {
    const r = roofOf(rect(216, 144))
    const cos = 1 / Math.sqrt(1 + S.roofSlope * S.roofSlope)
    expect(r.panel.length).toBeCloseTo((144 - SECTIONS_4SEASON.roofPanelTopFromHouse + 24) / cos, 9)
    const longer = roofOf(ok(setRoofOverhang(rect(216, 144), 'front', 36, S)))
    expect(longer.panel.length).toBeGreaterThan(r.panel.length)
  })
  it('setting the panel length moves the front overhang until it gives that length', () => {
    const p0 = rect(216, 144)
    const r0 = roofOf(p0)
    const p1 = ok(setRoofLength(p0, r0, 180, S))
    expect(roofOf(p1).panel.length).toBeCloseTo(180, 6)
    expect(p1.roofPanels.overhang.front).toBeGreaterThan(0)
    expect(setRoofLength(p0, r0, 25 * 12, S).ok).toBe(false) // supplier maximum 24'
    expect(setRoofLength(p0, r0, 10, S).ok).toBe(false) // would need a negative overhang
  })
  it('the fill choice reorders the same panels and keeps the span', () => {
    const base = rect(216, 144)
    const tot = (r) => r.panels.reduce((a, p) => a + p.width, 0)
    for (const fill of ['start', 'end', 'split']) {
      const r = roofOf(ok(setRoofFill(base, fill)))
      expect(tot(r)).toBeCloseTo(248, 9)
      expect(r.fill).toBe(fill)
    }
    const split = roofOf(ok(setRoofFill(base, 'split')))
    expect(split.count).toBe(7)
    expect(split.panels[0].width).toBeCloseTo(split.panels[6].width, 9)
    // 'start' = the a-min end of the run: the panel at x0
    const start = roofOf(ok(setRoofFill(base, 'start')))
    expect(start.panels[0].partial).toBe(true)
    expect(start.panels[0].x).toBeCloseTo(start.footprint.x0, 9)
  })
  it('warns when a partial panel is under the supplier minimum, and says what to do for a split', () => {
    // span 5 * W + 8 = 239.5625: leftover 8" -> split halves of 4" (under 6")
    const p = ok(setRoofFill(ok(setRoofOverhang(rect(207.5625, 144), 'all', 16, S)), 'split'))
    const r = roofOf(p)
    expect(r.remainder).toBeCloseTo(8, 6)
    expect(r.warnings.some((w) => /minimum 6/.test(w) && /one end/.test(w))).toBe(true)
    const one = roofOf(ok(setRoofFill(p, 'end')))
    expect(one.warnings).toEqual([])
  })
  it('type, width and depth are editable; non-standard values are noted, not refused', () => {
    let p = ok(setRoofPanel(rect(216, 144), { width: 40, thickness: 5 }, S))
    const r = roofOf(p)
    expect(r.panel.width).toBe(40)
    expect(r.panel.thickness).toBe(5)
    expect(r.custom.width && r.custom.thickness).toBe(true)
    expect(r.notes.length).toBe(2)
    expect(r.full).toBe(6) // 248 / 40
    expect(setRoofPanel(p, { width: 3 }, S).ok).toBe(false) // under the 6" minimum
    expect(setRoofPanel(p, { thickness: 0 }, S).ok).toBe(false)
    expect(setRoofPanel(p, { type: 'nope' }, S).ok).toBe(false)
    p = ok(setRoofPanel(p, { width: null, thickness: null }, S))
    expect(p.roofPanels).toBeUndefined() // back to defaults: the key goes away
  })
  it('a plan with every setting reset has no roofPanels key (stored shape as before)', () => {
    const p = ok(setRoofOverhang(rect(216, 144), 'all', 12, S))
    expect(Object.keys(clonePlan(p))).toContain('roofPanels')
    expect(Object.keys(ok(resetRoofPanels(p)))).not.toContain('roofPanels')
    expect(Object.keys(clonePlan(rect(216, 144)))).not.toContain('roofPanels')
  })
})

describe('which walls the overhang belongs to', () => {
  it('each wall of a rectangle faces one roof edge, seen from outside facing the house', () => {
    const lay = computeLayout(rect(216, 144), S)
    const edges = Object.fromEntries(lay.walls.map((w) => [w.name, roofEdgeOfWall(w, lay.house)]))
    expect(edges.Front).toEqual({ edge: 'front', outermost: true })
    expect(edges.Left.edge).toBe('left')
    expect(edges.Right.edge).toBe('right')
    expect(edges.Left.outermost && edges.Right.outermost).toBe(true)
  })
  it('the edge edited from the left wall moves the roof on the left, not the right', () => {
    const lay = computeLayout(rect(216, 144), S)
    const left = lay.walls.find((w) => w.name === 'Left')
    const { edge } = roofEdgeOfWall(left, lay.house)
    const p = ok(setRoofOverhang(rect(216, 144), edge, 40, S))
    const r = roofOf(p)
    expect(r.overhang.left).toBe(40)
    expect(r.overhang.right).toBe(16)
    expect(r.footprint.span).toBe(216 + 40 + 16)
  })
  it('a 45° chamfer wall faces no edge squarely', () => {
    const lay = computeLayout(rect(216, 144), S)
    expect(roofEdgeOfWall({ inward: { x: Math.SQRT1_2, y: -Math.SQRT1_2 }, origin: { x: 0, y: 0 } }, lay.house).edge).toBeNull()
  })
})

describe('Studio roof', () => {
  const studio = (w = 192, d = 144) => ok(applyStudioRoof(rect(w, d), S))
  it('lays the panels along the ridge from the house to the front gable overhang, both halves alike', () => {
    const r = roofOf(studio())
    expect(r.style).toBe('studio')
    expect(r.runs).toBe(2)
    expect(r.footprint.span).toBe(144 + 16)
    expect(r.count).toBe(2 * r.panels.length)
    expect(r.panels[0].x).toBe(0)
    expect(r.startSide).toBe('house')
  })
  it('the panel length runs from the eave to the ridge', () => {
    const r = roofOf(studio())
    const cos = 1 / Math.sqrt(1 + 0.25 * 0.25)
    expect(r.panel.length).toBeCloseTo((96 + 24) / cos, 9)
    expect(r.lengthEdge).toBe('eave')
    const p2 = ok(setRoofLength(studio(), r, 150, S))
    expect(roofOf(p2).panel.length).toBeCloseTo(150, 6)
    expect(p2.roofPanels.overhang.left).toBe(p2.roofPanels.overhang.right)
  })
})

describe('3D roof follows the layout', () => {
  const panelsIn = (plan) => {
    const lay = computeLayout(plan, S)
    const { group, notes } = buildSunroom(lay, SECTIONS_4SEASON)
    const roof = group.getObjectByName('roof')
    const skins = roof.children.filter((m) => m.userData.layer === 'foam')
    return { skins, notes, roof, lay }
  }
  it('builds one foam core per panel (default: 6) with the partial panel last', () => {
    const { skins } = panelsIn(rect(216, 144))
    expect(skins).toHaveLength(6)
    expect(skins.map((m) => !!m.userData.partial)).toEqual([false, false, false, false, false, true])
    expect(skins[5].userData.panelWidth).toBeCloseTo(248 - 5 * W, 9)
  })
  it('puts the partial panel where the plan says: first, or both ends', () => {
    expect(panelsIn(ok(setRoofFill(rect(216, 144), 'start'))).skins.map((m) => !!m.userData.partial)).toEqual([true, false, false, false, false, false])
    expect(panelsIn(ok(setRoofFill(rect(216, 144), 'split'))).skins.map((m) => !!m.userData.partial)).toEqual([true, false, false, false, false, false, true])
  })
  it('the roof is as wide as the span (panel extents cover the footprint exactly)', () => {
    const { roof } = panelsIn(ok(setRoofOverhang(rect(216, 144), 'all', 20, S)))
    const box = new THREE.Box3()
    for (const m of roof.children) if (m.userData.layer === 'foam') box.expandByObject(m)
    expect(box.max.x - box.min.x).toBeCloseTo(256, 3) // house wall runs along x
  })
  it('the panel depth sets the slab thickness', () => {
    const thin = panelsIn(ok(setRoofPanel(rect(216, 144), { thickness: 2 }, S)))
    expect(thin.skins[0].userData.panelDepth).toBe(2)
    expect(thin.notes.some((n) => /not the supplier/.test(n))).toBe(true)
  })
  it('Studio: both halves get the same panel list', () => {
    const { skins } = panelsIn(ok(setRoofFill(ok(applyStudioRoof(rect(192, 144), S)), 'split')))
    const left = skins.filter((m) => m.userData.roofSide === 'left')
    const right = skins.filter((m) => m.userData.roofSide === 'right')
    expect(left.length).toBe(right.length)
    expect(left.map((m) => m.userData.panelWidth)).toEqual(right.map((m) => m.userData.panelWidth))
  })
})

describe('gutter and fascia follow the panel end whatever the overhang', () => {
  // Regression: the edge members were fitted to the model's 24" front overhang, so a smaller
  // overhang left the gutter and fascia hanging out in front of the panels.
  const boxOf = (roof, test) => {
    const b = new THREE.Box3()
    for (const m of roof.children) if (test(m)) b.expandByObject(m)
    return b
  }
  const build = (plan) => buildSunroom(computeLayout(plan, S), SECTIONS_4SEASON).group.getObjectByName('roof')

  it('lean-to: the gutter sits the same distance past the panel low end for every front overhang', () => {
    const gap = (ov) => {
      const roof = build(ov == null ? rect(216, 144) : ok(setRoofOverhang(rect(216, 144), 'front', ov, S)))
      // house wall runs along x at z = 0, the room extends to +z: the low end is the largest z
      return boxOf(roof, (m) => m.name === 'gutter').max.z - boxOf(roof, (m) => m.userData.layer === 'foam').max.z
    }
    const ref = gap(null)
    for (const ov of [0, 2, 10, 24, 40]) expect(gap(ov)).toBeCloseTo(ref, 1)
  })
  it('lean-to: the fascia ends at the panel sides, whatever the side overhang', () => {
    for (const ov of [0, 2, 30]) {
      const roof = build(ok(setRoofOverhang(rect(216, 144), 'all', ov, S)))
      const foam = boxOf(roof, (m) => m.userData.layer === 'foam')
      const fas = boxOf(roof, (m) => m.name.startsWith('fascia'))
      expect(Math.abs(fas.min.x - foam.min.x)).toBeLessThan(1)
      expect(Math.abs(fas.max.x - foam.max.x)).toBeLessThan(1)
    }
  })
  it('Studio: the eave gutter sits the same distance past the panel eave end for every eave overhang', () => {
    const gap = (ov) => {
      const plan = ov == null ? ok(applyStudioRoof(rect(192, 144), S)) : ok(setRoofOverhang(ok(applyStudioRoof(rect(192, 144), S)), 'eave', ov, S))
      const roof = build(plan)
      const g = boxOf(roof, (m) => m.name === 'gutter-left')
      const f = boxOf(roof, (m) => m.userData.roofSide === 'left' && m.userData.layer === 'foam')
      return f.min.x - g.min.x
    }
    const ref = gap(null)
    for (const ov of [0, 2, 10, 40]) expect(gap(ov)).toBeCloseTo(ref, 1)
  })
})

describe('save / load keeps the roof panel settings', () => {
  it('round-trips every setting', () => {
    let p = ok(setRoofOverhang(rect(216, 144), 'all', 12, S))
    p = ok(setRoofOverhang(p, 'front', 30, S))
    p = ok(setRoofFill(p, 'split'))
    p = ok(setRoofPanel(p, { width: 40, thickness: 5 }, S))
    const res = parseConfig(serializeConfig(p))
    expect(res.ok).toBe(true)
    expect(res.plan).toEqual(p)
  })
  it('a plan without settings saves no roofPanels key and old files still load', () => {
    expect(serializeConfig(rect(216, 144))).not.toContain('roofPanels')
    expect(parseConfig(serializeConfig(rect(216, 144))).ok).toBe(true)
  })
  it('refuses bad roof panel values', () => {
    const f = JSON.parse(serializeConfig(rect(216, 144)))
    const bad = (rp) => parseConfig(JSON.stringify({ ...f, plan: { ...f.plan, roofPanels: rp } }))
    expect(bad({ overhang: { left: -3 } }).ok).toBe(false)
    expect(bad({ fill: 'middle' }).ok).toBe(false)
    expect(bad({ width: 0 }).ok).toBe(false)
    expect(bad({ thickness: 'x' }).ok).toBe(false)
    expect(bad({ overhang: { left: 3 }, fill: 'split' }).ok).toBe(true)
  })
})

describe('overhang edits land on the right side whichever wall is the house wall', () => {
  // The roof edge a wall owns must be the side of the roof that actually extends past that wall,
  // in the world, for every house wall (this is where a left/right mix-up would show).
  for (const house of [0, 1, 2, 3]) {
    it(`house wall ${house}: editing each wall's overhang moves the roof past that wall only`, () => {
      const base = ok(setHouseWall(rect(216, 144), house))
      const lay0 = computeLayout(base, S)
      for (const w of lay0.walls) {
        const { edge } = roofEdgeOfWall(w, lay0.house)
        if (!edge) continue
        const reach = (plan) => {
          const { group, lay } = (() => {
            const lay = computeLayout(plan, S)
            return { group: buildSunroom(lay, SECTIONS_4SEASON).group, lay }
          })()
          const box = new THREE.Box3()
          for (const m of group.getObjectByName('roof').children) if (m.userData.layer === 'foam') box.expandByObject(m)
          // outward normal of the wall in plan -> three (x, z)
          const nrm = { x: -w.inward.x, y: -w.inward.y }
          const corners = [box.min, box.max].flatMap((a) => [box.min, box.max].map((b) => ({ x: a.x, z: b.z })))
          const ext = Math.max(...corners.map((c) => c.x * nrm.x + c.z * nrm.y))
          return ext - (w.origin.x * nrm.x + w.origin.y * nrm.y)
        }
        const before = reach(base)
        const after = reach(ok(setRoofOverhang(base, edge, 40, S)))
        expect(after - before).toBeCloseTo(40 - defaultOverhangs('leanto', S)[edge], 2)
      }
    })
  }
})

describe('splitting a wall keeps the roof settings', () => {
  it('splitWallAt carries roofPanels along', () => {
    const p = ok(setRoofOverhang(rect(216, 144), 'all', 12, S))
    const q = ok(splitWallAt(p, 2, { x: 100, y: 144 }))
    expect(q.roofPanels.overhang.common).toBe(12)
  })
})
