import { ref } from 'vue'

/** The tabs under the header: the parts of the sunroom that can be edited (components/canvas/*Layer.vue). */
export const TOPICS = Object.freeze([
  Object.freeze({ id: 'walls', label: 'Walls', icon: 'view_week' }),
  Object.freeze({ id: 'openings', label: 'Doors & windows', icon: 'window' }),
  Object.freeze({ id: 'roof', label: 'Roof', icon: 'roofing' }),
  Object.freeze({ id: 'floor', label: 'Floor', icon: 'grid_on' }),
  Object.freeze({ id: 'colors', label: 'Colors', icon: 'palette' }),
])

const partsTab = ref('frame') // 'frame' | 'roof' | 'floor'
/** The open tab of the parts list (PartsList.vue), shared so other places can open it on one. */
export const usePartsTab = () => partsTab
