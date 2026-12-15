/**
 * One edit on the selected panels of several walls (multi-wall selection): chooseAcrossWalls must be
 * exactly the per-wall functions (choosePanelOptions / choosePanelProducts / choosePanelSizes)
 * applied wall after wall, all or nothing, and must not change any wall's panel count (as for a
 * change to several panels of one wall, see bulkEdits.test.js).
 * Room 216" x 144": wall 0 house, 1 Right (auto 2 panels × 67.743"), 2 Front (auto 3), 3 Left (auto 2).
 */
import { describe, expect, it } from 'vitest'
import { computeLayout } from './layout.js'
import { SPEC_4SEASON as S } from './spec4season.js'
import {
  chooseAcrossWalls,
  choosePanelOption,
  choosePanelProduct,
  choosePanelProducts,
  choosePanelSize,
  choosePanelSizes,
  typeAvailabilityAcrossWalls,
  typeAvailabilityMany,
} from './panelOptions.js'
import { clonePlan } from '../floorplan/geometry.js'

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
const RIGHT = 1
const FRONT = 2
const LEFT = 3
const slider = { type: 'slider', transom: false }
const casement = { type: 'casement', transom: false }
const door = { type: 'door', transom: false }
const wallOf = (plan, i) => computeLayout(plan, S).walls.find((w) => w.index === i)
const products = (wall, ks, option) => ({ wall, kind: 'products', edits: ks.map((k) => ({ k, option })) })
const options = (wall, ks, option) => ({ wall, kind: 'options', edits: ks.map((k) => ({ k, option })) })
const sizes = (wall, ks, patch) => ({ wall, kind: 'sizes', ks, patch })

describe('chooseAcrossWalls', () => {
  const base = room(216, 144, { panels: { [RIGHT]: 2, [FRONT]: 4, [LEFT]: 2 } })

  it('product on several walls: same plan as the per-wall edits one after the other; input not mutated', () => {
    const before = clonePlan(base)
    const r = chooseAcrossWalls(base, [products(RIGHT, [0], slider), products(FRONT, [0, 1], slider), products(LEFT, [1], slider)], S)
    expect(r.ok).toBe(true)
    let seq = choosePanelProduct(base, RIGHT, 0, slider, S).plan
    seq = choosePanelProducts(seq, FRONT, [0, 1].map((k) => ({ k, option: slider })), S).plan
    seq = choosePanelProduct(seq, LEFT, 1, slider, S).plan
    expect(r.plan).toEqual(seq)
    expect(r.notice).toBe(null)
    expect(r.plan.walls[RIGHT].windows).toEqual([slider])
    expect(r.plan.walls[FRONT].windows).toEqual([slider, slider])
    expect(r.plan.walls[LEFT].windows).toEqual([null, slider])
    // counts kept, widths locked by the product choice (choosePanelProduct's rule)
    for (const [i, n] of [[RIGHT, 2], [FRONT, 4], [LEFT, 2]]) expect(wallOf(r.plan, i).count).toBe(n)
    expect(wallOf(r.plan, RIGHT).panels[0].locked).toBe(true)
    expect(base).toEqual(before)
  })

  it('walls that are not edited stay identical', () => {
    const r = chooseAcrossWalls(base, [products(RIGHT, [1], slider), products(LEFT, [0], slider)], S)
    expect(r.ok).toBe(true)
    expect(r.plan.walls[0]).toEqual(base.walls[0])
    expect(r.plan.walls[FRONT]).toEqual(base.walls[FRONT])
    expect(wallOf(r.plan, FRONT)).toEqual(wallOf(base, FRONT))
  })

  it('all or nothing: one refusing wall refuses the whole change, names the wall, stores nothing', () => {
    const before = clonePlan(base)
    const r = chooseAcrossWalls(base, [products(RIGHT, [0], slider), products(FRONT, [1, 2], door), products(LEFT, [0], slider)], S)
    expect(r.ok).toBe(false)
    expect(r.wall).toBe(FRONT)
    expect(r.error).toMatch(/^Front wall: Panel 3: .*only one door/i)
    expect(r.plan).toBeUndefined()
    expect(base).toEqual(before)
  })

  it('a panel count change on any wall is refused (the single edit would move the Right wall 2 -> 4)', () => {
    const auto = room(216, 144)
    // on its own, one casement on an automatic wall changes the count (choosePanelOption's rule) ...
    const single = choosePanelOption(auto, RIGHT, 0, casement, S)
    expect(single.ok).toBe(true)
    expect(single.notice).toMatch(/from 2 to 4/)
    // ... a single step is exactly that per-wall function ...
    expect(chooseAcrossWalls(auto, [options(RIGHT, [0], casement)], S)).toEqual(single)
    // ... but across walls it would add panels that are not selected
    const r = chooseAcrossWalls(auto, [options(RIGHT, [0], casement), options(LEFT, [0], casement)], S)
    expect(r.ok).toBe(false)
    expect(r.wall).toBe(RIGHT)
    expect(r.error).toMatch(/^Right wall: .*panel count from 2 to 4/)
    expect(chooseAcrossWalls(auto, [products(RIGHT, [0], casement), products(LEFT, [0], casement)], S).ok).toBe(false)
  })

  it('nothing to change returns the same plan object', () => {
    const auto = room(216, 144)
    const fixed = { type: S.defaultPanelType, transom: false }
    const r = chooseAcrossWalls(auto, [options(RIGHT, [0, 1], fixed), options(FRONT, [0, 2], fixed)], S)
    expect(r.ok).toBe(true)
    expect(r.plan).toBe(auto)
    expect(chooseAcrossWalls(base, [sizes(RIGHT, [0, 1], { kneeTop: null }), sizes(LEFT, [0, 1], { width: null })], S).plan).toBe(base)
  })

  it('sizes on several walls: same plan as choosePanelSize(s) wall after wall', () => {
    const r = chooseAcrossWalls(base, [sizes(RIGHT, [0], { width: 66 }), sizes(FRONT, [0, 1], { width: 45 }), sizes(LEFT, [0, 1], { kneeTop: 30 })], S)
    expect(r.ok).toBe(true)
    let seq = choosePanelSize(base, RIGHT, 0, { width: 66 }, S).plan
    seq = choosePanelSizes(seq, FRONT, [0, 1], { width: 45 }, S).plan
    seq = choosePanelSizes(seq, LEFT, [0, 1], { kneeTop: 30 }, S).plan
    expect(r.plan).toEqual(seq)
    expect(wallOf(r.plan, RIGHT).panels[0].width).toBe(66)
    expect(wallOf(r.plan, FRONT).panels.map((p) => p.locked)).toEqual([true, true, false, false])
    expect(wallOf(r.plan, LEFT).panels.map((p) => p.kneeTop)).toEqual([30, 30])
  })

  it('sizes: a wall that would break refuses the whole change', () => {
    // Front run 200.472" after joints: three panels locked at 66" leave the fourth ~2.5" wide
    const r = chooseAcrossWalls(base, [sizes(RIGHT, [0], { width: 66 }), sizes(FRONT, [0, 1, 2], { width: 66 })], S)
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/^Front wall: Panel \d: /)
    expect(r.plan).toBeUndefined()
  })
})

describe('typeAvailabilityAcrossWalls', () => {
  it('one wall is exactly typeAvailabilityMany', () => {
    const auto = room(216, 144)
    expect(typeAvailabilityAcrossWalls(auto, [{ wall: FRONT, ks: [0, 1] }], S)).toEqual(typeAvailabilityMany(auto, FRONT, [0, 1], S))
  })
  it('several walls: slider fits everywhere; casement refused because it would change a count', () => {
    const a = typeAvailabilityAcrossWalls(room(216, 144), [{ wall: RIGHT, ks: [0] }, { wall: LEFT, ks: [0, 1] }], S)
    expect(a.slider.ok).toBe(true)
    expect(a.fixed.ok).toBe(true)
    expect(a.casement.ok).toBe(false)
    expect(a.casement.reason).toMatch(/^Right wall: .*panel count/)
  })
})
