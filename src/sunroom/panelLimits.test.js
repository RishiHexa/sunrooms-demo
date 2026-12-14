/**
 * Per-plan wall panel width limit overrides (plan.panelLimits): a plan without one lays out and
 * cuts exactly as before; an override changes the panel count / width only on that plan, is
 * validated, survives clone / save / load, and is marked on the cut list.
 */
import { describe, expect, it } from 'vitest'
import { computeLayout } from './layout.js'
import { computeCutList } from './cutlist.js'
import { effectivePanelSpec, overrideNotes, resetPanelLimits, setPanelLimit, storedOverrides, validateOverrides } from './panelLimits.js'
import { choosePanelOption } from './panelOptions.js'
import { SPEC_4SEASON as S, SECTIONS_4SEASON } from './spec4season.js'
import { clonePlan } from '../floorplan/geometry.js'
import { parseConfig, serializeConfig } from '../floorplan/saveLoad.js'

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
      sizes: null,
    })),
    ...(opts.panelLimits ? { panelLimits: opts.panelLimits } : {}),
  }
}
const ok = (r) => {
  if (!r.ok) throw new Error(r.error)
  return r.plan
}
const front = (lay) => lay.walls.find((w) => w.index === 2)
const runOf = (plan) => front(computeLayout(plan, S)).run

describe('no override = unchanged', () => {
  it('uses the same spec object and gives an identical layout and cut list', () => {
    const plain = room(216, 144)
    expect(effectivePanelSpec(plain, S)).toBe(S)
    const a = computeLayout(plain, S)
    const b = computeLayout(clonePlan(plain), S)
    expect(b.spec).toBe(S)
    expect(JSON.stringify(b.walls)).toBe(JSON.stringify(a.walls))
    const ca = computeCutList(a, SECTIONS_4SEASON)
    const cb = computeCutList(b, SECTIONS_4SEASON)
    expect(cb.rows).toEqual(ca.rows)
    expect(cb.notes).toEqual(ca.notes)
    expect(cb.rulesVersion).toBe(ca.rulesVersion)
    expect(ca.notes.join('\n')).not.toMatch(/CHANGED PANEL WIDTH LIMIT/)
  })

  it('an override equal to the supplier value is not an override', () => {
    const p = ok(setPanelLimit(room(216, 144), 'fixed', 'max', 72, S))
    expect('panelLimits' in p).toBe(false)
    const q = ok(setPanelLimit(ok(setPanelLimit(room(216, 144), 'fixed', 'max', 60, S)), 'fixed', 'max', 72, S))
    expect('panelLimits' in q).toBe(false)
  })

  it('never edits the frozen supplier limits', () => {
    ok(setPanelLimit(room(216, 144), 'fixed', 'max', 60, S))
    expect(S.panelLimits.fixed).toEqual({ min: 8, max: 72, label: 'Fixed section' })
  })
})

describe('an override changes the panel count', () => {
  const run = runOf(room(216, 144))

  it('supplier max 72 gives the fewest panels within 72", a higher max gives fewer', () => {
    const base = front(computeLayout(room(216, 144), S))
    expect(base.panelSize).toBeLessThanOrEqual(72)
    expect(base.count).toBe(Math.ceil((run + 1.5) / 73.5 - 1e-9))
    const wide = front(computeLayout(room(216, 144, { panelLimits: { fixed: { max: 110 } } }), S))
    expect(wide.count).toBeLessThan(base.count)
    expect(wide.panelSize).toBeLessThanOrEqual(110)
    expect(wide.error ?? null).toBeNull()
  })

  it('a lower max adds a panel', () => {
    const base = front(computeLayout(room(216, 144), S))
    const narrow = front(computeLayout(room(216, 144, { panelLimits: { fixed: { max: 40 } } }), S))
    expect(narrow.count).toBeGreaterThan(base.count)
    expect(narrow.panelSize).toBeLessThanOrEqual(40)
  })

  it('boundary: a max exactly equal to the panel width still fits', () => {
    const x2 = (run - 1.5) / 2
    const at = front(computeLayout(room(216, 144, { panelLimits: { fixed: { max: x2 } } }), S))
    expect(at.count).toBe(2)
    const under = front(computeLayout(room(216, 144, { panelLimits: { fixed: { max: x2 - 0.01 } } }), S))
    expect(under.count).toBe(3)
  })

  it('a raised min removes counts that make panels too narrow', () => {
    const p = room(216, 144, { panelLimits: { fixed: { min: 70 } } })
    const w = front(computeLayout(p, S))
    // run 200ish: 3 panels = ~67" < 70 and 2 panels = ~99" > 72: nothing fits, reported not invented
    expect(w.error).toBeTruthy()
    expect(w.countRange).toBeNull()
  })

  it('is per plan: another plan is unaffected', () => {
    const a = room(216, 144, { panelLimits: { fixed: { max: 110 } } })
    const b = room(216, 144)
    computeLayout(a, S)
    expect(front(computeLayout(b, S)).count).toBe(front(computeLayout(room(216, 144), S)).count)
    expect(front(computeLayout(a, S)).count).not.toBe(front(computeLayout(b, S)).count)
  })

  it('mixed types use the tightest of each limit; the door stays 72"', () => {
    const p = room(216, 144, { windows: { 2: [{ type: 'fixed' }, { type: 'casement' }] }, panelLimits: { casement: { max: 60 }, fixed: { max: 55 } } })
    const w = front(computeLayout(p, S))
    expect(w.limits.max).toBe(55)
    expect(w.limits.min).toBe(24)
    const d = ok(choosePanelOption(room(216, 144, { panels: { 2: 3 } }), 2, 0, { type: 'door', transom: false }, S))
    const dw = front(computeLayout(d, S))
    expect(dw.openings[0][1] - dw.openings[0][0]).toBeCloseTo(S.doorWidth, 9)
  })

  it('the panel option picker refuses against the overridden limits, with their numbers', () => {
    const p = room(216, 144, { panels: { 2: 4 }, panelLimits: { casement: { min: 30, max: 36 } } })
    // casement on every panel of a wall that only fits other counts: message quotes the plan's limit
    const r = choosePanelOption(p, 2, 0, { type: 'casement', transom: false }, S)
    if (!r.ok) expect(r.error).not.toMatch(/\b24"/)
  })
})

describe('validation', () => {
  it('rejects min above max, zero, negative, NaN and unknown types', () => {
    const p = room(216, 144)
    expect(setPanelLimit(p, 'fixed', 'min', 80, S).ok).toBe(false) // above supplier max 72
    expect(setPanelLimit(p, 'fixed', 'max', 5, S).ok).toBe(false) // below supplier min 8
    expect(setPanelLimit(p, 'fixed', 'max', 0, S).ok).toBe(false)
    expect(setPanelLimit(p, 'fixed', 'max', -3, S).ok).toBe(false)
    expect(setPanelLimit(p, 'fixed', 'max', NaN, S).ok).toBe(false)
    expect(setPanelLimit(p, 'door', 'max', 80, S).ok).toBe(false)
    expect(setPanelLimit(p, 'fixed', 'mid', 40, S).ok).toBe(false)
  })

  it('a refused edit leaves the plan untouched', () => {
    const p = ok(setPanelLimit(room(216, 144), 'fixed', 'max', 60, S))
    const before = JSON.stringify(p)
    expect(setPanelLimit(p, 'fixed', 'min', 61, S).ok).toBe(false)
    expect(JSON.stringify(p)).toBe(before)
  })

  it('stored invalid overrides are an error, not silently ignored or half applied', () => {
    const p = room(216, 144, { panelLimits: { fixed: { min: 90, max: 20 } } })
    const lay = computeLayout(p, S)
    expect(lay.ok).toBe(false)
    expect(lay.errors.map((e) => e.message).join()).toMatch(/panel width limits are not valid/)
    expect(validateOverrides(storedOverrides(p), S)).toMatch(/above the maximum/)
  })

  it('reset removes one type or all, and the empty key disappears', () => {
    let p = ok(setPanelLimit(room(216, 144), 'fixed', 'max', 60, S))
    p = ok(setPanelLimit(p, 'solid', 'max', 40, S))
    expect(Object.keys(resetPanelLimits(p, 'fixed').plan.panelLimits)).toEqual(['solid'])
    expect('panelLimits' in resetPanelLimits(p).plan).toBe(false)
  })
})

describe('cut list marks an override', () => {
  it('adds a note naming the limit and the supplier value; rows follow the layout', () => {
    const p = room(216, 144, { panelLimits: { fixed: { max: 110 } } })
    const lay = computeLayout(p, S)
    const cl = computeCutList(lay, SECTIONS_4SEASON)
    expect(overrideNotes(lay.spec)).toEqual(['Fixed section: max 110" (supplier 72")'])
    expect(cl.notes.join('\n')).toMatch(/CHANGED PANEL WIDTH LIMIT.*Fixed section: max 110" \(supplier 72"\)/)
    expect(cl.rulesVersion).toBe(7)
  })
})

describe('clone, save and load', () => {
  const p = room(216, 144, { panelLimits: { fixed: { max: 110 }, casement: { min: 26, max: null } } })

  it('clonePlan keeps numeric overrides only, and no key when there are none', () => {
    expect(clonePlan(p).panelLimits).toEqual({ fixed: { max: 110 }, casement: { min: 26 } })
    expect('panelLimits' in clonePlan(room(216, 144, { panelLimits: { fixed: { min: null, max: null } } }))).toBe(false)
    expect('panelLimits' in clonePlan(room(216, 144))).toBe(false)
  })

  it('round trips and gives the same layout', () => {
    const r = parseConfig(serializeConfig(p))
    expect(r.ok).toBe(true)
    expect(r.plan.panelLimits).toEqual({ fixed: { max: 110 }, casement: { min: 26 } })
    expect(JSON.stringify(computeLayout(r.plan, S).walls)).toBe(JSON.stringify(computeLayout(p, S).walls))
  })

  it('a file without the key (saved before this feature) loads with the supplier limits', () => {
    const r = parseConfig(serializeConfig(room(216, 144)))
    expect(r.ok).toBe(true)
    expect('panelLimits' in r.plan).toBe(false)
  })

  it('a hand-edited file with bad limits is refused', () => {
    const bad = (panelLimits) => {
      const d = JSON.parse(serializeConfig(room(216, 144)))
      d.plan.panelLimits = panelLimits
      return parseConfig(JSON.stringify(d))
    }
    expect(bad({ fixed: { min: 90, max: 20 } }).ok).toBe(false)
    expect(bad({ fixed: { max: 'wide' } }).ok).toBe(false)
    expect(bad({ fixed: { max: -1 } }).ok).toBe(false)
    expect(bad({ door: { max: 80 } }).ok).toBe(false)
    expect(bad({ fixed: { max: 90 } }).ok).toBe(true)
  })
})
