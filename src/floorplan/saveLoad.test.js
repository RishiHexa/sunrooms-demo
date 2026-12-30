/**
 * Save / load of a configuration as JSON: what is saved comes back exactly, and a bad file is
 * refused with a message instead of reaching the editor.
 */
import { describe, expect, it } from 'vitest'
import { configFileName, CONFIG_FORMAT, CONFIG_VERSION, parseConfig, serializeConfig, validateConfig } from './saveLoad.js'
import { createDefaultPlan } from './defaults.js'
import { chamferCorner, clonePlan, setPanelCount, setPanelOption, setPanelSize, setRoomHeights, setHouseWall } from './geometry.js'
import { computeLayout } from '../sunroom/layout.js'
import { SPEC_4SEASON as S, SECTIONS_4SEASON } from '../sunroom/spec4season.js'
import { applyStudioRoof } from '../sunroom/studio.js'
import { computeCutList } from '../sunroom/cutlist.js'

const ok = (r) => {
  if (!r.ok) throw new Error(r.error)
  return r.plan
}
const saved = (plan, unit = 'in') => JSON.parse(serializeConfig(plan, unit, new Date('2026-12-07T10:00:00Z')))

/** A plan with a bit of everything: chamfers, panel count, types, transom, sizes, heights. */
function richPlan() {
  let p = createDefaultPlan()
  p.vertices = [{ x: 0, y: 0 }, { x: 150, y: 0 }, { x: 150, y: 110 }, { x: 0, y: 110 }]
  p = ok(chamferCorner(p, 2, 18))
  p = ok(setPanelCount(p, 2, 3))
  p = ok(setPanelOption(p, 2, 0, { type: 'slider', transom: true }, 3))
  p = ok(setPanelOption(p, 2, 1, { type: 'door', transom: false }, 3))
  p = ok(setPanelSize(p, 2, 2, { width: 36, kneeTop: 24 }, 3))
  p = ok(setRoomHeights(p, 90, 110))
  return p
}

describe('serializeConfig', () => {
  it('writes a versioned, readable file', () => {
    const f = saved(createDefaultPlan(), 'mm')
    expect(f.format).toBe(CONFIG_FORMAT)
    expect(f.version).toBe(CONFIG_VERSION)
    expect(f.unit).toBe('mm')
    expect(f.savedAt).toBe('2026-12-07T10:00:00.000Z')
    expect(f.plan.vertices).toHaveLength(4)
  })
  it('names the download after the date', () => {
    expect(configFileName(new Date(2026, 11, 7))).toBe('sunroom-2026-12-07.json')
  })
})

describe('round trip', () => {
  it('restores the default plan exactly', () => {
    const p = createDefaultPlan()
    const res = parseConfig(serializeConfig(p, 'in'))
    expect(res.ok).toBe(true)
    expect(res.plan).toEqual(clonePlan(p))
    expect(res.unit).toBe('in')
  })

  it('restores a plan with chamfers, panel options, sizes and heights, and the same layout', () => {
    const p = richPlan()
    const res = parseConfig(serializeConfig(p, 'mm'))
    expect(res.ok).toBe(true)
    expect(res.unit).toBe('mm')
    expect(res.plan).toEqual(clonePlan(p))
    expect(computeLayout(res.plan, S)).toEqual(computeLayout(p, S))
    expect(computeCutList(computeLayout(res.plan, S), SECTIONS_4SEASON)).toEqual(computeCutList(computeLayout(p, S), SECTIONS_4SEASON))
  })

  it('restores an A-frame roof (stored key "studio"; a single-slope plan stays without a roof key)', () => {
    const studio = ok(applyStudioRoof(createDefaultPlan(), S))
    const res = parseConfig(serializeConfig(studio))
    expect(res.plan.roof?.style).toBe('studio')
    expect(res.plan).toEqual(clonePlan(studio))
    expect('roof' in parseConfig(serializeConfig(createDefaultPlan())).plan).toBe(false)
  })

  it('a file saved before the A-frame rename (roof style "studio", 2026-12-07) still opens as the A-frame', () => {
    // Verbatim shape of a v1 file written by the app on 2026-12-07, when this room was called Studio.
    // The stored key 'studio' must keep meaning the A-frame (gable, peaked front): see geometry.js.
    const text = JSON.stringify({
      format: 'sunroom-config', version: 1, savedAt: '2026-12-07T10:00:00.000Z', unit: 'in',
      plan: {
        vertices: [{ x: 0, y: 0 }, { x: 192, y: 0 }, { x: 192, y: 144 }, { x: 96, y: 144 }, { x: 0, y: 144 }],
        walls: [
          { orientation: 'h', locked: false, house: true, panels: null, windows: null, sizes: null },
          { orientation: 'v', locked: false, house: false, panels: null, windows: null, sizes: null },
          { orientation: 'h', locked: false, house: false, panels: null, windows: null, sizes: null },
          { orientation: 'h', locked: false, house: false, panels: null, windows: null, sizes: null },
          { orientation: 'v', locked: false, house: false, panels: null, windows: null, sizes: null },
        ],
        heights: { front: null, back: null },
        roof: { style: 'studio', eave: null, pitch: null },
      },
    })
    const res = parseConfig(text)
    expect(res.ok).toBe(true)
    expect(res.plan.roof).toEqual({ style: 'studio', eave: null, pitch: null })
    const lay = computeLayout(res.plan, S)
    expect(lay.ok).toBe(true)
    // A-frame geometry: level side walls at the 96" eave, 120" ridge on a 192" front (M40294)
    expect(lay.house.style).toBe('studio')
    expect(lay.house.eaveHeight).toBe(96)
    expect(lay.house.ridgeHeight).toBeCloseTo(120, 9)
    expect(lay.studio.peakJoints).toHaveLength(1)
    expect(lay.studio.ids).toEqual(['AF-1', 'AF-2'])
    // saving it again writes the same key
    expect(JSON.parse(serializeConfig(res.plan)).plan.roof.style).toBe('studio')
  })

  it('restores the house wall choice and length locks', () => {
    const p = ok(setHouseWall(createDefaultPlan(), 1))
    p.walls[2].locked = true
    const res = parseConfig(serializeConfig(p))
    expect(res.plan.walls.map((w) => w.house)).toEqual(p.walls.map((w) => !!w.house))
    expect(res.plan.walls.map((w) => w.locked)).toEqual([false, false, true, false])
  })

  it('restores the frame and roof colour (but not ambient occlusion)', () => {
    const text = serializeConfig(createDefaultPlan(), 'in', new Date(), { frame: 'bronze', roof: 'slate', ao: false })
    expect(JSON.parse(text).look).toEqual({ frame: 'bronze', roof: 'slate' })
    expect(parseConfig(text).look).toEqual({ frame: 'bronze', roof: 'slate' })
  })

  it('a file without colours (older, or saved without a look) loads with look = null', () => {
    expect('look' in saved(createDefaultPlan())).toBe(false)
    expect(parseConfig(serializeConfig(createDefaultPlan())).look).toBeNull()
  })

  it('an unknown finish falls back to the default instead of refusing the file', () => {
    const f = saved(createDefaultPlan())
    f.look = { frame: 'chartreuse', roof: 'slate' }
    expect(validateConfig(f).look).toEqual({ frame: 'white', roof: 'slate' })
    f.look = 'bronze'
    expect(validateConfig(f).ok).toBe(false)
  })

  it('does not alias the saved plan', () => {
    const p = createDefaultPlan()
    const res = parseConfig(serializeConfig(p))
    res.plan.vertices[0].x = 99
    expect(p.vertices[0].x).toBe(0)
  })
})

describe('refusing a bad file', () => {
  const err = (text) => {
    const r = typeof text === 'string' ? parseConfig(text) : validateConfig(text)
    expect(r.ok).toBe(false)
    return r.error
  }

  it('not JSON / not ours', () => {
    expect(err('')).toMatch(/not valid JSON/)
    expect(err('{oops')).toMatch(/not valid JSON/)
    expect(err('[]')).toMatch(/not a sunroom configuration/)
    expect(err('null')).toMatch(/not a sunroom configuration/)
    expect(err('{"hello":1}')).toMatch(/not a sunroom configuration/)
  })

  it('a newer file version', () => {
    const f = saved(createDefaultPlan())
    f.version = CONFIG_VERSION + 1
    expect(err(f)).toMatch(/newer version/)
    f.version = 'x'
    expect(err(f)).toMatch(/version/)
  })

  it('a damaged plan', () => {
    const mk = (fn) => {
      const f = saved(createDefaultPlan())
      fn(f.plan)
      return f
    }
    expect(err(mk((p) => delete p.vertices))).toMatch(/no floor plan/)
    expect(err(mk((p) => (p.vertices = p.vertices.slice(0, 2))))).toMatch(/at least|between 3/)
    expect(err(mk((p) => p.walls.pop()))).toMatch(/does not match/)
    expect(err(mk((p) => (p.vertices[1].x = 'wide')))).toMatch(/Corner 2/)
    expect(err(mk((p) => (p.vertices[1].x = null)))).toMatch(/Corner 2/)
    expect(err(mk((p) => (p.walls[0].orientation = 'diagonal')))).toMatch(/orientation/)
    expect(err(mk((p) => (p.walls[0].locked = 'yes')))).toMatch(/locked/)
    expect(err(mk((p) => (p.walls[2].panels = 0)))).toMatch(/panel count/)
    expect(err(mk((p) => (p.walls[2].panels = 2.5)))).toMatch(/panel count/)
    expect(err(mk((p) => (p.walls[2].windows = [{ type: 'trapdoor' }])))).toMatch(/unknown panel type/)
    expect(err(mk((p) => (p.walls[2].sizes = [{ width: -4 }])))).toMatch(/greater than 0/)
    expect(err(mk((p) => (p.walls[2].sizes = [{ width: '4' }])))).toMatch(/numbers/)
    expect(err(mk((p) => (p.heights = { front: 0, back: null })))).toMatch(/heights/)
    expect(err(mk((p) => (p.roof = { style: 'dome' })))).toMatch(/roof style/)
    expect(err(mk((p) => (p.roof = { style: 'studio', pitch: -1 })))).toMatch(/pitch/)
  })

  it('a plan that breaks the editor rules (crossing walls)', () => {
    const f = saved(createDefaultPlan())
    f.plan.vertices = [{ x: 0, y: 0 }, { x: 80, y: 55 }, { x: 80, y: 0 }, { x: 0, y: 55 }] // bow-tie
    expect(err(f)).toMatch(/not valid/)
  })

  it("an older file's 'h' / 'v' walls load, with the retired orientation cleared", () => {
    const f = saved(createDefaultPlan())
    f.plan.walls.forEach((w, i) => (w.orientation = i % 2 ? 'v' : 'h'))
    const r = validateConfig(f)
    expect(r.ok).toBe(true)
    expect(r.plan.walls.map((w) => w.orientation)).toEqual([null, null, null, null])
    expect(r.plan.vertices).toEqual(createDefaultPlan().vertices)
  })

  it('drops unknown keys instead of carrying them into the plan', () => {
    const f = saved(createDefaultPlan())
    f.plan.walls[0].evil = '<script>'
    f.plan.extra = 1
    const r = validateConfig(f)
    expect(r.ok).toBe(true)
    expect(r.plan.extra).toBeUndefined()
    expect(r.plan.walls[0].evil).toBeUndefined()
  })

  it('an unknown unit falls back to inches', () => {
    const f = saved(createDefaultPlan())
    f.unit = 'furlongs'
    expect(validateConfig(f).unit).toBe('in')
  })
})
