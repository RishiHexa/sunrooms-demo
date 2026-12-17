<script setup>
/**
 * Model tab: the product the plan is built with (spec name from the layout). Display only: there
 * is nothing to choose yet, so the one product is shown selected, in the same card style as the
 * other option rows.
 */
defineProps({
  layout: { type: Object, required: true },
})
</script>

<template>
  <section>
    <div class="opt-row" role="radiogroup" aria-label="Model">
      <div class="opt on" role="radio" aria-checked="true">
        <span class="opt-art">
          <span class="material-icons" aria-hidden="true">home</span>
        </span>
        <span class="opt-name">{{ layout.spec.name }}</span>
        <small>Current product</small>
      </div>
    </div>
  </section>
</template>
