import { computed, ref } from 'vue'
import { NO_SELECTION, makeSelection, reconcile } from './drill.js'

/**
 * The 3D view's drill-down selection wall -> panel(s) -> row(s) (UI only, see drill.js). The wall
 * part is the wall editor's open wall; panels / rows are kept per wall, so changing the wall resets
 * them. Ctrl + click adds parts on other walls (selection.others); the primary wall stays the wall
 * editor's open wall, the elevation's wall and the resize grips' wall.
 *
 * One instance is provided by App.vue ('select3d'), so the 3D view, the wall elevation and the
 * sidebar tabs (Rows) select the same cells. Selection only: nothing here is stored or measured.
 * @param wallEditor a useWallEditor() instance
 * @param layout     ref of the current layout
 */
export function useDrillSelection(wallEditor, layout) {
  const { editor, open, close } = wallEditor
  const drill = ref(NO_SELECTION)
  const selection = computed(() => {
    const wall = editor.open ? editor.wall : -1
    const d = drill.value
    return reconcile(d.wall === wall && wall >= 0 ? d : makeSelection(wall), layout.value)
  })
  function applyDrill(next) {
    const cur = selection.value
    if (next.wall !== cur.wall) {
      if (next.wall >= 0) open(next.wall)
      else close()
    }
    drill.value = makeSelection(next.wall, next.panels, next.cells, next.others)
  }
  return { selection, applyDrill }
}
