<script setup>
import { computed, inject } from 'vue'
import WallElevation from '../WallElevation.vue'

/** Canvas shell: the flat drawing of the selected wall, filling the stage. */
defineProps({
  layout: { type: Object, required: true },
  unit: { type: String, default: 'in' },
})
const select3d = inject('select3d')
const selection = computed(() => select3d.selection.value)
</script>

<template>
  <WallElevation v-if="selection.wall >= 0" :layout="layout" :unit="unit" :selection="selection" @select="select3d.applyDrill" />
</template>
