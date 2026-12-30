<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import BuildSummary from '../BuildSummary.vue'
import PanelLimitsSection from '../PanelLimitsSection.vue'
import RoofPanelsSection from '../RoofPanelsSection.vue'
import HeightsSection from '../config/HeightsSection.vue'
import { SECTIONS_4SEASON } from '../../sunroom/spec4season.js'
import { computeRoof } from '../../sunroom/roofPanels.js'
import { TOPICS } from '../../useCanvasUi.js'

/**
 * Canvas shell: the build summary, and the "More" panel of a topic with the settings that are
 * rarely used or need exact numbers. Everything else is edited on the model (the *Layer.vue files).
 */
const props = defineProps({
  topic: { type: String, required: true }, // a TOPICS id, or 'summary'
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
  notes: { type: Array, default: () => [] },
})
const emit = defineEmits(['close', 'count'])

const title = computed(() => TOPICS.find((t) => t.id === props.topic)?.label ?? 'Build summary')
const roof = computed(() => computeRoof(props.layout, SECTIONS_4SEASON))

const panel = ref(null)
const focus = () => nextTick(() => panel.value?.focus({ preventScroll: true }))
onMounted(focus)
watch(() => props.topic, focus)
</script>

<template>
  <aside ref="panel" class="topic" role="dialog" :aria-label="title" tabindex="-1" @keydown.esc.stop="emit('close')">
    <header class="head">
      <h2>{{ title }}</h2>
      <button class="x" type="button" title="Close (Esc)" :aria-label="`Close ${title}`" @click="emit('close')">
        <span class="material-icons" aria-hidden="true">close</span>
      </button>
    </header>
    <BuildSummary v-if="topic === 'summary'" class="summary-body" headless :layout="layout" :unit="unit" :notes="notes" @count="(i, n) => emit('count', i, n)" />
    <div v-else :key="topic" class="cfg body">
      <template v-if="topic === 'walls'">
        <PanelLimitsSection :unit="unit" />
      </template>
      <template v-else-if="topic === 'roof'">
        <HeightsSection :layout="layout" :unit="unit" />
        <RoofPanelsSection v-if="roof && !roof.error" :layout="layout" :unit="unit" />
        <section v-else>
          <div class="sec-head"><span class="dv-title">Roof panels</span></div>
          <p class="empty">{{ roof?.error || 'Set a house wall first.' }}</p>
        </section>
      </template>
    </div>
  </aside>
</template>

<style src="../config/sections.css"></style>

<style scoped>
.topic {
  position: absolute;
  top: 60px; /* under the 3D tool buttons */
  left: 12px;
  z-index: 9; /* over the views' own docks (z 5-8) */
  width: 330px;
  max-height: calc(100% - 136px); /* clear the 2D / 3D toggle */
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: var(--r-lg);
  background: var(--surface);
  box-shadow: var(--panel-shadow);
  color: var(--text-2);
  font-size: var(--fs-body);
  animation: topic-in 0.18s ease-out;
}
.topic:focus {
  outline: none;
}
@keyframes topic-in {
  from {
    opacity: 0;
  }
}
.head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 8px 8px 16px;
  border-bottom: 1px solid var(--border);
}
.head h2 {
  margin: 0;
  font-size: var(--fs-lead);
  font-weight: 600;
  color: var(--text);
}
.x {
  width: 36px;
  height: 36px;
  display: grid;
  place-items: center;
  padding: 0;
  border: none;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.x .material-icons {
  font-size: 20px;
}
.x:hover {
  background: var(--border-soft);
  color: var(--text);
}
.x:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: -2px;
}
.body {
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 4px 16px 12px;
  scrollbar-width: thin;
}
.summary-body {
  flex: 0 1 auto;
  min-height: 0;
  height: auto;
  overflow-y: auto;
  border-right: none;
}
/* phone: a sheet above the 2D / 3D toggle */
@media (max-width: 768px), (pointer: coarse) and (max-height: 500px) {
  .topic {
    top: auto;
    left: 8px;
    right: 8px;
    bottom: calc(68px + env(safe-area-inset-bottom, 0px));
    width: auto;
    max-height: 58%;
  }
}
@media (prefers-reduced-motion: reduce) {
  .topic {
    animation: none;
  }
}
</style>
