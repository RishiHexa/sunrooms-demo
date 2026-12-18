<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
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
 * Left sidebar: ONE scrolling column holding every tab's section, in tab order, linked both ways
 * with the tab bar (ConfigTabs.vue): choosing a tab scrolls its section to the top of the column,
 * and scrolling the column selects the tab of the section at the top. A footer opens the build
 * summary in place of the column (full height) and steps Back / Next through the sections.
 * Layout only: every control is an existing one, applying its edits through the same plan
 * operations as before (see each section).
 */
const props = defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
  notes: { type: Array, default: () => [] },
})
const emit = defineEmits(['count', 'step'])

const { tab, TABS } = useConfigTab()
const roof = computed(() => computeRoof(props.layout, SECTIONS_4SEASON))

const index = computed(() => Math.max(0, TABS.findIndex((t) => t.id === tab.value)))
const prev = computed(() => TABS[index.value - 1] ?? null)
const next = computed(() => TABS[index.value + 1] ?? null)

const summaryOpen = ref(false)
const errorCount = computed(() => props.layout.errors.length)

const scroller = ref(null)

// ---- folding: a section header folds / unfolds its section, to keep only what is needed open.
// Remembered per browser (UI state only, nothing about the plan). ----
const FOLD_KEY = 'sunroom.foldedSections'
function loadFolded() {
  try {
    const v = JSON.parse(localStorage.getItem(FOLD_KEY) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}
const folded = reactive(Object.fromEntries(TABS.map((t) => [t.id, loadFolded().includes(t.id)])))
watch(folded, () => {
  try {
    localStorage.setItem(FOLD_KEY, JSON.stringify(TABS.filter((t) => folded[t.id]).map((t) => t.id)))
  } catch {
    /* private mode: just not remembered */
  }
})
function toggleFold(id) {
  folded[id] = !folded[id]
  if (!folded[id]) tab.value = id // opening a section makes it the current one
}
const allFolded = computed(() => TABS.every((t) => folded[t.id]))
function foldAll(on) {
  for (const t of TABS) folded[t.id] = on
}

const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

// ---- tab -> section: scroll the chosen section's header to the top of the column ----
// While that scroll runs (and after it, until the user scrolls by hand) the scroll spy is held,
// so a short last section that cannot reach the top keeps its own tab selected.
let held = false
function hold() {
  held = true
}
function release() {
  held = false
}
function goTo(id) {
  tab.value = id
  summaryOpen.value = false
  folded[id] = false // choosing a tab always shows its section
  hold()
  nextTick(() => {
    const sc = scroller.value
    const el = sc?.querySelector(`[data-tab="${id}"]`)
    if (!sc || !el) return
    const y = el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop
    sc.scrollTo({ top: y, behavior: reduceMotion() ? 'auto' : 'smooth' })
  })
}

// ---- section -> tab (scroll spy): the section whose header is at or above the top line ----
let frame = 0
function spy() {
  frame = 0
  const sc = scroller.value
  if (!sc || held || summaryOpen.value) return
  const top = sc.getBoundingClientRect().top + 24
  let id = TABS[0].id
  if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 2) {
    id = TABS[TABS.length - 1].id // at the very bottom: the last section
  } else {
    for (const el of sc.querySelectorAll('[data-tab]')) {
      if (el.getBoundingClientRect().top <= top) id = el.dataset.tab
      else break
    }
  }
  if (id !== tab.value) tab.value = id
}
function onScroll() {
  if (!frame) frame = requestAnimationFrame(spy)
}
// any scrolling the user does by hand hands control back to the spy
const USER_INPUT = ['wheel', 'touchstart', 'pointerdown', 'keydown']
onMounted(() => USER_INPUT.forEach((t) => scroller.value?.addEventListener(t, release, { passive: true })))
onBeforeUnmount(() => {
  cancelAnimationFrame(frame)
  USER_INPUT.forEach((t) => scroller.value?.removeEventListener(t, release))
})

defineExpose({ goTo })
</script>

<template>
  <aside class="cfg-side">
    <div v-show="!summaryOpen" ref="scroller" class="cfg cfg-body" @scroll="onScroll">
      <div class="fold-bar">
        <button class="dv-act sm ghost" type="button" @click="foldAll(!allFolded)">
          <span class="material-icons" aria-hidden="true">{{ allFolded ? 'unfold_more' : 'unfold_less' }}</span>
          {{ allFolded ? 'Open all' : 'Close all' }}
        </button>
      </div>
      <div v-for="(t, i) in TABS" :key="t.id" class="blk" :class="{ cur: tab === t.id, folded: folded[t.id] }" :data-tab="t.id">
        <button
          class="blk-head"
          type="button"
          :aria-expanded="!folded[t.id]"
          :aria-controls="`cfg-sec-${t.id}`"
          :title="folded[t.id] ? `Open ${t.label}` : `Close ${t.label}`"
          @click="toggleFold(t.id)"
        >
          <span class="blk-num" aria-hidden="true">{{ i + 1 }}</span>
          <span class="blk-text">
            <span class="blk-title">{{ t.label }}</span>
            <span v-if="!folded[t.id]" class="blk-hint">{{ t.hint }}</span>
          </span>
          <span class="material-icons blk-chev" aria-hidden="true">expand_more</span>
        </button>
        <div v-show="!folded[t.id]" :id="`cfg-sec-${t.id}`" class="blk-body">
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

    <template v-if="summaryOpen">
      <header class="sum-head">
        <div class="blk-text">
          <h2 class="blk-title">Build summary</h2>
          <p class="blk-hint">{{ layout.spec.name }}</p>
        </div>
        <button class="close" type="button" aria-label="Close the build summary" title="Back to the options" @click="summaryOpen = false">
          <span class="material-icons" aria-hidden="true">close</span>
        </button>
      </header>
      <BuildSummary id="cfg-build-summary" class="sum-body" headless :layout="layout" :unit="unit" :notes="notes" @count="(i, n) => emit('count', i, n)" />
    </template>

    <footer class="cfg-foot">
      <button
        class="sum-toggle"
        :class="{ on: summaryOpen }"
        type="button"
        :aria-expanded="summaryOpen"
        aria-controls="cfg-build-summary"
        @click="summaryOpen = !summaryOpen"
      >
        <span class="material-icons" aria-hidden="true">{{ summaryOpen ? 'tune' : 'summarize' }}</span>
        <span class="sum-label">{{ summaryOpen ? 'Back to options' : 'Summary' }}</span>
        <span v-if="errorCount && !summaryOpen" class="sum-err" :title="`${errorCount} problem${errorCount === 1 ? '' : 's'}`">{{ errorCount }}</span>
      </button>
      <div v-if="!summaryOpen" class="step-nav">
        <button v-if="prev" class="dv-act ghost nav-btn back" type="button" :title="`Back to ${prev.label}`" @click="emit('step', prev.id)">
          <span class="material-icons" aria-hidden="true">chevron_left</span>Back
        </button>
        <button v-if="next" class="dv-act primary nav-btn fwd" type="button" :title="`Next: ${next.label}`" @click="emit('step', next.id)">
          {{ next.label }}<span class="material-icons" aria-hidden="true">chevron_right</span>
        </button>
      </div>
    </footer>
  </aside>
</template>

<style src="./config/sections.css"></style>

<style scoped>
.cfg-side {
  height: 100%;
  min-height: 0;
  min-width: 0; /* a wide row inside must never widen the panel */
  overflow: hidden;
  display: flex;
  flex-direction: column;
  background: var(--surface);
  border-right: 1px solid var(--border);
  font-size: var(--fs-body);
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
.blk + .blk {
  border-top: 6px solid var(--surface-2); /* a band between sections, so each reads as its own block */
}
/* section header: sticks to the top while its section is scrolled through */
.fold-bar {
  display: flex;
  justify-content: flex-end;
  padding: 4px 8px 0;
  background: var(--surface);
}
.blk-head {
  position: sticky;
  top: 0;
  z-index: 2;
  width: 100%;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 14px 10px 12px 18px;
  border: none;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
  text-align: left;
  cursor: pointer;
}
.blk-head:hover {
  background: var(--surface-2);
}
.blk-head:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: -2px;
}
.blk.folded .blk-head {
  align-items: center;
  padding-top: 10px;
  padding-bottom: 10px;
}
.blk-chev {
  flex: 0 0 auto;
  align-self: center;
  font-size: 22px;
  color: var(--text-muted);
  transition: transform 0.2s;
}
.blk.folded .blk-chev {
  transform: rotate(-90deg);
}
.blk.folded .blk-num {
  width: 24px;
  height: 24px;
  font-size: var(--fs-label);
}
.blk-num {
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  border-radius: var(--r-md);
  background: var(--border-soft);
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: var(--fs-body);
  font-weight: 500;
  transition: background-color 0.15s, color 0.15s;
}
.blk.cur .blk-num {
  background: var(--brand);
  color: #fff;
}
.blk-text {
  flex: 1;
  min-width: 0;
}
.blk-title {
  display: block;
  margin: 0;
  font-family: var(--font);
  font-size: 16px;
  font-weight: 700;
  line-height: 1.25;
  color: var(--text);
}
.blk-hint {
  display: block;
  margin: 2px 0 0;
  font-size: var(--fs-label);
  line-height: 1.4;
  color: var(--text-muted);
}
.blk-body {
  padding: 4px 14px 18px 18px;
}

/* ---- build summary in place of the column ---- */
.sum-head {
  flex: 0 0 auto;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 14px 14px 12px 18px;
  border-bottom: 1px solid var(--border);
}
.close {
  flex: 0 0 auto;
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  padding: 0;
  border: none;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text-muted);
  font-size: 20px;
  cursor: pointer;
}
.close:hover {
  background: var(--border-soft);
  color: var(--text);
}
.close:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: 1px;
}
.sum-body {
  flex: 1 1 auto;
  min-height: 0;
  height: auto;
  border-right: none;
}

/* ---- footer: summary + Back / Next ---- */
.cfg-foot {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  padding-bottom: max(10px, env(safe-area-inset-bottom, 0px));
  border-top: 1px solid var(--border);
  background: var(--surface-2);
}
.sum-toggle {
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 10px 0 8px;
  border: 1px solid var(--border-strong);
  border-radius: var(--r-sm);
  background: var(--surface);
  color: var(--text);
  font-size: var(--fs-label);
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 0.15s;
}
.sum-toggle .material-icons {
  font-size: 18px;
  color: var(--text-muted);
}
.sum-toggle:hover {
  border-color: var(--text-faint);
}
.sum-toggle.on,
.sum-toggle.on .material-icons {
  border-color: var(--brand-ink);
  color: var(--brand-ink);
}
.sum-toggle:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: 1px;
}
.sum-label {
  overflow: hidden;
  text-overflow: ellipsis;
}
.sum-err {
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  display: grid;
  place-items: center;
  border-radius: 9px;
  background: var(--danger-bar);
  color: #fff;
  font: 600 var(--fs-cap) var(--font-mono);
}
.step-nav {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 4px;
}
.nav-btn {
  gap: 2px;
}
.nav-btn .material-icons {
  font-size: 18px;
}
.nav-btn.back {
  padding: 0 10px 0 4px;
}
.nav-btn.fwd {
  padding: 0 6px 0 12px;
}
</style>
