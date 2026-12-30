<script setup>
import { computed } from 'vue'
import HomeLayer from './HomeLayer.vue'
import WallsLayer from './WallsLayer.vue'
import OpeningsLayer from './OpeningsLayer.vue'
import RoofLayer from './RoofLayer.vue'
import FloorLayer from './FloorLayer.vue'
import ColorsLayer from './ColorsLayer.vue'
import { useShell } from './overlay.js'
import './canvas.css'

/** Canvas shell: the bars, handles and trays of the open topic, over the view (see overlay.js). */
defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
})
const { topic } = useShell()
const LAYERS = { walls: WallsLayer, openings: OpeningsLayer, roof: RoofLayer, floor: FloorLayer, colors: ColorsLayer }
const layer = computed(() => LAYERS[topic.value] ?? HomeLayer)
</script>

<template>
  <div class="layers">
    <component :is="layer" :layout="layout" :unit="unit" />
  </div>
</template>

<style scoped>
.layers {
  position: absolute;
  inset: 0;
  z-index: 8;
  overflow: hidden;
  pointer-events: none;
}
</style>
