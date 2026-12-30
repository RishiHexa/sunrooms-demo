<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useFloorPlan } from '../../floorplan/useFloorPlan.js'
import { useViewPrefs } from '../../useViewPrefs.js'
import { TOPICS } from '../../useCanvasUi.js'

/**
 * The labelled bottom bar shared by the plan, the 3D view and the wall drawing. The topics open
 * their controls on the canvas (CanvasLayers.vue); View opens a menu of everything that only
 * changes what is shown; Parts opens the 3D view's parts list. `tools` are the 3D view's own
 * actions (SunroomViewer3D.vue `tools`).
 */
const props = defineProps({
  topic: { type: String, default: null },
  view: { type: String, required: true }, // '2d' | '3d'
  tools: { type: Array, default: () => [] },
})
const emit = defineEmits(['topic', 'fit', 'show3d', 'parts', 'tool'])

const { unit } = useFloorPlan()
const { showDimensions } = useViewPrefs()

const partsOn = computed(() => props.view === '3d' && !!props.tools.find((t) => t.id === 'parts')?.on)
const viewTools = computed(() => props.tools.filter((t) => t.id !== 'parts'))
/** Something is exploded or hidden: the bar says so, since the menu that shows it is closed. */
const altered = computed(() => props.view === '3d' && props.tools.some((t) => t.altered))

const open = ref(false)
const wrap = ref(null)
const trigger = ref(null)
function onDocDown(e) {
  if (wrap.value && !wrap.value.contains(e.target)) open.value = false
}
function onDocKey(e) {
  if (e.key !== 'Escape') return
  e.stopPropagation() // closes the menu only, not the selection behind it
  open.value = false
  trigger.value?.focus()
}
function listen(on) {
  const f = on ? 'addEventListener' : 'removeEventListener'
  document[f]('pointerdown', onDocDown, true)
  document[f]('keydown', onDocKey, true)
}
watch(open, (on) => {
  listen(on)
  if (on) nextTick(() => wrap.value?.querySelector('.menu button:not(:disabled)')?.focus())
})
onBeforeUnmount(() => listen(false))

function pick(id) {
  open.value = false
  emit('topic', props.topic === id ? null : id)
}
function runTool(t) {
  if (!t.toggle) open.value = false // it opens something of its own; plain on / off switches keep the menu up
  emit('tool', t)
}
function run(name) {
  open.value = false
  emit(name)
}
</script>

<template>
  <nav class="bar" aria-label="Edit and view">
    <button v-for="t in TOPICS" :key="t.id" class="item" :class="{ on: topic === t.id }" type="button" :aria-expanded="topic === t.id" @click="pick(t.id)">
      <span class="material-icons" aria-hidden="true">{{ t.icon }}</span>
      {{ t.label }}
    </button>
    <span class="rule" aria-hidden="true"></span>
    <div ref="wrap" class="wrap">
      <button ref="trigger" class="item" :class="{ on: open }" type="button" :aria-expanded="open" aria-controls="canvas-view-menu" @click="open = !open">
        <span class="material-icons" aria-hidden="true">visibility</span>
        View
        <span v-if="altered" class="dot" role="img" aria-label="Exploded or layers hidden" title="Exploded, or some layers are hidden"></span>
      </button>
      <div v-if="open" id="canvas-view-menu" class="menu" role="group" aria-label="View">
        <template v-if="view === '3d'">
          <button
            v-for="t in viewTools"
            :key="t.id"
            class="row"
            :class="{ on: t.on }"
            type="button"
            :disabled="t.disabled"
            :title="t.disabled ? t.tip : null"
            :aria-pressed="t.toggle ? !!t.on : null"
            @click="runTool(t)"
          >
            <span class="material-icons" aria-hidden="true">{{ t.icon }}</span>
            <span class="name">{{ t.label }}</span>
            <span v-if="t.on" class="material-icons tick" aria-hidden="true">check</span>
          </button>
        </template>
        <button v-else class="row" type="button" @click="run('show3d')">
          <span class="material-icons" aria-hidden="true">view_in_ar</span>
          <span class="name">Open 3D<small>Layers, light, furniture, walk-through and AR</small></span>
        </button>
        <hr />
        <button class="row" type="button" @click="run('fit')">
          <span class="material-icons" aria-hidden="true">center_focus_strong</span>
          <span class="name">Fit to view</span>
        </button>
        <button class="row" :class="{ on: showDimensions }" type="button" :aria-pressed="showDimensions" @click="showDimensions = !showDimensions">
          <span class="material-icons" aria-hidden="true">straighten</span>
          <span class="name">Dimensions</span>
          <span v-if="showDimensions" class="material-icons tick" aria-hidden="true">check</span>
        </button>
        <div class="units" role="group" aria-label="Units">
          <span>Units</span>
          <button type="button" :class="{ on: unit === 'in' }" :aria-pressed="unit === 'in'" @click="unit = 'in'">Inches</button>
          <button type="button" :class="{ on: unit === 'mm' }" :aria-pressed="unit === 'mm'" @click="unit = 'mm'">mm</button>
        </div>
      </div>
    </div>
    <button class="item" :class="{ on: partsOn }" type="button" :aria-pressed="partsOn" @click="run('parts')">
      <span class="material-icons" aria-hidden="true">list_alt</span>
      Parts
    </button>
  </nav>
</template>

<style scoped>
.bar {
  position: absolute;
  left: 50%;
  bottom: 16px;
  transform: translateX(-50%);
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: 16px;
  background: var(--surface);
  box-shadow: var(--panel-shadow);
}
.wrap {
  position: relative;
}
.item {
  position: relative;
  min-width: 80px;
  height: 58px;
  padding: 0 10px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border: none;
  border-radius: 11px;
  background: transparent;
  color: var(--text);
  font: 500 var(--fs-body) / 1.2 var(--font);
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.15s, color 0.15s;
}
.item .material-icons {
  font-size: 24px;
  color: var(--brand-ink);
}
.item:hover {
  background: var(--border-soft);
}
.item.on,
.item.on .material-icons {
  background: var(--brand);
  color: #fff;
}
.item:focus-visible,
.row:focus-visible,
.units button:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: -2px;
}
.dot {
  position: absolute;
  top: 7px;
  right: 22px;
  width: 9px;
  height: 9px;
  border: 1px solid var(--surface);
  border-radius: 50%;
  background: #d97706;
}
.rule {
  align-self: stretch;
  width: 1px;
  margin: 8px 4px;
  background: var(--border);
}
.menu {
  position: absolute;
  right: 0;
  bottom: calc(100% + 14px);
  width: 270px;
  max-height: calc(100vh - 190px);
  overflow-y: auto;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: var(--r-lg);
  background: var(--surface);
  box-shadow: var(--panel-shadow);
}
.menu hr {
  margin: 6px 4px;
  border: none;
  border-top: 1px solid var(--border);
}
.row {
  width: 100%;
  min-height: 38px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 6px 10px;
  border: none;
  border-radius: var(--r-md);
  background: transparent;
  color: var(--text);
  font: 500 var(--fs-body) / 1.3 var(--font);
  text-align: left;
  cursor: pointer;
}
.row .material-icons {
  font-size: 20px;
  color: var(--brand-ink);
}
.row .name {
  flex: 1 1 auto;
}
.row small {
  display: block;
  font-weight: 400;
  font-size: var(--fs-label);
  color: var(--text-muted);
}
.row .tick {
  font-size: 18px;
}
.row:hover:not(:disabled) {
  background: var(--brand-tint);
}
.row:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.units {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  color: var(--text);
  font-weight: 500;
  font-size: var(--fs-body);
}
.units span {
  flex: 1 1 auto;
}
.units button {
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--border-strong);
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text-2);
  font: inherit;
  cursor: pointer;
}
.units button.on {
  border-color: var(--brand);
  background: var(--brand);
  color: #fff;
}
@media (max-width: 900px) {
  .item {
    min-width: 0;
    padding: 0 8px;
  }
}
/* phone: along the bottom edge, every entry in reach */
@media (max-width: 768px), (pointer: coarse) and (max-height: 500px) {
  .bar {
    left: 0;
    right: 0;
    bottom: 0;
    transform: none;
    gap: 0;
    padding: 4px 4px calc(4px + env(safe-area-inset-bottom, 0px));
    border-width: 1px 0 0;
    border-radius: 0;
  }
  .item {
    flex: 1 1 0;
    height: 60px;
    justify-content: flex-start;
    padding: 6px 1px 0;
    gap: 2px;
    font-size: 12px;
    line-height: 1.1;
    white-space: normal;
  }
  .rule {
    display: none;
  }
  .wrap {
    position: static;
    flex: 1 1 0;
    display: flex;
  }
  .menu {
    right: 8px;
    bottom: calc(100% + 8px);
    max-height: 60vh;
    max-height: 60dvh;
  }
  .row {
    min-height: 46px;
  }
}
</style>
