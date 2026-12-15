/**
 * Panel rows (lites between rails), row edits and drill-down selection.
 * Rows are derived from the layout rails only; edits must map onto the stored panel option
 * { type, transom } and only to documented supplier panels (2V, 3V, door, solid).
 */
import { describe, expect, it } from 'vitest'
import { computeLayout, panelOption } from './layout.js'
import { SPEC_4SEASON as S } from './spec4season.js'
import { mergeRows, panelAt, panelRows, rowAt, rowBands, setRowType, splitRow } from './rows.js'
import { NO_SELECTION, click, doubleClick, isCellSelected, level, makeSelection, reconcile, rolesOf, selectColumn, selectRow, selectedPanels, up } from './drill.js'
import { setPanelOption } from '../floorplan/geometry.js'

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
    heights: opts.heights ?? { front: null, back: null },
  }
}
const wallOf = (lay, i) => lay.walls.find((w) => w.index === i)
const roles = (w, k) => panelRows(w, w.panels[k], S).rows.map((r) => r.role)
const fin = S.finHeight
const Z0 = S.seatBottom

describe('panelRows', () => {
  const plan = room(216, 144, {
    panels: { 1: 2, 2: 4, 3: 2 },
    windows: { 2: [null, { type: 'fixed', transom: true }, { type: 'door' }, { type: 'solid' }], 1: [null, { type: 'door' }] },
  })
  const lay = computeLayout(plan, S)
  const front = wallOf(lay, 2)
  const side = wallOf(lay, 1) // raked

  it('layout is valid for the fixture', () => {
    expect(lay.errors).toEqual([])
  })
  it('2V: knee + main; 3V: knee + main + transom; door; solid', () => {
    expect(roles(front, 0)).toEqual(['knee', 'main'])
    expect(roles(front, 1)).toEqual(['knee', 'main', 'transom'])
    expect(roles(front, 2)).toEqual(['door'])
    expect(roles(front, 3)).toEqual(['solid'])
  })
  it('raked door panel gets a row above the door header', () => {
    expect(roles(side, 1)).toEqual(['door', 'header'])
  })
  it('row edges are the fin tips of the layout members (same edges build3d draws glass to)', () => {
    const p = front.panels[1]
    const { rows, rails } = panelRows(front, p, S)
    const knee = p.rails.find((r) => r.name === 'knee')
    expect(rows[0].z0).toBeCloseTo(Z0 + S.maleBody + fin, 12) // bottom receiver fin tip
    expect(rows[0].top0).toBeCloseTo(knee.bodyTop - S.railBodyTop, 12)
    expect(rows[1].z0).toBeCloseTo(knee.bodyTop + fin, 12)
    expect(rails.map((r) => r.name)).toEqual(['knee', 'transom'])
    // door lite starts at the floor (no bottom receiver)
    expect(panelRows(front, front.panels[2], S).rows[0].z0).toBe(0)
  })
  it('rails that do not fit are not drawn as row boundaries', () => {
    const p = { ...front.panels[1], rails: front.panels[1].rails.map((r) => (r.name === 'transom' ? { ...r, fits: false } : r)) }
    expect(panelRows(front, p, S).rows.map((r) => r.role)).toEqual(['knee', 'main'])
  })
  it('hit-testing: panelAt splits joints halfway, rowAt splits rails halfway', () => {
    const [p0, p1] = front.panels
    expect(panelAt(front, (p0.s0 + p0.s1) / 2, S.panelJoint)).toBe(0)
    expect(panelAt(front, p0.s1 + S.panelJoint * 0.4, S.panelJoint)).toBe(0)
    expect(panelAt(front, p1.s0 - S.panelJoint * 0.4, S.panelJoint)).toBe(1)
    expect(panelAt(front, 0.5, S.panelJoint)).toBe(-1) // corner allowance
    const { rows } = panelRows(front, p1, S)
    expect(rowAt(rows, 5)).toBe('knee')
    expect(rowAt(rows, 50)).toBe('main')
    expect(rowAt(rows, 200)).toBe('transom')
  })
})

describe('row edits map onto documented panels only', () => {
  const lay = computeLayout(room(216, 144, { panels: { 2: 4 }, windows: { 2: [null, { type: 'slider', transom: true }, { type: 'door' }] } }), S)
  const front = wallOf(lay, 2)
  const rowsOf = (k) => panelRows(front, front.panels[k], S).rows

  it('merge main + transom = 3V -> 2V, type kept', () => {
    const r = mergeRows({ type: 'slider', transom: true }, rowsOf(1), ['transom', 'main'])
    expect(r).toEqual({ ok: true, option: { type: 'slider', transom: false } })
  })
  it('merging the knee row is refused (no documented panel without a knee rail)', () => {
    expect(mergeRows({ type: 'fixed', transom: false }, rowsOf(0), ['knee', 'main']).ok).toBe(false)
    expect(mergeRows({ type: 'slider', transom: true }, rowsOf(1), ['knee', 'main', 'transom']).ok).toBe(false)
  })
  it('non-neighbouring or single rows are refused', () => {
    expect(mergeRows({ type: 'slider', transom: true }, rowsOf(1), ['knee', 'transom']).error).toMatch(/neighbouring/)
    expect(mergeRows({ type: 'slider', transom: true }, rowsOf(1), ['main']).ok).toBe(false)
  })
  it('split main = 2V -> 3V for window types only', () => {
    expect(splitRow({ type: 'fixed', transom: false }, 'main')).toEqual({ ok: true, option: { type: 'fixed', transom: true } })
    expect(splitRow({ type: 'fixed', transom: true }, 'main').ok).toBe(false)
    expect(splitRow({ type: 'door', transom: false }, 'door').ok).toBe(false)
    expect(splitRow({ type: 'solid', transom: false }, 'solid').ok).toBe(false)
    expect(splitRow({ type: 'fixed', transom: false }, 'knee').ok).toBe(false)
  })
  it('row type: only the main row has a type; transom dropped for door / solid', () => {
    expect(setRowType({ type: 'fixed', transom: true }, 'main', 'casement')).toEqual({ ok: true, option: { type: 'casement', transom: true } })
    expect(setRowType({ type: 'fixed', transom: true }, 'main', 'door')).toEqual({ ok: true, option: { type: 'door', transom: false } })
    expect(setRowType({ type: 'fixed', transom: false }, 'knee', 'slider').ok).toBe(false)
    expect(setRowType({ type: 'fixed', transom: true }, 'transom', 'slider').ok).toBe(false)
  })
  it('a merge round-trips through setPanelOption and the layout (stored shape unchanged)', () => {
    const plan = room(216, 144, { panels: { 2: 4 }, windows: { 2: [null, { type: 'slider', transom: true }] } })
    const opt = panelOption(plan.walls[2], 1, S)
    const m = mergeRows(opt, rowsOf(1), ['main', 'transom'])
    const res = setPanelOption(plan, 2, 1, m.option, 4)
    expect(res.ok).toBe(true)
    expect(res.plan.walls[2].windows[1]).toEqual({ type: 'slider', transom: false })
    const lay2 = computeLayout(res.plan, S)
    expect(roles(wallOf(lay2, 2), 1)).toEqual(['knee', 'main'])
    // other walls / panels untouched
    expect(res.plan.walls[1]).toEqual(plan.walls[1])
    expect(res.plan.walls[2].windows[0]).toBe(null)
  })
})

describe('drill-down selection', () => {
  const hit = (panel, role = null, wall = 2) => ({ wall, panel, role })
  const W = (wall = 2) => makeSelection(wall)
  const P = (...panels) => makeSelection(2, panels)
  const R = (...cells) => makeSelection(2, [], cells.map(([panel, role]) => ({ panel, role })))
  it('click selects the wall; double-clicks drill wall -> panel -> row', () => {
    let s = click(NO_SELECTION, hit(1, 'main'))
    expect(s).toEqual(W())
    // a double-click is click, click, dblclick
    s = click(s, hit(1, 'main'))
    s = click(s, hit(1, 'main'))
    s = doubleClick(s, hit(1, 'main'))
    expect(s).toEqual(P(1))
    expect(level(s)).toBe('panel')
    s = click(s, hit(1, 'main'))
    s = click(s, hit(1, 'main'))
    s = doubleClick(s, hit(1, 'main'))
    expect(s).toEqual(R([1, 'main']))
    expect(level(s)).toBe('row')
  })
  it('row level: click picks another row, Ctrl+click toggles (multi-select)', () => {
    let s = R([1, 'main'])
    s = click(s, hit(1, 'transom'), true)
    expect(rolesOf(s, 1)).toEqual(['main', 'transom'])
    s = click(s, hit(1, 'main'), true)
    expect(rolesOf(s, 1)).toEqual(['transom'])
    s = click(s, hit(1, 'knee'))
    expect(rolesOf(s, 1)).toEqual(['knee'])
    // the last row toggled off leaves its panel selected
    expect(click(R([1, 'knee']), hit(1, 'knee'), true)).toEqual(P(1))
  })
  it('click on a panel outside the selection returns to the wall level; another wall or empty space changes / clears', () => {
    expect(click(R([1, 'main']), hit(0, 'main'))).toEqual(W())
    expect(click(P(1), hit(0, 'main', 3))).toEqual(W(3))
    expect(click(P(1), null)).toBe(NO_SELECTION)
    expect(click(P(1), hit(-1))).toEqual(W()) // corner post / not on a panel
  })
  it('double-click on a different panel selects that panel', () => {
    expect(doubleClick(R([1, 'main']), hit(3, 'main'))).toEqual(P(3))
  })
  it('up: row -> panel -> wall -> none', () => {
    let s = R([1, 'main'])
    s = up(s)
    expect(s).toEqual(P(1))
    s = up(s)
    expect(level(s)).toBe('wall')
    expect(up(s)).toBe(NO_SELECTION)
    // rows on several panels go up to those panels
    expect(up(R([3, 'knee'], [0, 'knee']))).toEqual(P(0, 3))
  })
  it('reconcile drops rows / panels the layout no longer has', () => {
    const lay = computeLayout(room(216, 144, { panels: { 2: 4 } }), S)
    expect(reconcile(R([1, 'main'], [1, 'transom']), lay)).toEqual(R([1, 'main']))
    expect(reconcile(P(9), lay)).toEqual(W())
    expect(reconcile(makeSelection(0, [0]), lay)).toEqual(W(0)) // house wall
    const same = R([1, 'knee'])
    expect(reconcile(same, lay)).toBe(same)
    // several panels / rows: only the missing ones go
    expect(reconcile(P(1, 3, 9), lay)).toEqual(P(1, 3))
    expect(reconcile(R([0, 'knee'], [9, 'knee'], [2, 'transom']), lay)).toEqual(R([0, 'knee']))
    // every row gone: back to their panels that still exist
    expect(reconcile(R([2, 'transom'], [9, 'knee']), lay)).toEqual(P(2))
    const many = P(0, 1, 2, 3)
    expect(reconcile(many, lay)).toBe(many)
  })
})

describe('multi-select: Ctrl + click', () => {
  const hit = (panel, role = null) => ({ wall: 2, panel, role })
  const P = (...panels) => makeSelection(2, panels)
  const R = (...cells) => makeSelection(2, [], cells.map(([panel, role]) => ({ panel, role })))
  it('wall level: Ctrl + click on a panel frame starts a panel selection, on a row a row selection', () => {
    expect(click(makeSelection(2), hit(2, null), true)).toEqual(P(2))
    expect(click(makeSelection(2), hit(2, 'knee'), true)).toEqual(R([2, 'knee']))
    expect(click(makeSelection(2), hit(-1), true)).toEqual(makeSelection(2))
  })
  it('panel level: Ctrl + click anywhere on a panel adds / removes it (kept ascending)', () => {
    let s = P(2)
    s = click(s, hit(0, 'main'), true)
    s = click(s, hit(3, null), true)
    expect(s).toEqual(P(0, 2, 3))
    expect(selectedPanels(s)).toEqual([0, 2, 3])
    s = click(s, hit(2, 'knee'), true)
    expect(s).toEqual(P(0, 3))
    expect(level(click(click(s, hit(0), true), hit(3), true))).toBe('wall') // last one off
  })
  it('panel level: a plain click narrows several panels to the clicked one; double-click then drills into it', () => {
    let s = P(0, 2, 3)
    s = click(s, hit(2, 'main'))
    expect(s).toEqual(P(2))
    s = click(s, hit(2, 'main'))
    s = doubleClick(s, hit(2, 'main'))
    expect(s).toEqual(R([2, 'main']))
    expect(click(P(0, 2), hit(1, 'main'))).toEqual(makeSelection(2)) // outside the selection
  })
  it('row level: Ctrl + click adds rows of other panels too; frames are ignored', () => {
    let s = R([1, 'main'])
    s = click(s, hit(3, 'main'), true)
    s = click(s, hit(0, 'knee'), true)
    expect(s).toEqual(R([0, 'knee'], [1, 'main'], [3, 'main']))
    expect(selectedPanels(s)).toEqual([0, 1, 3])
    expect(isCellSelected(s, 3, 'main')).toBe(true)
    expect(isCellSelected(s, 3, 'knee')).toBe(false)
    expect(click(s, hit(2, null), true)).toBe(s)
    // plain click on a selected panel's row keeps just that row
    expect(click(s, hit(3, 'knee'))).toEqual(R([3, 'knee']))
    // double-click on a row of a selected panel selects it
    expect(doubleClick(s, hit(0, 'main'))).toEqual(R([0, 'main']))
  })
  it('makeSelection never mixes panels and rows and drops duplicates', () => {
    expect(makeSelection(2, [3, 1, 3], [])).toEqual({ wall: 2, panels: [1, 3], cells: [], others: [] })
    expect(makeSelection(2, [1], [{ panel: 3, role: 'main' }, { panel: 0, role: 'knee' }, { panel: 3, role: 'main' }])).toEqual({
      wall: 2,
      panels: [],
      cells: [
        { panel: 0, role: 'knee' },
        { panel: 3, role: 'main' },
      ],
      others: [],
    })
  })
})

describe('multi-select: panel and row tabs', () => {
  const P = (...panels) => makeSelection(2, panels)
  const R = (...cells) => makeSelection(2, [], cells.map(([panel, role]) => ({ panel, role })))
  it('panel tab selects that panel; Ctrl adds / removes it', () => {
    expect(selectColumn(makeSelection(2), 1)).toEqual(P(1))
    expect(selectColumn(R([0, 'main']), 1)).toEqual(P(1))
    expect(selectColumn(P(0), 1, true)).toEqual(P(0, 1))
    expect(selectColumn(P(0, 1), 1, true)).toEqual(P(0))
    expect(selectColumn(P(1), 1, true)).toEqual(makeSelection(2))
    expect(selectColumn(R([0, 'main']), 1, true)).toEqual(P(1)) // Ctrl on a row selection starts a panel selection
    expect(selectColumn(NO_SELECTION, 1)).toBe(NO_SELECTION)
  })
  it('row bands come from the panel rows: door / solid lites are not bands', () => {
    const plan = room(216, 144, {
      panels: { 2: 4 },
      windows: { 2: [null, { type: 'fixed', transom: true }, { type: 'door' }, { type: 'solid' }] },
    })
    const w = wallOf(computeLayout(plan, S), 2)
    const bands = rowBands(w, S)
    expect(bands.map((b) => b.role)).toEqual(['knee', 'main', 'transom']) // level front wall: the door has no header
    const by = Object.fromEntries(bands.map((b) => [b.role, b.cells.map((c) => c.panel)]))
    expect(by.knee).toEqual([0, 1])
    expect(by.main).toEqual([0, 1])
    expect(by.transom).toEqual([1])
    // every band cell is a real row of that panel
    for (const b of bands) for (const c of b.cells) expect(roles(w, c.panel)).toContain(c.role)
  })
  it('a door on a raked wall gives an "above door header" band of its own', () => {
    const plan = room(216, 144, { panels: { 1: 3 }, windows: { 1: [{ type: 'door' }] } })
    const w = wallOf(computeLayout(plan, S), 1)
    expect(rowBands(w, S).map((b) => [b.role, b.cells.map((c) => c.panel)])).toEqual([
      ['knee', [1, 2]],
      ['main', [1, 2]],
      ['header', [0]],
    ])
  })
  it('row tab selects the row on every panel; Ctrl adds the band, or removes it when all of it is selected', () => {
    const knee = [0, 1, 3].map((panel) => ({ panel, role: 'knee' }))
    const main = [0, 1, 3].map((panel) => ({ panel, role: 'main' }))
    expect(selectRow(makeSelection(2), knee)).toEqual(R([0, 'knee'], [1, 'knee'], [3, 'knee']))
    let s = selectRow(P(0), knee)
    expect(level(s)).toBe('row')
    s = selectRow(s, main, true)
    expect(s.cells).toHaveLength(6)
    s = selectRow(s, knee, true)
    expect(s).toEqual(R([0, 'main'], [1, 'main'], [3, 'main']))
    expect(selectRow(s, main, true)).toEqual(makeSelection(2))
    // partly selected band + Ctrl: completes it
    expect(selectRow(R([1, 'knee']), knee, true)).toEqual(R([0, 'knee'], [1, 'knee'], [3, 'knee']))
    expect(selectRow(makeSelection(2), [])).toEqual(makeSelection(2))
  })
})
