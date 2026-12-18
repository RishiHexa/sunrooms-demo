<script setup>
import { FRAME_FINISHES, ROOF_FINISHES } from '../../sunroom/look.js'
import { useLook } from '../../sunroom/useLook.js'

/**
 * Color tab: finish colour preview (moved from the 3D viewer's "Finish & look" popup). A viewer
 * preference only: not part of the plan, the estimate, the parts list or pricing. State lives in
 * useLook (remembered per browser, saved in configuration files); the 3D viewer applies it.
 */
const { look, setLook } = useLook()
const swatch = (c) => '#' + c.toString(16).padStart(6, '0')
const nameOf = (list, key) => list.find((f) => f.key === key)?.label ?? ''
</script>

<template>
  <section>
    <div class="look-row">
      <span class="look-label">Frame<small>{{ nameOf(FRAME_FINISHES, look.frame) }}</small></span>
      <div class="swatches" role="radiogroup" aria-label="Frame colour">
        <button
          v-for="f in FRAME_FINISHES"
          :key="f.key"
          class="swatch"
          :class="{ on: look.frame === f.key }"
          :style="{ background: swatch(f.color) }"
          role="radio"
          :aria-checked="look.frame === f.key"
          :aria-label="f.label"
          :title="f.label"
          @click="setLook({ frame: f.key })"
        />
      </div>
    </div>
    <div class="look-row">
      <span class="look-label">Roof<small>{{ nameOf(ROOF_FINISHES, look.roof) }}</small></span>
      <div class="swatches" role="radiogroup" aria-label="Roof colour">
        <button
          v-for="f in ROOF_FINISHES"
          :key="f.key"
          class="swatch"
          :class="{ on: look.roof === f.key }"
          :style="{ background: swatch(f.color) }"
          role="radio"
          :aria-checked="look.roof === f.key"
          :aria-label="f.label"
          :title="f.label"
          @click="setLook({ roof: f.key })"
        />
      </div>
    </div>
  </section>
</template>
