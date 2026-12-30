<script setup>
import { computed, nextTick, provide, ref, watch, onBeforeUnmount } from 'vue'
import FloorPlanEditor from './components/FloorPlanEditor.vue'
import SunroomViewer3D from './components/SunroomViewer3D.vue'
import ConfigSidebar from './components/ConfigSidebar.vue'
import ConfigTabs from './components/ConfigTabs.vue'
import CopyCursorChip from './components/CopyCursorChip.vue'
import { useFloorPlan } from './floorplan/useFloorPlan.js'
import { useSunroom } from './sunroom/useSunroom.js'
import { setPanelCount } from './floorplan/geometry.js'
import CanvasBar from './components/canvas/CanvasBar.vue'
import TopicPanel from './components/canvas/TopicPanel.vue'
import CanvasLayers from './components/canvas/CanvasLayers.vue'
import FindBox from './components/canvas/FindBox.vue'
import ProblemPins from './components/canvas/ProblemPins.vue'
import FirstTip from './components/canvas/FirstTip.vue'
import WallView from './components/canvas/WallView.vue'
import { useIsPhone } from './useMedia.js'
import { useCanvasUi } from './useCanvasUi.js'
import { useViewPrefs } from './useViewPrefs.js'
import { useTheme } from './useTheme.js'
import { downloadConfig, readConfigFile } from './floorplan/saveLoadFile.js'
import { useLook } from './sunroom/useLook.js'
import { useWallEditor } from './floorplan/useWallEditor.js'
import { useDrillSelection } from './sunroom/useDrillSelection.js'
import { level as drillLevel, makeSelection } from './sunroom/drill.js'
import { ALL_LAYERS_ON } from './sunroom/layers.js'
import { buildShareUrl, decodeShare, shareFromHash } from './floorplan/shareLink.js'

const { isDark, toggleTheme } = useTheme()
const { plan, unit, commit, loadConfig, undo, redo, canUndo, canRedo } = useFloorPlan()
const { look, setLook } = useLook()
const { showDimensions } = useViewPrefs()
const { layout, roof } = useSunroom()

const view = ref('2d') // '2d' | '3d' | 'wall' (canvas shell only: the flat wall drawing)
const touring = ref(false) // the 3D walk-through is on: the 2D / 3D switch is hidden
const viewerMounted = ref(false) // create the WebGL context only once 3D is first opened
const notes = ref([])

// The 3D view's wall selection (its wall editor) and layer toggles, shared with the sidebar tabs
// so their controls act on the wall selected in 3D. UI state only; edits still go through the
// wall editor's geometry operations (useWallEditor.js). The 2D plan keeps its own editor popup.
const wall3d = useWallEditor()
provide('wall3d', wall3d)
const drill3d = useDrillSelection(wall3d, layout)
provide('select3d', drill3d)
provide('layers3d', ref({ ...ALL_LAYERS_ON }))

// Phones: the sidebar (tab controls + build summary) is a slide-in drawer instead of a fixed sidebar.
const isPhone = useIsPhone()
const summaryOpen = ref(false)
watch(isPhone, (p) => {
  if (!p) summaryOpen.value = false
})

// ---- resizable sidebar (layout only; remembered per browser) ----
const SIDE_MIN = 240
const SIDE_MAX = 560
const SIDE_DEFAULT = 320
const clampSide = (w) => Math.min(Math.max(Math.round(w), SIDE_MIN), SIDE_MAX)
function loadSide() {
  try {
    const v = Number(localStorage.getItem('sunroom.sideWidth'))
    return Number.isFinite(v) && v > 0 ? clampSide(v) : SIDE_DEFAULT
  } catch {
    return SIDE_DEFAULT
  }
}
const sideWidth = ref(loadSide())
const resizingSide = ref(false)
function saveSide() {
  try {
    localStorage.setItem('sunroom.sideWidth', String(sideWidth.value))
  } catch {
    /* private mode: the width just is not remembered */
  }
}
function onSplitDown(e) {
  if (e.button !== 0) return
  e.preventDefault()
  const start = { x: e.clientX, w: sideWidth.value }
  resizingSide.value = true
  // listen on the window, not the handle: the pointer leaves the handle as soon as the panel moves
  const move = (ev) => (sideWidth.value = clampSide(start.w + ev.clientX - start.x))
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', up)
    resizingSide.value = false
    saveSide()
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', up)
}
function onSplitKey(e) {
  const step = e.shiftKey ? 40 : 10
  if (e.key === 'ArrowLeft') sideWidth.value = clampSide(sideWidth.value - step)
  else if (e.key === 'ArrowRight') sideWidth.value = clampSide(sideWidth.value + step)
  else if (e.key === 'Home') sideWidth.value = SIDE_MIN
  else if (e.key === 'End') sideWidth.value = SIDE_MAX
  else return
  e.preventDefault()
  saveSide()
}
function resetSide() {
  sideWidth.value = SIDE_DEFAULT
  saveSide()
}

function show(v) {
  view.value = v
  if (v === '3d') viewerMounted.value = true
}

// ---- canvas shell (useCanvasUi.js): full-width canvas, bottom bar, one floating panel at a time ----
const { uiMode, canvasUi } = useCanvasUi()
const planEditor = ref(null)
const viewer = ref(null)
const topic = ref(null) // what is being edited: a TOPICS id, 'summary', or null
const more = ref(false) // its panel of rarely used settings is open
const activeView = computed(() => (view.value === '3d' ? viewer.value : view.value === '2d' ? planEditor.value : null))
const overlay = computed(() => activeView.value?.overlay ?? null)
provide('canvasOverlay', overlay)
provide('canvasShell', { topic, view, more: (id) => ((topic.value = id), (more.value = true)), show, say })
watch(topic, () => (more.value = false), { flush: 'sync' })
const touringNow = computed(() => touring.value && view.value === '3d')
/** Topics whose parts are not drawn in the plan (or, for all but the panels, in the wall drawing). */
const NEEDS_3D = { openings: ['2d'], roof: ['2d', 'wall'], floor: ['2d', 'wall'], colors: ['2d', 'wall'], walls: ['wall'] }
let lookFor = null // what to turn the camera to once the 3D view can
function openTopic(id) {
  if (NEEDS_3D[id]?.includes(view.value)) show('3d')
  topic.value = id
  if (id) viewer.value?.closePanels()
  lookFor = id === 'roof' || id === 'floor' ? id : null
  nextTick(lookNow)
}
function lookNow() {
  if (!lookFor || !overlay.value?.lookAt) return
  overlay.value.lookAt(lookFor)
  lookFor = null
}
watch(overlay, () => nextTick(lookNow))

// ---- search (features.js): go to the feature, and say where it is so next time needs no search ----
const pins = ref(null)
let waitingTool = null
function runFeature(f) {
  const a = f.action
  if (a.type === 'view') return runViewTool(a.tool)
  if (a.type === 'app') return APP_ACTIONS[a.name]()
  if (a.type === 'show') show(a.view)
  if (a.type === 'show') topic.value = f.topic
  else openTopic(f.topic)
  if (a.type === 'more') more.value = true
  say('ok', `${f.label}. ${f.where}.`)
}
/** Run a 3D view tool, opening 3D first; a tool that is not ready yet runs as soon as it is. */
function runViewTool(id) {
  waitingTool = id
  show('3d')
  nextTick(tryTool)
}
function tryTool() {
  const t = waitingTool && viewer.value?.tools.find((x) => x.id === waitingTool)
  if (!t || t.disabled) return
  waitingTool = null
  runTool(t)
}
watch(() => viewer.value?.tools, () => nextTick(tryTool))
watch(view, (v) => {
  if (v !== '3d') waitingTool = null
})
/** Undo / redo through the view on screen, which also tidies up its own open editor. */
const step = (name) => (activeView.value?.[name] ?? { undo, redo }[name])()
const APP_ACTIONS = {
  save: onSave,
  open: () => fileInput.value.click(),
  pdf: () => onPdf(),
  'parts-excel': () => onParts(),
  undo: () => step('undo'),
  redo: () => step('redo'),
  fit: () => activeView.value?.fit(true),
  dimensions: () => (showDimensions.value = !showDimensions.value),
  units: () => (unit.value = unit.value === 'in' ? 'mm' : 'in'),
  theme: () => toggleTheme(),
  summary: () => openTopic('summary'),
}
function toggleSummary() {
  openTopic(topic.value === 'summary' ? null : 'summary')
  if (topic.value && layout.value.errors.length) nextTick(() => pins.value?.focusFirst())
}
// picking on the model or in the wall drawing opens what was picked
watch(
  () => [drillLevel(drill3d.selection.value), drill3d.selection.value.wall],
  ([lvl]) => {
    if (!canvasUi.value || lvl === 'none') return
    if (lvl !== 'wall') topic.value = 'openings'
    else if (topic.value !== 'openings') topic.value = 'walls'
  },
)
function runTool(t) {
  if (!t.toggle) topic.value = null // its popover takes the panel's place
  t.run()
}
function toggleParts() {
  const wasHidden = view.value !== '3d'
  topic.value = null
  show('3d')
  nextTick(() => {
    const t = viewer.value?.tools.find((x) => x.id === 'parts')
    if (t && !(wasHidden && t.on)) t.run() // coming from the plan, the list only ever opens
  })
}
watch(touringNow, (on) => {
  if (on) topic.value = null
})
// the canvas changes size with the shell: frame the room again
watch(canvasUi, (on) => {
  if (!on && view.value === 'wall') show('3d')
  topic.value = null
  viewer.value?.closePanels()
  // two frames: the views learn their new size (ResizeObserver) after the first
  nextTick(() => requestAnimationFrame(() => requestAnimationFrame(() => activeView.value?.fit(true))))
})

// ---- configurator tabs (layout only: selecting a tab scrolls the sidebar; it never changes the 2D / 3D view) ----
const sidebar = ref(null)
function onSelectTab(id) {
  if (isPhone.value) summaryOpen.value = true // the sections live in the drawer
  // a tab click also steps the selection UP to that level (it never invents a deeper one)
  const sel = drill3d.selection.value
  const lvl = drillLevel(sel)
  if (id === 'wall' && (lvl === 'panel' || lvl === 'row')) drill3d.applyDrill(makeSelection(sel.wall))
  else if (id === 'panel' && lvl === 'row') {
    const ks = [...new Set(sel.cells.map((c) => c.panel))]
    drill3d.applyDrill(makeSelection(sel.wall, ks))
  }
  nextTick(() => sidebar.value?.goTo(id))
}
// The selection level drives the tab: click a wall -> Wall, double-click a panel -> Panel, double-click a row -> Cells.
const LEVEL_TAB = { wall: 'wall', panel: 'panel', row: 'cells' }
watch(
  () => drillLevel(drill3d.selection.value),
  (lvl) => {
    const id = LEVEL_TAB[lvl]
    if (id) nextTick(() => sidebar.value?.goTo(id)) // no drawer opening on phones: only an explicit tab tap does that
  },
)

// ---- save / load a configuration as a JSON file ----
const fileInput = ref(null)
const status = ref(null) // { kind: 'ok' | 'error', text }
let statusTimer = 0

function say(kind, text) {
  status.value = { kind, text }
  clearTimeout(statusTimer)
  if (kind === 'ok') statusTimer = setTimeout(() => (status.value = null), 4000)
}
onBeforeUnmount(() => clearTimeout(statusTimer))

function onSave() {
  const name = downloadConfig(plan.value, unit.value, look.value)
  say('ok', `Saved ${name}`)
}

async function onFileChosen(e) {
  const input = e.target
  const file = input.files?.[0]
  input.value = '' // so choosing the same file again still fires
  if (!file) return
  const res = await readConfigFile(file)
  if (!res.ok) {
    say('error', `Could not open ${file.name}: ${res.error}`)
    return
  }
  loadConfig(res.plan, res.unit)
  if (res.look) setLook(res.look) // older files have no colours: keep the current ones
  say('ok', `Opened ${file.name} (Undo restores the previous plan)`)
}

// ---- drawing set (PDF): plan, wall elevations, parts, connection details, cut list ----
const exporting = ref(false)
async function onPdf() {
  if (exporting.value) return
  exporting.value = true
  say('ok', 'Making the drawing set…')
  try {
    const { downloadReport } = await import('./sunroom/report/downloadReport.js') // loaded on first use
    const res = await downloadReport({ layout: layout.value, roof: roof?.value ?? null, unit: unit.value, look: look.value })
    if (!res.ok) say('error', `Could not make the drawing set: ${res.error}`)
    else say('ok', `Saved ${res.name} (${res.pages} pages${res.warning ? `; ${res.warning}` : ''})`)
  } finally {
    exporting.value = false
  }
}

// ---- parts list (Excel): the same file as the Export button of the 3D parts list ----
async function onParts() {
  try {
    const [{ computeCutList }, { SECTIONS_4SEASON }, { downloadPartsList }] = await Promise.all([
      import('./sunroom/cutlist.js'),
      import('./sunroom/spec4season.js'),
      import('./sunroom/downloadParts.js'),
    ])
    const name = downloadPartsList(computeCutList(layout.value, SECTIONS_4SEASON), layout.value)
    say('ok', `Saved ${name}`)
  } catch (e) {
    say('error', `Could not export the parts list: ${e.message}`)
  }
}

// ---- phone link: laptop shows a QR (ArPanel) holding the layout in the URL fragment; the phone opens it here ----
provide('arShareUrl', () => buildShareUrl(plan.value, unit.value, look.value))
const arAutoOpen = ref(false)
provide('arAutoOpen', arAutoOpen)
async function openSharedLink() {
  const value = shareFromHash(location.hash)
  if (!value) return
  history.replaceState(null, '', location.pathname + location.search) // the plan is loaded: keep the address bar clean
  const res = await decodeShare(value)
  if (!res.ok) {
    say('error', `Could not open the shared layout: ${res.error}`)
    return
  }
  loadConfig(res.plan, res.unit)
  if (res.look) setLook(res.look, { persist: false }) // shown, but this phone's saved colours stay
  arAutoOpen.value = true
  show('3d')
  say('ok', 'Layout opened from the link. Tap "View in your space" to see it in AR.')
}
openSharedLink()

// ---- Export menu (drawing set PDF, parts list Excel): one header button instead of two ----
const exportOpen = ref(false)
const exportWrap = ref(null)
function onDocDown(e) {
  if (exportWrap.value && !exportWrap.value.contains(e.target)) exportOpen.value = false
}
function onDocKey(e) {
  if (e.key === 'Escape') exportOpen.value = false
}
watch(exportOpen, (on) => {
  const f = on ? 'addEventListener' : 'removeEventListener'
  document[f]('pointerdown', onDocDown)
  document[f]('keydown', onDocKey)
  if (on) nextTick(() => exportWrap.value?.querySelector('[role="menuitem"]')?.focus())
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocDown)
  document.removeEventListener('keydown', onDocKey)
})
function runExport(fn) {
  exportOpen.value = false
  fn()
}

function onCount(wallIndex, count) {
  const res = setPanelCount(plan.value, wallIndex, count)
  if (res.ok) commit(res.plan)
}
</script>

<template>
  <div class="app">
    <header class="header">
      <span class="logo" aria-hidden="true"><span class="material-icons">home</span></span>
      <span class="brand">Sunroom Configurator</span>
      <template v-if="canvasUi">
        <button class="file-btn icon-only" type="button" aria-label="Undo" title="Undo (Ctrl+Z)" :disabled="!canUndo" @click="step('undo')">
          <span class="material-icons" aria-hidden="true">undo</span>
        </button>
        <button class="file-btn icon-only" type="button" aria-label="Redo" title="Redo (Ctrl+Y)" :disabled="!canRedo" @click="step('redo')">
          <span class="material-icons" aria-hidden="true">redo</span>
        </button>
        <div v-show="!touringNow" class="view-switch" role="group" aria-label="View">
          <button type="button" :class="{ on: view === '2d' }" :aria-pressed="view === '2d'" @click="show('2d')">Plan</button>
          <button type="button" :class="{ on: view === '3d' }" :aria-pressed="view === '3d'" @click="show('3d')">3D</button>
          <button type="button" :class="{ on: view === 'wall' }" :aria-pressed="view === 'wall'" @click="show('wall')">Wall drawing</button>
        </div>
      </template>
      <FindBox v-if="canvasUi" v-show="!touringNow" class="find-slot" @run="runFeature" />
      <div class="file-actions">
        <button v-if="!canvasUi && !isPhone" class="file-btn" type="button" title="Try the full-width layout without the sidebar" @click="uiMode = 'canvas'">
          <span class="material-icons" aria-hidden="true">fullscreen</span>
          <span class="file-label">New layout</span>
        </button>
        <button
          v-if="canvasUi"
          class="file-btn"
          :class="{ problem: layout.errors.length }"
          type="button"
          :aria-expanded="topic === 'summary'"
          title="Build summary: sizes, walls and problems"
          @click="toggleSummary"
        >
          <span class="material-icons" aria-hidden="true">{{ layout.errors.length ? 'error' : 'summarize' }}</span>
          <span class="file-label">{{ layout.errors.length ? `${layout.errors.length} problem${layout.errors.length === 1 ? '' : 's'}` : 'Summary' }}</span>
        </button>
        <button class="file-btn" type="button" title="Download this configuration as a file" @click="onSave">
          <span class="material-icons" aria-hidden="true">save_alt</span>
          <span class="file-label">Save</span>
        </button>
        <button class="file-btn" type="button" title="Open a saved configuration file" @click="fileInput.click()">
          <span class="material-icons" aria-hidden="true">folder_open</span>
          <span class="file-label">Open</span>
        </button>
        <div ref="exportWrap" class="menu-wrap">
          <button
            class="file-btn"
            type="button"
            aria-haspopup="menu"
            :aria-expanded="exportOpen"
            :disabled="exporting"
            title="Download the drawing set or the parts list"
            @click="exportOpen = !exportOpen"
          >
            <span class="material-icons" aria-hidden="true">ios_share</span>
            <span class="file-label">{{ exporting ? 'Exporting…' : 'Export' }}</span>
            <span class="material-icons caret" aria-hidden="true">expand_more</span>
          </button>
          <div v-if="exportOpen" class="menu" role="menu" aria-label="Export">
            <button class="menu-item" role="menuitem" type="button" @click="runExport(onPdf)">
              <span class="material-icons" aria-hidden="true">picture_as_pdf</span>
              <span class="mi-text">
                <span class="mi-name">Drawing set</span>
                <span class="mi-sub">PDF: plan, wall elevations, parts, details</span>
              </span>
            </button>
            <button class="menu-item" role="menuitem" type="button" @click="runExport(onParts)">
              <span class="material-icons" aria-hidden="true">table_view</span>
              <span class="mi-text">
                <span class="mi-name">Parts list</span>
                <span class="mi-sub">Excel workbook</span>
              </span>
            </button>
          </div>
        </div>
        <input ref="fileInput" class="file-input" type="file" accept=".json,application/json" tabindex="-1" aria-hidden="true" @change="onFileChosen" />
      </div>
      <button
        class="theme-btn"
        type="button"
        :aria-label="isDark ? 'Switch to light mode' : 'Switch to dark mode'"
        :title="isDark ? 'Light mode' : 'Dark mode'"
        @click="toggleTheme"
      >
        <span class="material-icons" aria-hidden="true">{{ isDark ? 'light_mode' : 'dark_mode' }}</span>
      </button>
      <button
        v-if="isPhone"
        class="summary-btn"
        :class="{ on: summaryOpen, alert: layout.errors.length > 0 }"
        :aria-expanded="summaryOpen"
        aria-controls="config-sidebar"
        @click="summaryOpen = !summaryOpen"
      >
        <span class="material-icons" aria-hidden="true">{{ summaryOpen ? 'close' : 'tune' }}</span>
        Options
      </button>
    </header>
    <ConfigTabs v-if="!canvasUi" @select="onSelectTab" />
    <div v-if="status" class="status" :class="[status.kind, { 'no-tabs': canvasUi }]" :role="status.kind === 'error' ? 'alert' : 'status'">
      <span class="material-icons" aria-hidden="true">{{ status.kind === 'error' ? 'error_outline' : 'check_circle' }}</span>
      <span class="status-text">{{ status.text }}</span>
      <button class="status-x" type="button" aria-label="Dismiss" @click="status = null">
        <span class="material-icons" aria-hidden="true">close</span>
      </button>
    </div>
    <main class="workspace" :class="{ resizing: resizingSide }">
      <div v-if="isPhone && summaryOpen" class="scrim" @click="summaryOpen = false"></div>
      <ConfigSidebar
        v-if="!canvasUi"
        id="config-sidebar"
        ref="sidebar"
        class="side"
        :class="{ drawer: isPhone, open: summaryOpen }"
        :inert="isPhone && !summaryOpen ? true : undefined"
        :style="isPhone ? undefined : { flexBasis: sideWidth + 'px' }"
        :layout="layout"
        :unit="unit"
        :notes="view === '3d' ? notes : []"
        @count="onCount"
        @step="onSelectTab"
      />
      <div
        v-if="!isPhone && !canvasUi"
        class="splitter"
        :class="{ on: resizingSide }"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the options panel"
        :aria-valuemin="SIDE_MIN"
        :aria-valuemax="SIDE_MAX"
        :aria-valuenow="sideWidth"
        tabindex="0"
        title="Drag to resize the panel (double-click to reset)"
        @pointerdown="onSplitDown"
        @keydown="onSplitKey"
        @dblclick="resetSide"
      >
        <span class="split-grip" aria-hidden="true"></span>
      </div>
      <div class="stage">
        <FloorPlanEditor v-show="view === '2d'" ref="planEditor" />
        <SunroomViewer3D
          v-if="viewerMounted"
          v-show="view === '3d'"
          ref="viewer"
          :layout="layout"
          :active="view === '3d'"
          @notes="notes = $event"
          :elevation="!canvasUi"
          @tour="touring = $event"
          @part="openTopic"
        />
        <div v-if="!canvasUi" v-show="!touringNow" class="view-toggle dv-seg lg">
          <button :class="{ on: view === '2d' }" title="2D floor plan" @click="show('2d')">2D</button>
          <button :class="{ on: view === '3d' }" title="3D view" @click="show('3d')">3D</button>
        </div>
        <WallView v-if="canvasUi && view === 'wall'" :layout="layout" :unit="unit" />
        <template v-if="canvasUi && !touringNow">
          <CanvasLayers :layout="layout" :unit="unit" />
          <ProblemPins ref="pins" :layout="layout" :unit="unit" />
          <FirstTip :view="view" :busy="!!topic" />
          <TopicPanel
            v-if="topic === 'summary' || (topic && more)"
            :topic="topic"
            :layout="layout"
            :unit="unit"
            :notes="view === '3d' ? notes : []"
            @close="topic === 'summary' ? (topic = null) : (more = false)"
            @count="onCount"
          />
          <CanvasBar
            :topic="topic"
            :view="view"
            :tools="viewer?.tools ?? []"
            @topic="openTopic"
            @tool="runTool"
            @parts="toggleParts"
            @fit="activeView?.fit(true)"
            @show3d="show('3d')"
          />
        </template>
      </div>
    </main>
    <!-- copy-formatting mode: the copied cell follows the mouse (display only) -->
    <CopyCursorChip />
  </div>
</template>

<style scoped>
.app {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
}
/* One bar: brand, the steps, file actions. (It used to be a navy header plus a separate tab row,
   with the same steps repeated again as accordion headers in the sidebar.) */
.header {
  position: relative;
  z-index: 40; /* the Export menu opens over the workspace */
  height: 52px;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 0 12px 0 14px;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  color: var(--text);
}
.logo {
  flex: 0 0 auto;
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border-radius: var(--r-md);
  background: var(--brand);
  color: #fff;
  font-size: 19px;
}
.brand {
  flex: 0 1 auto;
  min-width: 0;
  font-size: 17px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.workspace {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
}
.side {
  flex: 0 0 320px; /* the real width is set inline from sideWidth */
  min-width: 0; /* never wider than sideWidth, whatever a section holds */
}
.workspace.resizing {
  user-select: none;
  cursor: col-resize;
}
.splitter {
  position: relative;
  z-index: 30;
  flex: 0 0 12px;
  margin: 0 -6px; /* a 12px grab area centred on the panel's border, taking no layout width */
  cursor: col-resize;
  touch-action: none;
}
/* the panel edge: a full-height line that lights up on hover / drag */
.splitter::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: 2px;
  transform: translateX(-50%);
  background: transparent;
  transition: background-color 0.15s;
}
.splitter:hover::before,
.splitter.on::before,
.splitter:focus-visible::before {
  background: var(--brand);
}
/* the grip: a visible handle with grip dots, so the panel reads as resizable at a glance */
.split-grip {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 14px;
  height: 40px;
  transform: translate(-50%, -50%);
  border: 1px solid var(--border-strong);
  border-radius: 7px;
  background: var(--surface);
  color: var(--text-muted);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12);
  transition: background-color 0.15s, color 0.15s, border-color 0.15s;
}
/* 2 x 3 grip dots, drawn (an icon glyph sat off-centre in the pill) */
.split-grip::after {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  width: 8px; /* two 4px columns of dots, centred at 2 and 6 */
  height: 15px; /* three 5px rows, centred at 2.5, 7.5, 12.5 */
  transform: translate(-50%, -50%);
  background: radial-gradient(circle, currentColor 1.2px, transparent 1.6px) 0 0 / 4px 5px;
}
.splitter:hover .split-grip,
.splitter.on .split-grip,
.splitter:focus-visible .split-grip {
  border-color: var(--brand);
  background: var(--brand);
  color: #fff;
}
.splitter:focus-visible {
  outline: none;
}


.stage {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
}
.view-toggle {
  position: absolute;
  left: 50%;
  bottom: 12px;
  bottom: calc(12px + env(safe-area-inset-bottom, 0px));
  transform: translateX(-50%);
  z-index: 7;
}

/* Save / Load sit first in the right-hand group: margin-left:auto pushes them (and the theme and
   phone Summary buttons after them) to the right edge. */
.file-actions {
  margin-left: auto;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 2px;
}
.file-input {
  display: none;
}
.file-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 10px;
  border: none;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text-2);
  font-size: var(--fs-body);
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.15s, color 0.15s;
}
.file-btn .material-icons {
  font-size: 19px;
}
.file-btn .caret {
  margin-left: -4px;
  font-size: 18px;
}
.file-label {
  white-space: nowrap;
}
.file-btn:hover:not(:disabled),
.file-btn[aria-expanded='true'] {
  background: var(--border-soft);
  color: var(--text);
}
.file-btn:disabled {
  opacity: 0.6;
  cursor: progress;
}
.file-btn.icon-only:disabled {
  opacity: 0.35;
  cursor: default;
}
.file-btn.problem {
  background: var(--danger-bg);
  color: var(--danger-ink);
}
/* ---- canvas shell: Plan / 3D in the middle of the header ---- */
.view-switch {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  padding: 3px;
  border-radius: 9px;
  background: var(--border-soft);
}
.view-switch button {
  height: 32px;
  min-width: 64px;
  padding: 0 14px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-2);
  font: 500 14px/1 var(--font);
  cursor: pointer;
}
.view-switch button.on {
  background: var(--brand);
  color: #fff;
}
.view-switch button:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: 1px;
}
.status.no-tabs {
  top: 64px; /* no tab bar above it */
}
.file-btn:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: 1px;
}
/* ---- Export menu ---- */
.menu-wrap {
  position: relative;
}
.menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 50;
  width: 270px;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: var(--r-lg);
  background: var(--surface);
  box-shadow: var(--panel-shadow);
  transform-origin: top right;
  animation: menu-in 0.16s ease-out;
}
@keyframes menu-in {
  from {
    opacity: 0;
    transform: translateY(-4px) scale(0.97);
  }
}
.menu-item {
  width: 100%;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 10px;
  border: none;
  border-radius: var(--r-md);
  background: transparent;
  color: var(--text);
  text-align: left;
  cursor: pointer;
}
.menu-item > .material-icons {
  margin-top: 1px;
  font-size: 20px;
  color: var(--brand-ink);
}
.menu-item:hover,
.menu-item:focus-visible {
  outline: none;
  background: var(--brand-tint);
}
.mi-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.mi-name {
  font-size: var(--fs-body);
  font-weight: 600;
}
.mi-sub {
  font-size: var(--fs-label);
  color: var(--text-muted);
}
@keyframes status-in {
  from {
    opacity: 0;
    transform: translate(-50%, -10px);
  }
}
.status {
  position: absolute;
  top: 104px; /* under the header and the tab bar */
  left: 50%;
  transform: translateX(-50%);
  animation: status-in 0.24s cubic-bezier(0.2, 0.8, 0.2, 1);
  z-index: 30;
  max-width: min(560px, 92vw);
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 8px 8px 12px;
  border-radius: var(--r-md);
  background: var(--surface, #fff);
  color: var(--text);
  border: 1px solid var(--border);
  box-shadow: var(--panel-shadow);
  font-size: var(--fs-body);
}
.status.ok > .material-icons:first-child {
  color: #2f855a;
}
.status.error {
  border-color: #e53e3e;
}
.status.error > .material-icons:first-child {
  color: #e53e3e;
}
.status-text {
  min-width: 0;
  overflow-wrap: anywhere;
}
.status-x {
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  padding: 0;
  display: grid;
  place-items: center;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.status-x .material-icons {
  font-size: 16px;
}
.status-x:hover {
  background: rgba(127, 127, 127, 0.2);
}

.theme-btn {
  margin-left: 0;
  flex: 0 0 auto;
  width: 34px;
  height: 34px;
  padding: 0;
  display: grid;
  place-items: center;
  border: none;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text-2);
  font-size: 19px;
  cursor: pointer;
  transition: background-color 0.15s, color 0.15s;
}
.theme-btn:hover {
  background: var(--border-soft);
  color: var(--text);
}
.theme-btn:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: 1px;
}

/* ---- phone ---- */
.summary-btn {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text);
  font-size: var(--fs-body);
  font-weight: 500;
  cursor: pointer;
}
.summary-btn .material-icons {
  font-size: 18px;
}
.summary-btn.on {
  border-color: var(--brand);
  background: var(--brand);
  color: #fff;
}
.summary-btn.alert:not(.on)::after {
  content: '';
  width: 8px;
  height: 8px;
  margin-left: 2px;
  border-radius: 50%;
  background: #f87171;
}
.scrim {
  position: absolute;
  inset: 0;
  z-index: 19;
  background: rgba(0, 0, 0, 0.3);
}
.side.drawer {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 20;
  width: min(340px, 88vw);
  box-shadow: var(--panel-shadow);
  transform: translateX(-105%);
  transition: transform 0.22s ease;
  padding-bottom: env(safe-area-inset-bottom, 0px);
}
.side.drawer.open {
  transform: none;
}
@media (max-width: 960px) {
  .file-label,
  .file-btn .caret {
    display: none;
  }
  .file-btn {
    padding: 0 8px;
  }
}
@media (max-width: 768px), (pointer: coarse) and (max-height: 500px) {
  .header {
    height: 48px;
    padding: 0 8px 0 12px;
    gap: 8px;
  }
  .brand {
    display: block;
    font-size: var(--fs-body);
  }
  .file-label {
    display: none; /* icon-only on phones, so the header fits */
  }
  .file-btn {
    padding: 0 6px;
  }
}
/* small portrait phones: the app name makes way for the buttons */
@media (max-width: 480px) {
  .brand {
    display: none;
  }
  .file-actions {
    gap: 0;
  }
  .header {
    gap: 4px;
  }
}
/* touch: bigger tap targets in the header; keep clear of notches in landscape */
@media (pointer: coarse) {
  .header {
    height: 44px;
    padding-left: max(8px, env(safe-area-inset-left, 0px));
    padding-right: max(8px, env(safe-area-inset-right, 0px));
  }
  .file-btn,
  .theme-btn,
  .summary-btn {
    height: 36px;
  }
  .theme-btn {
    width: 36px;
  }
  .file-btn {
    min-width: 36px;
    justify-content: center;
  }
  .status {
    top: 96px;
  }
}
</style>
