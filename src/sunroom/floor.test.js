import { describe, expect, it } from 'vitest'
import { computeFloor, floorLevels, FLOOR_SPEC as S, FLOOR_ASSUMED as A, stockLength, fmtFtIn } from './floor.js'

const plan = (v, { house = [0], floor = {} } = {}) => ({
  vertices: v.map(([x, y]) => ({ x, y })),
  walls: v.map((_, i) => ({ orientation: null, locked: false, house: house.includes(i), panels: null, windows: null, sizes: null })),
  heights: { front: null, back: null },
  floor,
})
const rect = (w, d, o) => plan([[0, 0], [w, 0], [w, d], [0, d]], o)
const close = (a, b, tol = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(tol)

describe('supplier floor: 18\'-0" x 12\'-0" (Sunroom_Floor.FCStd, S1–S4)', () => {
  const f = computeFloor(rect(216, 144))

  it('lays out', () => {
    expect(f.ok).toBe(true)
    expect(f.warnings).toEqual([])
  })

  it('section A-A: 11-5/8" assembly, joist top / bottom from the Params formulas', () => {
    close(f.levels.assembly, 11.625, 1e-3)
    close(f.levels.joistTop, -(S.finishT + 0.625))
    close(f.levels.joistBot, -(S.finishT + 0.625 + 9.25))
  })

  it('S1: 13 field joists @ 16" from the outside face + doubled end joists, clear span 11\'-6"', () => {
    const field = f.joists.filter((j) => j.kind === 'field')
    const end = f.joists.filter((j) => j.kind === 'end')
    expect(field.length).toBe(13) // joist_field_n
    expect(field.map((j) => j.c)).toEqual(Array.from({ length: 13 }, (_, k) => 16 * (k + 1)))
    expect(end.length).toBe(2)
    expect(f.quantities.joistPieces).toBe(17) // joist_total
    expect(end.map((j) => [j.uMin, j.uMax])).toEqual([[0, 3], [213, 216]])
    for (const j of f.joists) {
      close(j.v0, 1.5) // ledger_w
      close(j.v1, 144 - 4.5) // deck_depth - beam_w
      close(j.length, 138) // joist_span 11'-6"
    }
  })

  it('S1: blocking rows at 4\'-0" and 8\'-0", 14 blocks each; first 12-1/4", last (closing bay) 4-1/4"', () => {
    expect(f.quantities.blockRows).toEqual([48, 96])
    expect(f.blocking.length).toBe(28)
    const r1 = f.blocking.filter((b) => b.v === 48).sort((a, b) => a.u0 - b.u0)
    close(r1[0].length, 12.25) // joist_oc - joist_w/2 - end_w
    close(r1[13].length, 4.25) // deck_width - end_w - (joist_field_n * joist_oc + joist_w/2)
  })

  it('S1 note 4: LUS210 at both ends of each joist, LUS210-2 at the doubled ends', () => {
    expect(f.quantities.hangers).toEqual({ LUS210: 26, 'LUS210-2': 4 })
  })

  it('ledger anchors: 9 (anchor_count = floor((W - 2*12)/24) + 1)', () => {
    expect(f.ledgers.length).toBe(1)
    expect(f.quantities.anchors).toBe(9)
  })

  it('S4: one 3-ply beam on 4 helical piles, first 8-3/8" from the end; shaft 9\'-1 5/8"', () => {
    expect(f.beams.length).toBe(1)
    expect(f.quantities.piles).toBe(4)
    const b = f.beams[0]
    const s = b.piles.map((p) => 216 - p.u).sort((x, y) => x - y)
    close(s[0], 8.375)
    close(s[3], 216 - 8.375)
    for (const p of b.piles) close(p.v, 144 - 2.25) // beam centre line
    close(f.levels.stickup, 25.625) // Params stickup
    close(f.levels.pileLength, 109.625)
  })

  it('S3: rows of 4\' sheets, running bond offset 4\'-0"', () => {
    const rows = [0, 1, 2].map((r) => f.sheets.filter((p) => p.row === r).map((p) => Math.round(p.length)))
    expect(rows).toEqual([[96, 96, 24], [48, 96, 72], [96, 96, 24]])
    expect(f.quantities.fullSheets).toBe(5)
    expect(f.quantities.sheets).toBe(7)
  })

  it('bill of materials', () => {
    const find = (item) => f.bom.filter((r) => r.item === item)
    expect(find('Joist')).toMatchObject([{ qty: 13, length: 138, stock: 144 }])
    expect(find('End joist ply')).toMatchObject([{ qty: 4, length: 138 }])
    expect(find('Beam ply')).toMatchObject([{ qty: 3, length: 216, stock: 216 }])
    expect(find('Ledger')).toMatchObject([{ qty: 1, length: 216 }])
    expect(find('Helical pile')).toMatchObject([{ qty: 4 }])
    expect(find('Oak click flooring')[0].qty).toBe(Math.ceil(216 * 144 / 144 * 1.1))
    expect(f.bom.reduce((s, r) => s + (r.item === 'Blocking' ? r.qty : 0), 0)).toBe(28)
  })
})

describe('other rooms (assumed rules)', () => {
  it('width that would put a field joist inside the end joist leaves it out', () => {
    const f = computeFloor(rect(209.5, 144))
    expect(f.ok).toBe(true)
    expect(f.joists.filter((j) => j.kind === 'field').map((j) => j.c).at(-1)).toBe(192)
    expect(f.quantities.droppedJoists).toBe(1)
    expect(f.assumptions.join(' ')).toMatch(/left out/)
  })

  it('deep room gets an interior beam line on piles; no joist over the span limit', () => {
    const f = computeFloor(rect(216, 300))
    expect(f.ok).toBe(true)
    expect(f.lines.length).toBe(1)
    expect(f.quantities.interiorBeams).toBe(1)
    expect(f.quantities.maxClearSpan).toBeLessThanOrEqual(A.maxClearSpan)
    expect(f.quantities.hangers.LUS210).toBe(13 * 4)
    expect(f.quantities.piles).toBe(8)
  })

  it('45° chamfered front corner: angled beam, skewed hangers', () => {
    const f = computeFloor(plan([[0, 0], [216, 0], [216, 120], [192, 144], [0, 144]]))
    expect(f.ok).toBe(true)
    expect(f.beams.length).toBe(2)
    expect(f.quantities.hangers.SKEW210).toBeGreaterThan(0)
    expect(f.joists.every((j) => j.length > 0)).toBe(true)
    expect(f.assumptions.join(' ')).toMatch(/skewed hangers/)
  })

  it('L-shaped room: a beam on each front edge, end joists on the step', () => {
    const f = computeFloor(plan([[0, 0], [240, 0], [240, 96], [120, 96], [120, 144], [0, 144]]))
    expect(f.ok).toBe(true)
    expect(f.beams.length).toBe(2)
    const step = f.joists.filter((j) => j.kind === 'end' && j.wall === 3)
    expect(step.length).toBe(1)
    close(step[0].v0, 1.5)
    close(step[0].v1, 139.5)
    // no field joist overlaps an end joist
    const ends = f.joists.filter((j) => j.kind === 'end')
    for (const j of f.joists.filter((x) => x.kind === 'field')) {
      for (const e of ends) {
        const vo = Math.min(j.v1, e.v1) - Math.max(j.v0, e.v0)
        if (vo > 1) expect(j.uMax <= e.uMin || j.uMin >= e.uMax).toBe(true)
      }
    }
  })

  it('house wall on another side / reversed winding gives the same floor', () => {
    const a = computeFloor(rect(216, 144))
    const b = computeFloor(plan([[0, 144], [0, 0], [216, 0], [216, 144]], { house: [1] }))
    expect(b.quantities).toEqual(a.quantities)
    const c = computeFloor(plan([[216, 0], [0, 0], [0, 144], [216, 144]], { house: [0] }))
    expect(c.quantities.joistPieces).toBe(17)
    expect(c.quantities.piles).toBe(4)
  })

  it('no house wall: beams on both bearing edges, no ledger', () => {
    const f = computeFloor(rect(216, 144, { house: [] }))
    expect(f.ok).toBe(true)
    expect(f.ledgers.length).toBe(0)
    expect(f.beams.length).toBe(2)
    expect(f.warnings[0]).toMatch(/no house wall/)
  })

  it('options: finish none and height above grade', () => {
    const f = computeFloor(rect(216, 144, { floor: { finish: 'none', aboveGrade: 48 } }))
    expect(f.ok).toBe(true)
    close(f.levels.joistTop, -0.625)
    close(f.levels.stickup, 48 - 0.625 - 9.25 - 0.25)
    expect(f.bom.some((r) => r.item === 'Oak click flooring')).toBe(false)
    expect(computeFloor(rect(216, 144, { floor: { aboveGrade: 10 } })).ok).toBe(false)
  })

  it('helpers', () => {
    expect(stockLength(138)).toBe(144)
    expect(stockLength(241)).toBe(null)
    expect(fmtFtIn(138)).toBe('11\'-6"')
    expect(fmtFtIn(109.625)).toBe('9\'-1 5/8"')
    expect(floorLevels().assembly).toBeCloseTo(11.625, 3)
  })
})
