/**
 * The framed floor through the rest of the app: stored plan (set / clone / save / share), the 3D
 * build (floor group, house wall to grade, explode), the parts workbook and the drawing set.
 */
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { computeLayout } from './layout.js'
import { SPEC_4SEASON as S, SECTIONS_4SEASON } from './spec4season.js'
import { buildSunroom, disposeGroup } from './build3d.js'
import { prepareExplode, applyExplode, EXPLODE_IN } from './explode.js'
import { computeCutList } from './cutlist.js'
import { buildCutListWorkbook, floorSheet } from './cutlistExport.js'
import { buildReport } from './report/buildReport.js'
import { computeRoof } from './roofPanels.js'
import { clonePlan, setFloor } from '../floorplan/geometry.js'
import { parseConfig, serializeConfig } from '../floorplan/saveLoad.js'
import { decodeShare, encodeShare } from '../floorplan/shareLink.js'
import { createDefaultPlan } from '../floorplan/defaults.js'

const rect = (w, d) => {
  const p = createDefaultPlan()
  p.vertices = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: d }, { x: 0, y: d }]
  p.walls[1].panels = 2
  p.walls[2].panels = 4
  p.walls[3].panels = 2
  return p
}
const withFloor = (p, f = {}) => {
  const r = setFloor(p, f)
  if (!r.ok) throw new Error(r.error)
  return r.plan
}

describe('stored floor', () => {
  it('setFloor turns it on / off; plans without a floor keep their shape', () => {
    const p = rect(216, 144)
    expect('floor' in clonePlan(p)).toBe(false)
    const on = withFloor(p)
    expect(on.floor).toEqual({ aboveGrade: null, finish: null })
    expect('floor' in setFloor(on, null).plan).toBe(false)
    expect(setFloor(p, { aboveGrade: -1 }).ok).toBe(false)
    expect(setFloor(p, { finish: 'carpet' }).ok).toBe(false)
  })

  it('save / load and share link round trip', async () => {
    const p = withFloor(rect(216, 144), { aboveGrade: 42, finish: 'none' })
    const back = parseConfig(serializeConfig(p))
    expect(back.ok).toBe(true)
    expect(back.plan.floor).toEqual({ aboveGrade: 42, finish: 'none' })
    const shared = await decodeShare(await encodeShare(p, 'in', null))
    expect(shared.plan.floor).toEqual({ aboveGrade: 42, finish: 'none' })
    const bad = JSON.parse(serializeConfig(p))
    bad.plan.floor.finish = 'carpet'
    expect(parseConfig(JSON.stringify(bad)).ok).toBe(false)
    // no floor: the file has no floor key at all
    expect(JSON.parse(serializeConfig(rect(216, 144))).plan.floor).toBeUndefined()
  })
})

describe('3D', () => {
  it('builds the floor group below the walls; the house wall reaches grade', () => {
    const layout = computeLayout(withFloor(rect(216, 144)), S)
    expect(layout.ok).toBe(true)
    const { group } = buildSunroom(layout, SECTIONS_4SEASON)
    const floor = group.children.find((c) => c.name === 'floor')
    expect(floor).toBeTruthy()
    const count = (n) => floor.children.filter((m) => m.name === n).length
    expect(count('floor-joist')).toBe(13)
    expect(count('floor-end-joist')).toBe(4)
    expect(count('floor-blocking')).toBe(28)
    expect(count('floor-hanger')).toBe(30)
    expect(count('floor-pile')).toBe(4)
    expect(count('floor-beam')).toBe(3)
    const box = new THREE.Box3().setFromObject(floor)
    expect(box.max.y).toBeCloseTo(0, 6) // finished floor = where the walls stand
    for (const m of floor.children) {
      const b = new THREE.Box3().setFromObject(m)
      expect(Number.isFinite(b.min.x + b.max.x + b.min.y + b.max.y + b.min.z + b.max.z)).toBe(true)
      expect(b.min.x).toBeGreaterThan(-6)
      expect(b.max.x).toBeLessThan(216 + 6)
      expect(b.min.z).toBeGreaterThan(-6)
      expect(b.max.z).toBeLessThan(144 + 6)
    }
    const house = group.children.find((c) => c.name === 'house-wall')
    expect(new THREE.Box3().setFromObject(house).min.y).toBeCloseTo(-36, 6)

    // explode: the oak finish moves up by the supplier's exp_fin, the framing stays
    prepareExplode(group, layout)
    applyExplode(group, 1)
    const finish = floor.children.find((m) => m.name === 'floor-finish')
    const joist = floor.children.find((m) => m.name === 'floor-joist')
    expect(finish.position.y - finish.userData.explode.base.y).toBeCloseTo(EXPLODE_IN.floorFinish, 6)
    expect(joist.userData.explode).toBeUndefined() // framing is not moved
    disposeGroup(group)
  })

  it('no stored floor options: the framed floor is still built, with the defaults', () => {
    const layout = computeLayout(rect(216, 144), S)
    const { group } = buildSunroom(layout, SECTIONS_4SEASON)
    expect(group.children.some((c) => c.name === 'floor')).toBe(true)
    const house = group.children.find((c) => c.name === 'house-wall')
    expect(new THREE.Box3().setFromObject(house).min.y).toBeLessThan(-1)
    disposeGroup(group)
  })
})

describe('exports', () => {
  it('parts workbook always gets a Floor sheet', () => {
    const p = withFloor(rect(216, 144))
    const layout = computeLayout(p, S)
    const sheet = floorSheet(p)
    expect(sheet.name).toBe('Floor')
    expect(sheet.rows.some((r) => r[1] === 'Joist' && r[3] === 13)).toBe(true)
    expect(floorSheet(rect(216, 144)).name).toBe('Floor') // defaults when nothing is stored
    const cl = computeCutList(layout, SECTIONS_4SEASON)
    const bytes = buildCutListWorkbook(cl, { layout })
    const raw = new TextDecoder('latin1').decode(bytes)
    expect(raw).toContain('name="Floor"')
  })

  it('drawing set gets the floor framing plan and section sheets', () => {
    const p = withFloor(rect(216, 144))
    const layout = computeLayout(p, S)
    const r = buildReport({ layout, roof: computeRoof(layout, SECTIONS_4SEASON), unit: 'in', generatedAt: new Date(2026, 11, 18) })
    const titles = r.sheets.map((s) => s.title)
    expect(titles).toContain('Floor framing plan')
    expect(titles).toContain('Floor section & materials')
    const plain = buildReport({ layout: computeLayout(rect(216, 144), S), unit: 'in', generatedAt: new Date(2026, 11, 18) })
    expect(plain.sheets.some((s) => s.title.startsWith('Floor framing'))).toBe(true) // every room has the floor
    // mm drawings too
    expect(buildReport({ layout, unit: 'mm', generatedAt: new Date(2026, 11, 18) }).pages).toBe(r.pages)
  })
})
