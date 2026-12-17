<script setup>
import { computed, inject } from 'vue'
import WallPicker from './WallPicker.vue'
import { useFloorPlan } from '../../floorplan/useFloorPlan.js'

/**
 * Rows tab. The row controls (knee / transom rail heights, row type, merge / split) stay in the
 * wall elevation dock under the 3D view, which edits them through sunroom/rows.js and
 * panelOptions.js; this section only picks the wall and explains how to reach the rows.
 */
defineProps({
  layout: { type: Object, required: true },
})

const { plan } = useFloorPlan()
const wall3d = inject('wall3d')
const planWall = computed(() => (wall3d.editor.open ? plan.value.walls[wall3d.editor.wall] ?? null : null))
</script>

<template>
  <section>
    <div class="sec-head">
      <span class="dv-title">Rows</span>
    </div>
    <WallPicker :layout="layout" />
    <p v-if="!planWall" class="empty">Pick a wall above, or click a wall in the 3D view.</p>
    <p v-else-if="planWall.house" class="empty">The house wall has no panels. Pick another wall.</p>
    <template v-else>
      <ol class="steps">
        <li>In the wall elevation under the 3D view, double-click a panel, then double-click it again to select a row
          (knee, main, transom, above the door header).</li>
        <li>The tab left of the wall selects that row on every panel that has it; Ctrl + click adds rows.</li>
        <li>Set the knee / transom rail heights in the elevation's side panel, or drag a rail's grip.</li>
        <li>With two or more rows selected, merge them; with a main row selected, split it (adds a transom lined up with
          the wall's other transoms).</li>
      </ol>
    </template>
  </section>
</template>

<style scoped>
.steps {
  margin: 4px 0 0;
  padding-left: 18px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--text-2);
}
.steps li + li {
  margin-top: 4px;
}
</style>
