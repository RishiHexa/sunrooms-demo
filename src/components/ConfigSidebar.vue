<script setup>
import { computed, ref } from 'vue'
import BuildSummary from './BuildSummary.vue'
import PanelLimitsSection from './PanelLimitsSection.vue'
import RoofPanelsSection from './RoofPanelsSection.vue'
import RoofStyleSection from './config/RoofStyleSection.vue'
import LookSection from './config/LookSection.vue'
import HeightsSection from './config/HeightsSection.vue'
import WallSection from './config/WallSection.vue'
import WindowsDoorsSection from './config/WindowsDoorsSection.vue'
import RowsSection from './config/RowsSection.vue'
import WallOverhangSection from './config/WallOverhangSection.vue'
import FloorSection from './config/FloorSection.vue'
import { SECTIONS_4SEASON } from '../sunroom/spec4season.js'
import { computeRoof } from '../sunroom/roofPanels.js'
import { useConfigTab } from '../useConfigTab.js'

/**
 * Left sidebar: the controls of the current configurator tab, and the build summary folded
 * underneath. Layout only: every control is an existing one, applying its edits through the
 * same plan operations as before (see each section).
 */
const props = defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
  notes: { type: Array, default: () => [] },
})
const emit = defineEmits(['count'])

const { tab, TABS } = useConfigTab()
const current = computed(() => TABS.find((t) => t.id === tab.value) ?? TABS[0])
const number = computed(() => TABS.indexOf(current.value) + 1)

const roof = computed(() => (tab.value === 'roof' ? computeRoof(props.layout, SECTIONS_4SEASON) : null))

const summaryOpen = ref(true)
const errorCount = computed(() => props.layout.errors.length)
</script>

<template>
  <aside class="cfg-side">
    <header class="cfg-top">
      <span class="cfg-num">{{ number }}</span>
      <h2>{{ current.label }}</h2>
    </header>

    <div class="cfg cfg-body">
      <template v-if="tab === 'model'">
        <RoofStyleSection :layout="layout" />
        <LookSection />
      </template>

      <template v-else-if="tab === 'structure'">
        <section>
          <div class="sec-head"><span class="dv-title">Floor plan</span></div>
          <ul class="tips">
            <li>Drag a corner to reshape the room; corners near 90° / 45° snap (hold Alt to drag freely).</li>
            <li>Click a wall's dimension to type its length, set its orientation, or make it the house wall.</li>
            <li><span class="material-icons" aria-hidden="true">add</span> on a wall adds a corner; <b>45°</b> at a square corner makes a corner wall.</li>
          </ul>
        </section>
        <HeightsSection :layout="layout" :unit="unit" />
      </template>

      <template v-else-if="tab === 'wall'">
        <WallSection :layout="layout" :unit="unit" @count="(i, n) => emit('count', i, n)" />
        <PanelLimitsSection :unit="unit" />
      </template>

      <WindowsDoorsSection v-else-if="tab === 'panel'" :layout="layout" :unit="unit" />

      <RowsSection v-else-if="tab === 'rows'" :layout="layout" />

      <template v-else-if="tab === 'roof'">
        <RoofPanelsSection v-if="roof && !roof.error" :layout="layout" :unit="unit" :closable="false" />
        <section v-else>
          <div class="sec-head"><span class="dv-title">Roof panels</span></div>
          <p class="empty">{{ roof?.error || 'Roof panels are available once the plan has one house wall.' }}</p>
        </section>
        <WallOverhangSection :layout="layout" :unit="unit" />
      </template>

      <FloorSection v-else-if="tab === 'floor'" />
    </div>

    <div class="cfg-summary" :class="{ open: summaryOpen }">
      <button class="sum-toggle" type="button" :aria-expanded="summaryOpen" aria-controls="cfg-build-summary" @click="summaryOpen = !summaryOpen">
        <span class="material-icons" aria-hidden="true">{{ summaryOpen ? 'expand_more' : 'expand_less' }}</span>
        <span class="sum-title">Build summary</span>
        <span v-if="errorCount" class="sum-err" :title="`${errorCount} problem${errorCount === 1 ? '' : 's'}`">{{ errorCount }}</span>
        <span class="sum-badge">{{ layout.spec.name }}</span>
      </button>
      <BuildSummary
        v-show="summaryOpen"
        id="cfg-build-summary"
        class="sum-body"
        headless
        :layout="layout"
        :unit="unit"
        :notes="notes"
        @count="(i, n) => emit('count', i, n)"
      />
    </div>
  </aside>
</template>

<style src="./config/sections.css"></style>

<style scoped>
.cfg-side {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--surface);
  border-right: 1px solid var(--border);
  font-size: 11px;
  color: var(--text-2);
}
.cfg-top {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 44px;
  padding: 0 16px;
  border-bottom: 1px solid var(--border);
}
.cfg-num {
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--brand);
  color: #fff;
  font: 600 11px var(--font-mono);
}
h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--text);
}
.cfg-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 4px 16px 12px;
  scrollbar-width: thin;
  scrollbar-color: var(--border-strong) transparent;
}
.tips {
  margin: 0;
  padding-left: 16px;
  line-height: 1.5;
}
.tips li + li {
  margin-top: 4px;
}
.tips .material-icons {
  font-size: 13px;
  vertical-align: -2px;
}

/* build summary, folded under the tab content */
.cfg-summary {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-top: 1px solid var(--border);
}
.cfg-summary.open {
  flex: 0 1 45%;
}
.sum-toggle {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 6px;
  height: 38px;
  padding: 0 12px 0 10px;
  border: none;
  background: var(--surface);
  color: var(--text);
  font-size: 13px;
  font-weight: 700;
  text-align: left;
  cursor: pointer;
}
.sum-toggle:hover {
  background: var(--surface-2);
}
.sum-toggle:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: -2px;
}
.sum-toggle .material-icons {
  font-size: 20px;
  color: var(--text-muted);
}
.sum-title {
  flex: 1;
}
.sum-err {
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  display: grid;
  place-items: center;
  border-radius: 9px;
  background: #e53e3e;
  color: #fff;
  font: 600 10px var(--font-mono);
}
.sum-badge {
  padding: 3px 8px;
  border-radius: 6px;
  background: var(--brand);
  color: #fff;
  font: 400 10px var(--font-mono);
  white-space: nowrap;
}
.sum-body {
  flex: 1 1 auto;
  min-height: 0;
  height: auto;
  border-right: none;
}
</style>
