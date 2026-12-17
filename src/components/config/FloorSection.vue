<script setup>
import { inject } from 'vue'
import { LAYERS } from '../../sunroom/layers.js'

/**
 * Floor tab: placeholder until there are floor options. It only shows / hides the floor-track and
 * floor layers of the 3D view (the same layer state as the viewer's Layers popup, provided by
 * App.vue as 'layers3d'). Visual only.
 */
const layers = inject('layers3d')
const FLOOR_LAYERS = LAYERS.filter((l) => l.key === 'track' || l.key === 'floor')

function toggle(key) {
  layers.value = { ...layers.value, [key]: !layers.value[key] }
}
</script>

<template>
  <section>
    <div class="sec-head"><span class="dv-title">Floor</span></div>
    <p class="empty">No floor options yet. The floor track (the walls' bottom channels) is part of each wall.</p>
  </section>
  <section>
    <div class="sec-head"><span class="dv-title">Show in 3D</span></div>
    <ul class="layer-list">
      <li v-for="l in FLOOR_LAYERS" :key="l.key">
        <button class="dv-act" :class="{ on: layers[l.key] }" :aria-pressed="layers[l.key]" @click="toggle(l.key)">
          <span class="material-icons" aria-hidden="true">{{ layers[l.key] ? 'visibility' : 'visibility_off' }}</span>
          {{ l.label }}
        </button>
      </li>
    </ul>
    <p class="note">View only: hiding a layer does not change the plan or the parts list.</p>
  </section>
</template>

<style scoped>
.layer-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.layer-list .dv-act {
  width: 100%;
  justify-content: flex-start;
}
</style>
