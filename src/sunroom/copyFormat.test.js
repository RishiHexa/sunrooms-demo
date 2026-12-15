/**
 * Copy formatting: the copied payload (a whole panel: option + stored size overrides + width),
 * which panels it can be pasted onto, and that a paste is exactly choosePanelOption then
 * choosePanelSize, all or nothing.
 * Room 216" x 144" (house = back wall 0): Right (1) 2 × 67.743", Front (2) 3 × 67.324",
 * Left (3) 2 × 67.743", all fixed and unlocked by default (automatic counts).
 */
import { describe, expect, it } from 'vitest'
import { computeLayout, panelOption } from './layout.js'
import { SPEC_4SEASON as S } from './spec4season.js'
import { choosePanelOption, choosePanelProduct, choosePanelSize } from './panelOptions.js'
import { makeSelection } from './drill.js'
import { copySourceOf, pasteFormat, pasteTargets } from './copyFormat.js'
import { createDefaultPlan } from '../floorplan/defaults.js'
import { setPanelCount } from '../floorplan/geometry.js'
import { useFloorPlan } from '../floorplan/useFloorPlan.js'
import { useCopyFormat } from './useCopyFormat.js'

const RIGHT = 1
const FRONT = 2
const LEFT = 3

function room() {
  const p = createDefaultPlan()
  p.vertices = [{ x: 0, y: 0 }, { x: 216, y: 0 }, { x: 216, y: 144 }, { x: 0, y: 144 }]
  return p
}
const ok = (r) => {
  if (!r.ok) throw new Error(r.error)
  return r.plan
}
/** Manual type choices (the elevation's path: choosePanelProduct locks the width). */
function withTypes(p, picks) {
  let cur = p
  for (const [i, k, type, transom = false] of picks) cur = ok(choosePanelProduct(cur, i, k, { type, transom }, S))
  return cur
}
const L = (p) => computeLayout(p, S)
const W = (p, i) => L(p).walls.find((w) => w.index === i)
const src = (p, sel) => copySourceOf(sel, p, L(p), S)
const targets = (p, s) => pasteTargets(p, L(p), s, S)
const key = (t) => `${t.wall}:${t.panel}`
/** The paste done by hand: choosePanelOption (if the option differs) then choosePanelSize (if a size differs beyond 1e-9"). */
function byHand(p, i, k, s) {
  let cur = p
  let notice = null
  const o = panelOption(p.walls[i], k, S)
  if (o.type !== s.option.type || o.transom !== s.option.transom) {
    const r = choosePanelOption(cur, i, k, s.option, S)
    if (!r.ok) return r
    cur = r.plan
    notice = r.notice
  }
  const st = cur.walls[i].sizes?.[k] ?? {}
  if (Object.entries(s.sizes).some(([f, v]) => (v == null ? st[f] != null : st[f] == null || Math.abs(st[f] - v) >= 1e-9))) {
    const r = choosePanelSize(cur, i, k, s.sizes, S)
    if (!r.ok) return r
    cur = r.plan
  }
  return { ok: true, plan: cur, notice }
}

describe('copySourceOf: a selection copies its whole panel', () => {
  const p = withTypes(room(), [[FRONT, 0, 'slider', true]]) // 3V slider, width locked at 67.324
  const x = p.walls[FRONT].sizes[0].width // stored lock
  const payload = { wall: FRONT, panel: 0, option: { type: 'slider', transom: true }, sizes: { width: x, kneeTop: null, transomClear: null }, door: false, width: x, widthLocked: true }

  it('one panel (panel level): option, stored sizes, stored width; role = its main cell', () => {
    const s = src(p, makeSelection(FRONT, [0]))
    expect(s).toMatchObject({ ...payload, role: 'main', typeLabel: 'Slider', widthNote: null })
    expect(s.label).toBe('Slider · transom · 67 5/16"')
    expect(s.width).toBe(p.walls[FRONT].sizes[0].width) // the stored value itself
  })
  it('any single cell of the panel copies the same panel (knee, main, transom)', () => {
    for (const role of ['knee', 'main', 'transom']) {
      expect(src(p, makeSelection(FRONT, [], [{ panel: 0, role }]))).toMatchObject({ ...payload, role })
    }
  })
  it('an unlocked panel copies the shared layout width (what "Lock at this width" stores)', () => {
    const s = src(p, makeSelection(FRONT, [1]))
    expect(s).toMatchObject({ option: { type: 'fixed', transom: false }, sizes: { width: W(p, FRONT).panelSize, kneeTop: null }, widthLocked: false })
    expect('transomClear' in s.sizes).toBe(false) // no transom: not part of the payload
  })
  it('stored knee / transom overrides are copied as stored', () => {
    const q = ok(choosePanelSize(p, FRONT, 0, { kneeTop: 20, transomClear: 12 }, S))
    const s = src(q, makeSelection(FRONT, [0]))
    expect(s.sizes).toEqual({ width: x, kneeTop: 20, transomClear: 12 })
    expect(s.label).toBe('Slider · transom · 67 5/16" · knee 20" · transom 12" below top')
  })
  it('several cells, several panels, a wall, nothing: not copyable', () => {
    expect(src(p, makeSelection(FRONT, [], [{ panel: 0, role: 'main' }, { panel: 1, role: 'main' }]))).toBe(null)
    expect(src(p, makeSelection(FRONT, [], [{ panel: 0, role: 'knee' }, { panel: 0, role: 'main' }]))).toBe(null)
    expect(src(p, makeSelection(FRONT, [0, 1]))).toBe(null)
    expect(src(p, makeSelection(FRONT))).toBe(null)
    expect(src(p, makeSelection(-1))).toBe(null)
  })
  it('a cell the panel does not have (stale) or a panel that does not exist: not copyable', () => {
    expect(src(p, makeSelection(FRONT, [], [{ panel: 0, role: 'door' }]))).toBe(null)
    expect(src(p, makeSelection(FRONT, [], [{ panel: 1, role: 'transom' }]))).toBe(null)
    expect(src(p, makeSelection(FRONT, [7]))).toBe(null)
  })
  it('house wall: not copyable', () => {
    expect(src(p, makeSelection(0, [0]))).toBe(null)
  })
  it('a multi-wall selection (non-empty others) is not copyable; empty others is', () => {
    const sel = makeSelection(FRONT, [0])
    expect(src(p, { ...sel, others: [{ wall: RIGHT, panels: [0], cells: [] }] })).toBe(null)
    expect(src(p, { ...sel, others: [] })).toMatchObject(payload)
  })
  it('a door copies no width (door width comes from the door product), no knee, no transom', () => {
    const d = ok(choosePanelSize(withTypes(room(), [[FRONT, 1, 'door']]), FRONT, 1, { width: 30, kneeTop: 20 }, S)) // unused leftovers
    const s = src(d, makeSelection(FRONT, [], [{ panel: 1, role: 'door' }]))
    expect(s).toMatchObject({ option: { type: 'door', transom: false }, sizes: {}, door: true, width: null, widthLocked: false, role: 'door' })
    expect(s.label).toBe('Door · door width fixed')
    expect(s.widthNote).toMatch(/door product/)
  })
  it('a solid panel copies its width but no knee height (it has no knee rail)', () => {
    const q = withTypes(room(), [[FRONT, 1, 'solid']])
    const s = src(q, makeSelection(FRONT, [1]))
    expect(s.sizes).toEqual({ width: q.walls[FRONT].sizes[1].width })
  })
})

describe('pasteTargets: every panel where the real paste works and changes something', () => {
  it('a normal room: same-type panels ARE targets (width / partitions differ)', () => {
    const p = withTypes(room(), [[FRONT, 0, 'fixed', true]]) // fixed + transom, locked
    const s = src(p, makeSelection(FRONT, [0]))
    const ts = targets(p, s)
    expect(ts.map(key).sort()).toEqual([`${FRONT}:1`, `${FRONT}:2`, `${LEFT}:0`, `${LEFT}:1`, `${RIGHT}:0`, `${RIGHT}:1`].sort())
    const f1 = ts.find((t) => key(t) === `${FRONT}:1`)
    expect(f1).toMatchObject({ role: 'main', count: 3 })
    expect(f1.changes).toEqual(['add transom', 'lock width at 67 5/16"'])
    expect(f1.title).toBe('Panel 2: add transom, lock width at 67 5/16"')
    const r0 = ts.find((t) => key(t) === `${RIGHT}:0`)
    expect(r0.changes).toEqual(['add transom', 'width 67 3/4" → 67 5/16"'])
  })
  it('identical panels are not targets', () => {
    // every front panel chosen as fixed: all locked at the same width, same option
    const p = withTypes(room(), [[FRONT, 0, 'fixed'], [FRONT, 1, 'fixed'], [FRONT, 2, 'fixed']])
    const s = src(p, makeSelection(FRONT, [1]))
    const ts = targets(p, s)
    expect(ts.some((t) => t.wall === FRONT)).toBe(false)
    expect(ts.map(key).sort()).toEqual([`${LEFT}:0`, `${LEFT}:1`, `${RIGHT}:0`, `${RIGHT}:1`].sort())
    expect(pasteFormat(p, { wall: FRONT, panel: 0 }, s, S)).toMatchObject({ ok: false, error: expect.stringMatching(/already has this formatting/) })
  })
  it('no house wall, never the source; nothing copied = no targets', () => {
    const p = withTypes(room(), [[FRONT, 0, 'slider']])
    const s = src(p, makeSelection(FRONT, [0]))
    const ts = targets(p, s)
    expect(ts.some((t) => t.wall === 0)).toBe(false)
    expect(ts.some((t) => t.wall === FRONT && t.panel === 0)).toBe(false)
    expect(targets(p, null)).toEqual([])
  })
  it('only panels where the paste succeeds: a second door on a wall is not offered', () => {
    const d = withTypes(room(), [[FRONT, 0, 'door']])
    const ts = targets(d, src(d, makeSelection(FRONT, [0])))
    expect(ts.some((t) => t.wall === FRONT)).toBe(false)
    expect(ts.map(key).sort()).toEqual([`${LEFT}:0`, `${LEFT}:1`, `${RIGHT}:0`, `${RIGHT}:1`].sort())
  })
  it('every offered target pastes, every other panel is refused', () => {
    const p = withTypes(room(), [[FRONT, 0, 'casement', true]])
    const s = src(p, makeSelection(FRONT, [0]))
    const offered = new Set(targets(p, s).map(key))
    for (const lw of L(p).walls) {
      if (!lw.panels.length) continue
      lw.panels.forEach((_, k) => expect(pasteFormat(p, { wall: lw.index, panel: k }, s, S).ok).toBe(offered.has(`${lw.index}:${k}`)))
    }
  })
})

describe('pasteFormat: choosePanelOption then choosePanelSize, all or nothing', () => {
  const p = withTypes(room(), [[FRONT, 0, 'slider', true], [LEFT, 0, 'fixed']])
  const s = src(p, makeSelection(FRONT, [0]))
  const ts = targets(p, s)
  it('equals choosePanelOption + choosePanelSize by hand for every target', () => {
    expect(ts.length).toBeGreaterThan(0)
    for (const t of ts) {
      const r = pasteFormat(p, t, s, S)
      const h = byHand(p, t.wall, t.panel, s)
      expect(r.ok).toBe(true)
      expect(r.plan).toEqual(h.plan)
      expect(r.notice).toBe(h.notice)
    }
  })
  it('the target gets the option and the copied width as a lock', () => {
    const r = pasteFormat(p, ts.find((t) => t.wall === RIGHT && t.panel === 1), s, S)
    expect(r.plan.walls[RIGHT].windows[1]).toEqual({ type: 'slider', transom: true })
    expect(r.plan.walls[RIGHT].sizes[1]).toEqual({ width: s.width, kneeTop: null, transomClear: null })
    expect(W(r.plan, RIGHT).panels[1].width).toBeCloseTo(s.width, 9)
  })
  it('does not mutate the input plan', () => {
    const before = JSON.stringify(p)
    for (const t of ts) pasteFormat(p, t, s, S)
    expect(JSON.stringify(p)).toBe(before)
  })
  it('null knee / transom overrides are copied as null (target back to the supplier value)', () => {
    const q = ok(choosePanelSize(withTypes(p, [[RIGHT, 0, 'slider', true]]), RIGHT, 0, { kneeTop: 20, transomClear: 12 }, S))
    expect(s.sizes.kneeTop).toBe(null)
    expect(s.sizes.transomClear).toBe(null)
    const r = pasteFormat(q, { wall: RIGHT, panel: 0 }, s, S)
    expect(r.ok).toBe(true)
    expect(r.plan.walls[RIGHT].sizes[0]).toEqual({ width: s.width, kneeTop: null, transomClear: null })
    expect(r.changes).toEqual(['width 67 3/4" → 67 5/16"', 'knee rail to standard height', 'transom to standard height'])
  })
  it('all or nothing: the option step works, the size step is refused -> nothing changes', () => {
    // source: fixed + transom locked at 30" on a 4-panel front; on the 2-panel right wall a 30"
    // panel leaves the other one over the fixed maximum
    let q = ok(setPanelCount(room(), FRONT, 4))
    q = ok(choosePanelOption(q, FRONT, 0, { type: 'fixed', transom: true }, S))
    q = ok(choosePanelSize(q, FRONT, 0, { width: 30 }, S))
    const s30 = src(q, makeSelection(FRONT, [0]))
    expect(s30.sizes).toEqual({ width: 30, kneeTop: null, transomClear: null })
    const step1 = choosePanelOption(q, RIGHT, 0, s30.option, S)
    expect(step1.ok).toBe(true) // the option alone would be stored
    expect(choosePanelSize(step1.plan, RIGHT, 0, s30.sizes, S).ok).toBe(false)
    const before = JSON.stringify(q)
    const r = pasteFormat(q, { wall: RIGHT, panel: 0 }, s30, S)
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/72/)
    expect(JSON.stringify(q)).toBe(before)
    expect(targets(q, s30).some((t) => t.wall === RIGHT)).toBe(false)
  })
  it('an automatic count change comes back with its notice (as the manual choice), panel kept', () => {
    const c = room() // all fixed, automatic counts
    const cas = withTypes(room(), [[RIGHT, 0, 'casement']])
    const s2 = src(cas, makeSelection(RIGHT, [0]))
    // the copied width is the right wall's casement width; pasted on the 3-panel front
    const r = pasteFormat(c, { wall: FRONT, panel: 0 }, s2, S)
    const h = byHand(c, FRONT, 0, s2)
    expect(r.ok).toBe(true)
    expect(r.plan).toEqual(h.plan)
    expect(r.notice).toBe(h.notice)
    expect(r.notice).toMatch(/Panel count changed from 3 to/)
    expect(r.plan.walls[FRONT].windows[0]).toEqual({ type: 'casement', transom: false })
    expect(r.plan.walls[FRONT].sizes[0].width).toBe(s2.width)
  })
  it('door source: option only, no width; a target with a stored width keeps it (unused, as the manual door choice)', () => {
    const d = withTypes(room(), [[FRONT, 1, 'door'], [RIGHT, 0, 'fixed']])
    const ds = src(d, makeSelection(FRONT, [1]))
    const lockedBefore = d.walls[RIGHT].sizes[0].width
    const r = pasteFormat(d, { wall: RIGHT, panel: 0 }, ds, S)
    expect(r.ok).toBe(true)
    expect(r.plan).toEqual(choosePanelOption(d, RIGHT, 0, { type: 'door', transom: false }, S).plan)
    expect(r.plan.walls[RIGHT].windows[0]).toEqual({ type: 'door', transom: false })
    expect(r.plan.walls[RIGHT].sizes[0].width).toBe(lockedBefore)
    expect(W(r.plan, RIGHT).panels[0].width).toBeCloseTo(S.doorWidth, 9)
    expect(r.changes).toEqual(['Fixed → Door'])
  })
  it('door target: a window source turns it into that window, locked at the copied width', () => {
    const d = withTypes(room(), [[RIGHT, 0, 'door'], [FRONT, 0, 'slider']])
    const ws = src(d, makeSelection(FRONT, [0]))
    const r = pasteFormat(d, { wall: RIGHT, panel: 0 }, ws, S)
    const h = byHand(d, RIGHT, 0, ws)
    expect(r.ok).toBe(true)
    expect(r.plan).toEqual(h.plan)
    expect(r.plan.walls[RIGHT].windows[0]).toEqual({ type: 'slider', transom: false })
    expect(r.plan.walls[RIGHT].sizes[0].width).toBe(ws.width)
  })
  it('solid source (no knee rail): the target keeps its own stored knee height (unused), as the manual choice', () => {
    const sol = withTypes(room(), [[FRONT, 1, 'solid']]) // front: 5 panels, the solid locked
    const q = ok(choosePanelSize(sol, FRONT, 0, { kneeTop: 20 }, S))
    const ss = src(q, makeSelection(FRONT, [1]))
    expect(ss.sizes).toEqual({ width: q.walls[FRONT].sizes[1].width })
    const r = pasteFormat(q, { wall: FRONT, panel: 0 }, ss, S)
    expect(r.ok).toBe(true)
    expect(r.plan).toEqual(byHand(q, FRONT, 0, ss).plan)
    expect(r.plan.walls[FRONT].sizes[0]).toEqual({ width: ss.width, kneeTop: 20, transomClear: null })
    expect(W(r.plan, FRONT).panels[0].kneeTop).toBe(null) // not used by a solid panel
  })
  it('a type change into a stored count that does not fit, then a size refusal: nothing stored', () => {
    const sol = withTypes(room(), [[FRONT, 1, 'solid']])
    const ss = src(sol, makeSelection(FRONT, [1]))
    const q = ok(setPanelCount(sol, RIGHT, 2)) // stored count: the solid option is kept, the 39.8" lock leaves 95.7" for the other panel
    const before = JSON.stringify(q)
    const r = pasteFormat(q, { wall: RIGHT, panel: 0 }, ss, S)
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/fixed section must be 8"–72"/)
    expect(JSON.stringify(q)).toBe(before)
  })
  it('the source itself, the house wall and a missing panel are refused', () => {
    expect(pasteFormat(p, { wall: FRONT, panel: 0 }, s, S).ok).toBe(false)
    expect(pasteFormat(p, { wall: 0, panel: 0 }, s, S).ok).toBe(false)
    expect(pasteFormat(p, { wall: FRONT, panel: 9 }, s, S).ok).toBe(false)
    expect(pasteFormat(p, { wall: FRONT, panel: 1 }, null, S).ok).toBe(false)
  })
})

describe('stale targets (count changed, undo) are refused, not guessed', () => {
  const p = withTypes(room(), [[FRONT, 0, 'slider', true]])
  const s = src(p, makeSelection(FRONT, [0]))
  const ts = targets(p, s)
  it('the wall\'s count changed since the target was offered (panel still there)', () => {
    const t = ts.find((x) => x.wall === FRONT && x.panel === 1)
    const four = ok(setPanelCount(p, FRONT, 4))
    const r = pasteFormat(four, t, s, S)
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/panel count changed from 3 to 4/)
  })
  it('the panel is gone after the count went down', () => {
    const four = ok(setPanelCount(p, FRONT, 4))
    const t4 = targets(four, s).find((t) => t.wall === FRONT && t.panel === 3)
    expect(t4).toBeTruthy()
    const r = pasteFormat(ok(setPanelCount(four, FRONT, 3)), t4, s, S)
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/Panel 4 no longer exists on the Front wall/)
  })
  it('the main row changed role (panel became a door)', () => {
    const last = ts.find((t) => t.wall === FRONT && t.panel === 2)
    const r = pasteFormat(withTypes(p, [[FRONT, 2, 'door']]), last, s, S)
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/has changed/)
  })
  it('already pasted: refused, nothing stored', () => {
    const t = ts.find((x) => x.wall === RIGHT && x.panel === 0)
    const once = pasteFormat(p, t, s, S)
    expect(once.ok).toBe(true)
    const again = pasteFormat(once.plan, t, s, S)
    expect(again.ok).toBe(false)
    expect(again.error).toMatch(/already has this formatting/)
  })
})

describe('useCopyFormat: shared mode state, one undo step per paste', () => {
  const fp = useFloorPlan()
  const cf = useCopyFormat()
  it('start / paste / stop', () => {
    fp.commit(withTypes(room(), [[FRONT, 0, 'slider', true]]))
    const source = copySourceOf(makeSelection(FRONT, [0]), fp.plan.value, L(fp.plan.value), S)
    cf.start(source)
    expect(cf.state.active).toBe(true)
    expect(cf.targets.value.length).toBe(6)
    const before = fp.plan.value
    const t = cf.targets.value.find((x) => x.wall === RIGHT && x.panel === 0)
    expect(cf.paste(t)).toBe(true)
    expect(fp.plan.value).not.toBe(before)
    expect(fp.plan.value).toEqual(byHand(before, RIGHT, 0, source).plan)
    expect(cf.state.applied).toEqual([{ wall: RIGHT, panel: 0, role: 'main' }])
    expect(cf.targets.value.some((x) => x.wall === RIGHT && x.panel === 0)).toBe(false) // refreshed
    fp.undo()
    expect(fp.plan.value).toEqual(before)
    cf.stop()
    expect(cf.state.active).toBe(false)
    expect(cf.state.source).toBe(null)
    expect(cf.targets.value).toEqual([])
  })
  it('a refused paste stores nothing and reports the error', () => {
    fp.commit(withTypes(room(), [[FRONT, 0, 'door']]))
    cf.start(copySourceOf(makeSelection(FRONT, [0]), fp.plan.value, L(fp.plan.value), S))
    const before = fp.plan.value
    expect(cf.targets.value.some((x) => x.wall === FRONT)).toBe(false)
    expect(cf.paste({ wall: FRONT, panel: 1, role: 'main' })).toBe(false)
    expect(fp.plan.value).toBe(before)
    expect(cf.state.message.kind).toBe('error')
    expect(cf.state.message.text).toMatch(/Front wall P2: .*already the door/)
    cf.stop()
  })
  it('nothing happens outside copy mode', () => {
    const before = fp.plan.value
    expect(cf.paste({ wall: RIGHT, panel: 0, role: 'main' })).toBe(false)
    expect(fp.plan.value).toBe(before)
  })
})
