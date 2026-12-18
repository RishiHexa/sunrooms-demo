<script setup>
import { computed, inject } from 'vue'
import { useFloorPlan } from '../../floorplan/useFloorPlan.js'
import { orderedWalls } from '../../sunroom/wallNumbers.js'

/**
 * Wall chooser for the sidebar tabs. It selects the same wall as clicking it in the 3D view (the
 * shared 3D wall editor, provided by App.vue as 'wall3d'). Selection only; nothing is stored.
 * Numbers follow the build summary (display only, sunroom/wallNumbers.js).
 */
const props = defineProps({
  layout: { type: Object, required: true },
  house: { type: Boolean, default: false }, // also offer the house wall
})

const { plan } = useFloorPlan()
const wall3d = inject('wall3d')
const current = computed(() => (wall3d.editor.open ? wall3d.editor.wall : -1))

const chips = computed(() => {
  const list = orderedWalls(props.layout.walls).map((w, i) => ({
    index: w.index,
    text: String(i + 1),
    title: w.name ? `Wall ${i + 1} (${w.name})` : `Wall ${i + 1}`,
    bad: !w.buildable,
  }))
  if (props.house) {
    const h = plan.value.walls.findIndex((w) => w.house)
    if (h >= 0) list.push({ index: h, text: 'House', title: 'House wall', bad: false })
  }
  return list
})

function pick(i) {
  if (i === current.value) wall3d.close()
  else wall3d.open(i)
}
</script>

<template>
  <div class="wall-picker" role="group" aria-label="Choose a wall">
    <button
      v-for="c in chips"
      :key="c.index"
      class="chip"
      :class="{ on: c.index === current, bad: c.bad }"
      :aria-pressed="c.index === current"
      :title="c.title + (c.index === current ? ' (click again to deselect)' : '')"
      @click="pick(c.index)"
    >
      {{ c.text }}
    </button>
  </div>
</template>

<style scoped>
.wall-picker {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 0 0 4px;
}
.chip {
  min-width: 36px;
  height: 34px;
  padding: 0 12px;
  border: 1px solid var(--border-strong);
  border-radius: var(--r-sm);
  background: var(--surface);
  color: var(--text);
  font: 500 var(--fs-body) var(--font-mono);
  cursor: pointer;
  transition: background-color 0.15s, border-color 0.15s, color 0.15s;
}
.chip:hover {
  border-color: var(--text-faint);
}
.chip.on {
  background: var(--brand);
  border-color: var(--brand);
  color: #fff;
}
.chip.bad:not(.on) {
  border-color: var(--danger-ink);
  color: var(--danger-ink);
}
.chip:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: 1px;
}
</style>
