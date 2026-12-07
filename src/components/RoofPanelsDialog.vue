<script setup>
import { onMounted, ref } from 'vue'
import RoofPanelsSection from './RoofPanelsSection.vue'

/**
 * Roof panel settings in a floating popup beside the Dimensions panel. It has no backdrop, so the
 * 3D roof stays visible and live while you edit. Esc (with focus inside) or the X closes it.
 */
defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
})
const emit = defineEmits(['close'])
const root = ref(null)
onMounted(() => root.value?.focus())
</script>

<template>
  <Teleport to="body">
    <div
      ref="root"
      class="roof-pop dv-panel"
      role="dialog"
      aria-label="Roof panels"
      tabindex="-1"
      @pointerdown.stop
      @keydown.esc.stop="emit('close')"
    >
      <div class="pop-body">
        <RoofPanelsSection :layout="layout" :unit="unit" @close="emit('close')" />
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.roof-pop {
  position: fixed;
  top: 64px;
  right: 336px; /* left of the 300px Dimensions panel */
  width: 330px;
  max-height: calc(100vh - 88px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  z-index: 40;
  font-size: 11px;
  color: var(--text-2);
  outline: none;
  box-shadow: var(--panel-shadow);
}
.pop-body {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}
/* phone: a sheet along the bottom */
@media (max-width: 768px) {
  .roof-pop {
    top: auto;
    right: 8px;
    left: 8px;
    bottom: 8px;
    width: auto;
    max-height: 70vh;
  }
}
</style>
