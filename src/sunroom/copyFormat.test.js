/**
 * Copy formatting: the copied payload, which cells it can be pasted onto, and that a paste is
 * exactly the elevation's manual type choice (setRowType + choosePanelProduct).
 * Room 216" x 144" (house = back wall 0): Right (1) 2 × 67.743", Front (2) 3 × 67.324",
 * Left (3) 2 × 67.743", all fixed by default.
 */
import { describe, expect, it } from 'vitest'
import { computeLayout, panelOption } from './layout.js'
import { SPEC_4SEASON as S } from './spec4season.js'
import { choosePanelProduct } from './panelOptions.js'
import { setRowType } from './rows.js'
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
/** Apply manual type choices (the elevation's path) one after the other. */
function withTypes(p, picks) {
  let cur = p
  for (const [i, k, type, transom = false] of picks) {
    const r = choosePanelProduct(cur, i, k, { type, transom }, S)
    if (!r.ok) throw new Error(r.error)
    cur = r.plan
  }
  return cur
}
const L = (p) => computeLayout(p, S)
const src = (p, sel) => copySourceOf(sel, p, L(p), S)
const manual = (p, t, type) => choosePanelProduct(p, t.wall, t.panel, setRowType(panelOption(p.walls[t.wall], t.panel, S), t.role, type).option, S)

describe('copySourceOf: what a selection copies', () => {
  const p = withTypes(room(), [[FRONT, 0, 'slider', true]]) // 3V slider: knee + main + transom
  it('one panel (panel level) copies its main cell', () => {
    expect(src(p, makeSelection(FRONT, [0]))).toEqual({ wall: FRONT, panel: 0, role: 'main', type: 'slider', label: 'Slider' })
  })
  it('one main cell (row level) copies it', () => {
    expect(src(p, makeSelection(FRONT, [], [{ panel: 1, role: 'main' }]))).toEqual({ wall: FRONT, panel: 1, role: 'main', type: 'fixed', label: 'Fixed' })
  })
  it('knee / transom cells, several cells, several panels, a wall, nothing: not copyable', () => {
    expect(src(p, makeSelection(FRONT, [], [{ panel: 0, role: 'knee' }]))).toBe(null)
    expect(src(p, makeSelection(FRONT, [], [{ panel: 0, role: 'transom' }]))).toBe(null)
    expect(src(p, makeSelection(FRONT, [], [{ panel: 0, role: 'main' }, { panel: 1, role: 'main' }]))).toBe(null)
    expect(src(p, makeSelection(FRONT, [0, 1]))).toBe(null)
    expect(src(p, makeSelection(FRONT))).toBe(null)
    expect(src(p, makeSelection(-1))).toBe(null)
  })
  it('a cell that is not the panel\'s main row (stale role) is not copyable', () => {
    expect(src(p, makeSelection(FRONT, [], [{ panel: 0, role: 'door' }]))).toBe(null)
    expect(src(p, makeSelection(FRONT, [7]))).toBe(null)
  })
  it('house wall: not copyable', () => {
    expect(src(p, makeSelection(0, [0]))).toBe(null)
  })
  it('a multi-wall selection (non-empty others) is not copyable; empty others is', () => {
    const sel = makeSelection(FRONT, [0])
    expect(src(p, { ...sel, others: [{ wall: RIGHT, panels: [0], cells: [] }] })).toBe(null)
    expect(src(p, { ...sel, others: [] })).toEqual({ wall: FRONT, panel: 0, role: 'main', type: 'slider', label: 'Slider' })
  })
  it('a door copies its door cell', () => {
    const d = withTypes(room(), [[FRONT, 1, 'door']])
    expect(src(d, makeSelection(FRONT, [1]))).toEqual({ wall: FRONT, panel: 1, role: 'door', type: 'door', label: 'Door' })
  })
})

describe('pasteTargets: where it can go', () => {
  const p = withTypes(room(), [
    [FRONT, 0, 'slider'],
    [RIGHT, 1, 'slider'],
    [LEFT, 0, 'fixed', true], // 3V: its transom row is not a target, its main row is
  ])
  const source = src(p, makeSelection(FRONT, [0]))
  const ts = pasteTargets(p, L(p), source, S)
  const keys = ts.map((t) => `${t.wall}:${t.panel}:${t.role}`)
  it('main cells of every other panel on every wall, except the source and panels already of that type', () => {
    expect(keys.sort()).toEqual([`${FRONT}:1:main`, `${FRONT}:2:main`, `${LEFT}:0:main`, `${LEFT}:1:main`, `${RIGHT}:0:main`].sort())
  })
  it('no knee / transom / header cells, no house wall', () => {
    expect(ts.every((t) => ['main', 'door', 'solid'].includes(t.role))).toBe(true)
    expect(ts.some((t) => t.wall === 0)).toBe(false)
  })
  it('all applicable here (slider 30"–72" fits every wall as laid out)', () => {
    expect(ts.every((t) => t.ok && t.reason === '')).toBe(true)
  })
  it('nothing copied: no targets', () => {
    expect(pasteTargets(p, L(p), null, S)).toEqual([])
  })
  it('a second door on a wall is not ok (with the reason); other walls are offered', () => {
    const d = withTypes(room(), [[FRONT, 0, 'door']])
    const dsrc = src(d, makeSelection(FRONT, [0]))
    const dts = pasteTargets(d, L(d), dsrc, S)
    const front = dts.filter((t) => t.wall === FRONT)
    expect(front.length).toBeGreaterThan(0)
    expect(front.every((t) => !t.ok && /already the door/.test(t.reason))).toBe(true)
    expect(dts.some((t) => t.wall !== FRONT && t.ok)).toBe(true)
  })
})

describe('pasteFormat: the manual type choice, nothing else', () => {
  const p = withTypes(room(), [[FRONT, 0, 'slider'], [LEFT, 0, 'fixed', true]])
  const source = src(p, makeSelection(FRONT, [0]))
  const ts = pasteTargets(p, L(p), source, S)
  it('equals choosePanelProduct(setRowType(...)) for every target', () => {
    for (const t of ts) expect(pasteFormat(p, t, source, S)).toEqual(manual(p, t, source.type))
  })
  it('keeps the target transom where the type supports it, and locks the width', () => {
    const t = ts.find((x) => x.wall === LEFT && x.panel === 0)
    const r = pasteFormat(p, t, source, S)
    expect(r.ok).toBe(true)
    expect(r.plan.walls[LEFT].windows[0]).toEqual({ type: 'slider', transom: true })
    expect(r.plan.walls[LEFT].sizes?.[0]?.width).toBeCloseTo(L(p).walls.find((w) => w.index === LEFT).panelSize, 9)
  })
  it('does not mutate the input plan', () => {
    const before = JSON.stringify(p)
    for (const t of ts) pasteFormat(p, t, source, S)
    expect(JSON.stringify(p)).toBe(before)
  })
  it('an automatic count change comes back with its notice (as in the elevation)', () => {
    const c = room() // all fixed, automatic counts
    const cas = { wall: RIGHT, panel: 0, role: 'main', type: 'casement', label: 'Casement' } // as if copied from a casement
    const r = pasteFormat(c, { wall: FRONT, panel: 0, role: 'main' }, cas, S)
    expect(r).toEqual(manual(c, { wall: FRONT, panel: 0, role: 'main' }, 'casement'))
    expect(r.ok).toBe(true)
    expect(r.notice).toMatch(/Panel count changed from 3 to/)
  })
  it('a door onto a wall that has a door is refused, plan untouched', () => {
    const d = withTypes(room(), [[FRONT, 0, 'door']])
    const dsrc = src(d, makeSelection(FRONT, [0]))
    const r = pasteFormat(d, { wall: FRONT, panel: 1, role: 'main' }, dsrc, S)
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/already the door/)
  })
})

describe('stale targets (count changed, undo) are refused, not guessed', () => {
  const p = withTypes(room(), [[FRONT, 0, 'slider']])
  const source = src(p, makeSelection(FRONT, [0]))
  const ts = pasteTargets(p, L(p), source, S)
  const last = ts.find((t) => t.wall === FRONT && t.panel === 2)
  it('the panel is gone after the count went down', () => {
    const four = setPanelCount(p, FRONT, 4).plan
    const t4 = pasteTargets(four, L(four), source, S).find((t) => t.wall === FRONT && t.panel === 3)
    expect(t4?.ok).toBe(true)
    const three = setPanelCount(four, FRONT, 3)
    expect(three.ok).toBe(true)
    const r = pasteFormat(three.plan, t4, source, S)
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/Panel 4 no longer exists on the Front wall/)
  })
  it('the main row changed role (panel became a door)', () => {
    const d = withTypes(p, [[FRONT, 2, 'door']])
    const r = pasteFormat(d, last, source, S)
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/has changed/)
  })
  it('already that type: refused, nothing stored', () => {
    const s = withTypes(p, [[FRONT, 2, 'slider']])
    const r = pasteFormat(s, last, source, S)
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/already Slider/)
  })
  it('the source itself, knee cells and the house wall are refused', () => {
    expect(pasteFormat(p, { wall: FRONT, panel: 0, role: 'main' }, source, S).ok).toBe(false)
    expect(pasteFormat(p, { wall: FRONT, panel: 1, role: 'knee' }, source, S).ok).toBe(false)
    expect(pasteFormat(p, { wall: 0, panel: 0, role: 'main' }, source, S).ok).toBe(false)
  })
  it('after a paste that changed the count, the refreshed targets cover the new panels', () => {
    const auto = room() // the front count is automatic (a stored count would be kept, as in the elevation)
    const cas = { wall: RIGHT, panel: 0, role: 'main', type: 'casement', label: 'Casement' }
    const r = pasteFormat(auto, { wall: FRONT, panel: 1, role: 'main' }, cas, S)
    expect(r.ok).toBe(true)
    const n = L(r.plan).walls.find((w) => w.index === FRONT).panels.length
    expect(n).toBeGreaterThan(3)
    const front = pasteTargets(r.plan, L(r.plan), cas, S).filter((t) => t.wall === FRONT)
    expect(front.map((t) => t.panel)).not.toContain(1) // now a casement
    expect(Math.max(...front.map((t) => t.panel))).toBe(n - 1)
  })
})

describe('useCopyFormat: shared mode state, one undo step per paste', () => {
  const fp = useFloorPlan()
  const cf = useCopyFormat()
  it('start / paste / stop', () => {
    fp.commit(withTypes(room(), [[FRONT, 0, 'slider']]))
    const source = copySourceOf(makeSelection(FRONT, [0]), fp.plan.value, L(fp.plan.value), S)
    cf.start(source)
    expect(cf.state.active).toBe(true)
    expect(cf.targets.value.length).toBe(6)
    const before = fp.plan.value
    const undoBefore = useFloorPlan().canUndo.value
    expect(undoBefore).toBe(true)
    const t = cf.targets.value.find((x) => x.wall === RIGHT && x.panel === 0)
    expect(cf.paste(t)).toBe(true)
    expect(fp.plan.value).not.toBe(before)
    expect(fp.plan.value).toEqual(manual(before, t, 'slider').plan)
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
    const bad = cf.targets.value.find((x) => x.wall === FRONT && !x.ok)
    expect(cf.paste(bad)).toBe(false)
    expect(fp.plan.value).toBe(before)
    expect(cf.state.message.kind).toBe('error')
    expect(cf.state.message.text).toMatch(/Front wall P\d: .*already the door/)
    cf.stop()
  })
  it('nothing happens outside copy mode', () => {
    const before = fp.plan.value
    expect(cf.paste({ wall: RIGHT, panel: 0, role: 'main' })).toBe(false)
    expect(fp.plan.value).toBe(before)
  })
})
