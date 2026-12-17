import { ref } from 'vue'

/**
 * Configurator tabs (UI layout only). Each tab is a section of the sidebar's single scrolling
 * column; the tab strip scrolls to a section, and scrolling the column moves the selection. Tabs
 * never change the plan, the layout or any stored value, and never switch the 2D / 3D view
 * (only the 2D / 3D toggle does).
 */
export const TABS = Object.freeze([
  Object.freeze({ id: 'structure', label: 'Structure', icon: 'architecture' }),
  Object.freeze({ id: 'wall', label: 'Wall', icon: 'view_week' }),
  Object.freeze({ id: 'panel', label: 'Panel', icon: 'grid_view' }),
  Object.freeze({ id: 'cells', label: 'Cells', icon: 'grid_on' }),
  Object.freeze({ id: 'roof', label: 'Roof', icon: 'roofing' }),
  Object.freeze({ id: 'color', label: 'Color', icon: 'palette' }),
  Object.freeze({ id: 'floor', label: 'Floor', icon: 'crop_square' }),
])

/**
 * Tabs whose work happens on a selected wall. No longer used to show the elevation dock: the dock
 * is independent of the tabs and shows whenever a wall is selected in the 3D view.
 */
export const WALL_TABS = Object.freeze(['wall', 'panel', 'cells'])

const tab = ref('structure') // one shared value for the app shell, the sidebar and the viewer

export function useConfigTab() {
  return { tab, TABS }
}
