import { ref } from 'vue'

/**
 * View preferences shared by the 2D plan and the 3D view (display only: never stored in the plan,
 * the layout, the parts list or a saved file).
 *   showDimensions  wall length dimensions (lines, labels and, in 2D, their lock / orientation toggles)
 */
const showDimensions = ref(true)

export function useViewPrefs() {
  return { showDimensions }
}
