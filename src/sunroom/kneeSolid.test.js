/**
 * Solid knee fill (stored option kneeSolid, assumption SK-1). Additive: a plan without it must give
 * exactly the rows, the version label and the stored shape it gave before; a plan with it loses
 * only the knee opening's glass stops. Frame members, dimensions and widths never change.
 */
import { describe, expect, it } from 'vitest'
import { computeLayout, panelOption } from './layout.js'
import { SPEC_4SEASON as S, SECTIONS_4SEASON } from './spec4season.js'
import { computeCutList, CUTLIST_RULES_VERSION, CUTLIST_RULES_VERSION_SOLID_KNEE } from './cutlist.js'
import { panelRows, setRowType } from './rows.js'
import { choosePanelOption } from './panelOptions.js'
import { clonePlan, setPanelOption } from '../floorplan/geometry.js'
import { parseConfig, serializeConfig } from '../floorplan/saveLoad.js'
import { copySourceOf, pasteFormat, pasteTargets } from './copyFormat.js'
import { makeSelection } from './drill.js'

function room(windows = {}) {
  return {
    vertices: [{ x: 0, y: 0 }, { x: 216, y: 0 }, { x: 216, y: 144 }, { x: 0, y: 144 }],
    walls: [0, 1, 2, 3].map((i) => ({
      orientation: i % 2 ? 'v' : 'h', locked: false, house: i === 0,
      panels: { 1: 2, 2: 4, 3: 2 }[i] ?? null, windows: windows[i] ?? null, sizes: null,
    })),
    heights: { front: null, back: null },
  }
}
const FRONT = 2
const lay = (p) => computeLayout(p, S)
const cut = (p) => computeCutList(lay(p), SECTIONS_4SEASON)
const frontOf = (p) => lay(p).walls.find((w) => w.index === FRONT)
const strip = (cl) => cl.rows.map((r) => ({ ...r, item: undefined }))

describe('solid knee: stored option', () => {
  it('is stored only when true, and survives clonePlan', () => {
    const p = setPanelOption(room(), FRONT, 1, { type: 'fixed', transom: false, kneeSolid: true }, 4).plan
    expect(p.walls[FRONT].windows[1]).toEqual({ type: 'fixed', transom: false, kneeSolid: true })
    expect(clonePlan(p).walls[FRONT].windows[1].kneeSolid).toBe(true)
    const q = setPanelOption(p, FRONT, 1, { type: 'fixed', transom: false, kneeSolid: false }, 4).plan
    expect(q.walls[FRONT].windows[1]).toEqual({ type: 'fixed', transom: false }) // no kneeSolid key at all
  })

  it('a caller that only knows type / transom keeps the stored knee fill; solid and door clear it', () => {
    let p = setPanelOption(room(), FRONT, 1, { type: 'fixed', transom: false, kneeSolid: true }, 4).plan
    p = setPanelOption(p, FRONT, 1, { type: 'slider', transom: true }, 4).plan
    expect(p.walls[FRONT].windows[1].kneeSolid).toBe(true)
    p = setPanelOption(p, FRONT, 1, { type: 'solid', transom: false }, 4).plan
    expect(p.walls[FRONT].windows[1].kneeSolid).toBeUndefined()
    p = setPanelOption(p, FRONT, 1, { type: 'fixed', transom: false }, 4).plan
    expect(p.walls[FRONT].windows[1].kneeSolid).toBeUndefined() // not resurrected
  })

  it('save / load round trip keeps it; a non-boolean is rejected', () => {
    const p = setPanelOption(room(), FRONT, 1, { type: 'fixed', transom: false, kneeSolid: true }, 4).plan
    const back = parseConfig(serializeConfig(p))
    expect(back.ok).toBe(true)
    expect(back.plan.walls[FRONT].windows[1].kneeSolid).toBe(true)
    const file = JSON.parse(serializeConfig(p))
    file.plan.walls[FRONT].windows[1].kneeSolid = 'yes'
    const bad = parseConfig(JSON.stringify(file))
    expect(bad.ok).toBe(false)
    expect(bad.error).toMatch(/kneeSolid/)
    // a plan without it serialises exactly as before (no kneeSolid key anywhere)
    expect(serializeConfig(room())).not.toMatch(/kneeSolid/)
  })
})

describe('solid knee: layout and rows', () => {
  const p = setPanelOption(room(), FRONT, 1, { type: 'fixed', transom: false, kneeSolid: true }, 4).plan

  it('marks the panel and the knee row; dimensions and rails are the same as with glass', () => {
    const glass = frontOf(room())
    const solid = frontOf(p)
    expect(solid.panels[1].kneeSolid).toBe(true)
    expect(solid.panels[0].kneeSolid).toBe(false)
    expect(solid.panels.map((x) => [x.s0, x.s1, x.kneeTop])).toEqual(glass.panels.map((x) => [x.s0, x.s1, x.kneeTop]))
    const rows = panelRows(solid, solid.panels[1], S).rows
    expect(rows.find((r) => r.role === 'knee')).toMatchObject({ solid: true })
    expect(rows.find((r) => r.role === 'main')).toMatchObject({ solid: false })
  })

  it('setRowType(knee): glass / solid on window types only', () => {
    expect(setRowType({ type: 'slider', transom: true }, 'knee', 'solid').option).toEqual({ type: 'slider', transom: true, kneeSolid: true })
    expect(setRowType({ type: 'slider', transom: true }, 'knee', 'glass').option.kneeSolid).toBe(false)
    expect(setRowType({ type: 'solid', transom: false }, 'knee', 'solid').ok).toBe(false)
    expect(setRowType({ type: 'fixed', transom: false }, 'knee', 'plastic').ok).toBe(false)
    expect(setRowType({ type: 'fixed', transom: false }, 'transom', 'solid').ok).toBe(false) // other rows still refused
  })

  it('choosePanelOption with kneeSolid keeps the panel count and widths', () => {
    const r = choosePanelOption(room(), FRONT, 2, { type: 'fixed', transom: false, kneeSolid: true }, S)
    expect(r.ok).toBe(true)
    expect(frontOf(r.plan).count).toBe(frontOf(room()).count)
    expect(frontOf(r.plan).panels.map((x) => x.width)).toEqual(frontOf(room()).panels.map((x) => x.width))
  })

  it('a stored kneeSolid on a solid / door panel is not used', () => {
    const q = room({ [FRONT]: [null, { type: 'solid', transom: false, kneeSolid: true }] })
    expect(panelOption(q.walls[FRONT], 1, S)).toMatchObject({ type: 'solid', kneeSolid: false })
    const d = room({ [FRONT]: [null, { type: 'door', transom: false, kneeSolid: true }] })
    expect(panelOption(d.walls[FRONT], 1, S).kneeSolid).toBe(false)
  })
})

describe('solid knee: cut list', () => {
  const base = room()
  const withSolid = setPanelOption(room(), FRONT, 1, { type: 'fixed', transom: false, kneeSolid: true }, 4).plan

  it('a plan without a solid knee: same rows and the same v7 label as before', () => {
    const cl = cut(base)
    expect(cl.rulesVersion).toBe(CUTLIST_RULES_VERSION)
    expect(CUTLIST_RULES_VERSION).toBe(7)
    expect(cl.notes.some((n) => n.includes('SK-1'))).toBe(false)
    // a stored kneeSolid:false (never stored, but loaded from a hand-edited file) is identical
    const f = room({ [FRONT]: [{ type: 'fixed', transom: false, kneeSolid: false }] })
    expect(strip(cut(f)).length).toBe(strip(cl).length)
    expect(cut(f).rulesVersion).toBe(7)
  })

  it('a solid knee: v8, SK-1 note, only that panel\'s knee glass stops removed, frame rows identical', () => {
    const a = cut(base)
    const b = cut(withSolid)
    expect(b.rulesVersion).toBe(CUTLIST_RULES_VERSION_SOLID_KNEE)
    expect(b.notes.some((n) => n.startsWith('SK-1 (assumed)') && n.includes('panel 2'))).toBe(true)
    const frame = (cl) => cl.rows.filter((r) => r.part !== 'ACE-339').map((r) => [r.part, r.wall ?? r.panel, r.length, r.qty])
    expect(frame(b)).toEqual(frame(a))
    const stops = (cl) => cl.rows.filter((r) => r.part === 'ACE-339')
    const removed = stops(a).filter((r) => !stops(b).some((x) => x.meshKey === r.meshKey))
    expect(removed.length).toBeGreaterThan(0)
    for (const r of removed) {
      expect(r.opening).toBe('knee')
      expect(r.panel).toBe(2) // panel number, 1-based
    }
    expect(stops(b).length).toBe(stops(a).length - removed.length)
  })

  it('blocking behaviour is unchanged (still exportable)', () => {
    expect(cut(withSolid).ok).toBe(cut(base).ok)
  })
})

describe('solid knee: copy formatting', () => {
  const p = setPanelOption(room(), FRONT, 1, { type: 'fixed', transom: false, kneeSolid: true }, 4).plan

  it('copies the knee fill with the panel and pastes it (and a glass source resets it)', () => {
    const src = copySourceOf(makeSelection(FRONT, [1]), p, lay(p), S)
    expect(src.option.kneeSolid).toBe(true)
    expect(src.label).toMatch(/solid knee/)
    const t = pasteTargets(p, lay(p), src, S).find((x) => x.wall === FRONT && x.panel === 3)
    expect(t).toBeTruthy()
    const r = pasteFormat(p, t, src, S)
    expect(r.ok).toBe(true)
    expect(r.plan.walls[FRONT].windows[3].kneeSolid).toBe(true)
    expect(r.changes).toContain('solid knee')
    // copy a plain glass panel onto the solid-knee panel: back to glass
    const glassSrc = copySourceOf(makeSelection(FRONT, [0]), p, lay(p), S)
    expect(glassSrc.option.kneeSolid).toBe(false)
    const t0 = pasteTargets(p, lay(p), glassSrc, S).find((x) => x.wall === FRONT && x.panel === 1)
    const back = pasteFormat(p, t0, glassSrc, S)
    expect(back.ok).toBe(true)
    expect(back.plan.walls[FRONT].windows?.[1]?.kneeSolid).toBeUndefined()
  })
})
