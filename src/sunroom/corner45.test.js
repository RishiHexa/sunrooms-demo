/**
 * 45° corners (interior angle 135°): AS35877 skin + inside clip, allowance measured from the
 * supplier's assembly drawing (4SeasonParts-All.dxf, 2026-11-28). PROVISIONAL: laid out and drawn,
 * never exported for production.
 */
import { describe, expect, it } from 'vitest'
import { computeLayout, cornerKind } from './layout.js'
import { SPEC_4SEASON as S, SECTIONS_4SEASON } from './spec4season.js'
import { computeCutList } from './cutlist.js'
import { buildCutListWorkbook } from './cutlistExport.js'
import { buildSunroom } from './build3d.js'
import data from './data/sections4.json'

const C45 = S.corner45.allowance
const plan = (v) => ({
  vertices: v,
  walls: v.map((_, i) => ({ orientation: null, locked: false, house: i === 0, panels: null, windows: null, sizes: null })),
  heights: { front: null, back: null },
})
// 168 x 136 with 18" set-backs at both front corners (the supplier's M40467 floor shape)
const studio = () => plan([{ x: 0, y: 0 }, { x: 168, y: 0 }, { x: 168, y: 118 }, { x: 150, y: 136 }, { x: 18, y: 136 }, { x: 0, y: 118 }])
// one 45° corner pair on the right, a 90° corner on the left
const oneSide = () => plan([{ x: 0, y: 0 }, { x: 168, y: 0 }, { x: 168, y: 118 }, { x: 150, y: 136 }, { x: 0, y: 136 }])
const rect = () => plan([{ x: 0, y: 0 }, { x: 216, y: 0 }, { x: 216, y: 144 }, { x: 0, y: 144 }])
const byName = (lay, n) => lay.walls.find((w) => w.name === n)

describe('45° corner allowance (measured, provisional)', () => {
  const m = data.corner45

  it('is marked provisional and comes from the extraction record', () => {
    expect(m.status).toBe('provisional')
    expect(S.corner45.status).toBe('provisional')
    expect(S.corner45.interiorAngle).toBe(135)
    expect(S.corner45.allowance).toBe(m.allowance)
  })

  it('the same drawing reproduces the documented 90° allowance within 0.006"', () => {
    expect(m.measured90.documented).toBe(S.cornerAllowance)
    expect(Math.abs(m.measured90.leaving - S.cornerAllowance)).toBeLessThan(0.006)
    expect(Math.abs(m.measured90.arriving - S.cornerAllowance)).toBeLessThan(0.006)
  })

  it('both sides agree once the 90° drawing offset is taken off', () => {
    const { leaving, arriving } = m.corrected45
    expect(leaving).toBeCloseTo(m.measured45.leaving - (m.measured90.leaving - m.measured90.documented), 5)
    expect(arriving).toBeCloseTo(m.measured45.arriving - (m.measured90.arriving - m.measured90.documented), 5)
    expect(Math.abs(leaving - arriving)).toBeLessThan(2e-4)
    expect(m.allowance).toBeCloseTo((leaving + arriving) / 2, 5) // each stored to 6 decimals
    expect(m.allowance).toBeCloseTo(2.8259, 4)
  })

  it('corner kinds: 90° documented, 135° provisional, anything else unsupported', () => {
    expect(cornerKind(90, S)).toEqual({ kind: '90', allowance: 5.514, provisional: false })
    expect(cornerKind(135, S)).toEqual({ kind: '45', allowance: C45, provisional: true })
    for (const a of [120, 150, 225, 270]) expect(cornerKind(a, S)).toBeNull()
  })
})

describe('45° corner pieces (sections from the supplier drawing)', () => {
  const pts = (key) => SECTIONS_4SEASON[key].loops.flatMap((L) => L.segs.flatMap((s) => s.slice(1)))

  it('skin AS35877 lies on both exterior planes, outside neither', () => {
    // frame: origin = vertex, u along the wall leaving the corner, v = its inward; the other
    // wall's exterior plane runs at 135°, its inward normal is (1, 1)/sqrt 2 in this frame
    const p = pts('cornerSkin45')
    const dB = p.map(([, v]) => v)
    const dA = p.map(([u, v]) => (u + v) * Math.SQRT1_2)
    expect(Math.min(...dB)).toBeGreaterThan(-0.01)
    expect(Math.min(...dA)).toBeGreaterThan(-0.01)
    expect(Math.min(...dB)).toBeLessThan(0.01)
    expect(Math.min(...dA)).toBeLessThan(0.01)
    expect(SECTIONS_4SEASON.cornerSkin45.part).toBe('AS35877')
  })

  it('inside clip has no die number and sits at the inner ends of the verticals', () => {
    expect(SECTIONS_4SEASON.cornerClip45.part).toBeNull()
    const b = SECTIONS_4SEASON.cornerClip45.bounds
    expect(b.minV).toBeGreaterThan(4)
    expect(b.maxV).toBeLessThan(5)
  })
})

describe('layout with 45° corners', () => {
  it('studio room: every wall built, chamfers named diagonally, all four corners provisional', () => {
    const lay = computeLayout(studio(), S)
    expect(lay.errors).toEqual([])
    expect(lay.ok).toBe(true)
    expect(lay.corners.map((c) => c.kind)).toEqual(['45', '45', '45', '45'])
    expect(lay.provisional.length).toBe(4)
    expect(lay.warnings.filter((w) => /NOT FOR PRODUCTION/.test(w.message)).length).toBe(4)
    expect(lay.walls.map((w) => w.name).sort()).toEqual(['Front', 'Front left', 'Front right', 'Left', 'Right'])
    const chamfer = byName(lay, 'Front left')
    expect(chamfer.length).toBeCloseTo(18 * Math.SQRT2, 12)
    expect(chamfer.run).toBeCloseTo(18 * Math.SQRT2 - 2 * C45, 12)
    expect(chamfer.panels.length).toBe(1)
    expect(byName(lay, 'Front').run).toBeCloseTo(132 - 2 * C45, 12)
    expect(byName(lay, 'Left').run).toBeCloseTo(118 - C45 - S.wallAllowance, 12)
    for (const w of lay.walls) expect(w.buildable).toBe(true)
  })

  it('mixed room: each end takes its own corner allowance', () => {
    const lay = computeLayout(oneSide(), S)
    expect(lay.errors).toEqual([])
    expect(lay.provisional.length).toBe(2)
    const front = byName(lay, 'Front')
    const [l, r] = [front.leftEnd, front.rightEnd]
    expect(l.cornerKind).toBe('90')
    expect(r.cornerKind).toBe('45')
    expect(front.run).toBeCloseTo(150 - S.cornerAllowance - C45, 12)
    expect(front.openings[0][0]).toBeCloseTo(S.cornerAllowance, 12)
    expect(front.openings.at(-1)[1]).toBeCloseTo(front.length - C45, 12)
    expect(byName(lay, 'Left').provisional).toBeUndefined()
  })

  it('90° rooms are unchanged: no provisional corners, documented allowance at every corner', () => {
    const lay = computeLayout(rect(), S)
    expect(lay.provisional).toEqual([])
    for (const c of lay.corners) expect([c.kind, c.provisional]).toEqual(['90', false])
    for (const w of lay.walls) for (const e of [w.leftEnd, w.rightEnd]) if (e.kind === 'corner') expect(e.allowance).toBe(5.514)
  })
})

describe('cut list and 3D with 45° corners', () => {
  const lay = computeLayout(studio(), S)
  const cl = computeCutList(lay, SECTIONS_4SEASON)

  it('is listed for review but blocked for production', () => {
    expect(cl.rulesVersion).toBe(3)
    expect(cl.ok).toBe(false)
    expect(cl.blocked).toMatch(/^Not for production/)
    expect(cl.rows.length).toBeGreaterThan(0)
    expect(cl.notes.filter((n) => n.startsWith('NOT FOR PRODUCTION')).length).toBe(4)
    expect(() => buildCutListWorkbook(cl, { layout: lay })).toThrow(/Not for production/)
  })

  it('each 45° corner gives an AS35877 skin and a clip, flagged, cut flat at the lower seat', () => {
    const corner = cl.rows.filter((r) => r.corner != null)
    expect(corner.length).toBe(8)
    for (const c of lay.corners) {
      const rows = corner.filter((r) => r.corner === c.vertex)
      expect(rows.map((r) => r.part).sort()).toEqual(['AS35877', 'Clip45'])
      expect(rows.map((r) => r.mark.slice(-3)).sort()).toEqual(['-CL', '-SK'])
      for (const r of rows) {
        expect(r.assumption).toMatch(/NOT FOR PRODUCTION/)
        expect(r.orientation).toBe('Square')
        expect(r.runningLength).toBe(r.shortPoint)
      }
    }
    expect(corner.some((r) => r.part === 'CornerPost' || r.part === 'InsideCorner')).toBe(false)
  })

  it('channels are mitred on the bisector at a 135° corner (67.5° saw angle)', () => {
    const bc = cl.rows.find((r) => r.mark === 'FRONT-BC')
    expect(bc.angle1).toBeCloseTo(67.5, 9)
    expect(bc.angle2).toBeCloseTo(67.5, 9)
    expect(bc.orientation).toBe('Depth')
  })

  it('every row has its 3D piece; the corners draw the skin and the clip', () => {
    const { group } = buildSunroom(lay, SECTIONS_4SEASON)
    const keys = new Set()
    for (const g of group.children) for (const o of g.children) keys.add(`${g.name}/${o.name}`)
    for (const r of cl.rows) expect(keys.has(r.meshKey), r.meshKey).toBe(true)
    const c = group.children.find((g) => g.name === `corner-${lay.corners[0].vertex}`)
    expect(c.children.map((o) => o.name).sort()).toEqual(['corner-clip-45', 'corner-skin-45'])
  })

  it('a 90° room keeps its corner rows exactly (post + inside corner, no assumption)', () => {
    const r90 = computeCutList(computeLayout(rect(), S), SECTIONS_4SEASON)
    expect(r90.blocked).toBeNull()
    const corner = r90.rows.filter((r) => r.corner != null)
    expect(corner.map((r) => r.part).sort()).toEqual(['CornerPost', 'CornerPost', 'InsideCorner', 'InsideCorner'])
    for (const r of corner) expect('assumption' in r).toBe(false)
  })
})
