import { ref, watch } from 'vue'
import { DEFAULT_LOOK, normalizeLook } from './finishes.js'

const LOOK_KEY = 'sunroom3d.look'

function loadLook() {
  try {
    const raw = localStorage.getItem(LOOK_KEY)
    if (raw) return normalizeLook(JSON.parse(raw))
  } catch {
    // unreadable / blocked storage: defaults
  }
  return normalizeLook(DEFAULT_LOOK)
}

/**
 * The 3D finish choice (frame / roof colour). Module-level singleton like
 * useFloorPlan, so the save / load code can reach it whether or not the 3D viewer has been
 * opened yet. Remembered per browser; the colours are also written into saved configurations.
 */
const look = ref(loadLook())

let skipPersist = false // set by a shared link: its colours are shown but not remembered
watch(look, (v) => {
  if (skipPersist) {
    skipPersist = false
    return
  }
  try {
    localStorage.setItem(LOOK_KEY, JSON.stringify(v))
  } catch {
    // storage full / blocked: the choice just is not remembered
  }
})

function setLook(patch, { persist = true } = {}) {
  skipPersist = !persist
  look.value = { ...look.value, ...patch }
}

export function useLook() {
  return { look, setLook }
}
