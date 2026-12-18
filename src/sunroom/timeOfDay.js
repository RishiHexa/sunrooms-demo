/**
 * Time of day for the 3D viewer: where the sun is, its colour and strength, the sky light and the
 * backdrop. Visual only: nothing here feeds the layout, cut list, BOM or pricing, and the model's
 * own materials are not touched (see look.js).
 *
 * 'midday' is exactly what the viewer hard-coded before this option existed (same sun offset,
 * colours, intensities, exposure and backdrop), so the default view is unchanged.
 *
 * The choice is remembered per browser (UI state only, never saved with the plan).
 */
import { ref, watch } from 'vue'
import * as THREE from 'three'

// sun: offset from the model centre in model radii (x, y, z): y is up. The viewer's original sun
// sat at (0.8, 1.6, 1.1).
export const TIMES = Object.freeze([
  {
    id: 'morning',
    label: 'Morning',
    icon: 'wb_twilight',
    sun: [1.7, 0.75, 0.9],
    sunColor: 0xffd9b0,
    sunIntensity: 2.2,
    sky: 0xe3ecf6,
    groundLight: 0xb8a890,
    hemiIntensity: 0.55,
    env: 0.28,
    exposure: 0.85,
    background: 0xf1e6da,
  },
  {
    id: 'midday',
    label: 'Midday',
    icon: 'light_mode',
    sun: [0.8, 1.6, 1.1],
    sunColor: 0xfff4e6,
    sunIntensity: 2.6,
    sky: 0xffffff,
    groundLight: 0xb8b0a0,
    hemiIntensity: 0.6,
    env: 0.3,
    exposure: 0.85,
    background: 0xe8eef4,
  },
  {
    id: 'afternoon',
    label: 'Afternoon',
    icon: 'wb_sunny',
    sun: [-0.9, 1.25, 1.2],
    sunColor: 0xffe8c8,
    sunIntensity: 2.5,
    sky: 0xfdf6ea,
    groundLight: 0xb8ab94,
    hemiIntensity: 0.58,
    env: 0.3,
    exposure: 0.85,
    background: 0xebeae6,
  },
  {
    id: 'evening',
    label: 'Evening',
    icon: 'wb_twilight',
    sun: [-1.8, 0.55, 0.8],
    sunColor: 0xff9e5e,
    sunIntensity: 2.0,
    sky: 0xc9c3d8,
    groundLight: 0x8a6e5a,
    hemiIntensity: 0.45,
    env: 0.22,
    exposure: 0.9,
    background: 0xe4cdbd,
  },
  {
    id: 'night',
    label: 'Night',
    icon: 'dark_mode',
    sun: [-0.6, 1.7, 0.9], // moonlight
    sunColor: 0x9db4e0,
    sunIntensity: 0.55,
    sky: 0x4a5a80,
    groundLight: 0x1c2230,
    hemiIntensity: 0.35,
    env: 0.12,
    exposure: 1.0,
    background: 0x1a2233,
  },
])

export const DEFAULT_TIME = 'midday'
export const timeById = (id) => TIMES.find((t) => t.id === id) ?? TIMES.find((t) => t.id === DEFAULT_TIME)

const KEY = 'sunroom.timeOfDay'
function load() {
  try {
    const v = localStorage.getItem(KEY)
    return TIMES.some((t) => t.id === v) ? v : DEFAULT_TIME
  } catch {
    return DEFAULT_TIME
  }
}
const time = ref(load())
watch(time, (v) => {
  try {
    localStorage.setItem(KEY, v)
  } catch {
    /* private mode: just not remembered */
  }
})

/** The chosen time of day (a shared ref holding a TIMES id). */
export const useTimeOfDay = () => time


/**
 * The lighting of a time of day as values: { sunDir (offset from the model centre in model radii),
 * sunColor, sunIntensity, sky, ground, hemi, env, exposure, background } (colours as THREE.Color).
 */
export function lightOf(id) {
  const t = timeById(id)
  return {
    sunDir: new THREE.Vector3(...t.sun),
    sunColor: new THREE.Color(t.sunColor),
    sunIntensity: t.sunIntensity,
    sky: new THREE.Color(t.sky),
    ground: new THREE.Color(t.groundLight),
    hemi: t.hemiIntensity,
    env: t.env,
    exposure: t.exposure,
    background: new THREE.Color(t.background),
  }
}

/** A light state between a and b (k = 0..1): the change from one time of day to another. */
export function mixLight(a, b, k) {
  const n = (x, y) => x + (y - x) * k
  return {
    sunDir: a.sunDir.clone().lerp(b.sunDir, k),
    sunColor: a.sunColor.clone().lerp(b.sunColor, k),
    sunIntensity: n(a.sunIntensity, b.sunIntensity),
    sky: a.sky.clone().lerp(b.sky, k),
    ground: a.ground.clone().lerp(b.ground, k),
    hemi: n(a.hemi, b.hemi),
    env: n(a.env, b.env),
    exposure: n(a.exposure, b.exposure),
    background: a.background.clone().lerp(b.background, k),
  }
}

/**
 * Light the scene with a light state (lightOf / mixLight). `center` / `radius` frame the model (the
 * sun is placed around it, as the viewer always did); the shadow camera keeps its own bounds.
 */
export function applyLight(L, { scene, renderer, sun, hemi, center, radius }) {
  if (center && radius) {
    sun.position.copy(center).addScaledVector(L.sunDir, radius)
    sun.target.position.copy(center)
  }
  sun.color.copy(L.sunColor)
  sun.intensity = L.sunIntensity
  hemi.color.copy(L.sky)
  hemi.groundColor.copy(L.ground)
  hemi.intensity = L.hemi
  scene.environmentIntensity = L.env
  renderer.toneMappingExposure = L.exposure
  if (scene.background?.isColor) scene.background.copy(L.background)
  else scene.background = L.background.clone()
  if (scene.fog) scene.fog.color.copy(L.background)
}

/** Light the scene for a time of day at once. */
export const applyTimeOfDay = (id, ctx) => applyLight(lightOf(id), ctx)