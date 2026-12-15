/**
 * Drill-down selection across several walls (sunroom/drill.js): { wall, panels, cells, others }.
 * The single-wall transitions are covered in rows.test.js and must not change; here: Ctrl + click
 * and Ctrl + tab on other walls, the primary wall, up / reconcile over every wall.
 * Room 216" x 144": wall 0 is the house wall; walls 1, 2, 3 are laid out.
 */
import { describe, expect, it } from 'vitest'
import { computeLayout } from './layout.js'
import { SPEC_4SEASON as S } from './spec4season.js'
import {
  NO_SELECTION,
  click,
  doubleClick,
  isMultiWall,
  level,
  makeSelection,
  partOf,
  primaryPart,
  reconcile,
  selectColumn,
  selectRow,
  selectedPanels,
  up,
  wallParts,
} from './drill.js'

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

const hit = (wall, panel, role = null) => ({ wall, panel, role })
const cells = (...cs) => cs.map(([panel, role]) => ({ panel, role }))
/** selection with primary `w` and other parts given as [wall, panels] / [wall, [], cells] */
const sel = (w, panels, cs, ...others) => makeSelection(w, panels, cs, others.map(([wall, ps = [], c = []]) => ({ wall, panels: ps, cells: c })))

describe('selection shape', () => {
  it('makeSelection stays backward compatible: others = [] on one wall, NO_SELECTION has none', () => {
    expect(makeSelection(2)).toEqual({ wall: 2, panels: [], cells: [], others: [] })
    expect(makeSelection(2, [1])).toEqual({ wall: 2, panels: [1], cells: [], others: [] })
    expect(NO_SELECTION.others).toEqual([])
    expect(isMultiWall(makeSelection(2, [1]))).toBe(false)
    expect(isMultiWall(NO_SELECTION)).toBe(false)
  })

  it('others are normalised per wall, sorted by wall, never the primary wall, never nothing-selected', () => {
    const s = makeSelection(2, [1], [], [
      { wall: 3, panels: [2, 0, 2] },
      { wall: 2, panels: [0] }, // the primary wall: dropped
      { wall: 1, panels: [1] },
      { wall: -1, panels: [0] },
    ])
    expect(s.others).toEqual([
      { wall: 1, panels: [1], cells: [] },
      { wall: 3, panels: [0, 2], cells: [] },
    ])
    expect(makeSelection(-1, [], [], [{ wall: 3, panels: [0] }])).toEqual(NO_SELECTION)
  })

  it('every part is at the primary level: finer parts go up, coarser parts are dropped', () => {
    // primary at panel level: rows of wall 3 -> their panels; a whole wall 1 is not a panel selection
    const s = makeSelection(2, [1], [], [
      { wall: 1, panels: [] },
      { wall: 3, cells: cells([2, 'knee'], [0, 'main']) },
    ])
    expect(s.others).toEqual([{ wall: 3, panels: [0, 2], cells: [] }])
    // primary at wall level: every other part is that wall
    expect(makeSelection(2, [], [], [{ wall: 3, panels: [1] }]).others).toEqual([{ wall: 3, panels: [], cells: [] }])
  })

  it('wallParts / partOf / primaryPart; level and selectedPanels keep meaning the primary wall', () => {
    const s = sel(3, [1], [], [1, [0, 2]])
    expect(isMultiWall(s)).toBe(true)
    expect(wallParts(s)).toEqual([
      { wall: 1, panels: [0, 2], cells: [] },
      { wall: 3, panels: [1], cells: [] },
    ])
    expect(primaryPart(s)).toEqual({ wall: 3, panels: [1], cells: [] })
    expect(partOf(s, 1)).toEqual({ wall: 1, panels: [0, 2], cells: [] })
    expect(partOf(s, 3)).toEqual(primaryPart(s))
    expect(partOf(s, 2)).toBe(null)
    expect(level(s)).toBe('panel')
    expect(selectedPanels(s)).toEqual([1])
    expect(wallParts(NO_SELECTION)).toEqual([])
  })
})

describe('Ctrl + click on other walls', () => {
  it('wall level: adds the wall as the primary; the previous primary joins the others', () => {
    let s = click(makeSelection(2), hit(3, 1, 'main'), true)
    expect(s).toEqual(sel(3, [], [], [2]))
    s = click(s, hit(1, -1), true) // also on a corner post / no panel: it is the wall
    expect(s).toEqual(sel(1, [], [], [2], [3]))
    expect(level(s)).toBe('wall')
  })

  it('wall level, several walls: Ctrl + click on a selected wall removes it; on the primary the first other becomes primary', () => {
    const s = sel(1, [], [], [2], [3])
    expect(click(s, hit(3, 0), true)).toEqual(sel(1, [], [], [2]))
    expect(click(s, hit(1, 0), true)).toEqual(sel(2, [], [], [3]))
    // back to one wall: Ctrl + click on it starts a panel selection, as before
    const one = click(sel(1, [], [], [2]), hit(1, 0), true)
    expect(one).toEqual(makeSelection(2))
    expect(click(one, hit(2, 1), true)).toEqual(makeSelection(2, [1]))
  })

  it('panel level: adds / toggles panels on another wall, which becomes the primary', () => {
    let s = makeSelection(2, [1])
    s = click(s, hit(3, 0, 'main'), true)
    expect(s).toEqual(sel(3, [0], [], [2, [1]]))
    s = click(s, hit(3, 1), true)
    expect(s).toEqual(sel(3, [0, 1], [], [2, [1]]))
    // touching wall 2 again makes it the primary
    s = click(s, hit(2, 3), true)
    expect(s).toEqual(sel(2, [1, 3], [], [3, [0, 1]]))
    expect(click(s, hit(1, -1), true)).toBe(s) // not on a panel: ignored
  })

  it('panel level: the last panel off removes that wall; the last panel of the primary promotes the first other wall', () => {
    const s = sel(2, [1], [], [1, [0]], [3, [2]])
    expect(click(s, hit(3, 2), true)).toEqual(sel(2, [1], [], [1, [0]]))
    expect(click(s, hit(2, 1), true)).toEqual(sel(1, [0], [], [3, [2]]))
    // down to one wall: as before (the wall stays selected when its last panel goes)
    const one = click(sel(2, [1], [], [3, [2]]), hit(3, 2), true)
    expect(one).toEqual(makeSelection(2, [1]))
    expect(click(one, hit(2, 1), true)).toEqual(makeSelection(2))
  })

  it('row level: adds / toggles rows on another wall; frames ignored; the last row off removes the wall', () => {
    let s = makeSelection(2, [], cells([1, 'main']))
    s = click(s, hit(3, 0, 'knee'), true)
    expect(s).toEqual(sel(3, [], cells([0, 'knee']), [2, [], cells([1, 'main'])]))
    expect(level(s)).toBe('row')
    expect(click(s, hit(1, 0, null), true)).toBe(s) // a frame / rail: no row
    s = click(s, hit(2, 0, 'main'), true)
    expect(s).toEqual(sel(2, [], cells([0, 'main'], [1, 'main']), [3, [], cells([0, 'knee'])]))
    expect(click(s, hit(3, 0, 'knee'), true)).toEqual(makeSelection(2, [], cells([0, 'main'], [1, 'main'])))
    // the primary's last row: another wall becomes primary (no level change across walls)
    const two = sel(2, [], cells([1, 'main']), [3, [], cells([0, 'knee'])])
    expect(click(two, hit(2, 1, 'main'), true)).toEqual(makeSelection(3, [], cells([0, 'knee'])))
  })

  it('a plain click keeps the single-wall behaviour and drops the other walls', () => {
    const s = sel(2, [1, 3], [], [3, [0]])
    expect(click(s, hit(2, 1, 'main'))).toEqual(makeSelection(2, [1])) // narrows, as on one wall
    expect(click(s, hit(2, 0, 'main'))).toEqual(makeSelection(2)) // outside the selection
    expect(click(s, hit(3, 0, 'main'))).toEqual(makeSelection(3)) // another wall, even a selected one
    expect(click(s, null)).toBe(NO_SELECTION)
    expect(click(sel(2, [], [], [3]), hit(2, 0))).toEqual(makeSelection(2))
    // double-click drills on the clicked wall only
    expect(doubleClick(s, hit(3, 0, 'main'))).toEqual(makeSelection(3, [0]))
    expect(doubleClick(s, hit(2, 1, 'main'))).toEqual(makeSelection(2, [], cells([1, 'main'])))
  })

  it('nothing selected: Ctrl + click selects the wall, as before', () => {
    expect(click(NO_SELECTION, hit(3, 1), true)).toEqual(makeSelection(3))
  })
})

describe('Ctrl + tabs on other walls', () => {
  it('panel tab: Ctrl adds / removes the panel of the tab\'s wall; without Ctrl that panel alone', () => {
    let s = makeSelection(2, [1])
    s = selectColumn(s, 0, true, 3)
    expect(s).toEqual(sel(3, [0], [], [2, [1]]))
    expect(selectColumn(s, 0, true, 3)).toEqual(makeSelection(2, [1]))
    expect(selectColumn(s, 1, true, 2)).toEqual(makeSelection(3, [0]))
    expect(selectColumn(s, 2, false, 1)).toEqual(makeSelection(1, [2]))
    // not at the panel level: Ctrl starts a panel selection on the tab's wall, as before
    expect(selectColumn(makeSelection(2), 1, true, 3)).toEqual(makeSelection(3, [1]))
    expect(selectColumn(NO_SELECTION, 1, true, 3)).toEqual(makeSelection(3, [1]))
    // the wall argument defaults to the primary wall (single-wall calls unchanged)
    expect(selectColumn(makeSelection(2, [0]), 1, true)).toEqual(makeSelection(2, [0, 1]))
  })

  it('row tab: Ctrl adds the band of the tab\'s wall, or removes it when all of it is selected', () => {
    const knee3 = cells([0, 'knee'], [1, 'knee'])
    let s = makeSelection(2, [], cells([1, 'main']))
    s = selectRow(s, knee3, true, 3)
    expect(s).toEqual(sel(3, [], knee3, [2, [], cells([1, 'main'])]))
    // partly selected band completes it
    expect(selectRow(sel(2, [], cells([1, 'main']), [3, [], cells([0, 'knee'])]), knee3, true, 3)).toEqual(s)
    // all selected: removed, and with it the wall
    expect(selectRow(s, knee3, true, 3)).toEqual(makeSelection(2, [], cells([1, 'main'])))
    // without Ctrl: that band alone
    expect(selectRow(s, knee3, false, 1)).toEqual(makeSelection(1, [], knee3))
  })
})

describe('up and reconcile over every wall', () => {
  it('up steps every wall together: row -> panel -> wall -> nothing', () => {
    let s = sel(2, [], cells([1, 'main'], [3, 'knee']), [3, [], cells([0, 'knee'])])
    s = up(s)
    expect(s).toEqual(sel(2, [1, 3], [], [3, [0]]))
    s = up(s)
    expect(s).toEqual(sel(2, [], [], [3]))
    expect(up(s)).toBe(NO_SELECTION)
  })

  it('reconcile keeps an unchanged selection as the same object', () => {
    const lay = computeLayout(room(216, 144, { panels: { 1: 2, 2: 4, 3: 2 } }), S)
    const s = sel(2, [0, 3], [], [1, [1]], [3, [0]])
    expect(reconcile(s, lay)).toBe(s)
    const w = sel(2, [], [], [1], [3])
    expect(reconcile(w, lay)).toBe(w)
  })

  it('reconcile drops walls not laid out (house / gone) and walls whose panels are all gone', () => {
    const lay = computeLayout(room(216, 144, { panels: { 1: 2, 2: 4, 3: 2 } }), S)
    // others cannot hold the house wall through makeSelection's own checks, so build it directly
    const withHouse = { wall: 2, panels: [], cells: [], others: [{ wall: 0, panels: [], cells: [] }, { wall: 3, panels: [], cells: [] }, { wall: 7, panels: [], cells: [] }] }
    expect(reconcile(withHouse, lay)).toEqual(sel(2, [], [], [3]))
    expect(reconcile(sel(2, [1], [], [3, [9]], [1, [0, 9]]), lay)).toEqual(sel(2, [1], [], [1, [0]]))
    // the primary is the house wall: it stays alone (the wall editor's open wall)
    expect(reconcile({ wall: 0, panels: [], cells: [], others: [{ wall: 3, panels: [], cells: [] }] }, lay)).toEqual(makeSelection(0))
  })

  it('reconcile: a wall whose rows all vanish falls back to its panels and takes every wall to the panel level', () => {
    const lay = computeLayout(room(216, 144, { panels: { 1: 2, 2: 4, 3: 2 } }), S)
    // no panel here has a transom row
    const s = sel(2, [], cells([1, 'main']), [3, [], cells([0, 'transom'])])
    expect(reconcile(s, lay)).toEqual(sel(2, [1], [], [3, [0]]))
    // only some rows gone: rows stay rows
    expect(reconcile(sel(2, [], cells([1, 'main']), [3, [], cells([0, 'knee'], [0, 'transom'])]), lay)).toEqual(
      sel(2, [], cells([1, 'main']), [3, [], cells([0, 'knee'])]),
    )
  })

  it('the single-wall reconcile is unchanged', () => {
    const lay = computeLayout(room(216, 144, { panels: { 2: 4 } }), S)
    expect(reconcile(makeSelection(2, [9]), lay)).toEqual(makeSelection(2))
    const same = makeSelection(2, [], cells([1, 'knee']))
    expect(reconcile(same, lay)).toBe(same)
  })
})
