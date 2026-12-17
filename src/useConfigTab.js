import { ref } from 'vue'

/**
 * Configurator tabs (UI layout only). Each tab groups existing controls; switching tabs never
 * changes the plan, the layout or any stored value. `view` is the stage the tab opens on
 * (the 2D / 3D toggle still works on every tab).
 */
export const TABS = Object.freeze([
  Object.freeze({ id: 'model', label: 'Model', icon: 'home', view: '3d' }),
  Object.freeze({ id: 'structure', label: 'Structure', icon: 'architecture', view: '2d' }),
  Object.freeze({ id: 'wall', label: 'Wall', icon: 'view_week', view: '3d' }),
  Object.freeze({ id: 'panel', label: 'Panel', icon: 'grid_view', view: '3d' }),
  Object.freeze({ id: 'rows', label: 'Rows', icon: 'table_rows', view: '3d' }),
  Object.freeze({ id: 'roof', label: 'Roof', icon: 'roofing', view: '3d' }),
  Object.freeze({ id: 'floor', label: 'Floor', icon: 'crop_square', view: '3d' }),
])

/** Tabs whose work happens on a selected wall: the wall elevation dock is shown on these. */
export const WALL_TABS = Object.freeze(['wall', 'panel', 'rows'])

const tab = ref('model') // one shared value for the app shell, the sidebar and the viewer

export function useConfigTab() {
  return { tab, TABS }
}
