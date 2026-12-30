<script setup>
import { useFloorPlan } from '../floorplan/useFloorPlan.js'
import { useViewPrefs } from '../useViewPrefs.js'

/**
 * Top-right toolbar shared by the 2D plan and the 3D view: undo, redo, fit the camera, show / hide
 * the dimensions, and the in. / mm toggle. Undo / redo / fit are emitted so each view does its own
 * housekeeping (closing popups, refitting its camera); history and unit are the shared plan state.
 */
const emit = defineEmits(['undo', 'redo', 'fit'])
const { unit, canUndo, canRedo } = useFloorPlan()
const { showDimensions } = useViewPrefs()
</script>

<template>
  <div class="toolbar" @pointerdown.stop>
    <div class="dv-bar">
      <button class="dv-btn" data-tip="Undo (Ctrl+Z)" aria-label="Undo" :disabled="!canUndo" @click="emit('undo')">
        <span class="material-icons" aria-hidden="true">undo</span>
      </button>
      <button class="dv-btn" data-tip="Redo (Ctrl+Y)" aria-label="Redo" :disabled="!canRedo" @click="emit('redo')">
        <span class="material-icons" aria-hidden="true">redo</span>
      </button>
      <button class="dv-btn" data-tip="Fit to view" aria-label="Fit to view" @click="emit('fit')">
        <span class="material-icons" aria-hidden="true">center_focus_strong</span>
      </button>
      <button
        class="dv-btn"
        :class="{ on: showDimensions }"
        :data-tip="showDimensions ? 'Hide dimensions' : 'Show dimensions'"
        :aria-label="showDimensions ? 'Hide dimensions' : 'Show dimensions'"
        :aria-pressed="showDimensions"
        @click="showDimensions = !showDimensions"
      >
        <span class="material-icons" aria-hidden="true">straighten</span>
      </button>
    </div>
    <div class="dv-seg tb-seg" role="group" aria-label="Units">
      <button :class="{ on: unit === 'in' }" title="Inches" @click="unit = 'in'">in.</button>
      <button :class="{ on: unit === 'mm' }" title="Millimeters" @click="unit = 'mm'">mm</button>
    </div>
  </div>
</template>

<style scoped>
/* top right, in the same canvas-button style as the 3D toolbar on the left (.dv-btn / .dv-seg in
   style.css): a row of buttons, the unit toggle stacked under it */
.toolbar {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: 8; /* tooltips above every popover / dock of the views (z 5-7) */
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
}
.tb-seg {
  flex-direction: column;
}
.tb-seg > button {
  padding: 6px 10px;
}
/* tooltips hang from the button's right edge, so they stay on screen at the right of the window */
.dv-btn[data-tip]::after {
  left: auto;
  right: 0;
  transform: scale(0.9);
  transform-origin: top right;
}
.dv-btn[data-tip]:hover::after,
.dv-btn[data-tip]:focus-visible::after {
  transform: scale(1);
}
@media (max-width: 768px), (pointer: coarse) and (max-height: 500px) {
  .toolbar {
    top: 8px;
    right: 8px;
    flex-direction: row;
    gap: 6px;
  }
  .tb-seg {
    flex-direction: row;
  }
}
</style>
