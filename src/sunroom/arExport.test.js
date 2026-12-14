/**
 * AR export (arExport.buildArModel): a metre-scaled, read-only copy of what the viewer shows.
 * VISUAL ONLY: these tests check the copy is faithful and that the source model is untouched.
 */
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { METRES_PER_INCH, buildArModel, disposeArModel } from './arExport.js'
import { computeLayout } from './layout.js'
import { SPEC_4SEASON as S, SECTIONS_4SEASON } from './spec4season.js'
import { buildSunroom } from './build3d.js'
import { dressModel } from './look.js'

const rectPlan = (w, d) => ({
  vertices: [[0, 0], [w, 0], [w, d], [0, d]].map(([x, y]) => ({ x, y })),
  walls: [0, 1, 2, 3].map((i) => ({ orientation: null, locked: false, house: i === 0, panels: null, windows: null, sizes: null })),
  heights: { front: null, back: null },
})

function box(w, h, d, mat, { x = 0, y = 0, z = 0 } = {}) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat)
  m.position.set(x, y + h / 2, z)
  return m
}

const positionsOf = (group) => {
  const out = []
  group.traverse((o) => o.isMesh && out.push(Array.from(o.geometry.attributes.position.array)))
  return out
}

describe('buildArModel', () => {
  it('scales inches to metres, centres the footprint and stands the model on y = 0', () => {
    const mat = new THREE.MeshStandardMaterial({ name: 'aluminum' })
    const g = new THREE.Group()
    g.add(box(100, 50, 40, mat, { x: 200, y: 10, z: -30 }))
    const ar = buildArModel(g)
    const b = new THREE.Box3().setFromObject(ar.group)
    const s = METRES_PER_INCH
    expect(b.min.x).toBeCloseTo(-50 * s, 6)
    expect(b.max.x).toBeCloseTo(50 * s, 6)
    expect(b.min.y).toBeCloseTo(0, 6)
    expect(b.max.y).toBeCloseTo(50 * s, 6)
    expect(b.min.z).toBeCloseTo(-20 * s, 6)
    expect(b.max.z).toBeCloseTo(20 * s, 6)
    disposeArModel(ar)
  })

  it('leaves out hidden meshes and the house context, and returns null when nothing is shown', () => {
    const mat = new THREE.MeshStandardMaterial()
    const g = new THREE.Group()
    const shown = box(10, 10, 10, mat)
    const hidden = box(10, 10, 10, mat, { x: 500 })
    hidden.visible = false
    const hiddenParent = new THREE.Group()
    hiddenParent.visible = false
    hiddenParent.add(box(10, 10, 10, mat, { x: -500 }))
    const house = box(10, 10, 10, mat, { z: 500 })
    house.userData = { context: true }
    g.add(shown, hidden, hiddenParent, house)
    const ar = buildArModel(g)
    expect(ar.meshCount).toBe(1)
    const b = new THREE.Box3().setFromObject(ar.group)
    expect(b.getSize(new THREE.Vector3()).x).toBeCloseTo(10 * METRES_PER_INCH, 6)

    shown.visible = false
    expect(buildArModel(g)).toBeNull()
  })

  it('merges per base material, uses userData.baseMaterial over a highlight clone, and clones materials', () => {
    const base = new THREE.MeshStandardMaterial({ name: 'aluminum', color: 0x112233 })
    base.envMap = new THREE.Texture()
    const tint = base.clone()
    tint.emissive.set(0xff0000)
    const glass = new THREE.MeshPhysicalMaterial({ name: 'glass', transparent: true, opacity: 0.28 })
    const g = new THREE.Group()
    const a = box(10, 10, 10, tint, { x: 0 })
    a.userData.baseMaterial = base
    g.add(a, box(10, 10, 10, base, { x: 20 }), box(10, 10, 10, glass, { x: 40 }))
    const ar = buildArModel(g)
    expect(ar.meshCount).toBe(3)
    expect(ar.group.children.length).toBe(2) // aluminum (2 merged) + glass
    const alu = ar.group.children.find((m) => m.name === 'aluminum')
    expect(alu.material).not.toBe(base) // a clone: the viewer's material is not shared
    expect(alu.material.color.getHex()).toBe(0x112233)
    expect(alu.material.emissive.getHex()).toBe(0x000000) // no highlight tint
    expect(alu.material.envMap).toBeNull() // the viewer's env map belongs to its own GL context
    expect(base.envMap).not.toBeNull() // source untouched
    disposeArModel(ar)
  })

  it('keeps front faces outward on a mirrored member', () => {
    const g = new THREE.Group()
    const m = box(10, 10, 10, new THREE.MeshStandardMaterial())
    m.scale.x = -1 // mirrored, like the right wall of the supplier model
    g.add(m)
    const ar = buildArModel(g)
    const geo = ar.group.children[0].geometry
    const p = geo.attributes.position
    const n = geo.attributes.normal
    const idx = geo.index.array
    const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3()
    for (let t = 0; t < idx.length; t += 3) {
      A.fromBufferAttribute(p, idx[t])
      B.fromBufferAttribute(p, idx[t + 1])
      C.fromBufferAttribute(p, idx[t + 2])
      const face = B.sub(A).cross(C.sub(A)).normalize()
      const vn = new THREE.Vector3().fromBufferAttribute(n, idx[t])
      expect(face.dot(vn)).toBeGreaterThan(0.99)
    }
    disposeArModel(ar)
  })

  it('does not change the source model (geometry, matrices, visibility)', () => {
    const lay = computeLayout(rectPlan(216, 144), S)
    const { group } = buildSunroom(lay, SECTIONS_4SEASON)
    dressModel(group)
    group.updateMatrixWorld(true)
    const before = positionsOf(group)
    const matrices = []
    group.traverse((o) => matrices.push(o.matrixWorld.clone()))
    const ar = buildArModel(group)
    expect(ar.meshCount).toBeGreaterThan(50)
    expect(positionsOf(group)).toEqual(before)
    let i = 0
    group.traverse((o) => expect(o.matrixWorld.equals(matrices[i++])).toBe(true))
    disposeArModel(ar)
  })

  it('compacting (files) keeps every triangle exactly; UVs are dropped only where no texture uses them', () => {
    const lay = computeLayout(rectPlan(216, 144), S)
    const { group } = buildSunroom(lay, SECTIONS_4SEASON)
    dressModel(group)
    const loose = buildArModel(group, { compact: false })
    const tight = buildArModel(group)
    const fmt = (v) => (Math.abs(v) < 5e-6 ? 0 : v).toFixed(5) // +0 / -0 normal components are the same direction
    const tris = (geo) => {
      // each triangle as its 3 corner positions + normals, order-independent across the set
      const p = geo.attributes.position
      const n = geo.attributes.normal
      const idx = geo.index ? geo.index.array : [...Array(p.count).keys()]
      const out = []
      for (let t = 0; t < idx.length; t += 3) {
        out.push([0, 1, 2].map((k) => [p.getX(idx[t + k]), p.getY(idx[t + k]), p.getZ(idx[t + k]), n.getX(idx[t + k]), n.getY(idx[t + k]), n.getZ(idx[t + k])].map(fmt).join(',')).join('|'))
      }
      return out.sort()
    }
    expect(tight.group.children.map((m) => m.name)).toEqual(loose.group.children.map((m) => m.name))
    loose.group.children.forEach((lm, i) => {
      const tm = tight.group.children[i]
      expect(tris(tm.geometry)).toEqual(tris(lm.geometry))
      const textured = ['map', 'normalMap', 'aoMap', 'roughnessMap'].some((k) => tm.material[k])
      expect(!!tm.geometry.attributes.uv).toBe(textured)
    })
    const verts = (ar) => ar.group.children.reduce((s, m) => s + m.geometry.attributes.position.count, 0)
    expect(verts(tight)).toBeLessThan(verts(loose))
    disposeArModel(loose)
    disposeArModel(tight)
  })

  it('a real sunroom comes out at its 3D size in metres (house left out)', () => {
    const lay = computeLayout(rectPlan(216, 144), S)
    const { group } = buildSunroom(lay, SECTIONS_4SEASON)
    dressModel(group)
    group.updateMatrixWorld(true)
    const src = new THREE.Box3()
    group.traverse((o) => {
      if (o.isMesh && !o.userData.context) src.expandByObject(o, true)
    })
    const ar = buildArModel(group)
    const out = new THREE.Box3().setFromObject(ar.group, true).getSize(new THREE.Vector3())
    const want = src.getSize(new THREE.Vector3()).multiplyScalar(METRES_PER_INCH)
    expect(out.x).toBeCloseTo(want.x, 4)
    expect(out.y).toBeCloseTo(want.y, 4)
    expect(out.z).toBeCloseTo(want.z, 4)
    disposeArModel(ar)
  })
})
