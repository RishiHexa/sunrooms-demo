<script setup>
import { nextTick, onMounted, reactive, ref, watch } from 'vue'
import { useConfigTab } from '../useConfigTab.js'

/**
 * Tab bar: one row across the full width of the app, separate from the options panel below it
 * (the panel's width does not limit it). It slides sideways when the tabs do not fit: drag it with
 * the mouse, scroll it with the wheel, or swipe on touch. Selecting a tab only emits 'select';
 * App.vue asks the sidebar to scroll to that tab's section. Layout only.
 */
const emit = defineEmits(['select'])
const { tab, TABS } = useConfigTab()

const strip = ref(null)
const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Keep the selected tab inside the bar (it changes while the sections are scrolled). */
function centreTab() {
  const s = strip.value
  const b = s?.querySelector('.tab.on')
  if (!s || !b) return
  s.scrollTo({ left: b.offsetLeft - (s.clientWidth - b.offsetWidth) / 2, behavior: reduceMotion() ? 'auto' : 'smooth' })
}
watch(tab, () => nextTick(centreTab))
onMounted(centreTab)

// ---- drag the bar with the mouse (touch already scrolls it natively) ----
const DRAG_PX = 4 // below this a press is still a click on a tab
const drag = reactive({ on: false })
let press = null // { id, x, left, moved }
function onDown(e) {
  if (e.pointerType !== 'mouse' || e.button !== 0) return
  press = { id: e.pointerId, x: e.clientX, left: strip.value.scrollLeft, moved: false }
}
function onMove(e) {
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
function onUp(e) {
  if (!press || e.pointerId !== press.id) return
  if (press.moved) {
    // the release after a drag must not also select the tab under the pointer
    window.addEventListener('click', (ev) => ev.stopPropagation(), { capture: true, once: true })
    setTimeout(() => (drag.on = false), 0)
  }
  press = null
}
// a vertical wheel over the bar scrolls it sideways
function onWheel(e) {
  const s = strip.value
  if (!s || s.scrollWidth <= s.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
  e.preventDefault()
  s.scrollLeft += e.deltaY
}
</script>

<template>
  <nav
    ref="strip"
    class="strip"
    :class="{ dragging: drag.on }"
    aria-label="Configurator steps"
    @pointerdown="onDown"
    @pointermove="onMove"
    @pointerup="onUp"
    @pointercancel="onUp"
    @wheel="onWheel"
  >
    <button
      v-for="t in TABS"
      :key="t.id"
      class="tab"
      :class="{ on: tab === t.id }"
      :aria-current="tab === t.id ? 'step' : undefined"
      @click="emit('select', t.id)"
    >
      <span class="material-icons tab-ico" aria-hidden="true">{{ t.icon }}</span>
      <span class="tab-label">{{ t.label }}</span>
    </button>
  </nav>
</template>

<style scoped>
.strip {
  flex: 0 0 auto;
  display: flex;
  overflow-x: auto;
  scrollbar-width: none;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  user-select: none;
}
.strip.dragging,
.strip.dragging .tab {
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
  gap: 6px;
  height: 40px;
  padding: 0 16px 0 12px;
  border: none;
  border-right: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer; /* a tab is a button; the grab cursor shows only while the bar is being dragged */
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
.tab-ico {
  font-size: 18px;
}
</style>
