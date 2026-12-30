<script setup>
import { computed } from 'vue'
import RoofStrip from './RoofStrip.vue'
import { formatMm } from '../floorplan/units.js'
import { SECTIONS_4SEASON } from '../sunroom/spec4season.js'
import { computeRoof } from '../sunroom/roofPanels.js'

/**
 * Parts > Roof panels: every roof panel with its size, exactly as computeRoof gives them. Shows
 * only; not part of the cut list. The roof is edited on the model (canvas/RoofLayer.vue).
 */
const props = defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
})
const roof = computed(() => computeRoof(props.layout, SECTIONS_4SEASON))
const exact = (v) => (props.unit === 'mm' ? formatMm(v) : `${parseFloat(v.toFixed(4))}"`)
</script>

<template>
  <p v-if="!roof || roof.error" class="note">{{ roof?.error || 'Set a house wall first.' }}</p>
  <template v-else>
    <RoofStrip :roof="roof" :unit="unit" />
    <p class="note">{{ roof.count }} panels{{ roof.style === 'studio' ? ', the same list on each side' : '' }}. Roof panels are not in the cut list yet.</p>
    <div class="rlist">
      <div class="rrow head"><span>#</span><span class="rv">Width</span><span class="rv">Length</span><span class="rv">Depth</span></div>
      <div v-for="p in roof.panels" :key="p.index" class="rrow" :class="{ part: p.partial }">
        <span class="rnum">{{ p.index }}</span>
        <span class="rv">{{ exact(p.width) }}<span v-if="p.partial" class="tag">partial</span></span>
        <span class="rv">{{ exact(roof.panel.length) }}</span>
        <span class="rv">{{ exact(roof.panel.thickness) }}</span>
      </div>
    </div>
  </template>
</template>

<style scoped>
.count {
  margin: 2px 0 0;
  font-size: var(--fs-label);
  font-weight: 500;
  color: var(--text);
}
.note,
.error {
  margin: 6px 0 0;
  font-size: var(--fs-label);
  line-height: 1.4;
}
.note {
  color: var(--text-muted);
}
.error {
  color: var(--danger-ink);
}
/* roof panel table */
.rlist {
  border-top: 1px solid var(--border);
  overflow-x: auto;
}
.rrow {
  display: grid;
  grid-template-columns: 18px repeat(3, minmax(max-content, 1fr));
  gap: 8px;
  align-items: center;
  padding: 6px 12px;
  font-size: var(--fs-label);
}
.rrow + .rrow {
  border-top: 1px solid var(--border-soft);
}
.rrow.head {
  background: var(--surface-2);
  font-size: var(--fs-cap);
  font-weight: 600;
  color: var(--text-muted);
}
.rrow.part {
  background: var(--note-bg);
}
.rv {
  text-align: right;
  font-family: var(--font-mono);
  color: var(--text);
  white-space: nowrap;
}
.rrow.head {
  font-family: var(--font-title);
}
.rrow.head .rv {
  font-family: var(--font-title);
  color: var(--text-muted);
}
.rnum {
  color: var(--text-muted);
}
.tag {
  display: block;
  font-size: var(--fs-cap);
  color: var(--amber-ink);
}
</style>
