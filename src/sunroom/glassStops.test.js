/**
 * Glass stops (glassStops.js) against the supplier's own output (gs4.json, delivery 2026-11-28)
 * and the opening rules (which openings get stops, and which are assumed).
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { computeLayout, panelTopAt } from './layout.js'
import { SPEC_4SEASON as S, SECTIONS_4SEASON } from './spec4season.js'
import { computeCutList, summarizeCutList } from './cutlist.js'
import { buildCutListWorkbook } from './cutlistExport.js'
import { ASSUMED_SASH_STOPS, computeGlassStops } from './glassStops.js'
import { buildSunroom } from './build3d.js'
import sections from './data/sections4.json'

const M = sections.modelLayout
const GS = SECTIONS_4SEASON.glassStop
const GS4 = JSON.parse(readFileSync(new URL('../../Extracted/john-sunrooms-28-Nov/gs4.json', import.meta.url), 'utf8')).members
const RAIL_TOPS_MODEL = [24.0, 80.625] // members4.py RAIL_TOPS (body tops as members4 measures them)

function room(w, d, o = {}) {
  return {
    vertices: [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: d }, { x: 0, y: d }],
    walls: [0, 1, 2, 3].map((i) => ({
      orientation: i % 2 ? 'v' : 'h', locked: false, house: i === 0,
      panels: o.panels?.[i] ?? null, windows: o.windows?.[i] ?? null, sizes: o.sizes?.[i] ?? null,
    })),
    heights: { front: null, back: null },
  }
}
const supplierRoom = (o = {}) => room(216, 144, { panels: { 1: 2, 2: 4, 3: 2 }, ...o })
const wallOf = (lay, name) => lay.walls.find((w) => w.name === name)

/**
 * The supplier room with the rails where the room model has them: fixed 3V panels, knee and
 * "transom" (the model's header rail) moved with per-panel overrides so that their T04 body tops
 * (members4 measure) are 24.0 and 80.625.
 */
function modelRailsPlan() {
  const base = supplierRoom({ windows: { 1: [{ type: 'fixed', transom: true }, { type: 'fixed', transom: true }], 2: Array(4).fill({ type: 'fixed', transom: true }), 3: [{ type: 'fixed', transom: true }, { type: 'fixed', transom: true }] } })
  const lay = computeLayout(base, S)
  const origin = (top) => top - GS.faces.railTopAboveDieOrigin // T04 die origin
  const sizes = {}
  for (const w of lay.walls) {
    if (!w.panels.length) continue
    const stretch = Math.sqrt(1 + w.slope ** 2)
    sizes[w.index] = w.panels.map((p) => {
      const sRef = w.slope < -1e-9 ? p.s1 - S.finHeight : p.s0 + S.finHeight
      const refTopFin = panelTopAt(w, sRef, S) - (S.maleBody + S.finHeight) * stretch
      const transomBodyTop = origin(RAIL_TOPS_MODEL[1]) + S.railBodyTop
      return {
        kneeTop: origin(RAIL_TOPS_MODEL[0]) + S.railBodyTop - S.seatBottom,
        transomClear: refTopFin - S.finHeight - transomBodyTop,
      }
    })
  }
  return { ...base, walls: base.walls.map((w, i) => ({ ...w, sizes: sizes[i] ?? null })) }
}

// gs4 section tags: S1 = below the low rail, S2 = between the rails, S3 = above the high rail
const OUR_OPENING = { S1: 'knee', S2: 'main', S3: 'transom' }

/** Expected running / short length of a gs4.json stop, from the supplier's own numbers. */
function gs4Length(m, wallName) {
  const L = Math.hypot(...m.extrude)
  const side = m.name.slice(-1)
  if (!m.cuts.length) return { running: L, short: L }
  const COS = 1 / Math.sqrt(1 + M.tan ** 2)
  if (side === 'T') return { running: L - 2 / COS, short: L - 2 / COS } // extruded 1" past each plumb cut
  // vertical under the raked top: cut by the raked plane given as a prism in gs4.json
  const [a, b] = m.cuts[0].poly // [x, y, z]: two points of the plane along the wall (y)
  const zCut = (y) => a[2] + ((y - a[1]) * (b[2] - a[2])) / (b[1] - a[1])
  const pts = m.loops.flatMap((Lp) => Lp.segs.flatMap((sg) => sg.slice(1)))
  const z0 = pts[0][2]
  const lens = pts.map((p) => zCut(p[1]) - z0)
  void wallName
  return { running: Math.max(...lens), short: Math.min(...lens) }
}

describe('glass stop section (from gs4.json)', () => {
  it('has the reference faces of gs4.py / members4.py', () => {
    expect(GS.part).toBe('ACE-339')
    expect(GS.faces.receiverFromLegTips).toBe(1.04462)
    expect(GS.faces.railTopAboveDieOrigin).toBeCloseTo(1.6696, 4) // members4.py T04_BODY_TOP
    expect(GS.faces.railBottomAboveDieOrigin).toBeCloseTo(0.625, 9) // members4.py T04_BODY_BOT
    expect(GS.reach).toBeCloseTo(0.6386, 4)
  })
})

describe('216 x 144 room vs the supplier glass stops (gs4.json)', () => {
  const lay = computeLayout(modelRailsPlan(), S)
  const cl = computeCutList(lay, SECTIONS_4SEASON)
  const stopsOf = (wall, panel, opening) => cl.rows.filter((r) => r.part === 'ACE-339' && r.wallName === wall && r.panel === panel && r.opening === opening)

  it('lays out without errors, rails at the model heights', () => {
    expect(lay.errors).toEqual([])
    expect(cl.blocked).toBeNull()
    const front = wallOf(lay, 'Front')
    const [knee, transom] = front.panels[0].rails
    expect(knee.bodyTop - S.railBodyTop + GS.faces.railTopAboveDieOrigin).toBeCloseTo(24, 9)
    expect(transom.bodyTop - S.railBodyTop + GS.faces.railTopAboveDieOrigin).toBeCloseTo(80.625, 9)
  })

  // Our openings match the model's within 0.006" on the front and 0.05" on the sides (layout tests);
  // horizontal stop lengths inherit that, vertical ones depend only on heights.
  const cases = []
  for (const m of GS4) {
    const [wallUp, ps] = m.name.split(' ')
    const [, pN, sec, side] = /^P(\d)_(S\d)_GS_([BTLR])$/.exec(ps)
    if (wallUp === 'LEFT' && pN === '2') continue // model door panel (members4 DOORS); door rules are tested below
    cases.push({ m, wall: wallUp[0] + wallUp.slice(1).toLowerCase(), pN: Number(pN), sec, side })
  }

  it('covers every non-door gs4 section (21 of 22 sections, 84 of 88 stops)', () => {
    expect(GS4.length).toBe(88)
    expect(cases.length).toBe(84)
  })

  it.each(cases.map((c) => [c.m.name, c]))('%s', (_, c) => {
    // supplier panels are numbered from the front corner on the side walls; ours from the outside-left
    const nPanels = wallOf(lay, c.wall).panels.length
    const ourPanel = c.wall === 'Left' ? nPanels + 1 - c.pN : c.pN
    const rows = stopsOf(c.wall, ourPanel, OUR_OPENING[c.sec])
    // left wall seen from outside runs house -> front: the supplier's L/R swap there
    const side = c.wall === 'Left' && (c.side === 'L' || c.side === 'R') ? { L: 'R', R: 'L' }[c.side] : c.side
    const r = rows.find((x) => x.mark.endsWith(`-${side}`))
    expect(r, `no stop for ${c.m.name}`).toBeDefined()
    const exp = gs4Length(c.m, c.wall)
    const horizontal = side === 'B' || side === 'T'
    // horizontal: the opening widths differ from the model's (0.013" front, 0.05" sides, both ends);
    // vertical: level openings depend on heights only; under the rake the stop sits up to 0.05"
    // along the wall from the model's, i.e. 0.05 * tan (1/12) in height.
    const raked = !horizontal && c.m.cuts.length > 0
    const tol = horizontal ? (c.wall === 'Front' ? 0.013 : 0.1) : raked ? 0.05 * M.tan + 1e-6 : 1e-6
    expect(Math.abs(r.runningLength - exp.running)).toBeLessThan(tol)
    expect(Math.abs(r.shortPoint - exp.short)).toBeLessThan(tol)
  })

  it('front horizontal stops are the opening width less the face insets (gs4: 50.0263)', () => {
    const r = cl.rows.find((x) => x.mark === 'FRONT-P1-GS-M-B')
    const front = wallOf(lay, 'Front')
    const inset = S.finHeight - GS.faces.verticalFaceFromFinTip
    expect(r.runningLength).toBeCloseTo(front.panels[0].width - 2 * inset, 12)
    expect(Math.abs(r.runningLength - 50.02631220376837)).toBeLessThan(0.013)
    expect(r.orientation).toBe('Square')
  })

  it('raked top stop: plumb cuts like the top receiver; verticals under it cut on the rake', () => {
    const t = cl.rows.find((x) => x.mark === 'LEFT-P1-GS-T-T')
    expect(t.position).toBe('Raked')
    expect(t.orientation).toBe('Height')
    expect(t.shortPoint).toBeCloseTo(t.runningLength, 9)
    const v = cl.rows.find((x) => x.mark === 'LEFT-P1-GS-T-L')
    expect(v.angle1).toBe(90)
    expect(v.angle2).toBeCloseTo(90 - (Math.atan(1 / 12) * 180) / Math.PI, 9)
  })
})

describe('which openings get glass stops', () => {
  const rowsOf = (cl, wall, panel) => cl.rows.filter((r) => r.part === 'ACE-339' && r.wallName === wall && r.panel === panel)
  const openings = (rows) => [...new Set(rows.map((r) => r.opening))].sort()

  it('default 2V fixed panel: knee and main openings, 4 stops each, none assumed', () => {
    const cl = computeCutList(computeLayout(supplierRoom(), S), SECTIONS_4SEASON)
    const rows = rowsOf(cl, 'Front', 1)
    expect(openings(rows)).toEqual(['knee', 'main'])
    expect(rows.length).toBe(8)
    expect(rows.every((r) => r.assumption == null)).toBe(true)
    expect(cl.rows.filter((r) => r.part === 'ACE-339').length).toBe(8 * 8)
  })

  it('solid panel: none; rectangular door: none; raked door: only above the header', () => {
    const cl = computeCutList(
      computeLayout(supplierRoom({ panels: { 1: 2, 2: 5, 3: 2 }, windows: { 2: [{ type: 'solid' }, null, null, null, null], 1: [null, { type: 'door' }] } }), S),
      SECTIONS_4SEASON,
    )
    expect(cl.blocked).toBeNull()
    expect(rowsOf(cl, 'Front', 1)).toEqual([])
    const door = rowsOf(cl, 'Right', 2)
    expect(openings(door)).toEqual(['above-door'])
    expect(door.length).toBe(4)
    const lay = computeLayout(supplierRoom({ windows: { 2: [{ type: 'door' }, null, null] } }), S)
    const front = wallOf(lay, 'Front')
    expect(front.panels[0].door).toBe(true)
    expect(rowsOf(computeCutList(lay, SECTIONS_4SEASON), 'Front', 1)).toEqual([])
  })

  it('slider / casement: the main opening is assumed, knee and transom are not', () => {
    const cl = computeCutList(
      computeLayout(supplierRoom({ panels: { 1: 2, 2: 6, 3: 2 }, windows: { 2: [{ type: 'slider', transom: true }, { type: 'casement', transom: false }, null, null, null, null] } }), S),
      SECTIONS_4SEASON,
    )
    for (const [panel, expected] of [[1, ['knee', 'main', 'transom']], [2, ['knee', 'main']]]) {
      const rows = rowsOf(cl, 'Front', panel)
      expect(openings(rows)).toEqual(expected)
      for (const r of rows) expect(r.assumption).toBe(r.opening === 'main' ? ASSUMED_SASH_STOPS : null)
    }
    expect(cl.notes.some((n) => n.startsWith(ASSUMED_SASH_STOPS))).toBe(true)
    // assumed pieces never merge with confirmed ones in the summary
    for (const g of summarizeCutList(cl.rows)) {
      const marks = cl.rows.filter((r) => g.marks.includes(r.mark))
      expect(new Set(marks.map((r) => r.assumption ?? '')).size).toBe(1)
    }
  })
})

describe('glass stops — output', () => {
  const lay = computeLayout(supplierRoom({ windows: { 2: [{ type: 'slider' }, null, null, null] } }), S) // 4 x 50.1": slider alone fits
  const cl = computeCutList(lay, SECTIONS_4SEASON)

  it('rules version 6; every stop has a unique mark and 3D mesh key', () => {
    expect(cl.rulesVersion).toBe(6)
    const gs = cl.rows.filter((r) => r.part === 'ACE-339')
    expect(new Set(gs.map((r) => r.mark)).size).toBe(gs.length)
    expect(new Set(cl.rows.map((r) => r.meshKey)).size).toBe(cl.rows.length)
  })

  it('the 3D model draws every glass stop of the cut list under its mesh key', () => {
    const { group } = buildSunroom(lay, SECTIONS_4SEASON)
    const keys = new Set()
    for (const wg of group.children) for (const o of wg.children) keys.add(`${wg.name}/${o.name}`)
    for (const r of cl.rows.filter((x) => x.part === 'ACE-339')) expect(keys.has(r.meshKey), r.meshKey).toBe(true)
  })

  it('export lists the assumption and the rules version', () => {
    expect(lay.errors).toEqual([])
    const bytes = buildCutListWorkbook(cl, { layout: lay, generatedAt: new Date('2026-01-01T00:00:00Z') })
    const text = new TextDecoder().decode(bytes) // stored (uncompressed) entries, inline strings
    const esc = (v) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    expect(text).toContain('>Assumption<')
    expect(text).toContain('>v6<')
    expect(text).toContain('FRONT-P1-GS-M-B')
    expect(text.includes(esc(ASSUMED_SASH_STOPS)) || text.includes(ASSUMED_SASH_STOPS)).toBe(true)
    const gs = computeGlassStops(lay, SECTIONS_4SEASON)
    expect(gs.problems).toEqual([])
  })

  it('blocks the export when an opening is too small for its stops', () => {
    // knee rail moved just above the bottom receiver: fits as a rail, leaves no room for stops
    const tight = supplierRoom({ sizes: { 2: [{ kneeTop: S.maleBody + S.finHeight + S.railBodyTop + 0.05 }] } })
    const l2 = computeLayout(tight, S)
    expect(l2.errors).toEqual([])
    const c2 = computeCutList(l2, SECTIONS_4SEASON)
    expect(c2.blocked).toMatch(/too small for their glass stops/)
    expect(() => buildCutListWorkbook(c2, {})).toThrow()
  })
})
