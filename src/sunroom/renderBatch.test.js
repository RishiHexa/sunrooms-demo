import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { HIGHLIGHT_LOOK, ModelBatches, STATE, bakeGeometry, highlightMaterial, mergeStatic } from './renderBatch.js'
import { buildSunroom } from './build3d.js'
import { dressModel } from './look.js'
import { computeLayout } from './layout.js'
import { SECTIONS_4SEASON, SPEC_4SEASON } from './spec4season.js'
import { createDefaultPlan } from '../floorplan/defaults.js'

const triCount = (geo) => (geo.index ? geo.index.count : geo.attributes.position.count) / 3

/** World-space triangles of a mesh, as sorted strings (order-free comparison). */
function worldTris(geo, matrix) {
  const p = geo.attributes.position
  const idx = geo.index ? Array.from({ length: geo.index.count }, (_, i) => geo.index.getX(i)) : Array.from({ length: p.count }, (_, i) => i)
  const v = new THREE.Vector3()
  const out = []
  for (let i = 0; i < idx.length; i += 3) {
    // merged buffers are float32: round the reference the same way before comparing
    const tri = [0, 1, 2].map((k) => v.fromBufferAttribute(p, idx[i + k]).applyMatrix4(matrix).toArray().map((x) => Math.fround(x).toFixed(3)).join(','))
    out.push(tri.join(' '))
  }
  return out
}

function sunroom(w = 160, d = 120) {
  const plan = createDefaultPlan()
  plan.vertices = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: d }, { x: 0, y: d }]
  const layout = computeLayout(plan, SPEC_4SEASON)
  const { group } = buildSunroom(layout, SECTIONS_4SEASON)
  dressModel(group)
  group.updateMatrixWorld(true)
  return group
}

describe('bakeGeometry', () => {
  it('transforms positions and normals, keeps the triangle count', () => {
    const geo = new THREE.BoxGeometry(2, 4, 6)
    const m = new THREE.Matrix4().compose(new THREE.Vector3(10, 0, -5), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.7, 0)), new THREE.Vector3(1, 1, 1))
    const b = bakeGeometry(geo, m)
    expect(b.index.length / 3).toBe(triCount(geo))
    const v = new THREE.Vector3().fromBufferAttribute(geo.attributes.position, 5).applyMatrix4(m)
    expect(b.attrs.get('position').array[15]).toBeCloseTo(v.x, 5)
    const n = b.attrs.get('normal').array
    for (let i = 0; i < n.length; i += 3) expect(Math.hypot(n[i], n[i + 1], n[i + 2])).toBeCloseTo(1, 5)
  })

  it('reverses the winding under a mirroring matrix', () => {
    const geo = new THREE.PlaneGeometry(1, 1)
    const b = bakeGeometry(geo, new THREE.Matrix4().makeScale(-1, 1, 1))
    expect(Array.from(b.index.slice(0, 3))).toEqual([geo.index.getX(0), geo.index.getX(2), geo.index.getX(1)])
  })
})

describe('ModelBatches on a built sunroom', () => {
  it('draws every mesh once, in place, with far fewer meshes', () => {
    const model = sunroom()
    const meshes = []
    model.traverse((o) => o.isMesh && meshes.push(o))
    const before = meshes.map((m) => ({ m, geo: m.geometry, mat: m.material, ud: JSON.stringify(m.userData), tris: worldTris(m.geometry, m.matrixWorld) }))

    const mb = new ModelBatches()
    mb.build(meshes)
    const materials = new Set(meshes.map((m) => m.material))
    expect(mb.batches.length).toBeLessThanOrEqual(materials.size)
    expect(mb.batches.length).toBeLessThan(meshes.length / 5)
    expect(mb.drawnMeshCount).toBe(meshes.length)

    // same triangles, in world space, per material
    for (const mat of materials) {
      const want = before.filter((b) => b.mat === mat).flatMap((b) => b.tris).sort()
      const got = mb.batches.filter((b) => b.base === mat).flatMap((b) => worldTris(b.mesh.geometry, new THREE.Matrix4())).sort()
      expect(got).toEqual(want)
    }
    // the built model itself is untouched
    for (const b of before) {
      expect(b.m.geometry).toBe(b.geo)
      expect(b.m.material).toBe(b.mat)
      expect(JSON.stringify(b.m.userData)).toBe(b.ud)
    }
    // glass casts no shadow, as built
    for (const b of mb.batches) expect(b.mesh.castShadow).toBe(meshes.find((m) => m.material === b.base).castShadow)
    mb.dispose()
  }, 30000) // ~2 s alone (triangle-by-triangle comparison); slower when the whole suite runs in parallel

  it('writes highlight states per member range only', () => {
    const model = sunroom(81, 55)
    const meshes = []
    model.traverse((o) => o.isMesh && meshes.push(o))
    const mb = new ModelBatches()
    mb.build(meshes)
    const target = meshes.find((m) => m.name.endsWith('-receiver-top'))
    mb.setStates((m) => (m === target ? STATE.drill : STATE.base))
    for (const b of mb.batches) {
      for (const { mesh, start, count } of b.members) {
        const want = mesh === target ? STATE.drill : STATE.base
        expect(b.state[start]).toBe(want)
        expect(b.state[start + count - 1]).toBe(want)
      }
      const total = b.members.reduce((s, x) => s + x.count, 0)
      expect(total).toBe(b.state.length)
    }
    mb.dispose()
  })

  it('reuses baked geometry while the world matrix is unchanged, re-bakes when it moves', () => {
    const model = sunroom(81, 55)
    const meshes = []
    model.traverse((o) => o.isMesh && meshes.push(o))
    const mb = new ModelBatches()
    const first = mb.bake(meshes[0])
    expect(mb.bake(meshes[0])).toBe(first)
    meshes[0].position.x += 5
    model.updateMatrixWorld(true)
    const moved = mb.bake(meshes[0])
    expect(moved).not.toBe(first)
    expect(moved.attrs.get('position').array[0]).toBeCloseTo(first.attrs.get('position').array[0] + 5, 4)
    // back to the first placement (exploded -> assembled): still cached
    meshes[0].position.x -= 5
    model.updateMatrixWorld(true)
    expect(mb.bake(meshes[0])).toBe(first)
    mb.dispose()
  })

  it('patches the batch shader (state attribute, emissive and tint) for the materials in use', () => {
    const model = sunroom(81, 55)
    const meshes = []
    model.traverse((o) => o.isMesh && meshes.push(o))
    const mb = new ModelBatches()
    mb.build(meshes)
    for (const b of mb.batches) {
      const mat = b.mesh.material
      const lib = THREE.ShaderLib[mat.isMeshPhysicalMaterial ? 'physical' : 'standard']
      const shader = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader }
      mat.onBeforeCompile(shader)
      expect(shader.vertexShader).toContain('vBatchState = aState;')
      expect(shader.fragmentShader).toContain('totalEmissiveRadiance = uBatchEmissive[ batchState - 1 ];')
      expect(shader.fragmentShader.includes('uBatchTint[ batchState - 1 ]')).toBe(mat.transparent)
      expect(mat.customProgramCacheKey()).toBe(`batch-state:${mat.transparent ? 1 : 0}`)
    }
    mb.dispose()
  })
})

describe('highlightMaterial', () => {
  it('reproduces the viewer highlight clones', () => {
    const glass = new THREE.MeshPhysicalMaterial({ color: 0xbfd9e6, transparent: true, opacity: 0.28 })
    const metal = new THREE.MeshStandardMaterial({ color: 0xffffff })
    const d = highlightMaterial(glass, STATE.drill)
    expect(d.emissive.getHex()).toBe(HIGHLIGHT_LOOK[STATE.drill].emissive)
    expect(d.emissiveIntensity).toBe(0.55)
    expect(d.color.getHex()).toBe(0xf2c14e)
    expect(d.opacity).toBe(0.6)
    const h = highlightMaterial(metal, STATE.hover)
    expect(h.emissive.getHex()).toBe(0x2f80ed)
    expect(h.color.getHex()).toBe(0xffffff) // opaque: colour unchanged
    expect(glass.color.getHex()).toBe(0xbfd9e6) // source untouched
  })
})

describe('mergeStatic', () => {
  it('merges per material and keeps every triangle in place', () => {
    const a = new THREE.MeshStandardMaterial()
    const b = new THREE.MeshStandardMaterial()
    const root = new THREE.Group()
    root.position.set(100, 0, 0) // root's own transform is not baked in
    const place = (geo, mat, x, ry) => {
      const holder = new THREE.Group()
      holder.position.set(x, 1, 2)
      holder.rotation.y = ry
      holder.scale.setScalar(39.3701)
      const m = new THREE.Mesh(geo, mat)
      m.castShadow = true
      holder.add(m)
      root.add(holder)
      return m
    }
    const meshes = [place(new THREE.BoxGeometry(1, 1, 1), a, 0, 0), place(new THREE.BoxGeometry(1, 2, 1), a, 50, 1), place(new THREE.SphereGeometry(1), b, -30, 2)]
    root.updateMatrixWorld(true)
    const inv = root.matrixWorld.clone().invert()
    const want = meshes.flatMap((m) => worldTris(m.geometry, inv.clone().multiply(m.matrixWorld))).sort()
    const merged = mergeStatic(root)
    expect(merged.children.length).toBe(2)
    const got = merged.children.flatMap((m) => worldTris(m.geometry, new THREE.Matrix4())).sort()
    expect(got).toEqual(want)
    expect(merged.children.every((m) => m.castShadow)).toBe(true)
  })
})
