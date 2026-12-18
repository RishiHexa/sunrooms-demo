import { ref } from 'vue'

/**
 * Configurator tabs (UI layout only). Each tab is a section of the sidebar's single column, shown
 * as an accordion: selecting a tab opens its section and closes the others. Tabs
 * never change the plan, the layout or any stored value, and never switch the 2D / 3D view
 * (only the 2D / 3D toggle does).
 */
// hint: one plain-language line under the step title in the sidebar (display only)
export const TABS = Object.freeze([
  Object.freeze({ id: 'structure', label: 'Structure', icon: 'architecture', hint: 'How tall the room is.' }),
  Object.freeze({ id: 'wall', label: 'Wall', icon: 'view_week', hint: 'Pick a wall, then set its width and panels.' }),
  Object.freeze({ id: 'panel', label: 'Panel', icon: 'grid_view', hint: 'Choose a window or door for each panel.' }),
  Object.freeze({ id: 'cells', label: 'Cells', icon: 'grid_on', hint: 'Select parts of panels, or click them in the wall drawing, to change them.' }),
  Object.freeze({ id: 'roof', label: 'Roof', icon: 'roofing', hint: 'Roof shape, overhang and roof panels.' }),
  Object.freeze({ id: 'color', label: 'Color', icon: 'palette', hint: 'Frame and roof colors.' }),
  Object.freeze({ id: 'floor', label: 'Floor', icon: 'crop_square', hint: 'What the 3D view shows of the floor.' }),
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
