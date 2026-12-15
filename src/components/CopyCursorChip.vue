<script setup>
import { onBeforeUnmount, ref, watch } from 'vue'
import { useCopyFormat } from '../sunroom/useCopyFormat.js'

/**
 * While copy-formatting mode is on, a chip follows the mouse anywhere on the page ("Casement
 * copied — click ✓ to paste"), so the copied formatting feels held. Display only; it never takes
 * pointer events. Mounted once (App.vue).
 */
const { state } = useCopyFormat()
const pos = ref(null) // { x, y } client px; null until the pointer moves (or after it leaves the page)

const onMove = (e) => {
  if (e.pointerType === 'touch') return // no hover on touch: the chip would sit under the finger
  pos.value = { x: e.clientX, y: e.clientY }
}
const onLeave = () => (pos.value = null)

function listen(on) {
  const m = on ? 'addEventListener' : 'removeEventListener'
  window[m]('pointermove', onMove, { passive: true })
  document.documentElement[m]('pointerleave', onLeave)
}
watch(
  () => state.active,
  (a) => {
    pos.value = null
    listen(a)
  },
)
onBeforeUnmount(() => listen(false))
</script>

<template>
  <div v-if="state.active && state.source && pos" class="copy-chip" :style="{ transform: `translate(${pos.x + 16}px, ${pos.y + 18}px)` }" aria-hidden="true">
    <span class="material-icons">content_copy</span>
    <span><b>{{ state.source.label }}</b> copied — click <span class="ok material-icons">check_circle</span> to paste</span>
    <span v-if="state.applied.length" class="n">{{ state.applied.length }} applied</span>
  </div>
</template>

<style scoped>
.copy-chip {
  position: fixed;
  left: 0;
  top: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 9px 5px 7px;
  border-radius: 8px;
  background: rgba(24, 24, 24, 0.9);
  color: #fff;
  font: 12px/1.2 var(--font);
  white-space: nowrap;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3);
  pointer-events: none;
  will-change: transform;
}
.copy-chip > .material-icons {
  font-size: 15px;
  color: #ffd770;
}
.copy-chip b {
  font-weight: 700;
}
.ok {
  font-size: 14px;
  vertical-align: -3px;
  color: #7ee08a;
}
.n {
  padding: 1px 6px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.16);
  font-size: 11px;
}
</style>
