/**
 * Surface look for the 3D viewer (visual only): procedural normal / ambient-occlusion / roughness
 * maps (brushed-aluminium frame, embossed metal roof skin) and finish colour variants.
 *
 * Nothing here feeds the layout, cut list, BOM or pricing, and nothing reads it back: the finish
 * is a viewer preview preference, not an order option, and is not stored on the plan.
 *
 * Textures are generated as DataTextures from seeded, tileable noise (no canvas / DOM), so they are
 * identical on every load and safe to create under Node. They are shared across builds and never
 * disposed per build (disposeGroup only disposes geometry).
 *
 * UV convention (build3d.js prism): 1 UV unit = 1 inch; on extrusion sides u runs along the
 * extrusion and v around the section perimeter, on caps (u, v) are the section coordinates.
 */
import * as THREE from 'three'

// ---------------------------------------------------------------------------
// Finish variants (preview colours; not tied to any part number)
// ---------------------------------------------------------------------------
export const FRAME_FINISHES = Object.freeze([
  { key: 'white', label: 'White', color: 0xe6e7e3 },
  { key: 'sandstone', label: 'Sandstone', color: 0xd3c5a7 },
  { key: 'bronze', label: 'Bronze', color: 0x5a4535 },
  { key: 'black', label: 'Black', color: 0x2a2c2e },
])
export const ROOF_FINISHES = Object.freeze([
  { key: 'white', label: 'White', color: 0xebebe7 },
  { key: 'sandstone', label: 'Sandstone', color: 0xd8ccb2 },
  { key: 'bronze', label: 'Bronze', color: 0x6a5240 },
  { key: 'slate', label: 'Slate', color: 0x7b8387 },
])
export const DEFAULT_LOOK = Object.freeze({ frame: 'white', roof: 'white', ao: true })

const finishOf = (list, key) => list.find((f) => f.key === key) ?? list[0]

/** A stored look, sanitised: unknown keys fall back to the defaults. */
export function normalizeLook(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  return {
    frame: finishOf(FRAME_FINISHES, r.frame).key,
    roof: finishOf(ROOF_FINISHES, r.roof).key,
    ao: typeof r.ao === 'boolean' ? r.ao : DEFAULT_LOOK.ao,
  }
}

// ---------------------------------------------------------------------------
// Tileable procedural fields
// ---------------------------------------------------------------------------
function mulberry32(seed) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const smooth = (t) => t * t * (3 - 2 * t)

/** Periodic value noise on an n×n texel grid with cx×cy lattice cells, values 0..1. */
function valueNoise(n, cx, cy, rand) {
  const lat = new Float32Array(cx * cy)
  for (let i = 0; i < lat.length; i++) lat[i] = rand()
  const out = new Float32Array(n * n)
  for (let y = 0; y < n; y++) {
    const fy = (y / n) * cy
    const y0 = Math.floor(fy)
    const ty = smooth(fy - y0)
    const r0 = (y0 % cy) * cx
    const r1 = ((y0 + 1) % cy) * cx
    for (let x = 0; x < n; x++) {
      const fx = (x / n) * cx
      const x0 = Math.floor(fx)
      const tx = smooth(fx - x0)
      const c0 = x0 % cx
      const c1 = (x0 + 1) % cx
      const a = lat[r0 + c0] + (lat[r0 + c1] - lat[r0 + c0]) * tx
      const b = lat[r1 + c0] + (lat[r1 + c1] - lat[r1 + c0]) * tx
      out[y * n + x] = a + (b - a) * ty
    }
  }
  return out
}

/** Fractal sum of periodic octaves; cells (cx, cy) double each octave. Normalised to 0..1. */
function fbm(n, cx, cy, octaves, seed, gain = 0.5) {
  const rand = mulberry32(seed)
  const out = new Float32Array(n * n)
  let amp = 1
  let total = 0
  for (let o = 0; o < octaves; o++) {
    const layer = valueNoise(n, cx << o, cy << o, rand)
    for (let i = 0; i < out.length; i++) out[i] += layer[i] * amp
    total += amp
    amp *= gain
  }
  for (let i = 0; i < out.length; i++) out[i] /= total
  return out
}

/** Wrapping box blur (separable), radius r texels. */
function blur(h, n, r) {
  const tmp = new Float32Array(n * n)
  const out = new Float32Array(n * n)
  const w = 2 * r + 1
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let s = 0
      for (let k = -r; k <= r; k++) s += h[y * n + ((x + k + n) % n)]
      tmp[y * n + x] = s / w
    }
  }
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let s = 0
      for (let k = -r; k <= r; k++) s += tmp[((y + k + n) % n) * n + x]
      out[y * n + x] = s / w
    }
  }
  return out
}

function dataTexture(n, fill, colorSpace = THREE.NoColorSpace) {
  const data = new Uint8Array(n * n * 4)
  for (let i = 0; i < n * n; i++) fill(i, data, i * 4)
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.magFilter = THREE.LinearFilter
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.anisotropy = 8
  t.colorSpace = colorSpace
  t.needsUpdate = true
  return t
}

const byte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)))

/**
 * Tangent-space normal map (OpenGL convention, +v up) from a height field. Row 0 is v = 0
 * (DataTextures are not flipped). `strength` = height units per texel slope.
 */
function normalMapFrom(h, n, strength) {
  return dataTexture(n, (i, d, o) => {
    const x = i % n
    const y = (i - x) / n
    const dx = (h[y * n + ((x + 1) % n)] - h[y * n + ((x - 1 + n) % n)]) * 0.5 * strength
    const dy = (h[((y + 1) % n) * n + x] - h[((y - 1 + n) % n) * n + x]) * 0.5 * strength
    const l = Math.hypot(dx, dy, 1)
    d[o] = byte((-dx / l) * 0.5 + 0.5)
    d[o + 1] = byte((-dy / l) * 0.5 + 0.5)
    d[o + 2] = byte((1 / l) * 0.5 + 0.5)
    d[o + 3] = 255
  })
}

/** Cavity AO: texels below their neighbourhood are darker. Red channel = AO (three reads .r). */
function aoMapFrom(h, n, radius, gain, floor = 0.35) {
  const b = blur(h, n, radius)
  return dataTexture(n, (i, d, o) => {
    const ao = Math.max(floor, Math.min(1, 1 - (b[i] - h[i]) * gain))
    d[o] = d[o + 1] = d[o + 2] = byte(ao)
    d[o + 3] = 255
  })
}

/** Roughness multiplier map (three reads .g), lo..hi from the field. */
function roughnessMapFrom(f, n, lo, hi) {
  return dataTexture(n, (i, d, o) => {
    const v = lo + (hi - lo) * f[i]
    d[o] = d[o + 1] = d[o + 2] = byte(v)
    d[o + 3] = 255
  })
}

function colorMapFrom(n, rgbAt) {
  return dataTexture(
    n,
    (i, d, o) => {
      const [r, g, b] = rgbAt(i)
      d[o] = byte(r)
      d[o + 1] = byte(g)
      d[o + 2] = byte(b)
      d[o + 3] = 255
    },
    THREE.SRGBColorSpace,
  )
}

// ---------------------------------------------------------------------------
// Texture sets (lazy, shared). `tile` = inches covered by one texture repeat.
// ---------------------------------------------------------------------------
const sets = new Map()
function textureSet(key, make) {
  if (!sets.has(key)) sets.set(key, make())
  return sets.get(key)
}

/**
 * Brushed / extruded aluminium: hairline grooves running along the extrusion (u) as a faint AO and
 * roughness variation only. Deliberately no normal map: bump on a metal reads as paint.
 */
function metalSet() {
  return textureSet('metal', () => {
    const n = 512
    const hair = fbm(n, 1, 256, 1, 12) // long along u, hairline across v
    const grooves = hair.map((p) => 1 - p) // low hair = groove
    return {
      tile: 12,
      aoMap: dataTexture(n, (i, d, o) => {
        const ao = Math.max(0.85, Math.min(1, 1 - (grooves[i] - 0.5) * 0.6))
        d[o] = d[o + 1] = d[o + 2] = byte(ao)
        d[o + 3] = 255
      }),
      roughnessMap: roughnessMapFrom(hair, n, 0.55, 1), // grooves scatter more than the ridges
    }
  })
}

/** Stucco-embossed roof skin: pebbled emboss with cavity AO. */
function stuccoSet() {
  return textureSet('stucco', () => {
    const n = 512
    const base = fbm(n, 40, 40, 3, 21, 0.55)
    // sharpen into rounded pebbles
    const h = base.map((v) => smooth(Math.max(0, Math.min(1, (v - 0.35) * 2.4))))
    return {
      tile: 14,
      normalMap: normalMapFrom(h, n, 10),
      aoMap: aoMapFrom(h, n, 3, 1.6, 0.55),
      roughnessMap: roughnessMapFrom(h, n, 1, 0.85),
    }
  })
}

/** Wood (roof wedge): grain lines running along the extrusion (u). */
function woodSet() {
  return textureSet('wood', () => {
    const n = 512
    const warp = fbm(n, 3, 12, 3, 31)
    const fine = fbm(n, 8, 96, 2, 32)
    const rings = new Float32Array(n * n)
    for (let i = 0; i < n * n; i++) {
      const y = Math.floor(i / n) / n
      rings[i] = 0.5 + 0.5 * Math.sin((y * 18 + warp[i] * 2.2) * Math.PI * 2)
    }
    const h = rings.map((r, i) => r * 0.6 + fine[i] * 0.4)
    const light = [0.78, 0.58, 0.38]
    const dark = [0.52, 0.34, 0.19]
    return {
      tile: 30,
      map: colorMapFrom(n, (i) => {
        const t = Math.pow(rings[i], 3) * 0.7 + fine[i] * 0.3
        return light.map((c, k) => c + (dark[k] - c) * t)
      }),
      normalMap: normalMapFrom(h, n, 3),
      aoMap: aoMapFrom(h, n, 2, 1.0, 0.7),
    }
  })
}

/** House wall: lap siding, 6" exposure (8 boards per 48" tile), shadow line under each lap. */
function sidingSet() {
  return textureSet('siding', () => {
    const n = 512
    const boards = 8
    const grain = fbm(n, 4, 64, 2, 41)
    const h = new Float32Array(n * n)
    const ao = new Float32Array(n * n)
    for (let i = 0; i < n * n; i++) {
      const y = Math.floor(i / n)
      const f = ((y / n) * boards) % 1 // 0 = bottom edge of a board, 1 = under the next lap
      // thick at the butt (bottom), tapering up; the next board's butt overhangs the top
      h[i] = (1 - f) * 0.8 + grain[i] * 0.06 + (f < 0.03 ? -0.6 : 0)
      ao[i] = f > 0.86 ? 0.45 + 0.55 * ((1 - f) / 0.14) : f < 0.03 ? 0.6 : 1
    }
    return {
      tile: 48,
      normalMap: normalMapFrom(h, n, 22),
      aoMap: dataTexture(n, (i, d, o) => {
        d[o] = d[o + 1] = d[o + 2] = byte(ao[i])
        d[o + 3] = 255
      }),
    }
  })
}

/** Ground: mottled lawn-to-gravel tone with a soft bump. */
function groundSet() {
  return textureSet('ground', () => {
    const n = 512
    const mott = fbm(n, 6, 6, 4, 51, 0.6)
    const fine = fbm(n, 64, 64, 2, 52)
    const h = mott.map((m, i) => m * 0.4 + fine[i] * 0.6)
    const a = [0.79, 0.8, 0.76]
    const b = [0.69, 0.71, 0.65]
    return {
      tile: 90,
      map: colorMapFrom(n, (i) => {
        const t = mott[i] * 0.75 + fine[i] * 0.25
        return a.map((c, k) => c + (b[k] - c) * t)
      }),
      normalMap: normalMapFrom(h, n, 4),
      aoMap: aoMapFrom(h, n, 2, 1.2, 0.6),
    }
  })
}

/** Point a material at a texture set; `tile` inches per repeat (repeat is per texture, so shared). */
function applySet(mat, set, { normalScale = 1, aoIntensity = 1, metal, env } = {}) {
  const r = 1 / set.tile
  for (const k of ['map', 'normalMap', 'aoMap', 'roughnessMap']) {
    if (!set[k]) continue
    if (k === 'normalMap' && metal) continue // metals stay optically flat: any bump reads as paint / plaster
    set[k].repeat.set(r, r)
    mat[k] = set[k]
  }
  if (set.normalMap && !metal) mat.normalScale = new THREE.Vector2(normalScale, normalScale)
  if (set.aoMap) mat.aoMapIntensity = aoIntensity
  if (metal) {
    mat.metalness = metal.metalness
    mat.roughness = metal.roughness
    // A metal shows only what it reflects, and the scene's shared environment is dimmed for the
    // diffuse materials: give metals the environment directly, at their own strength.
    if (env) {
      mat.envMap = env
      mat.envMapIntensity = metal.env
    }
  }
  mat.needsUpdate = true
}

/** Metal parameters: metalness / base roughness / environment-reflection strength. */
const FRAME_METAL = Object.freeze({ metalness: 1, roughness: 0.3, env: 1.0 })
const ROOF_METAL = Object.freeze({ metalness: 0.85, roughness: 0.4, env: 1.0 })

// ---------------------------------------------------------------------------
// Model dressing
// ---------------------------------------------------------------------------
/** World-scale box-projected UVs (inches) for a box mesh; v follows local +y (height). */
function boxUV(geo) {
  const p = geo.attributes.position
  const nrm = geo.attributes.normal
  const uv = new Float32Array(p.count * 2)
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(nrm.getX(i))
    const ay = Math.abs(nrm.getY(i))
    const az = Math.abs(nrm.getZ(i))
    let u, v
    if (ay >= ax && ay >= az) [u, v] = [p.getX(i), p.getZ(i)]
    else if (ax >= az) [u, v] = [p.getZ(i), p.getY(i)]
    else [u, v] = [p.getX(i), p.getY(i)]
    uv[i * 2] = u
    uv[i * 2 + 1] = v
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
}

const PAINTED = ['aluminum', 'channel', 'sash']

/**
 * Add the surface maps to a freshly built sunroom group (build3d.buildSunroom) and apply the
 * finish. The frame and roof skins are metal; pass the viewer's `envMap` so they have something
 * to reflect (without one they keep the metalness but pick up the scene's dimmed environment).
 * Call before anything caches the meshes' materials. Splits the roof's top skin into its own
 * material so the roof colour can differ from the white ceiling.
 */
export function dressModel(group, look = DEFAULT_LOOK, { envMap = null } = {}) {
  const mats = new Map()
  let roofTop = null
  group.traverse((o) => {
    if (!o.isMesh) return
    if (o.material.name === 'roofSkin' && o.name.endsWith('-skin-top')) {
      if (!roofTop) {
        roofTop = o.material.clone()
        roofTop.name = 'roofSkinTop'
      }
      o.material = roofTop
    }
    if (o.name === 'house-wall' && !o.geometry.userData.lookUV) {
      boxUV(o.geometry)
      o.geometry.userData.lookUV = true
    }
    if (o.material.name) mats.set(o.material.name, o.material)
  })

  for (const name of PAINTED) {
    const m = mats.get(name)
    if (m) applySet(m, metalSet(), { normalScale: 0.22, aoIntensity: 0.7, metal: FRAME_METAL, env: envMap })
  }
  for (const name of ['roofSkin', 'roofSkinTop']) {
    const m = mats.get(name)
    if (m) applySet(m, stuccoSet(), { normalScale: 0.55, aoIntensity: 0.8, metal: ROOF_METAL, env: envMap })
  }
  if (mats.get('wood')) {
    const m = mats.get('wood')
    applySet(m, woodSet(), { normalScale: 0.5, aoIntensity: 0.6 })
    m.color.set(0xffffff) // the colour map carries the tone
  }
  if (mats.get('house')) applySet(mats.get('house'), sidingSet(), { normalScale: 1, aoIntensity: 1 })
  if (mats.get('solidPanel')) applySet(mats.get('solidPanel'), stuccoSet(), { normalScale: 0.3, aoIntensity: 0.5 })
  const glass = mats.get('glass')
  if (glass) {
    glass.envMapIntensity = 1.6 // reads as glass from reflections, not tint
    glass.needsUpdate = true
  }

  group.userData.lookMaterials = mats
  applyFinish(group, look)
}

/**
 * Recolour a dressed group in place (no rebuild). Materials are mutated, so any clones made from
 * them (viewer highlight states) must be re-made afterwards.
 */
export function applyFinish(group, look = DEFAULT_LOOK) {
  const mats = group.userData.lookMaterials
  if (!mats) return
  const frame = new THREE.Color(finishOf(FRAME_FINISHES, look.frame).color)
  const shade = { aluminum: 1, channel: 0.955, sash: 0.93 }
  for (const name of PAINTED) mats.get(name)?.color.copy(frame).multiplyScalar(shade[name])
  mats.get('roofSkinTop')?.color.set(finishOf(ROOF_FINISHES, look.roof).color)
}

/** Ground plane (CircleGeometry, UVs 0..1 across `diameter` inches). */
export function dressGround(mesh, diameter) {
  const set = groundSet()
  applySet(mesh.material, set, { normalScale: 0.6, aoIntensity: 0.7 })
  const r = diameter / set.tile
  for (const k of ['map', 'normalMap', 'aoMap']) {
    // the ground has its own UV scale: give it its own texture copies (shared image data)
    const t = set[k].clone()
    t.repeat.set(r, r)
    t.needsUpdate = true
    mesh.material[k] = t
  }
  mesh.material.color.set(0xffffff)
  mesh.material.needsUpdate = true
}
