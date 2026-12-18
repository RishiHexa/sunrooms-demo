/**
 * Outside view for the 3D viewer (VISUAL ONLY): a Poly Haven HDRI (CC0, public/hdri/) projected
 * on a grounded skybox round the room, so the view out of the glass shows a real setting.
 *
 * Nothing here is product data and nothing here feeds the layout, cut list, parts list, pricing,
 * drawings or any stored value. 'plain' is the viewer exactly as before this option existed.
 * The choice is remembered per browser (UI state only, never saved with the plan).
 */
import { ref, watch } from 'vue'
import * as THREE from 'three'
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'
import { GroundedSkybox } from 'three/examples/jsm/objects/GroundedSkybox.js'

// hdri: file in public/hdri (2k, polyhaven.com, CC0). Scene units are inches.
export const SCENES = Object.freeze([
  { id: 'plain', label: 'Plain', icon: 'crop_free' },
  { id: 'garden', label: 'Garden', icon: 'yard', hdri: 'pretoria_gardens_2k.hdr' },
  // meadow / lakeside / forest / winter were dropped (2026-12-18): they did not sit well with the room
])

export const DEFAULT_SCENE = 'plain'
export const sceneById = (id) => SCENES.find((s) => s.id === id) ?? SCENES[0]

// Grounded skybox: the camera height the photo was taken at and the radius of its flat ground.
export const SKYBOX = Object.freeze({ height: 70, radius: 2900 })

const KEY = 'sunroom.scenery'
function load() {
  try {
    const v = localStorage.getItem(KEY)
    return SCENES.some((s) => s.id === v) ? v : DEFAULT_SCENE // a dropped scene falls back
  } catch {
    return DEFAULT_SCENE
  }
}
const scenery = ref(load())
watch(scenery, (v) => {
  try {
    localStorage.setItem(KEY, v)
  } catch {
    /* private mode: just not remembered */
  }
})
/** The chosen outside view (a shared ref holding a SCENES id). */
export const useScenery = () => scenery

const textures = new Map() // file -> Promise<DataTexture>, kept for the page's life
function loadHdri(file) {
  if (!textures.has(file)) {
    const p = new HDRLoader().loadAsync(`${import.meta.env.BASE_URL}hdri/${file}`).then((t) => {
      t.mapping = THREE.EquirectangularReflectionMapping
      return t
    })
    p.catch(() => textures.delete(file)) // a failed load can be retried
    textures.set(file, p)
  }
  return textures.get(file)
}

/**
 * Build the outside view for scene `id` centred at plan point `center` ({ x, y }). Resolves to
 * { mesh, setTint(color), dispose() }, or null for 'plain'. Rejects when the HDRI cannot load.
 */
export async function buildScenery(id, center) {
  const sc = sceneById(id)
  if (!sc.hdri) return null
  const tex = await loadHdri(sc.hdri)
  const mesh = new GroundedSkybox(tex, SKYBOX.height, SKYBOX.radius)
  mesh.material.fog = false
  mesh.material.depthWrite = false
  mesh.renderOrder = -1
  mesh.position.set(center?.x ?? 0, SKYBOX.height - 0.5, center?.y ?? 0) // its ground just under the floor
  mesh.name = 'scenery'
  return {
    mesh,
    /** Tint for the time of day: white = the photo as taken. */
    setTint(color) {
      mesh.material.color.copy(color)
    },
    dispose() {
      mesh.geometry.dispose()
      mesh.material.dispose() // the texture stays cached
    },
  }
}
