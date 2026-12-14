/**
 * AR copy of the 3D viewer's sunroom (VISUAL ONLY).
 *
 * Builds a self-contained, metre-scaled copy of what the viewer currently shows, for augmented
 * reality: Apple AR Quick Look (USDZ), WebXR on Android (arSession.js) and plain downloads (GLB /
 * USDZ). Nothing here feeds the layout, cut list, BOM or pricing, and nothing is stored on the plan.
 * The source model is only read: its meshes, geometries, materials and textures are not changed.
 *
 *  - Only shown meshes go in (hidden layers stay hidden, as on screen). The house context
 *    (userData.context) is left out: in AR the sunroom is set against the real house.
 *  - Props, dimension lines and pick surfaces live outside the model group and are not included.
 *  - Meshes are merged per base material (the viewer's highlight tints are not exported).
 *  - Units: the scene is in inches (build3d.js); AR formats expect metres. Origin: centre of the
 *    model's footprint, on its lowest point (y = 0), so AR places it standing on the detected floor.
 */
import * as THREE from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { bakeGeometry, layoutKey, mergeBaked } from './renderBatch.js'

export const METRES_PER_INCH = 0.0254

/** Material map slots that may carry a texture (copied / converted for export). */
const MAP_SLOTS = ['map', 'normalMap', 'aoMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap', 'bumpMap']

function shownInScene(o) {
  for (let q = o; q; q = q.parent) if (!q.visible) return false
  return true
}

/**
 * Metre-scaled copy of the shown model for AR.
 * @param {THREE.Object3D} model  the viewer's built sunroom group (build3d.buildSunroom + look.dressModel)
 * @param {{ baseOf?: (mesh: THREE.Mesh) => THREE.Material, compact?: boolean }} [opts]
 *   baseOf: the mesh's own material (the viewer swaps in highlight clones and keeps the original
 *   in userData.baseMaterial). compact: weld vertices / drop unused UVs for smaller files (slow on
 *   a big model: off for a live WebXR session, which must start right after the user's tap).
 * @returns {{ group: THREE.Group, meshCount: number } | null} null when nothing is shown
 */
export function buildArModel(model, { baseOf = (o) => o.userData.baseMaterial ?? o.material, compact: doCompact = true } = {}) {
  model.updateMatrixWorld(true)
  const groups = new Map()
  const box = new THREE.Box3()
  let meshCount = 0
  model.traverse((o) => {
    if (!o.isMesh || o.userData.context || !shownInScene(o)) return
    const base = baseOf(o)
    if (Array.isArray(base)) throw new Error(`buildArModel: multi-material mesh "${o.name}" is not supported`)
    const baked = bakeGeometry(o.geometry, o.matrixWorld) // world space; mirrored members keep their front faces
    if (baked.count === 0) return
    box.union(baked.box)
    const key = `${base.uuid}|${layoutKey(baked)}`
    if (!groups.has(key)) groups.set(key, { base, parts: [] })
    groups.get(key).parts.push(baked)
    meshCount++
  })
  if (meshCount === 0) return null

  const centre = box.getCenter(new THREE.Vector3())
  const s = METRES_PER_INCH
  const toAr = new THREE.Matrix4()
    .makeScale(s, s, s)
    .multiply(new THREE.Matrix4().makeTranslation(-centre.x, -box.min.y, -centre.z))

  const materials = new Map() // base material -> export clone
  const group = new THREE.Group()
  group.name = 'sunroom'
  for (const { base, parts } of groups.values()) {
    if (!materials.has(base)) materials.set(base, exportMaterial(base))
    const material = materials.get(base)
    let geometry = mergeBaked(parts).geometry
    geometry.applyMatrix4(toAr) // uniform scale + translation: winding and normal directions unchanged
    if (doCompact) geometry = compact(geometry, material)
    const mesh = new THREE.Mesh(geometry, material)
    mesh.name = base.name || 'part'
    group.add(mesh)
  }
  return { group, meshCount }
}

/**
 * Smaller AR geometry (file size on a phone): drops the UVs when the material samples no texture,
 * and welds vertices whose every attribute is identical (the extrusions are built unindexed, three
 * vertices per triangle). `WELD_TOLERANCE` is below float32 resolution at these magnitudes, so
 * only identical vertices are joined (nothing moves); split normals / UV seams stay split.
 */
const WELD_TOLERANCE = 1e-9
function compact(geometry, material) {
  if (!MAP_SLOTS.some((k) => material[k])) {
    geometry.deleteAttribute('uv')
    geometry.deleteAttribute('uv1')
  }
  const welded = mergeVertices(geometry, WELD_TOLERANCE)
  if (welded !== geometry) geometry.dispose()
  return welded
}

/**
 * Clone of a viewer material for AR. The viewer's own environment map belongs to the viewer's
 * WebGL context (a PMREM render target) and cannot be drawn by another renderer or exported:
 * dropped, the AR scene / AR viewer supplies its own lighting.
 */
function exportMaterial(base) {
  const m = base.clone()
  if ('envMap' in m) m.envMap = null
  return m
}

/** Free the geometries and material clones of a buildArModel group (textures belong to the viewer). */
export function disposeArModel(ar) {
  if (!ar) return
  const mats = new Set()
  ar.group.traverse((o) => {
    if (!o.isMesh) return
    o.geometry.dispose()
    mats.add(o.material)
  })
  for (const m of mats) m.dispose()
}

// ---------------------------------------------------------------------------
// File export (browser only: textures go through a canvas)
// ---------------------------------------------------------------------------
const canvasCopies = new WeakMap() // DataTexture -> CanvasTexture (look.js textures are shared and never change)

/** A DataTexture (RGBA, 8-bit) as a CanvasTexture with the same sampling; the USDZ exporter reads images only. */
function canvasTextureOf(tex) {
  if (!tex?.isDataTexture) return tex
  let c = canvasCopies.get(tex)
  if (!c) {
    const { data, width, height } = tex.image
    if (!(data instanceof Uint8Array || data instanceof Uint8ClampedArray) || data.length !== width * height * 4) return null
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0)
    c = new THREE.CanvasTexture(canvas)
    c.flipY = false // as the DataTexture: row 0 is v = 0
    canvasCopies.set(tex, c)
  }
  // sampling per use (the copy is shared, the settings follow the source)
  c.colorSpace = tex.colorSpace
  c.wrapS = tex.wrapS
  c.wrapT = tex.wrapT
  c.repeat.copy(tex.repeat)
  c.offset.copy(tex.offset)
  c.channel = tex.channel
  return c
}

/** Export copy of an AR group whose materials carry image textures (DataTextures converted). */
function withImageTextures(group) {
  const out = group.clone(false)
  const mats = new Map()
  for (const mesh of group.children) {
    if (!mats.has(mesh.material)) {
      const m = mesh.material.clone()
      for (const k of MAP_SLOTS) if (m[k]) m[k] = canvasTextureOf(m[k])
      mats.set(mesh.material, m)
    }
    const copy = new THREE.Mesh(mesh.geometry, mats.get(mesh.material))
    copy.name = mesh.name
    out.add(copy)
  }
  return { group: out, dispose: () => mats.forEach((m) => m.dispose()) }
}

/** Binary glTF (.glb) of an AR group. */
export async function exportGlb(ar) {
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js')
  const { group, dispose } = withImageTextures(ar.group)
  try {
    const buf = await new GLTFExporter().parseAsync(group, { binary: true })
    return new Blob([buf], { type: 'model/gltf-binary' })
  } finally {
    dispose()
  }
}

/** USDZ of an AR group, for Apple AR Quick Look (anchored to a horizontal plane). */
export async function exportUsdz(ar) {
  const { USDZExporter } = await import('three/examples/jsm/exporters/USDZExporter.js')
  const { group, dispose } = withImageTextures(ar.group)
  try {
    const bytes = await new USDZExporter().parseAsync(group, { quickLookCompatible: true, maxTextureSize: 512 })
    return new Blob([bytes], { type: 'model/vnd.usdz+zip' })
  } finally {
    dispose()
  }
}

// ---------------------------------------------------------------------------
// Device support / launching
// ---------------------------------------------------------------------------
/** Apple AR Quick Look (iPhone / iPad Safari and other WebKit browsers on iOS). */
export function supportsQuickLook() {
  if (typeof document === 'undefined') return false
  const a = document.createElement('a')
  return !!a.relList?.supports?.('ar')
}

/** WebXR immersive AR (Chrome on ARCore Android). Needs a secure (https) page. */
export async function supportsWebXrAr() {
  try {
    return !!(await navigator.xr?.isSessionSupported?.('immersive-ar'))
  } catch {
    return false
  }
}

/** Open a USDZ blob URL in AR Quick Look. Call from a user gesture (tap). */
export function openQuickLook(url) {
  const a = document.createElement('a')
  a.rel = 'ar'
  a.href = url
  a.appendChild(document.createElement('img')) // Quick Look only opens links that wrap an image
  a.click()
}

/** Save a blob as a file. */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
