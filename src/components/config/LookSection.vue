<script setup>
import { FRAME_FINISHES, ROOF_FINISHES } from '../../sunroom/look.js'
import { useLook } from '../../sunroom/useLook.js'

/**
 * Model tab: finish colour preview (moved from the 3D viewer's "Finish & look" popup). A viewer
 * preference only: not part of the plan, the estimate, the parts list or pricing. State lives in
 * useLook (remembered per browser, saved in configuration files); the 3D viewer applies it.
 */
const { look, setLook } = useLook()
const swatch = (c) => '#' + c.toString(16).padStart(6, '0')
</script>

<template>
  <section>
    <div class="sec-head"><span class="dv-title">Finish preview</span></div>
    <div class="look-row">
      <span class="look-label">Frame</span>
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
      <span class="look-label">Roof</span>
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
    <p class="note">Preview only: kept in the saved file, not in the plan or parts list.</p>
  </section>
</template>
