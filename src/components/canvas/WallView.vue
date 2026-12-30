<script setup>
import { computed, inject, watch } from 'vue'
import WallElevation from '../WallElevation.vue'
import { makeSelection } from '../../sunroom/drill.js'
import { orderedWalls, wallLabel } from '../../sunroom/wallNumbers.js'

/**
 * Canvas shell: the flat drawing of the selected wall, filling the stage above the bottom bar (the
 * tray and the bar of the selection float over the strip left below), with a button per wall.
 * With no wall selected the first one is picked.
 */
const props = defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
})
const select3d = inject('select3d')
const selection = computed(() => select3d.selection.value)
const walls = computed(() => orderedWalls(props.layout.walls).map((w, i) => ({ index: w.index, label: wallLabel(i + 1, w.name) })))
const pick = (i) => i !== selection.value.wall && select3d.applyDrill(makeSelection(i))

// no wall, or the house wall (not drawn here): the first wall
watch(
  [() => selection.value.wall, walls],
  ([i, list]) => {
    if (list.length && !list.some((w) => w.index === i)) select3d.applyDrill(makeSelection(list[0].index))
  },
  { immediate: true },
)
</script>

<template>
  <div class="wall-view">
    <div class="walls" role="group" aria-label="Wall">
      <button
        v-for="w in walls"
        :key="w.index"
        class="wall-btn"
        :class="{ on: w.index === selection.wall }"
        type="button"
        :aria-pressed="w.index === selection.wall"
        @click="pick(w.index)"
      >
        {{ w.label }}
      </button>
    </div>
    <div class="drawing">
      <WallElevation
        v-if="walls.some((w) => w.index === selection.wall)"
        full
        :layout="layout"
        :unit="unit"
        :selection="selection"
        @select="select3d.applyDrill"
      />
      <p v-else class="none">No walls to draw yet. Set a house wall on the plan first.</p>
    </div>
  </div>
</template>

<style scoped>
.wall-view {
  position: absolute;
  inset: 0;
  z-index: 7; /* over the plan / 3D view, under the canvas layers */
  display: flex;
  flex-direction: column;
  padding-bottom: 260px; /* the tray, the bar of the selection and the bottom bar */
  background: var(--paper);
}
.walls {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 4px;
  padding: 8px;
}
.wall-btn {
  height: 34px;
  padding: 0 12px;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  font: 500 var(--fs-body) / 1.2 var(--font);
  cursor: pointer;
}
.wall-btn.on {
  border-color: var(--brand);
  background: var(--brand);
  color: #fff;
}
.wall-btn:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: 2px;
}
.drawing {
  flex: 1;
  min-height: 0;
}
.none {
  text-align: center;
  color: var(--text-muted);
}
</style>
