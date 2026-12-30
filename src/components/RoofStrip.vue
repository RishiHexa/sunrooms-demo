<script setup>
import { computed } from 'vue'
import { formatInches, formatMm } from '../floorplan/units.js'

/**
 * The roof panels as a strip, seen from above and laid flat: the room (what the 2D plan gives),
 * the overhangs either side of it, and the panels cut across the whole span, whole panels in blue
 * and the partial panel(s) in amber. It shows how the panel count was arrived at, not a drawing to
 * scale of the roof. Display only.
 */
const props = defineProps({
  roof: { type: Object, required: true }, // computeRoof result
  unit: { type: String, default: 'in' },
})

const VBW = 248 // drawing width (a narrower box draws the labels larger in a narrow panel)
const PAD = 2
const fmt = (v) => (props.unit === 'mm' ? formatMm(v).replace(' mm', '') : formatInches(v))

const geo = computed(() => {
  const r = props.roof
  const k = (VBW - 2 * PAD) / r.footprint.span
  const x = (v) => PAD + v * k
  const roomX = x(r.footprint.roomStart)
  const roomW = r.footprint.roomLength * k
  const endOv = r.footprint.span - r.footprint.roomStart - r.footprint.roomLength
  return {
    panels: r.panels.map((p) => ({ ...p, px: x(p.start), pw: p.width * k })),
    roomX,
    roomW,
    startOv: { x: PAD, w: r.footprint.roomStart * k, v: r.footprint.roomStart },
    endOv: { x: roomX + roomW, w: endOv * k, v: endOv },
  }
})
const lean = computed(() => props.roof.style !== 'studio')
const startLabel = computed(() => (lean.value ? (props.roof.startSide === 'left' ? 'left' : 'right') : 'house'))
const alt = computed(() => {
  const r = props.roof
  const part = r.panels.filter((p) => p.partial).map((p) => fmt(p.width))
  return `Roof panels laid across a ${fmt(r.footprint.span)} span: ${r.full} whole panels of ${fmt(r.panel.width)}${part.length ? ` and ${part.length} partial (${part.join(', ')})` : ''}.`
})
</script>

<template>
  <svg class="strip" :viewBox="`0 0 ${VBW} 70`" role="img" :aria-label="alt">
    <!-- room + overhangs -->
    <g class="bar">
      <rect v-if="geo.startOv.w > 0.5" class="ov" :x="geo.startOv.x" y="11" :width="geo.startOv.w" height="5" rx="1" />
      <rect class="room" :x="geo.roomX" y="11" :width="geo.roomW" height="5" rx="1" />
      <rect v-if="geo.endOv.w > 0.5" class="ov" :x="geo.endOv.x" y="11" :width="geo.endOv.w" height="5" rx="1" />
    </g>
    <text v-if="geo.startOv.w > 18" class="lbl" :x="geo.startOv.x + geo.startOv.w / 2" y="7" text-anchor="middle">{{ fmt(geo.startOv.v) }}</text>
    <text class="lbl strong" :x="geo.roomX + geo.roomW / 2" y="7" text-anchor="middle">{{ lean ? 'Room' : 'Room depth' }} {{ fmt(roof.footprint.roomLength) }}</text>
    <text v-if="geo.endOv.w > 18" class="lbl" :x="geo.endOv.x + geo.endOv.w / 2" y="7" text-anchor="middle">{{ fmt(geo.endOv.v) }}</text>
    <!-- panels -->
    <g v-for="p in geo.panels" :key="p.index">
      <rect class="pnl" :class="{ part: p.partial }" :x="p.px" y="22" :width="Math.max(p.pw - 0.8, 0.5)" height="26" rx="2" />
      <text v-if="p.pw > 34" class="wlbl" :x="p.px + p.pw / 2" y="38" text-anchor="middle">{{ fmt(p.width) }}</text>
    </g>
    <text class="lbl" x="2" y="64">{{ startLabel }} end</text>
    <text class="lbl strong" :x="VBW / 2" y="64" text-anchor="middle">Span {{ fmt(roof.footprint.span) }}</text>
    <text class="lbl" :x="VBW - 2" y="64" text-anchor="end">{{ lean ? (roof.startSide === 'left' ? 'right' : 'left') : 'front' }} end</text>
  </svg>
</template>

<style scoped>
.strip {
  display: block;
  width: 100%;
  height: auto;
  margin: 2px 0 4px;
}
.lbl {
  font: 500 8.5px var(--font-mono);
  fill: var(--text-muted);
}
.lbl.strong {
  font-weight: 600;
  fill: var(--text-2);
}
.wlbl {
  font: 500 8px var(--font-mono);
  fill: #fff;
}
.ov {
  fill: var(--acc-mid);
  opacity: 0.55;
}
.room {
  fill: var(--acc-fill);
}
.pnl {
  fill: var(--acc-fill);
}
.pnl.part {
  fill: var(--amber-ink);
}
</style>
