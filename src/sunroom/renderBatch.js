/**
 * Draw-call batching for the 3D viewer (VISUAL ONLY, render side).
 *
 * The built sunroom (build3d.js) is one mesh per member / lite / roof layer, and a staged room has
 * dozens of furniture primitives: hundreds of draw calls per frame. This module merges them into a
 * few meshes for drawing only. Nothing here changes a mesh, a geometry or a userData value of the
 * built model, and nothing feeds back into the layout, cut list, BOM or pricing: the viewer keeps
 * the per-member meshes (on a layer the camera does not draw) for picking, isolation, the parts
 * list and the exploded view, and draws these merged copies instead.
 *
 *  - ModelBatches: the model's meshes merged per base material (+ shadow flags), baked to world
 *    space at the time of the build. Each vertex carries its mesh's highlight state (aState), so
 *    selection / hover / drill / preview tints change one small attribute instead of re-merging.
 *    The tints reproduce the viewer's highlight material clones (HIGHLIGHT_LOOK) in the shader.
 *  - mergeStatic: a static group (the staged furniture) merged per material.
 */
import * as THREE from 'three'

/** Highlight states of a model mesh (aState). 0 = base material. */
export const STATE = Object.freeze({ base: 0, highlight: 1, hover: 2, drill: 3, preview: 4 })

/**
 * Highlight looks, shared by the viewer's material clones (used while the model is drawn per mesh,
 * e.g. during the explode animation) and the batch shader, so both draw the same tint.
 * emissive: replaces the material's emissive (colour x intensity). tint (transparent materials
 * only): replaces the colour and raises the opacity to at least `minOpacity`.
 */
export const HIGHLIGHT_LOOK = Object.freeze({
  // the rest of a selected wall while some of its panels / rows are drilled: a softer yellow than
  // drill, so the selected panels / rows still stand out (a wall selected alone is drawn as drill)
  [STATE.highlight]: Object.freeze({ emissive: 0xe0a100, intensity: 0.22, tint: null }),
  [STATE.hover]: Object.freeze({ emissive: 0x2f80ed, intensity: 0.6, tint: null }),
  [STATE.drill]: Object.freeze({ emissive: 0xe0a100, intensity: 0.55, tint: Object.freeze({ color: 0xf2c14e, minOpacity: 0.6 }) }),
  [STATE.preview]: Object.freeze({ emissive: 0x2f80ed, intensity: 0.35, tint: Object.freeze({ color: 0x9cc3f0, minOpacity: 0.45 }) }),
})

/** Clone of `mat` in highlight state `state` (the per-mesh drawing path). */
export function highlightMaterial(mat, state) {
  const look = HIGHLIGHT_LOOK[state]
  const h = mat.clone()
  if (h.emissive) {
    h.emissive.set(look.emissive)
    h.emissiveIntensity = look.intensity
  }
  if (look.tint && h.transparent) {
    h.color.set(look.tint.color)
    h.opacity = Math.max(h.opacity, look.tint.minOpacity)
  }
  return h
}

// ---------------------------------------------------------------------------
// Geometry baking
// ---------------------------------------------------------------------------
const _normalMatrix = new THREE.Matrix3()

/** An attribute's values as a new, plain Float32Array (handles interleaved / normalized data). */
function floatCopy(attr) {
  const n = attr.itemSize
  if (!attr.isInterleavedBufferAttribute && !attr.normalized && attr.array instanceof Float32Array) {
    return attr.array.slice(0, attr.count * n)
  }
  const out = new Float32Array(attr.count * n)
  for (let i = 0; i < attr.count; i++) {
    out[i * n] = attr.getX(i)
    if (n > 1) out[i * n + 1] = attr.getY(i)
    if (n > 2) out[i * n + 2] = attr.getZ(i)
    if (n > 3) out[i * n + 3] = attr.getW(i)
  }
  return out
}

/**
 * Geometry attributes as float arrays in the space of `matrix` (positions transformed, normals by
 * the normal matrix, tangents as directions; the same arithmetic as three's Vector3.applyMatrix4 /
 * applyMatrix3 + normalize / transformDirection). A mirroring matrix reverses the triangle winding
 * so the front faces stay front faces. Morph targets and groups are not supported (none are used).
 * @returns {{ attrs: Map<string, {array: Float32Array, itemSize: number}>, index: Uint32Array|null,
 *   count: number, box: THREE.Box3 }}
 */
export function bakeGeometry(geometry, matrix) {
  const count = geometry.attributes.position.count
  const flip = matrix.determinant() < 0
  const e = matrix.elements
  const ne = _normalMatrix.getNormalMatrix(matrix).elements
  const box = new THREE.Box3()
  const attrs = new Map()
  for (const [name, attr] of Object.entries(geometry.attributes)) {
    const a = floatCopy(attr)
    if (name === 'position') {
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity
      for (let j = 0; j < a.length; j += 3) {
        const x = a[j], y = a[j + 1], z = a[j + 2]
        const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15])
        const X = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w
        const Y = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w
        const Z = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w
        a[j] = X
        a[j + 1] = Y
        a[j + 2] = Z
        if (X < x0) x0 = X
        if (X > x1) x1 = X
        if (Y < y0) y0 = Y
        if (Y > y1) y1 = Y
        if (Z < z0) z0 = Z
        if (Z > z1) z1 = Z
      }
      box.min.set(x0, y0, z0)
      box.max.set(x1, y1, z1)
    } else if (name === 'normal') {
      for (let j = 0; j < a.length; j += 3) {
        const x = a[j], y = a[j + 1], z = a[j + 2]
        const X = ne[0] * x + ne[3] * y + ne[6] * z
        const Y = ne[1] * x + ne[4] * y + ne[7] * z
        const Z = ne[2] * x + ne[5] * y + ne[8] * z
        const l = Math.sqrt(X * X + Y * Y + Z * Z) || 1
        a[j] = X / l
        a[j + 1] = Y / l
        a[j + 2] = Z / l
      }
    } else if (name === 'tangent') {
      for (let j = 0; j < a.length; j += 4) {
        const x = a[j], y = a[j + 1], z = a[j + 2]
        const X = e[0] * x + e[4] * y + e[8] * z
        const Y = e[1] * x + e[5] * y + e[9] * z
        const Z = e[2] * x + e[6] * y + e[10] * z
        const l = Math.sqrt(X * X + Y * Y + Z * Z) || 1
        a[j] = X / l
        a[j + 1] = Y / l
        a[j + 2] = Z / l
        if (flip) a[j + 3] = -a[j + 3]
      }
    }
    attrs.set(name, { array: a, itemSize: attr.itemSize })
  }
  let index = geometry.index ? Uint32Array.from(geometry.index.array.subarray(0, geometry.index.count)) : null
  if (flip) {
    if (!index) index = Uint32Array.from({ length: count }, (_, i) => i)
    for (let i = 0; i + 2 < index.length; i += 3) {
      const t = index[i + 1]
      index[i + 1] = index[i + 2]
      index[i + 2] = t
    }
  }
  return { attrs, index, count, box }
}

/**
 * Let a merged geometry's vertex data go once it is on the GPU (three.js `onUpload` pattern): the
 * batches are never raycast or read back, and a rebuild merges new arrays. `keep` names attributes
 * that are updated in place (aState).
 */
function releaseAfterUpload(geometry, keep = []) {
  const release = function () {
    this.array = null
  }
  for (const [name, attr] of Object.entries(geometry.attributes)) if (!keep.includes(name)) attr.onUpload(release)
  geometry.index?.onUpload(release)
}

/** Layout key: geometries merge only with the same attribute names / sizes and indexing. */
export function layoutKey(baked) {
  return [...baked.attrs.entries()].map(([k, a]) => `${k}:${a.itemSize}`).sort().join(',') + (baked.index ? '|i' : '')
}

/**
 * One BufferGeometry from baked parts (same layout key). Returns the geometry and each part's
 * vertex start. Bounds are the union of the parts' boxes (used for frustum culling only).
 */
export function mergeBaked(parts) {
  let vtx = 0
  let idx = 0
  for (const p of parts) {
    vtx += p.count
    idx += p.index ? p.index.length : 0
  }
  const geo = new THREE.BufferGeometry()
  for (const [name, { itemSize }] of parts[0].attrs) {
    const out = new Float32Array(vtx * itemSize)
    let o = 0
    for (const p of parts) {
      out.set(p.attrs.get(name).array, o)
      o += p.count * itemSize
    }
    geo.setAttribute(name, new THREE.BufferAttribute(out, itemSize))
  }
  const starts = []
  let v = 0
  for (const p of parts) {
    starts.push(v)
    v += p.count
  }
  if (parts[0].index) {
    const index = new Uint32Array(idx)
    let o = 0
    parts.forEach((p, k) => {
      const base = starts[k]
      for (let i = 0; i < p.index.length; i++) index[o + i] = p.index[i] + base
      o += p.index.length
    })
    geo.setIndex(new THREE.BufferAttribute(index, 1))
  }
  geo.boundingBox = new THREE.Box3()
  for (const p of parts) geo.boundingBox.union(p.box)
  geo.boundingSphere = geo.boundingBox.getBoundingSphere(new THREE.Sphere())
  return { geometry: geo, starts, vertexCount: vtx }
}

// ---------------------------------------------------------------------------
// State shader (batch materials)
// ---------------------------------------------------------------------------
const toLinear = (hex, k = 1) => new THREE.Color(hex).multiplyScalar(k)
const STATE_UNIFORMS = {
  uBatchEmissive: { value: [1, 2, 3, 4].map((s) => toLinear(HIGHLIGHT_LOOK[s].emissive, HIGHLIGHT_LOOK[s].intensity)) },
  uBatchTint: { value: [1, 2, 3, 4].map((s) => toLinear(HIGHLIGHT_LOOK[s].tint?.color ?? 0)) },
  uBatchMinOpacity: { value: [1, 2, 3, 4].map((s) => HIGHLIGHT_LOOK[s].tint?.minOpacity ?? -1) },
}

function patchStateShader(shader) {
  shader.uniforms.uBatchEmissive = STATE_UNIFORMS.uBatchEmissive
  shader.uniforms.uBatchTint = STATE_UNIFORMS.uBatchTint
  shader.uniforms.uBatchMinOpacity = STATE_UNIFORMS.uBatchMinOpacity
  shader.vertexShader = 'attribute float aState;\nvarying float vBatchState;\n' + shader.vertexShader.replace(
    '#include <begin_vertex>',
    '#include <begin_vertex>\n\tvBatchState = aState;',
  )
  const tint = this.transparent
    ? `
	if ( batchState > 0 && uBatchMinOpacity[ batchState - 1 ] >= 0.0 ) {
		diffuseColor.rgb = uBatchTint[ batchState - 1 ];
		diffuseColor.a = max( diffuseColor.a, uBatchMinOpacity[ batchState - 1 ] );
	}`
    : ''
  shader.fragmentShader = 'varying float vBatchState;\nuniform vec3 uBatchEmissive[ 4 ];\nuniform vec3 uBatchTint[ 4 ];\nuniform float uBatchMinOpacity[ 4 ];\n' + shader.fragmentShader
    .replace('#include <color_fragment>', `#include <color_fragment>\n\tint batchState = int( vBatchState + 0.5 );${tint}`)
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\tif ( batchState > 0 ) totalEmissiveRadiance = uBatchEmissive[ batchState - 1 ];')
}

/** Batch copy of a model material: same look, plus the per-vertex highlight state. */
function stateMaterial(base) {
  const m = base.clone()
  m.onBeforeCompile = patchStateShader
  m.customProgramCacheKey = function () {
    return `batch-state:${this.transparent ? 1 : 0}`
  }
  return m
}

// ---------------------------------------------------------------------------
// Model batches
// ---------------------------------------------------------------------------
export class ModelBatches {
  static CACHED_PLACEMENTS = 2

  constructor() {
    this.group = new THREE.Group()
    this.group.name = 'model-batches'
    this.batches = [] // { mesh, base, state: Uint8Array, members: [{ mesh, start, count }] }
    this.materials = new Map() // base material -> batch material (kept across rebuilds of one model)
    this.cache = new WeakMap() // geometry -> [{ matrix, baked }]
    this.retired = [] // old batch materials awaiting flushRetired()
  }

  /**
   * Merge `meshes` (world matrices must be current). `baseOf(mesh)` is the mesh's own material
   * (not a highlight clone). Meshes with the same base material and shadow flags share a batch.
   */
  build(meshes, baseOf = (m) => m.material) {
    this.clearBatches()
    const groups = new Map()
    for (const mesh of meshes) {
      const base = baseOf(mesh)
      const baked = this.bake(mesh)
      const key = `${base.uuid}|${mesh.castShadow ? 1 : 0}${mesh.receiveShadow ? 1 : 0}|${layoutKey(baked)}`
      if (!groups.has(key)) groups.set(key, { base, castShadow: mesh.castShadow, receiveShadow: mesh.receiveShadow, meshes: [], parts: [] })
      const g = groups.get(key)
      g.meshes.push(mesh)
      g.parts.push(baked)
    }
    for (const g of groups.values()) {
      const { geometry, starts, vertexCount } = mergeBaked(g.parts)
      const state = new Uint8Array(vertexCount)
      geometry.setAttribute('aState', new THREE.BufferAttribute(state, 1))
      releaseAfterUpload(geometry, ['aState'])
      if (!this.materials.has(g.base)) this.materials.set(g.base, stateMaterial(g.base))
      const mesh = new THREE.Mesh(geometry, this.materials.get(g.base))
      mesh.name = `batch-${g.base.name || g.base.uuid}`
      mesh.castShadow = g.castShadow
      mesh.receiveShadow = g.receiveShadow
      mesh.matrixAutoUpdate = false // geometry is already in world space
      this.group.add(mesh)
      this.batches.push({ mesh, base: g.base, state, members: g.meshes.map((m, i) => ({ mesh: m, start: starts[i], count: g.parts[i].count })) })
    }
  }

  /**
   * World-space copy of a mesh's geometry, reused while its geometry and world matrix are
   * unchanged. The last two placements are kept per mesh, so toggling between the assembled and
   * the exploded view re-uses both.
   */
  bake(mesh) {
    // keyed by the geometry (not the mesh): build3d.js hands back the same geometry for a member
    // that did not change, so after a rebuild only the changed members are baked again
    const entries = this.cache.get(mesh.geometry) ?? []
    const hit = entries.find((c) => c.matrix.equals(mesh.matrixWorld))
    if (hit) return hit.baked
    const baked = bakeGeometry(mesh.geometry, mesh.matrixWorld)
    this.cache.set(mesh.geometry, [{ matrix: mesh.matrixWorld.clone(), baked }, ...entries].slice(0, ModelBatches.CACHED_PLACEMENTS))
    return baked
  }

  /** Write each member's highlight state (STATE value from `stateOf(mesh)`). */
  setStates(stateOf) {
    for (const b of this.batches) {
      let changed = false
      for (const { mesh, start, count } of b.members) {
        const s = stateOf(mesh) | 0
        if (b.state[start] === s) continue
        b.state.fill(s, start, start + count)
        changed = true
      }
      if (changed) b.mesh.geometry.attributes.aState.needsUpdate = true
    }
  }

  /** Re-copy the base materials into the batch materials (after a finish colour change). */
  syncMaterials() {
    for (const [base, m] of this.materials) {
      m.copy(base) // keeps this instance's onBeforeCompile / customProgramCacheKey
    }
  }

  get drawnMeshCount() {
    return this.batches.reduce((s, b) => s + b.members.length, 0)
  }

  clearBatches() {
    for (const b of this.batches) {
      this.group.remove(b.mesh)
      b.mesh.geometry.dispose()
    }
    this.batches = []
  }

  /**
   * Drop everything tied to the current model (its materials and baked geometry).
   * `deferMaterials`: keep the old batch materials alive (parked in `retired`) until
   * `flushRetired()`. three deletes a shader program as soon as its last material is disposed, so
   * disposing them before the new model's first frame made every rebuild recompile the programs
   * (hundreds of ms per width change). The new materials share the same program cache keys; once
   * they have drawn, the old ones are released and the programs live on. Visual only.
   */
  reset(deferMaterials = false) {
    this.clearBatches()
    if (deferMaterials) this.retired.push(...this.materials.values())
    else for (const m of this.materials.values()) m.dispose()
    this.materials.clear()
    // `cache` is kept: it is keyed by geometry (weakly), so only geometries that survive the rebuild
    // (unchanged members, build3d.js prism cache) are ever found again
  }

  /** Dispose the materials parked by reset(true); call after the new model has been drawn. */
  flushRetired() {
    for (const m of this.retired) m.dispose()
    this.retired.length = 0
  }

  dispose() {
    this.reset()
    this.flushRetired()
    this.cache = new WeakMap()
    this.group.removeFromParent()
  }
}

// ---------------------------------------------------------------------------
// Static groups (furniture)
// ---------------------------------------------------------------------------
/**
 * Merge every mesh under `root` (in root's space) per material and shadow flags. Returns a new
 * Group of merged meshes; `root` is not changed. The merged geometries are owned by the caller.
 */
export function mergeStatic(root) {
  root.updateMatrixWorld(true)
  const inv = root.matrixWorld.clone().invert()
  const rel = new THREE.Matrix4()
  const groups = new Map()
  root.traverse((o) => {
    if (!o.isMesh || !o.visible) return
    if (Array.isArray(o.material)) throw new Error(`mergeStatic: multi-material mesh "${o.name}" is not supported`)
    const baked = bakeGeometry(o.geometry, rel.multiplyMatrices(inv, o.matrixWorld))
    const key = `${o.material.uuid}|${o.castShadow ? 1 : 0}${o.receiveShadow ? 1 : 0}|${layoutKey(baked)}`
    if (!groups.has(key)) groups.set(key, { material: o.material, castShadow: o.castShadow, receiveShadow: o.receiveShadow, parts: [] })
    groups.get(key).parts.push(baked)
  })
  const out = new THREE.Group()
  for (const g of groups.values()) {
    const { geometry } = mergeBaked(g.parts)
    releaseAfterUpload(geometry)
    const m = new THREE.Mesh(geometry, g.material)
    m.name = `merged-${g.material.name || g.material.uuid}`
    m.castShadow = g.castShadow
    m.receiveShadow = g.receiveShadow
    out.add(m)
  }
  return out
}

/** Dispose the geometries of a mergeStatic group (materials belong to the source). */
export function disposeMerged(group) {
  group?.traverse((o) => o.isMesh && o.geometry.dispose())
}
