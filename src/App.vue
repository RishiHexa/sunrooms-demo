<script setup>
import { ref, watch } from 'vue'
import FloorPlanEditor from './components/FloorPlanEditor.vue'
import SunroomViewer3D from './components/SunroomViewer3D.vue'
import BuildSummary from './components/BuildSummary.vue'
import { useFloorPlan } from './floorplan/useFloorPlan.js'
import { useSunroom } from './sunroom/useSunroom.js'
import { setPanelCount } from './floorplan/geometry.js'
import { useIsPhone } from './useMedia.js'
import { useTheme } from './useTheme.js'

const { isDark, toggleTheme } = useTheme()
const { plan, unit, commit } = useFloorPlan()
const { layout } = useSunroom()

const view = ref('2d')
const viewerMounted = ref(false) // create the WebGL context only once 3D is first opened
const notes = ref([])

// Phones: the build summary is a slide-in drawer instead of a fixed sidebar.
const isPhone = useIsPhone()
const summaryOpen = ref(false)
watch(isPhone, (p) => {
  if (!p) summaryOpen.value = false
})

function show(v) {
  view.value = v
  if (v === '3d') viewerMounted.value = true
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
        aria-controls="build-summary"
        @click="summaryOpen = !summaryOpen"
      >
        <span class="material-icons" aria-hidden="true">{{ summaryOpen ? 'close' : 'summarize' }}</span>
        Summary
      </button>
    </header>
    <main class="workspace">
      <div v-if="isPhone && summaryOpen" class="scrim" @click="summaryOpen = false"></div>
      <BuildSummary
        id="build-summary"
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
        <SunroomViewer3D v-if="viewerMounted" v-show="view === '3d'" :layout="layout" :active="view === '3d'" @notes="notes = $event" />
        <div class="view-toggle dv-seg lg">
          <button :class="{ on: view === '2d' }" title="2D floor plan" @click="show('2d')">2D</button>
          <button :class="{ on: view === '3d' }" title="3D view" @click="show('3d')">3D</button>
        </div>
      </div>
    </main>
  </div>
</template>

<style scoped>
.app {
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
  flex: 0 0 290px;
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

.theme-btn {
  margin-left: auto; /* pushes itself (and the phone Summary button after it) to the right edge */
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
}
</style>
