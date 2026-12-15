/**
 * Viewer look (look.js): surface maps and finish colours are visual only. Dressing the 3D model
 * must not move any vertex or change the parts list, and every prism mesh carries finite UVs.
 */
import { describe, expect, it } from 'vitest'
import { computeLayout } from './layout.js'
import { SPEC_4SEASON as S, SECTIONS_4SEASON } from './spec4season.js'
import { computeCutList } from './cutlist.js'
import { buildSunroom } from './build3d.js'
import { createDefaultPlan } from '../floorplan/defaults.js'
import { DEFAULT_LOOK, FRAME_FINISHES, ROOF_FINISHES, applyFinish, dressModel, normalizeLook } from './look.js'

const lay = computeLayout(createDefaultPlan(), S)

const positions = (group) => {
  const out = []
  group.traverse((o) => o.isMesh && out.push([o.name, Float32Array.from(o.geometry.attributes.position.array)]))
  return out
}

describe('look', () => {
  it('normalizeLook: unknown or missing keys fall back to the defaults', () => {
    expect(normalizeLook(null)).toEqual(DEFAULT_LOOK)
    expect(normalizeLook({ frame: 'chartreuse', roof: 'bronze' })).toEqual({ frame: 'white', roof: 'bronze' })
    // looks stored before AO was removed still carry an `ao` key: it is dropped
    expect(normalizeLook({ frame: 'black', roof: 'slate', ao: false })).toEqual({ frame: 'black', roof: 'slate' })
  })

  it('every prism mesh has one finite UV per vertex', () => {
    const { group } = buildSunroom(lay, SECTIONS_4SEASON)
    let meshes = 0
    group.traverse((o) => {
      if (!o.isMesh || o.name === 'house-wall') return
      meshes++
      const { position, uv } = o.geometry.attributes
      expect(uv, o.name).toBeDefined()
      expect(uv.count).toBe(position.count)
      expect([...uv.array].every(Number.isFinite), o.name).toBe(true)
    })
    expect(meshes).toBeGreaterThan(50)
  })

  it('dressing and recolouring move no vertex and leave the cut list unchanged', () => {
    const before = computeCutList(lay, SECTIONS_4SEASON)
    const { group } = buildSunroom(lay, SECTIONS_4SEASON)
    const pos0 = positions(group)
    dressModel(group, { frame: 'bronze', roof: 'slate' })
    applyFinish(group, { frame: 'black', roof: 'sandstone' })
    expect(positions(group)).toEqual(pos0)
    expect(computeCutList(lay, SECTIONS_4SEASON)).toEqual(before)
  })

  it('applies the finish colours; the ceiling (bottom skin) stays white', () => {
    const { group } = buildSunroom(lay, SECTIONS_4SEASON)
    dressModel(group, { frame: 'bronze', roof: 'slate' })
    const mats = group.userData.lookMaterials
    const hex = (name) => mats.get(name).color.getHex()
    expect(hex('aluminum')).toBe(FRAME_FINISHES.find((f) => f.key === 'bronze').color)
    expect(hex('roofSkinTop')).toBe(ROOF_FINISHES.find((f) => f.key === 'slate').color)
    expect(hex('roofSkin')).toBe(0xf7f7f5)
    let top = 0
    let bottom = 0
    group.traverse((o) => {
      if (!o.isMesh) return
      if (o.name.endsWith('-skin-top')) top += o.material.name === 'roofSkinTop' ? 1 : -1000
      if (o.name.endsWith('-skin-bottom')) bottom += o.material.name === 'roofSkin' ? 1 : -1000
    })
    expect(top).toBeGreaterThan(0)
    expect(bottom).toBeGreaterThan(0)
  })

  it('generates valid normal and AO maps', () => {
    const a = buildSunroom(lay, SECTIONS_4SEASON).group
    dressModel(a)
    const mats = a.userData.lookMaterials
    // metals (frame, roof skin) carry AO / roughness only; a normal map there reads as paint
    for (const name of ['aluminum', 'roofSkin', 'roofSkinTop']) expect(mats.get(name), name).toBeDefined()
    for (const name of ['aluminum', 'channel', 'sash', 'roofSkin', 'roofSkinTop']) {
      if (!mats.get(name)) continue // not every build has every part (e.g. no sashes on fixed walls)
      expect(mats.get(name).normalMap, name).toBeNull()
      const roof = name.startsWith('roofSkin')
      // roof skins keep their emboss AO; the frame is deliberately plain (no maps, streaks smeared along members)
      if (roof) expect(mats.get(name).aoMap, name).toBeTruthy()
      else {
        expect(mats.get(name).aoMap, name).toBeNull()
        expect(mats.get(name).roughnessMap, name).toBeNull()
      }
      expect(mats.get(name).metalness, name).toBeGreaterThan(roof ? 0.8 : 0.6)
    }
    const m = mats.get('house') ?? mats.get('wood')
    expect(m.normalMap.image.width).toBe(512)
    // a normal map texel is a unit vector pointing out of the surface (z > 0)
    const d = m.normalMap.image.data
    for (let i = 0; i < d.length; i += 4 * 997) expect(d[i + 2]).toBeGreaterThan(127)
  })
})
