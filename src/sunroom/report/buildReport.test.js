/**
 * Drawing set (PDF): builds for the room shapes the app makes, has the sheets it promises (one
 * elevation per wall), and refuses a layout with errors.
 */
import { describe, expect, it } from 'vitest'
import { computeLayout } from '../layout.js'
import { SPEC_4SEASON as S, SECTIONS_4SEASON } from '../spec4season.js'
import { computeRoof } from '../roofPanels.js'
import { applyStudioRoof } from '../studio.js'
import { createDefaultPlan } from '../../floorplan/defaults.js'
import { buildReport, reportFileName } from './buildReport.js'
import { orderedWalls } from '../wallNumbers.js'

const W = (o) => ({ orientation: 'h', locked: false, house: false, panels: null, windows: null, sizes: null, ...o })
const doorRoom = () => ({
  vertices: [{ x: 0, y: 0 }, { x: 216, y: 0 }, { x: 216, y: 144 }, { x: 0, y: 144 }],
  walls: [W({ house: true }), W({ orientation: 'v' }), W({ panels: 4, windows: [{ type: 'fixed', transom: true }, { type: 'door' }, { type: 'slider', transom: false }] }), W({ orientation: 'v' })],
  heights: { front: null, back: null },
})
const room45 = () => ({
  vertices: [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 100 }, { x: 170, y: 130 }, { x: 30, y: 130 }, { x: 0, y: 100 }],
  walls: [W({ house: true }), W({ orientation: 'v' }), W({ orientation: 'd' }), W(), W({ orientation: 'd' }), W({ orientation: 'v' })],
  heights: { front: null, back: null },
})
const studio = () => {
  const p = createDefaultPlan()
  p.vertices = [{ x: 0, y: 0 }, { x: 192, y: 0 }, { x: 192, y: 144 }, { x: 0, y: 144 }]
  const r = applyStudioRoof(p, S)
  if (!r.ok) throw new Error(r.error)
  return r.plan
}

const DATE = new Date(2026, 11, 7, 9, 5)
function report(plan, unit = 'in') {
  const layout = computeLayout(plan, S)
  expect(layout.ok, layout.errors?.[0]?.message).toBe(true)
  const r = buildReport({ layout, roof: computeRoof(layout, SECTIONS_4SEASON), unit, generatedAt: DATE })
  const raw = new TextDecoder('latin1').decode(r.bytes)
  // page text is written as <hex> Tj: decode it for the assertions
  const text = [...raw.matchAll(/<([0-9a-fA-F]*)> Tj/g)].map((m) => m[1].replace(/../g, (h) => String.fromCharCode(parseInt(h, 16)))).join('\n')
  return { layout, ...r, raw, text }
}
const titles = (r) => r.sheets.map((s) => s.title)

describe('drawing set', () => {
  const cases = { default: createDefaultPlan, door: doorRoom, corner45: room45, studio }
  for (const [name, make] of Object.entries(cases)) {
    it(`builds for the ${name} room, one elevation per wall`, () => {
      const r = report(make())
      expect(r.raw.startsWith('%PDF-')).toBe(true)
      expect(r.pages).toBe(r.sheets.length)
      expect((r.raw.match(/\/Type \/Page\b/g) ?? []).length).toBe(r.pages)
      const t = titles(r)
      expect(t[0]).toBe('Sunroom overview')
      expect(t[1]).toBe('Floor plan')
      expect(t[2]).toBe('Roof plan')
      expect(t[3]).toBe('Roof section')
      const walls = orderedWalls(r.layout.walls)
      expect(t.filter((x) => /^Wall \d+ — .* · Exterior elevation$/.test(x))).toHaveLength(walls.length)
      expect(t).toContain('Parts & profiles')
      expect(t.some((x) => x.startsWith('Connection detail A'))).toBe(true)
      expect(t).toContain('Cut list (wall frame)')
      expect(t[t.length - 1]).toBe('Notes & assumptions')
    })
  }

  it('draws the 45° corner detail and flags its assumed allowance', () => {
    const r = report(room45())
    expect(titles(r).some((x) => /Connection detail [A-Z] — 45° corner/.test(x))).toBe(true)
    expect(r.text).toContain('A45-1')
  })

  it('draws the roof plan and section from the roof result, every panel scheduled', () => {
    for (const make of [createDefaultPlan, studio]) {
      const r = report(make())
      const roof = computeRoof(r.layout, SECTIONS_4SEASON)
      expect(r.text).toContain('Panel schedule')
      expect(r.text).toContain('panel length (along slope)')
      for (const p of roof.panels) expect(r.text).toContain(roof.style === 'studio' ? `RP${p.index}L` : `RP${p.index}`)
      expect(r.text).toContain(String(parseFloat(roof.panel.length.toFixed(4))))
      expect(r.text).toContain(String(parseFloat(roof.footprint.span.toFixed(4))))
    }
  })

  it('computes the roof itself when none is passed, and reports a roof that cannot be laid out', () => {
    const layout = computeLayout(createDefaultPlan(), S)
    const r = buildReport({ layout, generatedAt: DATE })
    expect(r.sheets.map((s) => s.title)).toContain('Roof plan')
    const bad = { ...computeRoof(layout, SECTIONS_4SEASON), panel: null, error: 'The roof panel width must be greater than 0.' }
    const r2 = buildReport({ layout, roof: bad, generatedAt: DATE })
    expect(r2.sheets.map((s) => s.title)).toContain('Roof')
    expect(r2.sheets.map((s) => s.title)).not.toContain('Roof plan')
  })

  it('places the lean-to section panel from the low end to the back channel set-back', async () => {
    const { roofSectionGeometry } = await import('./roof.js')
    const layout = computeLayout(createDefaultPlan(), S)
    const roof = computeRoof(layout, SECTIONS_4SEASON)
    const g = roofSectionGeometry(layout, roof, SECTIONS_4SEASON)
    expect(g.lo[0]).toBeCloseTo(layout.house.depth + roof.overhang.front, 9)
    expect(g.hi[0]).toBeCloseTo(SECTIONS_4SEASON.roofPanelTopFromHouse, 9)
    expect(Math.hypot(g.hi[0] - g.lo[0], g.hi[1] - g.lo[1])).toBeCloseTo(roof.panel.length, 9)
  })

  it('writes millimetres when the unit is mm', () => {
    const r = report(doorRoom(), 'mm')
    expect(r.text).toContain('Dimensions in millimetres')
    expect(r.text).toContain('5486.4') // 216" wall
  })

  it('refuses a layout with errors, and one without a house wall', () => {
    const layout = computeLayout(doorRoom(), S)
    expect(() => buildReport({ layout: { ...layout, ok: false, errors: [{ message: 'bad' }] } })).toThrow(/errors: bad/)
    expect(() => buildReport({ layout: { ...layout, house: null } })).toThrow(/house/)
  })

  it('names the file by date and time', () => {
    expect(reportFileName(DATE)).toBe('sunroom-drawings-2026-12-07-0905.pdf')
  })
})
