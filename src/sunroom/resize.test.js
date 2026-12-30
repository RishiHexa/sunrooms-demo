/**
 * Drag handles of the wall elevation: what a drag turns into (per-panel size overrides) and that
 * it goes through the same validation as the typed fields.
 */
import { describe, expect, it } from 'vitest'
import { computeLayout } from './layout.js'
import { SPEC_4SEASON as S } from './spec4season.js'
import { alignTransoms, choosePanelOption, choosePanelSize, choosePanelSizeEdits, choosePanelSizes } from './panelOptions.js'
import { jointEdits, jointUnlockEdits, railEdits, railInLine, railPatch, railSnapTargets, SNAP_REACH, SNAP_REACH_MAX, snapReach, snapTo, stepFor } from './resize.js'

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
const wallOf = (lay, i) => lay.walls.find((w) => w.index === i)
const STEP = stepFor('in')
const FRONT = 2

describe('step / snap', () => {
  it('1/8" in inches, 1 mm in millimetres', () => {
    expect(STEP).toBe(0.125)
    expect(stepFor('mm')).toBeCloseTo(1 / 25.4, 12)
    expect(snapTo(36.07, STEP)).toBe(36.125)
    expect(snapTo(36.05, STEP)).toBe(36)
    expect(snapTo(36.07, stepFor('mm'))).toBeCloseTo(36.0630, 3) // 916 mm
  })
})

describe('moving the joint between two panels', () => {
  const plan = room(216, 144, { panels: { 2: 4 } })
  const lay = computeLayout(plan, S)
  const w = wallOf(lay, FRONT)

  it('changes the two panels by equal and opposite amounts and leaves the others alone', () => {
    const je = jointEdits(w, 1, 3, STEP)
    expect(je.ok).toBe(true)
    const res = choosePanelSizeEdits(plan, FRONT, je.edits, S)
    expect(res.ok).toBe(true)
    const after = wallOf(computeLayout(res.plan, S), FRONT)
    const widths = (x) => x.panels.map((p) => p.width)
    const before = widths(w)
    const now = widths(after)
    expect(now[1]).toBeCloseTo(snapTo(before[1] + 3, STEP), 9)
    expect(now[1] + now[2]).toBeCloseTo(before[1] + before[2], 9)
    expect(now[0]).toBeCloseTo(before[0], 9)
    expect(now[3]).toBeCloseTo(before[3], 9)
    // the joint itself followed the drag (snapped)
    expect(after.panels[1].s1).toBeCloseTo(w.panels[1].s1 + (now[1] - before[1]), 9)
    expect(after.panels.map((p) => p.locked)).toEqual([false, true, true, false])
    expect(computeLayout(res.plan, S).errors).toEqual([])
  })

  it('a drag that snaps back to the current widths stores nothing (a click never locks a panel)', () => {
    const onGrid = { panels: [{ width: 36, door: false }, { width: 40, door: false }] }
    expect(jointEdits(onGrid, 0, 0.01, STEP)).toEqual({ ok: true, edits: [] })
    expect(choosePanelSizeEdits(plan, FRONT, [], S)).toEqual({ ok: true, plan })
  })

  it('next to a door only the other panel changes; the door keeps its supplier width', () => {
    const p = room(216, 144, { panels: { 2: 4 }, windows: { 2: [{ type: 'door' }, null, null, null] } })
    const lw = wallOf(computeLayout(p, S), FRONT)
    const je = jointEdits(lw, 0, 4, STEP)
    expect(je.edits.map((e) => e.k)).toEqual([1])
    expect(je.edits[0].patch.width).toBeCloseTo(snapTo(lw.panels[1].width - 4, STEP), 9)
    const res = choosePanelSizeEdits(p, FRONT, je.edits, S)
    expect(res.ok).toBe(true)
    const after = wallOf(computeLayout(res.plan, S), FRONT)
    expect(after.panels[0].width).toBeCloseTo(S.doorWidth, 9)
    expect(after.panels[1].width).toBeCloseTo(snapTo(lw.panels[1].width - 4, STEP), 9)
    expect(after.panels[1].locked).toBe(true)
    expect(after.panels[2].locked).toBe(false) // the rest share what is left
  })

  it('two doors side by side: nothing to drag', () => {
    const je = jointEdits({ panels: [{ door: true, width: 36 }, { door: true, width: 36 }] }, 0, 5, STEP)
    expect(je.ok).toBe(false)
    expect(jointEdits(w, 3, 5, STEP).ok).toBe(false) // no panel after the last one
  })

  it('is refused, and nothing stored, when a panel would end up outside its size limits', () => {
    const je = jointEdits(w, 1, w.panels[1].width - 1, STEP) // panel 2 down to ~1"
    const res = choosePanelSizeEdits(plan, FRONT, je.edits, S)
    expect(res.ok).toBe(false)
    expect(res.error).toBeTruthy()
    const je2 = jointEdits(w, 1, 500, STEP)
    expect(choosePanelSizeEdits(plan, FRONT, je2.edits, S).ok).toBe(false)
  })

  it('double-click unlocks both locked neighbours', () => {
    const je = jointEdits(w, 1, 3, STEP)
    const locked = choosePanelSizeEdits(plan, FRONT, je.edits, S).plan
    const lw = wallOf(computeLayout(locked, S), FRONT)
    const un = jointUnlockEdits(lw, 1)
    expect(un.map((e) => e.k)).toEqual([1, 2])
    const res = choosePanelSizeEdits(locked, FRONT, un, S)
    expect(res.ok).toBe(true)
    expect(res.plan.walls[FRONT].sizes).toBeNull()
    expect(wallOf(computeLayout(res.plan, S), FRONT).panels.map((p) => p.width)).toEqual(w.panels.map((p) => p.width))
  })
})

describe('moving a rail', () => {
  const plan = room(216, 144, { panels: { 2: 4 }, windows: { 2: [{ type: 'fixed', transom: true }, { type: 'fixed', transom: true }, { type: 'fixed' }, { type: 'fixed' }] } })
  const lay = computeLayout(plan, S)
  const p0 = wallOf(lay, FRONT).panels[0]

  it('knee: up = taller; transom: up = less clearance below the top', () => {
    expect(railPatch('knee', p0.kneeTop, 2, STEP, S)).toEqual({ kneeTop: p0.kneeTop + 2 })
    expect(railPatch('transom', p0.transomClear, 2, STEP, S)).toEqual({ transomClear: p0.transomClear - 2 })
    expect(railPatch('knee', p0.kneeTop, -2, STEP, S)).toEqual({ kneeTop: p0.kneeTop - 2 })
  })

  it('snaps to the step, and a tiny drag changes nothing', () => {
    expect(railPatch('knee', 20, 1.06, STEP, S)).toEqual({ kneeTop: 21 })
    expect(railPatch('knee', 20, 0.04, STEP, S)).toBeNull()
  })

  it('dragging back to the supplier standard clears the override instead of storing it', () => {
    const std = S.kneeRailTopAbovePanelBottom
    expect(railPatch('knee', std + 3, -3, STEP, S)).toEqual({ kneeTop: null })
    expect(railPatch('transom', S.transomClearFin - 3, -3, STEP, S)).toEqual({ transomClear: null })
  })

  it('moves the drawn rail and is flagged non-standard; several selected panels get the same value', () => {
    const patch = railPatch('knee', p0.kneeTop, 4, STEP, S)
    const res = choosePanelSizes(plan, FRONT, [0, 1], patch, S)
    expect(res.ok).toBe(true)
    const lay2 = computeLayout(res.plan, S)
    const w2 = wallOf(lay2, FRONT)
    const kneeBody = (p) => p.rails.find((r) => r.name === 'knee').bodyTop
    expect(kneeBody(w2.panels[0])).toBeCloseTo(kneeBody(wallOf(lay, FRONT).panels[0]) + 4, 9)
    expect(kneeBody(w2.panels[1])).toBeCloseTo(kneeBody(w2.panels[0]), 9)
    expect(w2.panels[2].rails.find((r) => r.name === 'knee').custom).toBe(false)
    expect(w2.panels[0].rails.find((r) => r.name === 'knee').custom).toBe(true)
  })

  it('is refused when the rail would no longer fit', () => {
    const res = choosePanelSize(plan, FRONT, 0, railPatch('knee', p0.kneeTop, 500, STEP, S), S)
    expect(res.ok).toBe(false)
    expect(choosePanelSize(plan, FRONT, 0, { kneeTop: 0 }, S).ok).toBe(false)
  })
})

describe('transom alignment and rail snapping on a raked wall', () => {
  const raked = (windows) => room(216, 144, { panels: { 1: 2 }, windows: { 1: windows } })
  const SIDE = 1
  const bodyTops = (plan) => wallOf(computeLayout(plan, S), SIDE).panels.map((p) => p.rails.find((r) => r.name === 'transom')?.bodyTop)

  it('without alignment the standard transoms sit at different heights (the reported problem)', () => {
    const plan = raked([{ type: 'fixed', transom: true }, { type: 'fixed', transom: true }])
    const [a, b] = bodyTops(plan)
    expect(Math.abs(a - b)).toBeGreaterThan(0.01)
  })

  it('aligns the new transoms to one height, leaves the lowest at the supplier clearance, and is deterministic', () => {
    const plan = raked([{ type: 'fixed', transom: true }, { type: 'fixed', transom: true }])
    const r1 = alignTransoms(plan, SIDE, [0, 1], S)
    const r2 = alignTransoms(plan, SIDE, [0, 1], S)
    expect(r1.skipped).toBe(null)
    expect(r1.plan).toEqual(r2.plan)
    const [a, b] = bodyTops(r1.plan)
    expect(a).toBeCloseTo(b, 9)
    const clears = wallOf(computeLayout(r1.plan, S), SIDE).panels.map((p) => p.transomClear)
    expect(Math.min(...clears)).toBeCloseTo(S.transomClearFin, 9)
  })

  it('never moves a transom that is already stored: new ones line up to it', () => {
    const plan = raked([{ type: 'fixed', transom: true }, { type: 'fixed', transom: true }])
    const [a0, b0] = bodyTops(plan)
    const r = alignTransoms(plan, SIDE, [1], S) // only panel 2 is "new"
    const [a, b] = bodyTops(r.plan)
    expect(a).toBeCloseTo(a0, 9)
    expect(b).toBeCloseTo(a0, 9)
    expect(b0).not.toBeCloseTo(a0, 3)
  })

  it('stores nothing on a flat wall (already aligned) and returns the same plan object', () => {
    const plan = room(216, 144, { panels: { 2: 2 }, windows: { 2: [{ type: 'fixed', transom: true }, { type: 'fixed', transom: true }] } })
    expect(alignTransoms(plan, FRONT, [0, 1], S).plan).toBe(plan)
  })

  it('split + align: a 2V panel next to a 3V panel gets its transom at the neighbour\'s height', () => {
    const plan = raked([{ type: 'fixed', transom: true }, { type: 'fixed', transom: false }])
    const split = choosePanelOption(plan, SIDE, 1, { type: 'fixed', transom: true }, S)
    expect(split.ok).toBe(true)
    const r = alignTransoms(split.plan, SIDE, [1], S)
    const [a, b] = bodyTops(r.plan)
    expect(b).toBeCloseTo(a, 9)
  })

  it('rail drag snaps to the same rail of another panel within reach, otherwise to the grid', () => {
    const { plan } = alignTransoms(raked([{ type: 'fixed', transom: true }, { type: 'fixed', transom: true }]), SIDE, [0, 1], S)
    const w = wallOf(computeLayout(plan, S), SIDE)
    const snaps = railSnapTargets(w, 1, 'transom', S)
    expect(snaps).toHaveLength(1)
    // other panel's rail expressed as panel 2's own clearance == panel 2's current clearance (aligned)
    expect(snaps[0]).toBeCloseTo(w.panels[1].transomClear, 9)
    const start = w.panels[1].transomClear
    const near = railPatch('transom', start, SNAP_REACH - 0.01, STEP, S, snaps) // the target is at start
    expect(near).toBe(null) // snapped back onto the aligned height = unchanged
    const far = railPatch('transom', start, 2, STEP, S, snaps)
    expect(far.transomClear).toBeCloseTo(snapTo(start - 2, STEP), 9)
    expect(railPatch('transom', start, 0.3, STEP, S, [])).not.toBe(null) // Alt / no targets: free grid
  })

  it('the reach follows the size on screen, between its two limits', () => {
    expect(snapReach(0.5)).toBe(SNAP_REACH)
    expect(snapReach(-2.5)).toBe(2.5)
    expect(snapReach(50)).toBe(SNAP_REACH_MAX)
    expect(snapReach(undefined)).toBe(SNAP_REACH)
  })

  it('moving a joint, typing a width or unlocking keeps every transom at its height', () => {
    const windows = [{ type: 'fixed', transom: true }, { type: 'fixed', transom: true }]
    const flipped = { ...raked(windows) }
    for (const side of [1, 3]) { // rising to one side and to the other
      const plan = side === 1 ? alignTransoms(raked(windows), 1, [0, 1], S).plan : alignTransoms({ ...flipped, walls: room(216, 144, { panels: { 3: 2 }, windows: { 3: windows } }).walls }, 3, [0, 1], S).plan
      const at = (p) => wallOf(computeLayout(p, S), side)
      const tops = (p) => at(p).panels.map((x) => x.rails.find((q) => q.name === 'transom').bodyTop)
      const [a, b] = tops(plan)
      expect(a).toBeCloseTo(b, 9)
      for (const d of [-4, -1, 2, 4]) {
        const je = jointEdits(at(plan), 0, d, STEP)
        const res = choosePanelSizeEdits(plan, side, je.edits, S)
        expect(res.ok).toBe(true)
        expect(at(res.plan).panels[0].width).not.toBeCloseTo(at(plan).panels[0].width, 3)
        for (const x of tops(res.plan)) expect(x).toBeCloseTo(a, 9)
        expect(railInLine(at(res.plan), 0, 'transom')).toEqual([2])
        const back = choosePanelSizeEdits(res.plan, side, jointUnlockEdits(at(res.plan), 0), S)
        for (const x of tops(back.plan)) expect(x).toBeCloseTo(a, 9)
      }
    }
  })

  it('a clearance set together with the width wins; a level top stores no clearance', () => {
    const plan = raked([{ type: 'fixed', transom: true }, { type: 'fixed', transom: true }])
    const r = choosePanelSizeEdits(plan, SIDE, [{ k: 1, patch: { width: 66, transomClear: 15 } }], S)
    expect(wallOf(computeLayout(r.plan, S), SIDE).panels[1].transomClear).toBe(15)
    const flat = room(216, 144, { panels: { 2: 3 }, windows: { 2: [{ type: 'fixed', transom: true }, { type: 'fixed', transom: true }] } })
    const f = choosePanelSize(flat, FRONT, 0, { width: 60 }, S)
    expect(f.plan.walls[FRONT].sizes).toEqual([{ width: 60, kneeTop: null, transomClear: null }])
  })

  it('knee snap target is the other panel\'s knee height above the panel bottom', () => {
    const plan = raked([{ type: 'fixed', transom: false }, { type: 'fixed', transom: false }])
    const w = wallOf(computeLayout(plan, S), SIDE)
    expect(railSnapTargets(w, 0, 'knee', S)[0]).toBeCloseTo(w.panels[1].kneeTop, 9)
  })

  it('dragging an aligned transom with several panels selected keeps them aligned on the raked wall', () => {
    const { plan } = alignTransoms(raked([{ type: 'fixed', transom: true }, { type: 'fixed', transom: true }]), SIDE, [0, 1], S)
    const w = wallOf(computeLayout(plan, S), SIDE)
    const edits = railEdits(w, [0, 1], 0, 'transom', w.panels[0].transomClear, 3, STEP, S)
    const res = choosePanelSizeEdits(plan, SIDE, edits, S)
    expect(res.ok).toBe(true)
    const [a, b] = bodyTops(res.plan)
    expect(a).toBeCloseTo(b, 9)
    expect(a).toBeCloseTo(bodyTops(plan)[0] + 3, 9)
  })
})
