<script setup>
import Anchored from './Anchored.vue'
import { useIsPhone } from '../../useMedia.js'

/**
 * The bar of the selected part: its name, then the default slot's .cx-btn buttons. Floats over the
 * part at `at` (a world point), or sits above the 2D / 3D toggle on phones and where nothing can float.
 */
defineProps({
  name: { type: String, required: true },
  at: { type: Object, default: null },
  dy: { type: Number, default: -44 },
  error: { type: String, default: '' }, // why the last edit was refused
})
const isPhone = useIsPhone()
</script>

<template>
  <Anchored :at="isPhone ? null : at" :dy="dy" dock clamp class="ctx">
    <div class="stack">
      <p v-if="error" class="cx-err" role="alert">{{ error }}</p>
      <div class="cx-bar" role="toolbar" :aria-label="name">
        <span class="cx-name">{{ name }}</span>
        <slot />
      </div>
    </div>
  </Anchored>
</template>

<style scoped>
.ctx {
  z-index: 3;
}
.stack {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  max-width: 100%;
}
.stack .cx-err {
  margin: 0;
}
.cx-bar {
  overflow-x: auto;
  scrollbar-width: none;
}
</style>
