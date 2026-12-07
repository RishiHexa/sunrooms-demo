/**
 * 45° corners (interior angle 135°): AS35877 skin + inside clip, allowance measured from the
 * supplier's assembly drawing (4SeasonParts-All.dxf, 2026-11-28).
 * spec corner45.status 'assumed' (decision 2026-12-07, cut list rules v4): built and exportable,
 * every dependent row names its assumption id. 'provisional' (v3 behaviour, the revert path):
 * laid out and drawn, never exported for production.
 */
import { describe, expect, it } from 'vitest'
import { computeLayout, cornerKind } from './layout.js'
import { SPEC_4SEASON as S, SECTIONS_4SEASON } from './spec4season.js'
import { computeCutList } from './cutlist.js'
import { buildCutListWorkbook } from './cutlistExport.js'
import { buildSunroom } from './build3d.js'
import data from './data/sections4.json'

const C45 = S.corner45.allowance
// the same spec with the 45° corner back on its v3 status (production block)
const SP = { ...S, corner45: { ...S.corner45, status: 'provisional' } }
const SC = { ...S, corner45: { ...S.corner45, status: 'confirmed' } }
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

  it('measurement record stays provisional; the spec uses it as an assumed value (decision 2026-12-07)', () => {
    expect(m.status).toBe('provisional')
    expect(S.corner45.measuredStatus).toBe('provisional')
    expect(S.corner45.status).toBe('assumed')
    expect(S.corner45.decided).toBe('2026-12-07')
    expect(S.corner45.interiorAngle).toBe(135)
    expect(S.corner45.allowance).toBe(m.allowance)
  })

  it('assumption register: four stable ids, each with a topic and text', () => {
    expect(S.corner45.assumptions.map((a) => a.id)).toEqual(['A45-1', 'A45-2', 'A45-3', 'A45-4'])
    for (const a of S.corner45.assumptions) {
      expect(a.topic.length).toBeGreaterThan(0)
      expect(a.text.length).toBeGreaterThan(20)
    }
    expect(S.corner45.assumptions[0].text).toContain('2.825886')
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

  it('corner kinds: 90° documented, 135° by status, anything else unsupported', () => {
    expect(cornerKind(90, S)).toEqual({ kind: '90', allowance: 5.514, provisional: false })
    expect(cornerKind(135, S)).toEqual({ kind: '45', allowance: C45, provisional: false, assumed: true })
    expect(cornerKind(135, SP)).toEqual({ kind: '45', allowance: C45, provisional: true, assumed: false })
    expect(cornerKind(135, SC)).toEqual({ kind: '45', allowance: C45, provisional: false, assumed: false })
    // an unknown status is never treated as confirmed
    expect(cornerKind(135, { ...S, corner45: { ...S.corner45, status: 'typo' } }).provisional).toBe(true)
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
  it('studio room: every wall built, chamfers named diagonally, all four corners assumed', () => {
    const lay = computeLayout(studio(), S)
    expect(lay.errors).toEqual([])
    expect(lay.ok).toBe(true)
    expect(lay.corners.map((c) => c.kind)).toEqual(['45', '45', '45', '45'])
    expect(lay.provisional).toEqual([])
    expect(lay.assumed.length).toBe(4)
    // the assumed-45° notice is kept in layout.assumed, not shown as a banner warning
    expect(lay.assumed.filter((w) => /ASSUMED values \(A45-1, A45-2, A45-3, A45-4, decided 2026-12-07\)/.test(w.message)).length).toBe(4)
    expect(lay.warnings.some((w) => /A45-1/.test(w.message))).toBe(false)
    expect(lay.warnings.some((w) => /NOT FOR PRODUCTION/.test(w.message))).toBe(false)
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
    expect(lay.assumed.length).toBe(2)
    const front = byName(lay, 'Front')
    const [l, r] = [front.leftEnd, front.rightEnd]
    expect(l.cornerKind).toBe('90')
    expect(r.cornerKind).toBe('45')
    expect(front.run).toBeCloseTo(150 - S.cornerAllowance - C45, 12)
    expect(front.openings[0][0]).toBeCloseTo(S.cornerAllowance, 12)
    expect(front.openings.at(-1)[1]).toBeCloseTo(front.length - C45, 12)
    expect(byName(lay, 'Left').provisional).toBeUndefined()
  })

  it('the status changes only the flags, never the dimensions', () => {
    for (const make of [studio, oneSide]) {
      const a = computeLayout(make(), S)
      const p = computeLayout(make(), SP)
      expect(p.walls.map((w) => [w.name, w.run, w.openings])).toEqual(a.walls.map((w) => [w.name, w.run, w.openings]))
      expect(p.provisional.length).toBe(a.assumed.length)
      expect(p.assumed).toEqual([])
    }
  })

  it('90° rooms are unchanged: no provisional corners, documented allowance at every corner', () => {
    const lay = computeLayout(rect(), S)
    expect(lay.provisional).toEqual([])
    expect(lay.assumed).toEqual([])
    for (const c of lay.corners) expect([c.kind, c.provisional, c.assumed]).toEqual(['90', false, false])
    for (const w of lay.walls) for (const e of [w.leftEnd, w.rightEnd]) if (e.kind === 'corner') expect(e.allowance).toBe(5.514)
  })
})

describe('cut list and 3D with 45° corners', () => {
  const lay = computeLayout(studio(), S)
  const cl = computeCutList(lay, SECTIONS_4SEASON)

  it('assumed: exportable, with the full assumption register in the notes', () => {
    expect(cl.rulesVersion).toBe(6)
    expect(cl.ok).toBe(true)
    expect(cl.blocked).toBeNull()
    expect(cl.rows.length).toBeGreaterThan(0)
    expect(cl.notes.some((n) => n.startsWith('NOT FOR PRODUCTION'))).toBe(false)
    const reg = cl.notes.filter((n) => n.startsWith('ASSUMED A45-'))
    expect(reg.map((n) => n.slice(8, 13))).toEqual(['A45-1', 'A45-2', 'A45-3', 'A45-4'])
    for (const n of reg) expect(n).toContain('decided 2026-12-07, review with the supplier')
    const bytes = buildCutListWorkbook(cl, { layout: lay })
    expect(bytes.length).toBeGreaterThan(0)
  })

  it('every row of a wall ending at a 45° corner names A45-1; channels cut by its mitre also A45-3', () => {
    const at45 = new Set(lay.walls.filter((w) => w.leftEnd.assumed || w.rightEnd.assumed).map((w) => w.index))
    expect(at45.size).toBe(5) // studio: every sunroom wall touches a 45° corner
    for (const r of cl.rows.filter((r) => r.wall != null)) {
      expect(at45.has(r.wall)).toBe(true)
      expect(r.assumption, r.mark).toMatch(/A45-1 \(Corner allowance\)/)
      const channel = r.part === 'T05'
      expect(/A45-3/.test(r.assumption), r.mark).toBe(channel)
      expect(/A45-2|A45-4/.test(r.assumption), r.mark).toBe(false)
    }
  })

  it('mixed room: the 90° side keeps clean rows, only the 45° side is flagged', () => {
    const l = computeLayout(oneSide(), S)
    const c = computeCutList(l, SECTIONS_4SEASON)
    expect(c.blocked).toBeNull()
    // Left wall: house end + 90° corner, nothing assumed
    const left = c.rows.filter((r) => r.wallName === 'Left')
    expect(left.length).toBeGreaterThan(0)
    for (const r of left) expect(r.assumption ?? null, r.mark).toBeNull()
    // Front: 90° on the left, 45° on the right; its channels end at the 45° mitre
    for (const r of c.rows.filter((r) => r.wallName === 'Front')) expect(r.assumption, r.mark).toMatch(/A45-1/)
    expect(c.rows.find((r) => r.mark === 'FRONT-TC').assumption).toMatch(/A45-3/)
    // the 90° corner keeps post + inside corner with no assumption
    const c90 = c.rows.filter((r) => r.corner != null && (r.part === 'CornerPost' || r.part === 'InsideCorner'))
    expect(c90.length).toBe(2)
    for (const r of c90) expect('assumption' in r).toBe(false)
  })

  it('each 45° corner gives an AS35877 skin and a clip, flagged, cut flat at the lower seat', () => {
    const corner = cl.rows.filter((r) => r.corner != null)
    expect(corner.length).toBe(8)
    for (const c of lay.corners) {
      const rows = corner.filter((r) => r.corner === c.vertex)
      expect(rows.map((r) => r.part).sort()).toEqual(['AS35877', 'Clip45'])
      expect(rows.map((r) => r.mark.slice(-3)).sort()).toEqual(['-CL', '-SK'])
      for (const r of rows) {
        expect(r.assumption).toMatch(r.part === 'Clip45' ? /^Assumed A45-1 .*, A45-2 .*, A45-4 / : /^Assumed A45-1 .*, A45-4 /)
        if (r.part === 'AS35877') expect(r.assumption).not.toMatch(/A45-2/)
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
    expect(r90.rows.every((r) => r.assumption == null)).toBe(true)
    expect(r90.notes.some((n) => /A45-/.test(n))).toBe(false)
  })
})

describe('status provisional (v3 behaviour, the revert path)', () => {
  const lay = computeLayout(studio(), SP)
  const cl = computeCutList(lay, SECTIONS_4SEASON)
  const assumedCl = computeCutList(computeLayout(studio(), S), SECTIONS_4SEASON)

  it('is listed for review but blocked for production', () => {
    expect(cl.rulesVersion).toBe(6)
    expect(cl.ok).toBe(false)
    expect(cl.blocked).toMatch(/^Not for production/)
    expect(cl.rows.length).toBeGreaterThan(0)
    expect(cl.notes.filter((n) => n.startsWith('NOT FOR PRODUCTION')).length).toBe(4)
    expect(cl.notes.some((n) => n.startsWith('ASSUMED A45-'))).toBe(false)
    expect(lay.warnings.filter((w) => /NOT FOR PRODUCTION/.test(w.message)).length).toBe(4)
    expect(() => buildCutListWorkbook(cl, { layout: lay })).toThrow(/Not for production/)
  })

  it('corner rows carry the not-for-production message; wall rows are not tagged (as in v3)', () => {
    for (const r of cl.rows.filter((r) => r.corner != null)) expect(r.assumption).toMatch(/NOT FOR PRODUCTION/)
    for (const r of cl.rows.filter((r) => r.wall != null)) expect(r.assumption ?? null).toBeNull()
  })

  it('same pieces, lengths and angles as the assumed sheet: only the flags differ', () => {
    const strip = (rows) => rows.map(({ assumption, line, ...r }) => r)
    expect(strip(cl.rows)).toEqual(strip(assumedCl.rows))
  })
})
