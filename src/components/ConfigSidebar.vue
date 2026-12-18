<script setup>
import { computed, nextTick, reactive, ref } from 'vue'
import BuildSummary from './BuildSummary.vue'
import PanelLimitsSection from './PanelLimitsSection.vue'
import RoofPanelsSection from './RoofPanelsSection.vue'
import RoofStyleSection from './config/RoofStyleSection.vue'
import LookSection from './config/LookSection.vue'
import HeightsSection from './config/HeightsSection.vue'
import WallSection from './config/WallSection.vue'
import WindowsDoorsSection from './config/WindowsDoorsSection.vue'
import CellsSection from './config/CellsSection.vue'
import FloorSection from './config/FloorSection.vue'
import { SECTIONS_4SEASON } from '../sunroom/spec4season.js'
import { computeRoof } from '../sunroom/roofPanels.js'
import { useConfigTab } from '../useConfigTab.js'

/**
 * Left sidebar: ONE scrolling column holding every tab's section as an accordion (one section open
 * at a time: the selected tab's), then the build summary folded underneath. The tab bar
 * (ConfigTabs.vue) sits above, across the full width; selecting a tab opens its section and closes
 * the others; opening a section from its header selects its tab. Layout only: every control is an
 * existing one, applying its edits through the same plan operations as before (see each section).
 */
const props = defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
  notes: { type: Array, default: () => [] },
})
const emit = defineEmits(['count'])

const { tab, TABS } = useConfigTab()
const roof = computed(() => computeRoof(props.layout, SECTIONS_4SEASON))

const summaryOpen = ref(true)
const errorCount = computed(() => props.layout.errors.length)

// ---- accordion: only the selected tab's section is open (client review: all open was confusing) ----
const open = reactive(Object.fromEntries(TABS.map((t) => [t.id, t.id === tab.value])))

const scroller = ref(null)
const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Open one section, close the others, and bring its header to the top of the column. */
function openOnly(id) {
  for (const t of TABS) open[t.id] = t.id === id
  tab.value = id
  nextTick(() => {
    const sc = scroller.value
    const el = sc?.querySelector(`[data-tab="${id}"]`)
    if (!el) return
    const y = el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop
    sc.scrollTo({ top: y, behavior: reduceMotion() ? 'auto' : 'smooth' })
  })
}

/** Tab bar / 3D selection: open that tab's section. */
function goTo(id) {
  openOnly(id)
}

/** A section header: opening it is the same as choosing its tab; pressing the open one folds it. */
function onHead(id) {
  if (open[id]) open[id] = false
  else openOnly(id)
}

defineExpose({ goTo })
</script>

<template>
  <aside class="cfg-side" :class="{ 'sum-open': summaryOpen }">
    <div ref="scroller" class="cfg cfg-body">
      <div v-for="t in TABS" :key="t.id" class="blk" :class="{ open: open[t.id] }" :data-tab="t.id">
        <button class="blk-head" type="button" :aria-expanded="open[t.id]" @click="onHead(t.id)">
          <span class="blk-title">
            <span class="material-icons blk-ico" aria-hidden="true">{{ t.icon }}</span>
            {{ t.label }}
          </span>
          <span class="material-icons" aria-hidden="true">{{ open[t.id] ? 'expand_less' : 'expand_more' }}</span>
        </button>
        <div v-show="open[t.id]" class="blk-body">
          <HeightsSection v-if="t.id === 'structure'" :layout="layout" :unit="unit" />

          <template v-else-if="t.id === 'wall'">
            <WallSection :layout="layout" :unit="unit" @count="(i, n) => emit('count', i, n)" />
            <PanelLimitsSection :unit="unit" />
          </template>

          <WindowsDoorsSection v-else-if="t.id === 'panel'" :layout="layout" :unit="unit" />

          <CellsSection v-else-if="t.id === 'cells'" :layout="layout" />

          <template v-else-if="t.id === 'roof'">
            <RoofStyleSection :layout="layout" />
            <RoofPanelsSection v-if="roof && !roof.error" :layout="layout" :unit="unit" :closable="false" />
            <section v-else>
              <div class="sec-head"><span class="dv-title">Roof panels</span></div>
              <p class="empty">{{ roof?.error || 'Set a house wall first.' }}</p>
            </section>
          </template>

          <LookSection v-else-if="t.id === 'color'" />

          <FloorSection v-else-if="t.id === 'floor'" />
        </div>
      </div>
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
  min-width: 0; /* a wide row inside must never widen the panel (it used to grow when a section opened) */
  overflow: hidden;
  display: flex;
  flex-direction: column;
  background: var(--surface);
  border-right: 1px solid var(--border);
  font-size: 11px;
  color: var(--text-2);
}

/* ---- one scrolling column of sections ---- */
.cfg-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-gutter: stable; /* the scrollbar appearing must not shift the content sideways */
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--border-strong) transparent;
}
.blk-head {
  width: 100%;
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 16px;
  border: none;
  border-top: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--text);
  font-size: 14px;
  font-weight: 700;
  text-align: left;
  cursor: pointer;
}
.blk:first-child .blk-head {
  border-top: none;
}
.blk-head:hover {
  background: var(--hover-bg);
}
.blk-head:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: -2px;
}
.blk-head .material-icons {
  font-size: 22px;
  color: var(--text-muted);
}
.blk-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.blk-head .blk-ico {
  font-size: 18px;
}
.blk.open .blk-head {
  background: var(--surface);
  color: var(--brand-ink);
}
.blk.open .blk-head .blk-ico {
  color: var(--brand-ink);
}
.blk-body {
  padding: 8px 16px 12px;
}

/* build summary, folded under the tab content. Open, it gets at least 40% of the column (it used to
   be squeezed to its header whenever the sections above were long) and any room the sections leave. */
.cfg-summary {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-top: 1px solid var(--border);
}
.sum-open .cfg-body {
  flex: 0 1 auto;
}
.cfg-summary.open {
  flex: 1 1 auto;
  min-height: 40%;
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
