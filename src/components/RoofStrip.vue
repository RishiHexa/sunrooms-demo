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

const VBW = 272 // drawing width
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
  <svg class="strip" :viewBox="`0 0 ${VBW} 62`" role="img" :aria-label="alt">
    <!-- room + overhangs -->
    <g class="bar">
      <rect v-if="geo.startOv.w > 0.5" class="ov" :x="geo.startOv.x" y="8" :width="geo.startOv.w" height="6" />
      <rect class="room" :x="geo.roomX" y="8" :width="geo.roomW" height="6" />
      <rect v-if="geo.endOv.w > 0.5" class="ov" :x="geo.endOv.x" y="8" :width="geo.endOv.w" height="6" />
    </g>
    <text v-if="geo.startOv.w > 14" class="lbl" :x="geo.startOv.x + geo.startOv.w / 2" y="5" text-anchor="middle">{{ fmt(geo.startOv.v) }}</text>
    <text class="lbl strong" :x="geo.roomX + geo.roomW / 2" y="5" text-anchor="middle">{{ lean ? 'room' : 'room depth' }} {{ fmt(roof.footprint.roomLength) }}</text>
    <text v-if="geo.endOv.w > 14" class="lbl" :x="geo.endOv.x + geo.endOv.w / 2" y="5" text-anchor="middle">{{ fmt(geo.endOv.v) }}</text>
    <!-- panels -->
    <g v-for="p in geo.panels" :key="p.index">
      <rect class="pnl" :class="{ part: p.partial }" :x="p.px" y="20" :width="Math.max(p.pw - 0.6, 0.5)" height="22" rx="1.5" />
      <text v-if="p.pw > 17" class="wlbl" :x="p.px + p.pw / 2" y="34" text-anchor="middle">{{ fmt(p.width) }}</text>
    </g>
    <text class="lbl" x="2" y="56">{{ startLabel }} end</text>
    <text class="lbl strong" :x="VBW / 2" y="56" text-anchor="middle">span {{ fmt(roof.footprint.span) }}</text>
    <text class="lbl" :x="VBW - 2" y="56" text-anchor="end">{{ lean ? (roof.startSide === 'left' ? 'right' : 'left') : 'front' }} end</text>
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
  font: 500 7px var(--font-mono);
  fill: var(--text-muted);
}
.lbl.strong {
  fill: var(--text-2);
}
.wlbl {
  font: 500 6.5px var(--font-mono);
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
