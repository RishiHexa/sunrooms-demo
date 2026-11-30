<script setup>
import { ref } from 'vue'
import FloorPlanEditor from './components/FloorPlanEditor.vue'
import SunroomViewer3D from './components/SunroomViewer3D.vue'
import BuildSummary from './components/BuildSummary.vue'
import { useFloorPlan } from './floorplan/useFloorPlan.js'
import { useSunroom } from './sunroom/useSunroom.js'
import { setPanelCount } from './floorplan/geometry.js'

const { plan, unit, commit } = useFloorPlan()
const { layout } = useSunroom()

const view = ref('2d')
const viewerMounted = ref(false) // create the WebGL context only once 3D is first opened
const notes = ref([])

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
    </header>
    <main class="workspace">
      <BuildSummary class="side" :layout="layout" :unit="unit" :notes="view === '3d' ? notes : []" @count="onCount" />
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
}
.workspace {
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
  transform: translateX(-50%);
  z-index: 7;
}
</style>
