/**
 * Edits of several panels at once (elevation multi-selection). They must be exactly the single-panel
 * edits applied one after the other (choosePanelOption / choosePanelSize), all or nothing, and a
 * multi-panel option change must not change the panel count (that would add or remove panels
 * that were not selected).
 * Room 216" x 144": front wall auto = 3 panels × 67.324"; one casement moves it to 6 (24"–36").
 */
import { describe, expect, it } from 'vitest'
import { computeLayout } from './layout.js'
import { SPEC_4SEASON as S } from './spec4season.js'
import { choosePanelOption, choosePanelOptions, choosePanelSize, choosePanelSizes, typeAvailability, typeAvailabilityMany } from './panelOptions.js'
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
const FRONT = 2
const wallOf = (plan, i) => computeLayout(plan, S).walls.find((w) => w.index === i)
const slider = { type: 'slider', transom: false }

describe('choosePanelOptions', () => {
  it('one panel is exactly choosePanelOption (count change + notice included)', () => {
    const base = room(216, 144)
    const casement = { type: 'casement', transom: false }
    expect(choosePanelOptions(base, FRONT, [{ k: 0, option: casement }], S)).toEqual(choosePanelOption(base, FRONT, 0, casement, S))
    expect(choosePanelOptions(base, FRONT, [{ k: 0, option: casement }], S).notice).toMatch(/from 3 to 6/)
  })

  it('several panels: same plan as the single edits one after the other; other panels and walls untouched', () => {
    const base = room(216, 144, { panels: { [FRONT]: 4 } })
    const before = clonePlan(base)
    const r = choosePanelOptions(base, FRONT, [0, 1, 3].map((k) => ({ k, option: slider })), S)
    expect(r.ok).toBe(true)
    let seq = base
    for (const k of [0, 1, 3]) seq = choosePanelOption(seq, FRONT, k, slider, S).plan
    expect(r.plan).toEqual(seq)
    expect(r.plan.walls[FRONT].windows).toEqual([slider, slider, null, slider])
    expect(r.plan.walls[FRONT].panels).toBe(4)
    for (const i of [0, 1, 3]) expect(r.plan.walls[i]).toEqual(base.walls[i])
    expect(base).toEqual(before) // input not mutated
  })

  it('panels that already have the option are skipped; nothing to change returns the same plan', () => {
    const base = room(216, 144, { panels: { [FRONT]: 4 }, windows: { [FRONT]: [slider] } })
    const r = choosePanelOptions(base, FRONT, [0, 2].map((k) => ({ k, option: slider })), S)
    expect(r.plan.walls[FRONT].windows).toEqual([slider, null, slider])
    // default type on an automatic wall: nothing stored, the count stays automatic
    const auto = room(216, 144)
    const same = choosePanelOptions(auto, FRONT, [0, 1].map((k) => ({ k, option: { type: S.defaultPanelType, transom: false } })), S)
    expect(same.ok).toBe(true)
    expect(same.plan).toBe(auto)
  })

  it('all or nothing: one refused panel refuses the change and names the panel', () => {
    const base = room(216, 144, { panels: { [FRONT]: 4 } })
    const r = choosePanelOptions(base, FRONT, [1, 2].map((k) => ({ k, option: { type: 'door', transom: false } })), S)
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/^Panel 3: .*only one door/i)
    expect(r.plan).toBeUndefined()
  })

  it('a panel count change is refused for several panels (the single edit would move 3 -> 6)', () => {
    const base = room(216, 144)
    const r = choosePanelOptions(base, FRONT, [0, 1, 2].map((k) => ({ k, option: { type: 'casement', transom: false } })), S)
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/panel count from 3 to 6/)
    // with the count set first, the same change is stored and keeps that count
    const six = room(216, 144, { panels: { [FRONT]: 6 } })
    const ok = choosePanelOptions(six, FRONT, [0, 1, 2].map((k) => ({ k, option: { type: 'casement', transom: false } })), S)
    expect(ok.ok).toBe(true)
    expect(ok.plan.walls[FRONT].panels).toBe(6)
    expect(wallOf(ok.plan, FRONT).error).toBe(null)
  })

  it('house wall is refused', () => {
    expect(choosePanelOptions(room(216, 144), 0, [0, 1].map((k) => ({ k, option: slider })), S).ok).toBe(false)
  })
})

describe('typeAvailabilityMany', () => {
  it('one panel is exactly typeAvailability', () => {
    const base = room(216, 144)
    expect(typeAvailabilityMany(base, FRONT, [1], S)).toEqual(typeAvailability(base, FRONT, 1, S))
  })
  it('several panels: door refused (one per wall), casement refused when it would change the count', () => {
    const a = typeAvailabilityMany(room(216, 144), FRONT, [0, 1], S)
    expect(a.slider.ok).toBe(true)
    expect(a.door.ok).toBe(false)
    expect(a.casement.ok).toBe(false)
    expect(a.casement.reason).toMatch(/panel count/)
  })
})

describe('choosePanelSizes', () => {
  const base = room(216, 144, { panels: { [FRONT]: 4 } })
  it('one panel is exactly choosePanelSize', () => {
    expect(choosePanelSizes(base, FRONT, [2], { kneeTop: 30 }, S)).toEqual(choosePanelSize(base, FRONT, 2, { kneeTop: 30 }, S))
  })
  it('several panels get the same override; the others keep the supplier value', () => {
    const r = choosePanelSizes(base, FRONT, [0, 2], { kneeTop: 30 }, S)
    expect(r.ok).toBe(true)
    const w = wallOf(r.plan, FRONT)
    expect(w.panels.map((p) => p.kneeTop)).toEqual([30, S.kneeRailTopAbovePanelBottom, 30, S.kneeRailTopAbovePanelBottom])
  })
  it('reset / unlock skips panels with nothing stored, and returns the same plan when nothing changes', () => {
    expect(choosePanelSizes(base, FRONT, [0, 1], { kneeTop: null }, S).plan).toBe(base)
    const one = choosePanelSizes(base, FRONT, [1], { kneeTop: 30 }, S).plan
    const r = choosePanelSizes(one, FRONT, [0, 1, 2], { kneeTop: null }, S)
    expect(r.plan.walls[FRONT].sizes).toBe(null)
  })
  it('all or nothing: a step that breaks the wall refuses the whole change', () => {
    // run 204.972" - 3 joints = 200.472": three panels locked at 66" leave the fourth ~2.5" wide
    const r = choosePanelSizes(base, FRONT, [0, 1, 2], { width: 66 }, S)
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/^Panel \d: /)
    expect(r.plan).toBeUndefined()
  })
})
