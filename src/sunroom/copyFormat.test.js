/**
 * Copy formatting: the copied payload (a panel's cells and rail heights, not its width), which
 * panels it can be pasted onto (any size), and what a paste changes, all or nothing.
 * Room 216" x 144" (house = back wall 0): Right (1) 2 × 67.743", Front (2) 3 × 67.324",
 * Left (3) 2 × 67.743", all fixed and unlocked by default (automatic counts).
 */
import { describe, expect, it } from 'vitest'
import { computeLayout, panelOption } from './layout.js'
import { SPEC_4SEASON as S } from './spec4season.js'
import { choosePanelOption, choosePanelProduct, choosePanelSize } from './panelOptions.js'
import { makeSelection } from './drill.js'
import { copySourceOf, pasteFormat, pasteOffers, pasteTargets } from './copyFormat.js'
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
const top = (p, i, k) => W(p, i).panels[k].rails.find((r) => r.name === 'transom')?.bodyTop
const width = (p, i, k) => W(p, i).panels[k].width
/** No layout error, and panel k of wall i has the copied cells with its transom at the copied height. */
function expectPasted(plan, i, k, s) {
  expect(L(plan).errors).toEqual([])
  expect(panelOption(plan.walls[i], k, S)).toMatchObject({ type: s.option.type, transom: s.option.transom })
  if (s.transomTop != null) expect(top(plan, i, k)).toBeCloseTo(s.transomTop, 9)
}

describe('copySourceOf: a selection copies its whole panel', () => {
  const p = withTypes(room(), [[FRONT, 0, 'slider', true]]) // 3V slider
  const payload = { wall: FRONT, panel: 0, option: { type: 'slider', transom: true }, sizes: { kneeTop: null, transomClear: null }, transomTop: top(p, FRONT, 0), door: false }

  it('one panel (panel level): option, stored rail heights; role = its main cell', () => {
    const s = src(p, makeSelection(FRONT, [0]))
    expect(s).toMatchObject({ ...payload, role: 'main', typeLabel: 'Slider' })
    expect(s.label).toBe('Slider · transom')
  })
  it('any single cell of the panel copies the same panel (knee, main, transom)', () => {
    for (const role of ['knee', 'main', 'transom']) {
      expect(src(p, makeSelection(FRONT, [], [{ panel: 0, role }]))).toMatchObject({ ...payload, role })
    }
  })
  it('the width is never copied', () => {
    const s = src(p, makeSelection(FRONT, [1]))
    expect(s).toMatchObject({ option: { type: 'fixed', transom: false }, sizes: { kneeTop: null }, transomTop: null })
    expect('width' in s.sizes).toBe(false)
    expect('transomClear' in s.sizes).toBe(false) // no transom: not part of the payload
  })
  it('stored knee / transom overrides are copied as stored', () => {
    const q = ok(choosePanelSize(p, FRONT, 0, { kneeTop: 20, transomClear: 12 }, S))
    const s = src(q, makeSelection(FRONT, [0]))
    expect(s.sizes).toEqual({ kneeTop: 20, transomClear: 12 })
    expect(s.label).toBe('Slider · transom · knee 20" · transom 12" below top')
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
  it('a door copies no rails', () => {
    const d = ok(choosePanelSize(withTypes(room(), [[FRONT, 1, 'door']]), FRONT, 1, { width: 30, kneeTop: 20 }, S)) // unused leftovers
    const s = src(d, makeSelection(FRONT, [], [{ panel: 1, role: 'door' }]))
    expect(s).toMatchObject({ option: { type: 'door', transom: false }, sizes: {}, transomTop: null, door: true, role: 'door' })
    expect(s.label).toBe('Door')
  })
  it('a solid panel copies no knee height (it has no knee rail)', () => {
    const q = withTypes(room(), [[FRONT, 1, 'solid']])
    const s = src(q, makeSelection(FRONT, [1]))
    expect(s.sizes).toEqual({})
  })
})

describe('pasteTargets: every panel where the real paste works and changes something', () => {
  it('a normal room: same-type panels are targets when their cells differ', () => {
    const p = withTypes(room(), [[FRONT, 0, 'fixed', true]]) // fixed + transom, locked
    const s = src(p, makeSelection(FRONT, [0]))
    const ts = targets(p, s)
    expect(ts.map(key).sort()).toEqual([`${FRONT}:1`, `${FRONT}:2`, `${LEFT}:0`, `${LEFT}:1`, `${RIGHT}:0`, `${RIGHT}:1`].sort())
    const f1 = ts.find((t) => key(t) === `${FRONT}:1`)
    expect(f1).toMatchObject({ role: 'main', count: 3 })
    expect(f1.changes).toEqual(['add transom', 'transom in line with the copied panel'])
    expect(f1.title).toBe('Panel 2: add transom, transom in line with the copied panel')
    const r0 = ts.find((t) => key(t) === `${RIGHT}:0`)
    expect(r0.changes).toEqual(['add transom', 'transom in line with the copied panel'])
  })
  it('panels with the same cells are not targets, whatever their width', () => {
    const p = withTypes(room(), [[FRONT, 0, 'fixed'], [FRONT, 1, 'fixed'], [FRONT, 2, 'fixed']])
    const s = src(p, makeSelection(FRONT, [1]))
    expect(pasteOffers(p, s, S)).toEqual({ targets: [], blocked: [] })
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
  it('only panels where the paste succeeds: a second door on a wall is blocked, with the reason', () => {
    const d = withTypes(room(), [[FRONT, 0, 'door']])
    const ts = targets(d, src(d, makeSelection(FRONT, [0])))
    const no = pasteOffers(d, src(d, makeSelection(FRONT, [0])), S).blocked
    expect(no.length).toBeGreaterThan(0)
    for (const t of no) expect(t).toMatchObject({ wall: FRONT, error: expect.stringMatching(/already the door/) })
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

describe('pasteFormat: the cells move over, the target keeps its width', () => {
  const p = withTypes(room(), [[FRONT, 0, 'slider', true], [LEFT, 0, 'fixed']])
  const s = src(p, makeSelection(FRONT, [0]))
  const ts = targets(p, s)
  it('every target gets the cells and the transom height, no panel changes width', () => {
    expect(ts.length).toBe(6)
    for (const t of ts) {
      const r = pasteFormat(p, t, s, S)
      expect(r.ok).toBe(true)
      expect(r.notice).toBe(null)
      expectPasted(r.plan, t.wall, t.panel, s)
      for (const w of L(p).walls) w.panels.forEach((q, k) => expect(width(r.plan, w.index, k)).toBeCloseTo(q.width, 9))
    }
  })
  it('does not mutate the input plan', () => {
    const before = JSON.stringify(p)
    for (const t of ts) pasteFormat(p, t, s, S)
    expect(JSON.stringify(p)).toBe(before)
  })
  it('works between panels of very different widths, and a locked target stays locked at its width', () => {
    let q = ok(choosePanelSize(ok(setPanelCount(room(), FRONT, 4)), FRONT, 0, { width: 30 }, S))
    q = ok(choosePanelOption(q, FRONT, 0, { type: 'fixed', transom: true }, S))
    q = ok(choosePanelSize(q, RIGHT, 0, { width: 70 }, S))
    const s30 = src(q, makeSelection(FRONT, [0]))
    const r = pasteFormat(q, { wall: RIGHT, panel: 0 }, s30, S)
    expect(r.ok).toBe(true)
    expectPasted(r.plan, RIGHT, 0, s30)
    expect(r.plan.walls[RIGHT].sizes[0].width).toBe(70)
  })
  it('side by side on a sloped wall: the pasted transoms line up with the copied one', () => {
    let q = withTypes(room(), [[RIGHT, 0, 'fixed', true]])
    q = ok(choosePanelSize(q, RIGHT, 0, { kneeTop: 20, transomClear: 14 }, S))
    const sr = src(q, makeSelection(RIGHT, [0]))
    const r = pasteFormat(q, { wall: RIGHT, panel: 1 }, sr, S)
    expect(r.ok).toBe(true)
    expect(top(r.plan, RIGHT, 1)).toBeCloseTo(top(r.plan, RIGHT, 0), 9)
    expect(W(r.plan, RIGHT).panels[1].kneeTop).toBe(20)
    expect(r.plan.walls[RIGHT].sizes[1].transomClear).not.toBeCloseTo(14, 1) // its own top is at another height
  })
  it('a transom height that does not fit a lower panel falls back to the distance below the top, and says so', () => {
    const q = withTypes(room(), [[RIGHT, 0, 'fixed', true]])
    const high = { ...src(q, makeSelection(RIGHT, [0])), transomTop: 500 }
    const r = pasteFormat(q, { wall: FRONT, panel: 0 }, high, S)
    expect(r.ok).toBe(true)
    expect(r.notice).toMatch(/does not fit/)
    expect(W(r.plan, FRONT).panels[0].transomClear).toBe(S.transomClearFin)
    expect(pasteFormat(r.plan, { wall: FRONT, panel: 0 }, high, S)).toMatchObject({ ok: false, same: true }) // not offered again
  })
  it('a type the target is too wide for: that panel goes to the nearest limit, the count stays', () => {
    let q = ok(setPanelCount(room(), FRONT, 4)) // 4 x about 50"
    q = ok(choosePanelSize(q, RIGHT, 0, { width: 70 }, S))
    q = ok(choosePanelOption(ok(choosePanelSize(q, FRONT, 0, { width: 30 }, S)), FRONT, 0, { type: 'casement', transom: false }, S))
    const sc = src(q, makeSelection(FRONT, [0]))
    const r = pasteFormat(q, { wall: FRONT, panel: 2 }, sc, S)
    expect(r.ok).toBe(true)
    expectPasted(r.plan, FRONT, 2, sc)
    expect(W(r.plan, FRONT).count).toBe(4)
    expect(width(r.plan, FRONT, 2)).toBeCloseTo(S.panelLimits.casement.max, 9)
    expect(r.notice).toMatch(/Panel 3 is now 36" wide/)
  })
  it('when no width works at this count, the wall gets the nearest count that does (stored count too)', () => {
    const cas = withTypes(room(), [[FRONT, 0, 'casement']])
    const sc = src(cas, makeSelection(FRONT, [0]))
    for (const q of [cas, withTypes(cas, [[RIGHT, 0, 'slider']])]) {
      const r = pasteFormat(q, { wall: RIGHT, panel: 1 }, sc, S)
      expect(r.ok).toBe(true)
      expectPasted(r.plan, RIGHT, 1, sc)
      expect(W(r.plan, RIGHT).count).toBeGreaterThan(2)
      expect(r.notice).toMatch(/panels/i)
      expect(r.changes.some((x) => /^wall 2 → \d+ panels$/.test(x))).toBe(true)
    }
  })
  it('locked neighbours are released when nothing else makes room, with a notice', () => {
    const d = withTypes(room(), [[RIGHT, 0, 'slider'], [RIGHT, 1, 'slider'], [FRONT, 1, 'door']]) // right wall fully locked
    const r = pasteFormat(d, { wall: RIGHT, panel: 0 }, src(d, makeSelection(FRONT, [1])), S)
    expect(r.ok).toBe(true)
    expect(L(r.plan).errors).toEqual([])
    expect(W(r.plan, RIGHT).count).toBe(2)
    expect(r.plan.walls[RIGHT].windows[1].type).toBe('slider')
    expect(r.notice).toMatch(/locked widths on the Right wall were released/)
  })
  it('door source: the target becomes a door at the door width', () => {
    const d = withTypes(room(), [[FRONT, 1, 'door']])
    const r = pasteFormat(d, { wall: RIGHT, panel: 0 }, src(d, makeSelection(FRONT, [1])), S)
    expect(r.ok).toBe(true)
    expect(width(r.plan, RIGHT, 0)).toBeCloseTo(S.doorWidth, 9)
    expect(r.changes).toEqual(['Fixed → Door', 'width 67 3/4" → 72"'])
  })
  it('door target: becomes the window; a width stored under the door does not come back', () => {
    const d = withTypes(ok(choosePanelSize(room(), RIGHT, 0, { width: 66 }, S)), [[RIGHT, 0, 'door'], [FRONT, 0, 'slider']])
    expect(d.walls[RIGHT].sizes[0].width).toBe(66)
    const ws = src(d, makeSelection(FRONT, [0]))
    const r = pasteFormat(d, { wall: RIGHT, panel: 0 }, ws, S)
    expect(r.ok).toBe(true)
    expectPasted(r.plan, RIGHT, 0, ws)
    expect(r.plan.walls[RIGHT].sizes).toBe(null)
  })
  it('solid source (no knee rail): the target keeps its own stored knee height (unused), as the manual choice', () => {
    const q = ok(choosePanelSize(withTypes(room(), [[FRONT, 1, 'solid']]), FRONT, 0, { kneeTop: 20 }, S))
    const r = pasteFormat(q, { wall: FRONT, panel: 0 }, src(q, makeSelection(FRONT, [1])), S)
    expect(r.ok).toBe(true)
    expect(r.plan.walls[FRONT].sizes[0].kneeTop).toBe(20)
    expect(W(r.plan, FRONT).panels[0].kneeTop).toBe(null) // not used by a solid panel
  })
  it('every type goes onto every panel of a room with mixed widths, except a second door', () => {
    let q = withTypes(ok(setPanelCount(room(), FRONT, 4)), [[RIGHT, 0, 'slider', true], [LEFT, 1, 'fixed', true]])
    q = ok(choosePanelSize(q, FRONT, 1, { width: 33 }, S))
    for (const type of ['fixed', 'slider', 'casement', 'solid', 'door']) {
      const made = choosePanelOption(q, FRONT, 1, { type, transom: false }, S)
      const from = made.ok ? made.plan : ok(choosePanelOption(ok(choosePanelSize(q, FRONT, 1, { width: null }, S)), FRONT, 1, { type, transom: false }, S))
      const offer = pasteOffers(from, src(from, makeSelection(FRONT, [1])), S)
      expect(offer.blocked.filter((t) => !(type === 'door' && t.wall === FRONT))).toEqual([])
      for (const t of offer.targets) expect(L(pasteFormat(from, t, src(from, makeSelection(FRONT, [1])), S).plan).errors).toEqual([])
    }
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
    expectPasted(fp.plan.value, RIGHT, 0, source)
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
