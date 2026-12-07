import { ref, watch } from 'vue'
import { DEFAULT_LOOK, normalizeLook } from './finishes.js'
import { PHONE_QUERY } from '../useMedia.js'

const LOOK_KEY = 'sunroom3d.look'

function loadLook() {
  try {
    const raw = localStorage.getItem(LOOK_KEY)
    if (raw) return normalizeLook(JSON.parse(raw))
  } catch {
    // unreadable / blocked storage: defaults
  }
  const phone = typeof window !== 'undefined' && !!window.matchMedia?.(PHONE_QUERY).matches
  return normalizeLook({ ...DEFAULT_LOOK, ao: !phone }) // AO is costly on phones
}

/**
 * The 3D finish choice (frame / roof colour, ambient occlusion). Module-level singleton like
 * useFloorPlan, so the save / load code can reach it whether or not the 3D viewer has been
 * opened yet. Remembered per browser; the colours are also written into saved configurations.
 */
const look = ref(loadLook())

watch(look, (v) => {
  try {
    localStorage.setItem(LOOK_KEY, JSON.stringify(v))
  } catch {
    // storage full / blocked: the choice just is not remembered
  }
})

function setLook(patch) {
  look.value = { ...look.value, ...patch }
}

export function useLook() {
  return { look, setLook }
}
