<script setup>
/** Colors topic: frame and roof finish tiles above the bottom bar. A preview only: never on the cut list. */
import Anchored from './Anchored.vue'
import { FRAME_FINISHES, ROOF_FINISHES } from '../../sunroom/look.js'
import { useLook } from '../../sunroom/useLook.js'

defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
})

const { look, setLook } = useLook()
const swatch = (c) => '#' + c.toString(16).padStart(6, '0')
const groups = [
  { key: 'frame', name: 'Frame', list: FRAME_FINISHES },
  { key: 'roof', name: 'Roof', list: ROOF_FINISHES },
]
</script>

<template>
  <Anchored dock>
    <div class="cx-tray tray">
      <div v-for="g in groups" :key="g.key" class="group" role="radiogroup" :aria-label="`${g.name} color`">
        <span class="cx-name">{{ g.name }}</span>
        <button v-for="f in g.list" :key="f.key" class="cx-tile" :class="{ on: look[g.key] === f.key }" type="button" role="radio" :aria-checked="look[g.key] === f.key" @click="setLook({ [g.key]: f.key })">
          <span class="dot" :style="{ background: swatch(f.color) }" />
          {{ f.label }}
        </button>
      </div>
    </div>
  </Anchored>
</template>

<style scoped>
.tray {
  flex-wrap: wrap;
  justify-content: center;
  column-gap: 20px;
}
.group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.cx-tile {
  width: 84px;
}
.dot {
  width: 30px;
  height: 30px;
  border: 1px solid var(--border-strong);
  border-radius: 50%;
}
</style>
