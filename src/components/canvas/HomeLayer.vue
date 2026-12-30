<script setup>
import { computed, inject, nextTick } from 'vue'
import Anchored from './Anchored.vue'
import { useOverlay, useShell } from './overlay.js'
import { wallLabel, wallNumbers } from '../../sunroom/wallNumbers.js'

/**
 * No topic open, in 3D: a dot on the roof, on each wall and on the floor, so what can be edited
 * is visible on the model itself. Positions come from the layout only.
 */
const props = defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
})
const { topic, view } = useShell()
const overlay = useOverlay()
const wall3d = inject('wall3d')

function go(id) {
  const o = overlay.value
  topic.value = id
  nextTick(() => o?.lookAt?.(id))
}
function openWall(index) {
  wall3d.open(index)
  topic.value = 'walls'
}

const dots = computed(() => {
  const { house, walls } = props.layout
  if (view.value !== '3d' || !overlay.value?.is3d || !house) return []
  const out = []
  const along = (house.amin + house.amax) / 2
  const depth = house.depth / 2
  const y = house.style === 'studio' ? house.ridgeHeight : (house.frontHeight + house.heightAtHouse) / 2
  out.push({
    key: 'roof',
    tip: 'Roof: shape, overhang and height',
    at: { x: house.origin.x + house.ea.x * along + house.eout.x * depth, y, z: house.origin.y + house.ea.y * along + house.eout.y * depth },
    run: () => go('roof'),
  })
  const numbers = wallNumbers(walls)
  for (const w of walls) {
    if (!w.buildable) continue
    const mid = w.length / 2
    out.push({
      key: `wall-${w.index}`,
      tip: wallLabel(numbers.get(w.index), w.name),
      at: { x: w.origin.x + w.right.x * mid, y: (w.topLeft + w.topRight) / 4, z: w.origin.y + w.right.y * mid },
      run: () => openWall(w.index),
    })
  }
  // the front corner: the wall end farthest from the house, then farthest along it
  const fromHouse = (p) => (p.x - house.origin.x) * house.eout.x + (p.y - house.origin.y) * house.eout.y
  const side = (p) => (p.x - house.origin.x) * house.ea.x + (p.y - house.origin.y) * house.ea.y
  const front = walls.flatMap((w) => [w.origin, w.end]).sort((a, b) => fromHouse(b) - fromHouse(a) || side(b) - side(a))[0]
  if (front) out.push({ key: 'floor', tip: 'Floor', at: { x: front.x, y: 0, z: front.y }, run: () => go('floor') })
  return out
})
</script>

<template>
  <Anchored v-for="d in dots" :key="d.key" :at="d.at">
    <button class="cx-dot" type="button" :data-tip="d.tip" :aria-label="d.tip" @click="d.run()"></button>
  </Anchored>
</template>
