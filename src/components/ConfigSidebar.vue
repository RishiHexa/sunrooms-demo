<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import BuildSummary from './BuildSummary.vue'
import PanelLimitsSection from './PanelLimitsSection.vue'
import RoofPanelsSection from './RoofPanelsSection.vue'
import ModelSection from './config/ModelSection.vue'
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
 * Left sidebar. A tab slider on top, then ONE scrolling column holding every tab's section, then
 * the build summary folded underneath. Clicking a tab scrolls to its section; scrolling the column
 * moves the selected tab to the section at the top. Layout only: every control is an existing one,
 * applying its edits through the same plan operations as before (see each section).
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

// ---- collapsible section headers ----
const open = reactive(Object.fromEntries(TABS.map((t) => [t.id, true])))

// ---- tab slider <-> scrolling column ----
const scroller = ref(null)
const strip = ref(null)
const spacer = ref(0) // room under the last section so that every section can reach the top

const sections = () => [...(scroller.value?.querySelectorAll('[data-tab]') ?? [])]
const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

// While a tab click is scrolling the column, the scroll must not move the selection again.
let locked = false
let lockTimer = 0
let raf = 0
const HAS_SCROLLEND = typeof window !== 'undefined' && 'onscrollend' in window

function release() {
  locked = false
  clearTimeout(lockTimer)
}

function goTo(id) {
  tab.value = id
  open[id] = true
  nextTick(() => {
    const sc = scroller.value
    const el = sc?.querySelector(`[data-tab="${id}"]`)
    if (!el) return
    const y = el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop
    locked = true
    clearTimeout(lockTimer)
    lockTimer = setTimeout(release, HAS_SCROLLEND ? 2500 : 900) // scrollend releases sooner where it exists
    sc.scrollTo({ top: y, behavior: reduceMotion() ? 'auto' : 'smooth' })
    if (Math.abs(sc.scrollTop - y) < 1) release() // already there: no scroll event will follow
  })
}

/** The selected tab is the last section whose top has reached the top of the column. */
function spy() {
  const sc = scroller.value
  if (!sc || locked) return
  const edge = sc.getBoundingClientRect().top + 12
  let cur = null
  for (const el of sections()) {
    if (el.getBoundingClientRect().top <= edge) cur = el.dataset.tab
    else break
  }
  if (cur && cur !== tab.value) tab.value = cur
}
function onScroll() {
  if (locked || raf) return
  raf = requestAnimationFrame(() => {
    raf = 0
    spy()
  })
}

function measure() {
  const sc = scroller.value
  const last = sections().at(-1)
  if (sc && last) spacer.value = Math.max(0, Math.round(sc.clientHeight - last.offsetHeight))
}

/** Keep the selected tab inside the slider. */
function centreTab() {
  const s = strip.value
  const b = s?.querySelector('.tab.on')
  if (!s || !b) return
  const left = b.offsetLeft - (s.clientWidth - b.offsetWidth) / 2
  s.scrollTo({ left, behavior: reduceMotion() ? 'auto' : 'smooth' })
}
watch(tab, () => nextTick(centreTab))

// ---- drag the slider with the mouse (touch already scrolls it natively) ----
const DRAG_PX = 4 // below this a press is still a click on a tab
const drag = reactive({ on: false })
let press = null // { id, x, left, moved }
function onStripDown(e) {
  if (e.pointerType !== 'mouse' || e.button !== 0) return
  press = { id: e.pointerId, x: e.clientX, left: strip.value.scrollLeft, moved: false }
}
function onStripMove(e) {
  if (!press || e.pointerId !== press.id) return
  const dx = e.clientX - press.x
  if (!press.moved) {
    if (Math.abs(dx) < DRAG_PX) return
    press.moved = true
    drag.on = true
    strip.value.setPointerCapture(e.pointerId) // only once it is a drag, so a plain click still reaches its tab
  }
  strip.value.scrollLeft = press.left - dx
}
function onStripUp(e) {
  if (!press || e.pointerId !== press.id) return
  if (press.moved) {
    // the release after a drag must not also select the tab under the pointer
    window.addEventListener('click', (ev) => ev.stopPropagation(), { capture: true, once: true })
    setTimeout(() => (drag.on = false), 0)
  }
  press = null
}
// a vertical wheel over the slider scrolls it sideways
function onStripWheel(e) {
  const s = strip.value
  if (!s || s.scrollWidth <= s.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
  e.preventDefault()
  s.scrollLeft += e.deltaY
}

let ro
onMounted(() => {
  ro = new ResizeObserver(measure)
  ro.observe(scroller.value)
  const last = sections().at(-1)
  if (last) ro.observe(last)
  scroller.value.addEventListener('scrollend', release)
  measure()
  centreTab()
})
onBeforeUnmount(() => {
  ro?.disconnect()
  scroller.value?.removeEventListener('scrollend', release)
  cancelAnimationFrame(raf)
  clearTimeout(lockTimer)
})
</script>

<template>
  <aside class="cfg-side">
    <nav
      ref="strip"
      class="strip"
      :class="{ dragging: drag.on }"
      aria-label="Configurator steps"
      @pointerdown="onStripDown"
      @pointermove="onStripMove"
      @pointerup="onStripUp"
      @pointercancel="onStripUp"
      @wheel="onStripWheel"
    >
      <button
        v-for="(t, i) in TABS"
        :key="t.id"
        class="tab"
        :class="{ on: tab === t.id }"
        :aria-current="tab === t.id ? 'step' : undefined"
        @click="goTo(t.id)"
      >
        <span class="tab-num">{{ i + 1 }}</span>
        <span class="material-icons tab-ico" aria-hidden="true">{{ t.icon }}</span>
        <span class="tab-label">{{ t.label }}</span>
      </button>
    </nav>

    <div ref="scroller" class="cfg cfg-body" @scroll.passive="onScroll">
      <div v-for="t in TABS" :key="t.id" class="blk" :data-tab="t.id">
        <button class="blk-head" type="button" :aria-expanded="open[t.id]" @click="open[t.id] = !open[t.id]">
          <span>{{ t.label }}</span>
          <span class="material-icons" aria-hidden="true">{{ open[t.id] ? 'expand_less' : 'expand_more' }}</span>
        </button>
        <div v-show="open[t.id]" class="blk-body">
          <template v-if="t.id === 'structure'">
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

          <ModelSection v-else-if="t.id === 'model'" :layout="layout" />

          <template v-else-if="t.id === 'wall'">
            <WallSection :layout="layout" :unit="unit" @count="(i, n) => emit('count', i, n)" />
            <PanelLimitsSection :unit="unit" />
          </template>

          <WindowsDoorsSection v-else-if="t.id === 'panel'" :layout="layout" :unit="unit" />

          <RowsSection v-else-if="t.id === 'rows'" :layout="layout" />

          <template v-else-if="t.id === 'roof'">
            <RoofStyleSection :layout="layout" />
            <RoofPanelsSection v-if="roof && !roof.error" :layout="layout" :unit="unit" :closable="false" />
            <section v-else>
              <div class="sec-head"><span class="dv-title">Roof panels</span></div>
              <p class="empty">{{ roof?.error || 'Roof panels are available once the plan has one house wall.' }}</p>
            </section>
            <WallOverhangSection :layout="layout" :unit="unit" />
          </template>

          <LookSection v-else-if="t.id === 'color'" />

          <FloorSection v-else-if="t.id === 'floor'" />
        </div>
      </div>
      <div class="spacer" :style="{ height: spacer + 'px' }" aria-hidden="true"></div>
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

/* ---- tab slider ---- */
.strip {
  flex: 0 0 auto;
  display: flex;
  overflow-x: auto;
  scrollbar-width: none;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  cursor: grab;
  user-select: none;
}
.strip.dragging {
  cursor: grabbing;
}
.strip.dragging .tab {
  pointer-events: none;
}
.strip::-webkit-scrollbar {
  display: none;
}
.tab {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 40px;
  padding: 0 10px 0 7px;
  border: none;
  border-right: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  cursor: inherit;
  transition: background-color 0.15s, color 0.15s;
}
.tab:hover:not(.on) {
  background: var(--surface-2);
}
.tab.on {
  background: var(--brand);
  color: #fff;
}
.tab:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: -2px;
}
.tab-num {
  width: 19px;
  height: 19px;
  display: grid;
  place-items: center;
  border: 1.5px solid currentColor;
  border-radius: 50%;
  font: 600 10px var(--font-mono);
}
.tab-ico {
  font-size: 16px;
}

/* ---- one scrolling column of sections ---- */
.cfg-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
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
.blk-body {
  padding: 8px 16px 12px;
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
  flex: 0 1 40%;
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
