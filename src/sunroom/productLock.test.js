/**
 * Choosing a product (panel type) locks that panel's width (choosePanelProduct / choosePanelProducts).
 * The lock is the width the layout gives the panel after the type change, so choosing never
 * changes a width by itself; afterwards wall changes are taken up by the other panels.
 * Room 216" x 144": front run 216 - 2C = 204.972, 4 panels -> X = (204.972 - 3 * 1.5) / 4.
 */
import { describe, expect, it } from 'vitest'
import { computeLayout } from './layout.js'
import { SPEC_4SEASON as S } from './spec4season.js'
import { choosePanelOption, choosePanelProduct, choosePanelProducts } from './panelOptions.js'
import { setPanelCount } from '../floorplan/geometry.js'
import { createDefaultPlan } from '../floorplan/defaults.js'

function room(w, d, opts = {}) {
  return {
    vertices: [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: d },
      { x: 0, y: d },
    ],
    walls: [0, 1, 2, 3].map((i) => ({
      orientation: i % 2 ? 'v' : 'h',
      locked: false,
      house: i === 0,
      panels: opts.panels?.[i] ?? null,
      windows: opts.windows?.[i] ?? null,
      sizes: opts.sizes?.[i] ?? null,
    })),
    heights: { front: null, back: null },
  }
}
const FRONT = 2
const wallOf = (plan, i) => computeLayout(plan, S).walls.find((w) => w.index === i)
const X4 = (216 - 2 * S.cornerAllowance - 3 * S.panelJoint) / 4

describe('choosing a type locks the panel at its current width', () => {
  const base = room(216, 144, { panels: { 2: 4 } })
  const plain = choosePanelOption(base, FRONT, 1, { type: 'slider', transom: false }, S)
  const r = choosePanelProduct(base, FRONT, 1, { type: 'slider', transom: false }, S)

  it('stores the type and the width lock, no notice', () => {
    expect(r.ok).toBe(true)
    expect(r.notice).toBe(null)
    expect(r.plan.walls[FRONT].windows).toEqual([null, { type: 'slider', transom: false }])
    // the exact sizing value the layout used for the panel (wall.panelSize), not a derived o1 - o0
    expect(r.plan.walls[FRONT].sizes).toEqual([null, { width: wallOf(plain.plan, FRONT).panelSize, kneeTop: null, transomClear: null }])
    expect(r.plan.walls[FRONT].sizes[1].width).toBeCloseTo(X4, 9)
  })
  it('the lock changes no opening: same openings as the plain type change', () => {
    const a = wallOf(plain.plan, FRONT)
    const b = wallOf(r.plan, FRONT)
    expect(b.error).toBe(null)
    for (let k = 0; k < 4; k++) {
      expect(b.openings[k][0]).toBeCloseTo(a.openings[k][0], 9)
      expect(b.openings[k][1]).toBeCloseTo(a.openings[k][1], 9)
    }
    expect(b.panels[1].locked).toBe(true)
    expect(b.panels.filter((p) => p.locked).length).toBe(1)
  })
  it('the plain choosePanelOption still stores no lock (unchanged behaviour)', () => {
    expect(plain.plan.walls[FRONT].sizes).toBe(null)
  })
  it('nothing else in the plan changes', () => {
    for (const i of [0, 1, 3]) expect(r.plan.walls[i]).toEqual(base.walls[i])
    expect(r.plan.vertices).toEqual(base.vertices)
  })
  it('a longer wall: the locked panel keeps its width, the others take up the change', () => {
    const longer = { ...r.plan, vertices: room(240, 144).vertices }
    const w = wallOf(longer, FRONT)
    expect(w.error).toBe(null)
    expect(w.panels[1].width).toBeCloseTo(r.plan.walls[FRONT].sizes[1].width, 9)
    expect(w.openings[1][1] - w.openings[1][0]).toBeCloseTo(r.plan.walls[FRONT].sizes[1].width, 9)
    const free = (240 - 2 * S.cornerAllowance - 3 * S.panelJoint - r.plan.walls[FRONT].sizes[1].width) / 3
    for (const k of [0, 2, 3]) expect(w.panels[k].width).toBeCloseTo(free, 9)
  })
})

describe('what is not locked', () => {
  it('a door: fixed supplier width, no stored lock', () => {
    const base = room(216, 144, { panels: { 2: 4 } })
    const r = choosePanelProduct(base, FRONT, 0, { type: 'door', transom: false }, S)
    expect(r.ok).toBe(true)
    expect(r.plan.walls[FRONT].sizes).toBe(null)
    expect(wallOf(r.plan, FRONT).panels[0].width).toBe(S.doorWidth)
  })
  it('an existing lock is kept, never overwritten', () => {
    const base = room(216, 144, { panels: { 2: 4 }, sizes: { 2: [{ width: 40 }] } })
    const r = choosePanelProduct(base, FRONT, 0, { type: 'slider', transom: false }, S)
    expect(r.ok).toBe(true)
    expect(r.plan.walls[FRONT].sizes[0].width).toBe(40)
  })
  it('a refused type stores nothing', () => {
    const base = createDefaultPlan()
    const r = choosePanelProduct(base, 1, 0, { type: 'casement', transom: false }, S)
    expect(r.ok).toBe(false)
  })
  it('no valid layout after the change: type kept, lock skipped with a notice', () => {
    // right wall run 47.986", 3 panels pinned = 15.99" each; a slider (min 30") does not fit 3
    const base = setPanelCount(createDefaultPlan(), 1, 3).plan
    const plain = choosePanelOption(base, 1, 0, { type: 'slider', transom: false }, S)
    const r = choosePanelProduct(base, 1, 0, { type: 'slider', transom: false }, S)
    expect(r.ok).toBe(true)
    expect(r.plan).toEqual(plain.plan)
    expect(r.notice).toMatch(/panel 1: width not locked, the wall has no valid layout/)
  })
})

describe('the automatic count move happens first, then the lock', () => {
  it('front of the default room: casement -> 2 panels, panel 1 locked at the new width', () => {
    const base = createDefaultPlan()
    const r = choosePanelProduct(base, FRONT, 0, { type: 'casement', transom: false }, S)
    expect(r.ok).toBe(true)
    expect(r.plan.walls[FRONT].panels).toBe(2)
    expect(r.notice).toMatch(/from 1 to 2/)
    expect(r.plan.walls[FRONT].sizes[0].width).toBeCloseTo((81 - 2 * S.cornerAllowance - S.panelJoint) / 2, 9)
    expect(wallOf(r.plan, FRONT).error).toBe(null)
  })
})

describe('a locked width outside the new type limits', () => {
  it('is refused with the lock as the reason', () => {
    const base = room(216, 144, { panels: { 2: 4 } })
    const locked = choosePanelProduct(base, FRONT, 0, { type: 'fixed', transom: false }, S).plan // locked at 50.118"
    const r = choosePanelProduct(locked, FRONT, 0, { type: 'casement', transom: false }, S)
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/Panel 1 is locked at 50\.118"; a casement section must be 24"–36"/)
  })
})

describe('several panels (choosePanelProducts)', () => {
  const base = room(216, 144, { panels: { 2: 4 } })
  const edits = [0, 2].map((k) => ({ k, option: { type: 'slider', transom: false } }))
  const r = choosePanelProducts(base, FRONT, edits, S)
  it('locks each edited panel at its width, the others stay shared', () => {
    expect(r.ok).toBe(true)
    const w = wallOf(r.plan, FRONT)
    expect(w.error).toBe(null)
    expect(w.panels.map((p) => p.locked)).toEqual([true, false, true, false])
    for (const k of [0, 2]) expect(r.plan.walls[FRONT].sizes[k].width).toBeCloseTo(X4, 9)
  })
  it('locking every panel still closes the wall', () => {
    const all = choosePanelProducts(base, FRONT, [0, 1, 2, 3].map((k) => ({ k, option: { type: 'fixed', transom: false } })), S)
    expect(all.ok).toBe(true)
    expect(all.notice).toBe(null)
    const w = wallOf(all.plan, FRONT)
    expect(w.error).toBe(null)
    expect(w.panels.every((p) => p.locked)).toBe(true)
  })
})
