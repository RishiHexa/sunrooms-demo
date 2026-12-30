<script setup>
import { nextTick, ref, watch } from 'vue'
import { TOPICS } from '../../useCanvasUi.js'

/**
 * The menu row under the header: one tab per part of the sunroom. A tab opens that part's controls
 * on the canvas (CanvasLayers.vue); the open tab closes them again. Slides sideways when the tabs
 * do not fit (phones).
 */
const props = defineProps({
  topic: { type: String, default: null },
  disabled: { type: Boolean, default: false },
})
const emit = defineEmits(['topic'])

// keep the open tab in view: a part can also be opened from the model or the search
const strip = ref(null)
watch(
  () => props.topic,
  () =>
    nextTick(() => {
      const b = strip.value?.querySelector('.tab.on')
      if (b) strip.value.scrollLeft = b.offsetLeft - (strip.value.clientWidth - b.offsetWidth) / 2
    }),
)
</script>

<template>
  <nav ref="strip" class="strip" aria-label="Parts of the sunroom">
    <button
      v-for="t in TOPICS"
      :key="t.id"
      class="tab"
      :class="{ on: topic === t.id }"
      type="button"
      :disabled="disabled"
      :aria-expanded="topic === t.id"
      @click="emit('topic', topic === t.id ? null : t.id)"
    >
      <span class="material-icons" aria-hidden="true">{{ t.icon }}</span>
      {{ t.label }}
    </button>
  </nav>
</template>

<style scoped>
.strip {
  position: relative; /* offsetLeft of the tabs */
  flex: 0 0 auto;
  display: flex;
  overflow-x: auto;
  scrollbar-width: none;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  user-select: none;
}
.strip::-webkit-scrollbar {
  display: none;
}
.tab {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 40px;
  padding: 0 16px 0 12px;
  border: none;
  border-right: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font: 600 13px/1 var(--font);
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.15s, color 0.15s;
}
.tab .material-icons {
  font-size: 18px;
}
.tab:hover:not(.on, :disabled) {
  background: var(--surface-2);
}
.tab.on {
  background: var(--brand);
  color: #fff;
}
.tab:disabled {
  opacity: 0.5;
  cursor: default;
}
.tab:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: -2px;
}
@media (pointer: coarse) {
  .tab {
    height: 44px;
  }
}
</style>
