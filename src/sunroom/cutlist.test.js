import { describe, expect, it } from 'vitest'
import { computeLayout } from './layout.js'
import { SPEC_4SEASON as S, SECTIONS_4SEASON } from './spec4season.js'
import { computeCutList, profileExtremes, summarizeCutList } from './cutlist.js'
import { buildCutListWorkbook } from './cutlistExport.js'
import sections from './data/sections4.json'

const M = sections.modelLayout
const RAKE_DEG = (Math.atan(1 / 12) * 180) / Math.PI // 1" per foot

function room(w, d, { panels = {}, windows = {} } = {}) {
  return {
    vertices: [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: d }, { x: 0, y: d }],
    walls: [0, 1, 2, 3].map((i) => ({ orientation: i % 2 ? 'v' : 'h', locked: false, house: i === 0, panels: panels[i] ?? null, windows: windows[i] ?? null })),
  }
}
const supplierRoom = (opts = {}) => room(216, 144, { panels: { 1: 2, 2: 4, 3: 2 }, ...opts })
const list = (plan) => computeCutList(computeLayout(plan, S), SECTIONS_4SEASON)
const byMark = (cl, mark) => cl.rows.find((r) => r.mark === mark)

describe('profile extremes', () => {
  // The stored bounds (extract-sections4.mjs) use segment points only; an arc can bulge past them.
  it('contain the stored die bounds and differ only by arc bulge', () => {
    for (const key of ['maleLeft', 'femaleRight', 'channelBottom', 'channelTop', 'rail', 'receiverTop', 'cornerPost', 'insideCorner', 'wallChannelRight']) {
      const s = SECTIONS_4SEASON[key]
      const u = profileExtremes(s.loops, 1, 0)
      const v = profileExtremes(s.loops, 0, 1)
      for (const [exact, stored, sign] of [[u.min, s.bounds.minU, -1], [u.max, s.bounds.maxU, 1], [v.min, s.bounds.minV, -1], [v.max, s.bounds.maxV, 1]]) {
        expect(sign * (exact - stored)).toBeGreaterThanOrEqual(-1e-9)
        expect(Math.abs(exact - stored)).toBeLessThan(1e-3)
      }
    }
  })
  it('finds a true arc extreme between segment points (T05 fillet dips 0.0007" below v = 0)', () => {
    const v = profileExtremes(SECTIONS_4SEASON.channelBottom.loops, 0, 1)
    expect(v.min).toBeCloseTo(0.011098731741535943 - 0.011811023621998809, 9)
  })
})

describe('cut list — supplier 216 x 144 room', () => {
  const cl = list(supplierRoom())

  it('is complete and exportable', () => {
    expect(cl.blocked).toBeNull()
    // frame (rules v1): 3 walls: 2 channels each, 2 wall channels, 8 panels x 5 members, 2 corners x 2
    const frame = cl.rows.filter((r) => r.part !== 'ACE-339')
    expect(frame.length).toBe(6 + 2 + 8 * 5 + 4)
    // frame rows keep their v1 item numbers; glass stops (rules v2) follow: 8 panels x 2 openings x 4
    expect(frame.map((r) => r.item)).toEqual(frame.map((_, i) => i + 1))
    expect(cl.rows.length).toBe(frame.length + 8 * 2 * 4)
    expect(new Set(cl.rows.map((r) => r.mark)).size).toBe(cl.rows.length)
    expect(new Set(cl.rows.map((r) => r.meshKey)).size).toBe(cl.rows.length)
  })

  it('front verticals: square, seat to seat (members4 Z1_FRONT - Z0)', () => {
    const r = byMark(cl, 'FRONT-P1-ML')
    expect(r.runningLength).toBeCloseTo(M.z1_front - M.z0, 9)
    expect(r.shortPoint).toBeCloseTo(r.runningLength, 12)
    expect([r.angle1, r.angle2, r.orientation]).toEqual([90, 90, 'Square'])
  })

  it('receivers and rails = opening width body face to body face, square', () => {
    const lay = computeLayout(supplierRoom(), S)
    const front = lay.walls.find((w) => w.name === 'Front')
    for (const mark of ['FRONT-P2-RCV-B', 'FRONT-P2-RCV-T', 'FRONT-P2-KR']) {
      const r = byMark(cl, mark)
      expect(r.runningLength).toBeCloseTo(front.panelSize, 12)
      expect(r.orientation).toBe('Square')
      expect(r.coped).toBe(true)
    }
  })

  it('raked top receiver: plumb cuts, parallel, length = opening x sqrt(1 + k^2)', () => {
    const lay = computeLayout(supplierRoom(), S)
    const left = lay.walls.find((w) => w.name === 'Left')
    const r = byMark(cl, 'LEFT-P1-RCV-T')
    expect(r.runningLength).toBeCloseTo(left.panelSize * Math.sqrt(1 + left.slope ** 2), 9)
    expect(r.shortPoint).toBeCloseTo(r.runningLength, 9)
    expect(r.angle1).toBeCloseTo(90 - RAKE_DEG, 9)
    expect(r.angle2).toBeCloseTo(90 - RAKE_DEG, 9)
    expect(r.orientation).toBe('Height')
    expect(r.position).toBe('Raked')
    // parallel cuts: long points on opposite faces
    expect(new Set([r.end1.longPoint, r.end2.longPoint])).toEqual(new Set(['top', 'bottom']))
  })

  it('raked verticals: square bottom, top bevelled to the rake, long point on the high (house) side', () => {
    const r = byMark(cl, 'LEFT-P1-ML')
    expect(r.angle1).toBe(90)
    expect(r.angle2).toBeCloseTo(90 - RAKE_DEG, 9)
    expect(r.orientation).toBe('Height')
    expect(r.end2.longPoint).toBe('left') // left wall seen from outside: house on the left
    expect(byMark(cl, 'RIGHT-P2-MR').end2.longPoint).toBe('right')
    // long - short = profile width along the wall x rake
    expect(r.runningLength - r.shortPoint).toBeCloseTo(SECTIONS_4SEASON.maleLeft.bounds.maxU / 12, 9)
  })

  it('front channels: 45° plan mitres, long point exterior; long - short = profile depth x 2', () => {
    const r = byMark(cl, 'FRONT-BC')
    const b = SECTIONS_4SEASON.channelBottom.bounds
    expect([r.angle1, r.angle2]).toEqual([45, 45].map((x) => expect.closeTo(x, 9)))
    expect(r.orientation).toBe('Depth')
    expect(r.end1.longPoint).toBe('exterior')
    expect(r.end2.longPoint).toBe('exterior')
    expect(r.runningLength).toBeCloseTo(216 - 2 * b.minU, 9)
    expect(r.shortPoint).toBeCloseTo(216 - 2 * b.maxU, 9)
  })

  it('side bottom channel: square at the house, mitre at the corner', () => {
    const r = byMark(cl, 'LEFT-BC')
    expect(r.angle1).toBe(90)
    expect(r.angle2).toBeCloseTo(45, 9)
    expect(r.runningLength).toBeCloseTo(144 - SECTIONS_4SEASON.channelBottom.bounds.minU, 9)
  })

  it('raked top channel: compound at the corner, plumb at the house', () => {
    const r = byMark(cl, 'LEFT-TC')
    const k = 1 / 12
    expect(r.orientation).toBe('Height / Compound')
    expect(r.angle1).toBeCloseTo(90 - RAKE_DEG, 9)
    expect(r.angle2).toBeCloseTo(90 - (Math.atan(Math.sqrt(1 + k * k)) * 180) / Math.PI, 9)
    expect(r.bevel2).toBeCloseTo(90 - RAKE_DEG, 9)
  })

  it('corner post: square, cut at the lower top seat of the two walls', () => {
    const r = cl.rows.find((x) => x.part === 'CornerPost')
    expect(r.orientation).toBe('Square')
    expect(r.runningLength).toBeLessThanOrEqual(M.z1_front - M.z0 + 1e-12)
  })

  it('identical cuts group in the summary; totals are kept', () => {
    const g = summarizeCutList(cl.rows)
    expect(g.reduce((s, x) => s + x.qty, 0)).toBe(cl.rows.length)
    const frontKnee = g.find((x) => x.marks.includes('FRONT-P1-KR'))
    expect(frontKnee.qty).toBe(4)
  })

  it('is deterministic', () => {
    expect(list(supplierRoom()).rows).toEqual(cl.rows)
  })
})

describe('cut list — door wall', () => {
  const cl = list(supplierRoom({ windows: { 1: [null, { type: 'door' }] } }))
  it('no bottom receiver or knee rail on the door, door header, bottom channel split', () => {
    expect(byMark(cl, 'RIGHT-P2-RCV-B')).toBeUndefined()
    expect(byMark(cl, 'RIGHT-P2-KR')).toBeUndefined()
    expect(byMark(cl, 'RIGHT-P2-DH').runningLength).toBeCloseTo(S.doorWidth, 12)
    const nib = byMark(cl, 'RIGHT-BC-2')
    expect(nib.runningLength).toBeCloseTo(S.wallAllowance, 9)
    expect(nib.meshKey).toBe('wall-1/bottom-channel-2')
    expect(byMark(cl, 'RIGHT-BC-1').angle1).toBeCloseTo(45, 9)
  })
})

describe('cut list — blocked on layout errors', () => {
  it('blocks export when the layout has errors', () => {
    const cl = list(room(216, 144, { panels: { 2: 1 } })) // 1 panel on 216" is too wide
    expect(cl.blocked).toMatch(/errors/)
    expect(() => buildCutListWorkbook(cl, {})).toThrow()
  })
})

describe('workbook', () => {
  it('is a zip with the three sheets and identical bytes for identical input', () => {
    const cl = list(supplierRoom())
    const at = new Date('2026-01-01T00:00:00Z')
    const a = buildCutListWorkbook(cl, { layout: computeLayout(supplierRoom(), S), generatedAt: at })
    const b = buildCutListWorkbook(cl, { layout: computeLayout(supplierRoom(), S), generatedAt: at })
    expect([a[0], a[1], a[2], a[3]]).toEqual([0x50, 0x4b, 0x03, 0x04])
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true)
    const text = new TextDecoder().decode(a)
    for (const n of ['Cut list', 'Summary', 'Notes']) expect(text).toContain(`name="${n}"`)
  })
})
