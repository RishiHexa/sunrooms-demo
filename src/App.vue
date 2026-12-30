<script setup>
import { computed, nextTick, provide, ref, watch, onBeforeUnmount } from 'vue'
import FloorPlanEditor from './components/FloorPlanEditor.vue'
import SunroomViewer3D from './components/SunroomViewer3D.vue'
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
import { usePartsTab } from './useCanvasUi.js'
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

const view = ref('2d') // '2d' | '3d' | 'wall' (the flat drawing of one wall)
const touring = ref(false) // the 3D walk-through is on: the 2D / 3D switch is hidden
const viewerMounted = ref(false) // create the WebGL context only once 3D is first opened
const notes = ref([])

// The selected wall and the layer toggles, shared by the plan, the 3D view, the wall drawing and the
// canvas controls. UI state only; edits go through the geometry operations.
const wall3d = useWallEditor()
provide('wall3d', wall3d)
const drill3d = useDrillSelection(wall3d, layout)
provide('select3d', drill3d)
provide('layers3d', ref({ ...ALL_LAYERS_ON }))

const isPhone = useIsPhone()

function show(v) {
  view.value = v
  if (v === '3d') viewerMounted.value = true
}

// ---- editing on the canvas: bottom bar, and the controls of the open topic over the view ----
const partsTab = usePartsTab()
const planEditor = ref(null)
const viewer = ref(null)
const topic = ref(null) // what is being edited: a TOPICS id, 'summary', or null
const more = ref(false) // its panel of rarely used settings is open
const activeView = computed(() => (view.value === '3d' ? viewer.value : view.value === '2d' ? planEditor.value : null))
const overlay = computed(() => activeView.value?.overlay ?? null)
provide('canvasOverlay', overlay)
provide('canvasShell', { topic, view, more: (id) => ((topic.value = id), (more.value = true)), parts: openParts, show, say })
watch(topic, () => (more.value = false), { flush: 'sync' })
const touringNow = computed(() => touring.value && view.value === '3d')
/** Topics whose parts are not drawn in the plan (or, for all but the panels, in the wall drawing). */
const NEEDS_3D = { openings: ['2d'], roof: ['2d', 'wall'], floor: ['2d', 'wall'], colors: ['2d', 'wall'], walls: ['wall'] }
let lookFor = null // what to turn the camera to once the 3D view can
function openTopic(id) {
  if (NEEDS_3D[id]?.includes(view.value)) show('3d')
  topic.value = id
  if (id) viewer.value?.closePanels()
  // step the selection up to what the topic edits, so no other part stays marked
  const lvl = drillLevel(drill3d.selection.value)
  if (id === 'walls' && (lvl === 'panel' || lvl === 'row')) drill3d.applyDrill(makeSelection(drill3d.selection.value.wall))
  else if (['roof', 'floor', 'colors'].includes(id) && lvl !== 'none') drill3d.applyDrill(makeSelection(-1))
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
  if (a.type === 'parts') return openParts(a.tab)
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
    if (lvl === 'none') return
    if (lvl !== 'wall') topic.value = 'openings'
    else if (topic.value !== 'openings') topic.value = 'walls'
  },
)
function runTool(t) {
  if (!t.toggle) topic.value = null // its popover takes the panel's place
  t.run()
}
function toggleParts() {
  if (view.value === '3d' && partsTool()?.on) partsTool().run()
  else openParts()
}
/** The parts list, on one of its tabs (PartsList.vue). It lives in the 3D view. */
const partsTool = () => viewer.value?.tools.find((x) => x.id === 'parts')
function openParts(tab = 'frame') {
  partsTab.value = tab
  topic.value = null
  if (view.value === '3d' && partsTool()?.on) return
  show('3d')
  nextTick(() => partsTool()?.on || runViewTool('parts'))
}
watch(touringNow, (on) => {
  if (on) topic.value = null
})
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
        <button class="file-btn icon-only" type="button" aria-label="Undo" title="Undo (Ctrl+Z)" :disabled="!canUndo" @click="step('undo')">
          <span class="material-icons" aria-hidden="true">undo</span>
        </button>
        <button class="file-btn icon-only" type="button" aria-label="Redo" title="Redo (Ctrl+Y)" :disabled="!canRedo" @click="step('redo')">
          <span class="material-icons" aria-hidden="true">redo</span>
        </button>
        <div v-show="!touringNow" class="view-switch" role="group" aria-label="View">
          <button type="button" :class="{ on: view === '2d' }" :aria-pressed="view === '2d'" @click="show('2d')">Plan</button>
          <button type="button" :class="{ on: view === '3d' }" :aria-pressed="view === '3d'" @click="show('3d')">3D</button>
          <button type="button" :class="{ on: view === 'wall' }" :aria-pressed="view === 'wall'" @click="show('wall')">{{ isPhone ? 'Wall' : 'Wall drawing' }}</button>
        </div>
      <FindBox v-show="!touringNow" class="find-slot" @run="runFeature" />
      <div class="file-actions">
        <button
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
        <button v-if="!isPhone" class="file-btn" type="button" title="Download this configuration as a file" @click="onSave">
          <span class="material-icons" aria-hidden="true">save_alt</span>
          <span class="file-label">Save</span>
        </button>
        <button v-if="!isPhone" class="file-btn" type="button" title="Open a saved configuration file" @click="fileInput.click()">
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
            :title="isPhone ? 'Save, open, export and appearance' : 'Download the drawing set or the parts list'"
            :aria-label="isPhone ? 'Menu' : null"
            @click="exportOpen = !exportOpen"
          >
            <span class="material-icons" aria-hidden="true">{{ isPhone ? 'more_vert' : 'ios_share' }}</span>
            <span class="file-label">{{ exporting ? 'Exporting…' : 'Export' }}</span>
            <span class="material-icons caret" aria-hidden="true">expand_more</span>
          </button>
          <div v-if="exportOpen" class="menu" role="menu" :aria-label="isPhone ? 'Menu' : 'Export'">
            <template v-if="isPhone">
              <button class="menu-item" role="menuitem" type="button" @click="runExport(onSave)">
              <span class="material-icons" aria-hidden="true">save_alt</span>
              <span class="mi-text"><span class="mi-name">Save</span></span>
            </button>
            <button class="menu-item" role="menuitem" type="button" @click="runExport(() => fileInput.click())">
              <span class="material-icons" aria-hidden="true">folder_open</span>
              <span class="mi-text"><span class="mi-name">Open</span></span>
            </button>
            </template>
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
            <button v-if="isPhone" class="menu-item" role="menuitem" type="button" @click="runExport(toggleTheme)">
              <span class="material-icons" aria-hidden="true">{{ isDark ? 'light_mode' : 'dark_mode' }}</span>
              <span class="mi-text"><span class="mi-name">{{ isDark ? 'Light mode' : 'Dark mode' }}</span></span>
            </button>
          </div>
        </div>
        <input ref="fileInput" class="file-input" type="file" accept=".json,application/json" tabindex="-1" aria-hidden="true" @change="onFileChosen" />
      </div>
      <button
        v-if="!isPhone"
        class="theme-btn"
        type="button"
        :aria-label="isDark ? 'Switch to light mode' : 'Switch to dark mode'"
        :title="isDark ? 'Light mode' : 'Dark mode'"
        @click="toggleTheme"
      >
        <span class="material-icons" aria-hidden="true">{{ isDark ? 'light_mode' : 'dark_mode' }}</span>
      </button>
    </header>
    <div v-if="status" class="status" :class="status.kind" :role="status.kind === 'error' ? 'alert' : 'status'">
      <span class="material-icons" aria-hidden="true">{{ status.kind === 'error' ? 'error_outline' : 'check_circle' }}</span>
      <span class="status-text">{{ status.text }}</span>
      <button class="status-x" type="button" aria-label="Dismiss" @click="status = null">
        <span class="material-icons" aria-hidden="true">close</span>
      </button>
    </div>
    <main class="workspace">
      <div class="stage">
        <FloorPlanEditor v-show="view === '2d'" ref="planEditor" />
        <SunroomViewer3D
          v-if="viewerMounted"
          v-show="view === '3d'"
          ref="viewer"
          :layout="layout"
          :active="view === '3d'"
          @notes="notes = $event"
          @tour="touring = $event"
          @part="openTopic"
        />
        <WallView v-if="view === 'wall'" :layout="layout" :unit="unit" />
        <template v-if="!touringNow">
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
/* One bar: brand, undo / redo, search, the view switch, file actions. */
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


.stage {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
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
/* ---- Plan / 3D / Wall drawing in the middle of the header ---- */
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
  top: 64px; /* under the header */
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
@media (max-width: 1100px) {
  .brand {
    display: none;
  }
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
  .view-switch {
    position: static;
    transform: none;
    padding: 2px;
  }
  .view-switch button {
    height: 36px;
    min-width: 0;
    padding: 0 10px;
  }
  .file-label {
    display: none; /* icon-only on phones, so the header fits */
  }
  .file-btn {
    padding: 0 6px;
  }
}
/* small portrait phones: the logo makes way for the buttons */
@media (max-width: 480px) {
  .logo {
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
  .theme-btn {
    height: 36px;
  }
  .theme-btn {
    width: 36px;
  }
  .file-btn {
    min-width: 36px;
    justify-content: center;
  }
}
</style>
