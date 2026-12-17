<script setup>
import { computed, provide, ref, watch, onBeforeUnmount } from 'vue'
import FloorPlanEditor from './components/FloorPlanEditor.vue'
import SunroomViewer3D from './components/SunroomViewer3D.vue'
import ConfigSidebar from './components/ConfigSidebar.vue'
import CopyCursorChip from './components/CopyCursorChip.vue'
import { useFloorPlan } from './floorplan/useFloorPlan.js'
import { useSunroom } from './sunroom/useSunroom.js'
import { setPanelCount } from './floorplan/geometry.js'
import { useIsPhone } from './useMedia.js'
import { useTheme } from './useTheme.js'
import { downloadConfig, readConfigFile } from './floorplan/saveLoadFile.js'
import { useLook } from './sunroom/useLook.js'
import { useWallEditor } from './floorplan/useWallEditor.js'
import { ALL_LAYERS_ON } from './sunroom/layers.js'
import { WALL_TABS, useConfigTab } from './useConfigTab.js'

const { isDark, toggleTheme } = useTheme()
const { plan, unit, commit, loadConfig } = useFloorPlan()
const { look, setLook } = useLook()
const { layout, roof } = useSunroom()

const view = ref('2d')
const viewerMounted = ref(false) // create the WebGL context only once 3D is first opened
const notes = ref([])

// The 3D view's wall selection (its wall editor) and layer toggles, shared with the sidebar tabs
// so their controls act on the wall selected in 3D. UI state only; edits still go through the
// wall editor's geometry operations (useWallEditor.js). The 2D plan keeps its own editor popup.
provide('wall3d', useWallEditor())
provide('layers3d', ref({ ...ALL_LAYERS_ON }))

// Phones: the sidebar (tab controls + build summary) is a slide-in drawer instead of a fixed sidebar.
const isPhone = useIsPhone()
const summaryOpen = ref(false)
watch(isPhone, (p) => {
  if (!p) summaryOpen.value = false
})

function show(v) {
  view.value = v
  if (v === '3d') viewerMounted.value = true
}

// ---- configurator tabs (layout only: each tab shows existing controls, opens on its view) ----
const { tab, TABS } = useConfigTab()
const showElevation = computed(() => WALL_TABS.includes(tab.value))
function chooseTab(id) {
  if (isPhone.value && id === tab.value) {
    summaryOpen.value = !summaryOpen.value
    return
  }
  tab.value = id
  if (isPhone.value) summaryOpen.value = true
}
watch(
  tab,
  (id) => {
    const t = TABS.find((x) => x.id === id)
    if (t) show(t.view)
  },
  { immediate: true },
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
    say('error', `Could not load ${file.name}: ${res.error}`)
    return
  }
  loadConfig(res.plan, res.unit)
  if (res.look) setLook(res.look) // older files have no colours: keep the current ones
  say('ok', `Loaded ${file.name} (Undo restores the previous plan)`)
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

function onCount(wallIndex, count) {
  const res = setPanelCount(plan.value, wallIndex, count)
  if (res.ok) commit(res.plan)
}
</script>

<template>
  <div class="app">
    <header class="header">
      <span class="logo material-icons" aria-hidden="true">home</span>
      <span class="brand">Sunroom Configurator</span>
      <div class="file-actions">
        <button class="file-btn" type="button" title="Download this configuration as a JSON file" @click="onSave">
          <span class="material-icons" aria-hidden="true">file_download</span>
          <span class="file-label">Save</span>
        </button>
        <button class="file-btn" type="button" title="Load a saved configuration (JSON file)" @click="fileInput.click()">
          <span class="material-icons" aria-hidden="true">file_upload</span>
          <span class="file-label">Load</span>
        </button>
        <button
          class="file-btn"
          type="button"
          title="Download the drawing set (PDF): plan, wall elevations, parts, connection details, cut list"
          :disabled="exporting"
          @click="onPdf"
        >
          <span class="material-icons" aria-hidden="true">picture_as_pdf</span>
          <span class="file-label">{{ exporting ? 'PDF…' : 'PDF' }}</span>
        </button>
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
    <nav class="tabs" aria-label="Configurator steps">
      <button
        v-for="(t, i) in TABS"
        :key="t.id"
        class="tab"
        :class="{ on: tab === t.id }"
        :aria-current="tab === t.id ? 'step' : undefined"
        @click="chooseTab(t.id)"
      >
        <span class="tab-num">{{ i + 1 }}</span>
        <span class="material-icons tab-ico" aria-hidden="true">{{ t.icon }}</span>
        <span class="tab-label">{{ t.label }}</span>
      </button>
    </nav>
    <div v-if="status" class="status" :class="status.kind" :role="status.kind === 'error' ? 'alert' : 'status'">
      <span class="material-icons" aria-hidden="true">{{ status.kind === 'error' ? 'error_outline' : 'check_circle' }}</span>
      <span class="status-text">{{ status.text }}</span>
      <button class="status-x" type="button" aria-label="Dismiss" @click="status = null">
        <span class="material-icons" aria-hidden="true">close</span>
      </button>
    </div>
    <main class="workspace">
      <div v-if="isPhone && summaryOpen" class="scrim" @click="summaryOpen = false"></div>
      <ConfigSidebar
        id="config-sidebar"
        class="side"
        :class="{ drawer: isPhone, open: summaryOpen }"
        :inert="isPhone && !summaryOpen ? true : undefined"
        :layout="layout"
        :unit="unit"
        :notes="view === '3d' ? notes : []"
        @count="onCount"
      />
      <div class="stage">
        <FloorPlanEditor v-show="view === '2d'" />
        <SunroomViewer3D
          v-if="viewerMounted"
          v-show="view === '3d'"
          :layout="layout"
          :active="view === '3d'"
          :elevation="showElevation"
          @notes="notes = $event"
        />
        <div class="view-toggle dv-seg lg">
          <button :class="{ on: view === '2d' }" title="2D floor plan" @click="show('2d')">2D</button>
          <button :class="{ on: view === '3d' }" title="3D view" @click="show('3d')">3D</button>
        </div>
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
.header {
  height: 38px;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 16px;
  background: var(--header);
  color: #fff;
}
.logo {
  font-size: 24px;
}
.brand {
  font-size: 19px;
  font-weight: 400;
  letter-spacing: 0.1px;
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
  flex: 0 0 320px;
}

/* ---- configurator tabs ---- */
.tabs {
  flex: 0 0 auto;
  display: flex;
  gap: 6px;
  padding: 6px 12px;
  overflow-x: auto;
  scrollbar-width: none;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
}
.tabs::-webkit-scrollbar {
  display: none;
}
.tab {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px 0 6px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.15s, border-color 0.15s, color 0.15s;
}
.tab:hover:not(.on) {
  background: var(--surface-2);
  border-color: var(--text-faint);
}
.tab.on {
  background: var(--brand);
  border-color: var(--brand);
  color: #fff;
}
.tab:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: 1px;
}
.tab-num {
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border: 1.5px solid currentColor;
  border-radius: 50%;
  font: 600 11px var(--font-mono);
}
.tab-ico {
  font-size: 18px;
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
  gap: 4px;
}
.file-input {
  display: none;
}
.file-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  padding: 0 10px 0 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #fff;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.15s;
}
.file-btn .material-icons {
  font-size: 20px;
}
.file-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.15);
}
.file-btn:disabled {
  opacity: 0.6;
  cursor: progress;
}
.file-btn:focus-visible {
  outline: 2px solid #7fa3d6;
  outline-offset: 1px;
}
.status {
  position: absolute;
  top: 96px; /* under the header and the tab bar */
  left: 50%;
  transform: translateX(-50%);
  z-index: 30;
  max-width: min(560px, 92vw);
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 8px 8px 12px;
  border-radius: 8px;
  background: var(--surface, #fff);
  color: var(--text);
  border: 1px solid var(--border);
  box-shadow: var(--panel-shadow);
  font-size: 13px;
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
  width: 30px;
  height: 30px;
  padding: 0;
  display: grid;
  place-items: center;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #fff;
  font-size: 20px;
  cursor: pointer;
  transition: background-color 0.15s;
}
.theme-btn:hover {
  background: rgba(255, 255, 255, 0.15);
}
.theme-btn:focus-visible {
  outline: 2px solid #7fa3d6;
  outline-offset: 1px;
}

/* ---- phone ---- */
.summary-btn {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  padding: 0 10px;
  border: 1px solid rgba(255, 255, 255, 0.35);
  border-radius: 6px;
  background: transparent;
  color: #fff;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
.summary-btn .material-icons {
  font-size: 18px;
}
.summary-btn.on {
  background: rgba(255, 255, 255, 0.15);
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
@media (max-width: 768px) {
  .header {
    padding: 0 8px 0 12px;
    gap: 8px;
  }
  .logo {
    font-size: 22px;
  }
  .brand {
    font-size: 16px;
  }
  .file-label {
    display: none; /* icon-only on phones, so the header fits */
  }
  .file-btn {
    padding: 0 6px;
  }
  .tabs {
    padding: 6px 8px;
    gap: 4px;
  }
  .tab {
    padding: 0 10px 0 5px;
  }
  .tab-ico {
    display: none; /* number + label on phones, so more tabs fit */
  }
}
</style>
