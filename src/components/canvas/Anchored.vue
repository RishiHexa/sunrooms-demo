<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useOverlay, useOverlayFrame } from './overlay.js'

/**
 * Puts its content at a world point of the view on screen and keeps it there. `at` null, or a view
 * without overlays: the content is not placed (hidden), unless `dock` is set: then it sits centred
 * above the bottom bar. Kept inside the stage when `clamp` is set.
 */
const props = defineProps({
  at: { type: Object, default: null }, // { x, y, z } world inches
  dx: { type: Number, default: 0 }, // px from the point to the content's centre
  dy: { type: Number, default: 0 },
  dock: { type: Boolean, default: false },
  clamp: { type: Boolean, default: false },
})
const overlay = useOverlay()
const el = ref(null)
const docked = computed(() => props.dock && (!overlay.value || !props.at))

function place() {
  const e = el.value
  if (!e) return
  if (docked.value) {
    e.style.transform = ''
    e.style.visibility = ''
    return
  }
  const p = overlay.value && props.at ? overlay.value.project(props.at) : null
  e.style.visibility = p?.front ? '' : 'hidden'
  if (!p?.front) return
  let x = p.x + props.dx
  let y = p.y + props.dy
  const stage = e.offsetParent
  if (props.clamp && stage) {
    const w = e.offsetWidth / 2 + 10
    const h = e.offsetHeight / 2 + 10
    x = Math.min(Math.max(x, w), Math.max(stage.clientWidth - w, w))
    y = Math.min(Math.max(y, h), Math.max(stage.clientHeight - 92 - h, h)) // clear the bottom bar
  }
  e.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`
}
useOverlayFrame(overlay, place)
onMounted(place)
watch([() => props.at, () => props.dx, () => props.dy, docked], place, { flush: 'post' })
</script>

<template>
  <div ref="el" class="anchored" :class="{ docked }"><slot /></div>
</template>

<style scoped>
.anchored {
  position: absolute;
  top: 0;
  left: 0;
  pointer-events: none;
}
.anchored.docked {
  top: auto;
  left: 0;
  right: 0;
  bottom: 100px;
  display: flex;
  justify-content: center;
  padding: 0 12px;
}
/* phone: right above the full-width bottom bar */
@media (max-width: 768px), (pointer: coarse) and (max-height: 500px) {
  .anchored.docked {
    bottom: calc(76px + env(safe-area-inset-bottom, 0px));
    padding: 0 8px;
  }
}
</style>
