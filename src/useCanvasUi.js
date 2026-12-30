import { computed, ref, watch } from 'vue'
import { useIsPhone } from './useMedia.js'

/**
 * Which app shell is shown (UI layout only; nothing here touches the plan, layout or exports):
 *   'form'    the sidebar with its tabs (default)
 *   'canvas'  full-width 2D / 3D canvas with a bottom bar; replaces the form step by step, and the
 *             form goes away when it covers everything
 * Remembered per browser. Phones always get the form shell for now.
 */
const KEY = 'sunroom.ui'

function load() {
  try {
    return localStorage.getItem(KEY) === 'canvas' ? 'canvas' : 'form'
  } catch {
    return 'form'
  }
}
const uiMode = ref(load()) // one shared value for the app shell and the views
watch(uiMode, (v) => {
  try {
    localStorage.setItem(KEY, v)
  } catch {
    /* private mode: just not remembered */
  }
})

/** Bottom bar entries that open a panel of controls. Until a part can be edited on the canvas
 *  itself, its panel holds the form's own sections (components/canvas/TopicPanel.vue). */
export const TOPICS = Object.freeze([
  Object.freeze({ id: 'walls', label: 'Walls', icon: 'view_week' }),
  Object.freeze({ id: 'openings', label: 'Doors & windows', icon: 'window' }),
  Object.freeze({ id: 'roof', label: 'Roof', icon: 'roofing' }),
  Object.freeze({ id: 'floor', label: 'Floor', icon: 'grid_on' }),
  Object.freeze({ id: 'colors', label: 'Colors', icon: 'palette' }),
])

/** Call in a component's setup: { uiMode, canvasUi } (canvasUi = the canvas shell is on screen). */
export function useCanvasUi() {
  const isPhone = useIsPhone()
  return { uiMode, canvasUi: computed(() => uiMode.value === 'canvas' && !isPhone.value) }
}
