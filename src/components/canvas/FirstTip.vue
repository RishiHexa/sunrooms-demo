<script setup>
import { ref, watch } from 'vue'

/**
 * One-time tip for new visitors: how editing works without a form. Goes away for good on "Got it"
 * or once something has been opened; remembered per browser.
 */
const props = defineProps({
  view: { type: String, required: true },
  busy: { type: Boolean, default: false }, // something is open, so the visitor has found out
})
const KEY = 'sunroom.tipSeen'
function seen() {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}
const open = ref(!seen())
function done() {
  open.value = false
  try {
    localStorage.setItem(KEY, '1')
  } catch {
    /* private mode: shown again next time */
  }
}
watch(
  () => props.busy,
  (on) => on && open.value && done(),
)
</script>

<template>
  <div v-if="open" class="tip" role="note">
    <p v-if="view === '2d'"><b>Drag a wall</b> to resize the room, or <b>click it</b> to edit it.</p>
    <p v-else><b>Click any part</b> of the sunroom, or its tab at the top, to edit it.</p>
    <p>Looking for something? Use <b>Find anything</b> at the top.</p>
    <button type="button" @click="done">Got it</button>
  </div>
</template>

<style scoped>
.tip {
  position: absolute;
  top: 60px;
  left: 16px;
  z-index: 9;
  max-width: 270px;
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-radius: var(--r-lg);
  background: var(--surface);
  color: var(--text);
  box-shadow: var(--panel-shadow);
  font-size: var(--fs-body);
  line-height: 1.45;
}
@media (max-width: 768px), (pointer: coarse) and (max-height: 500px) {
  .tip {
    top: 100px;
  }
}
p {
  margin: 0 0 6px;
}
button {
  height: 32px;
  margin-top: 4px;
  padding: 0 14px;
  border: none;
  border-radius: var(--r-sm);
  background: var(--brand);
  color: #fff;
  font: 500 13px/1 var(--font);
  cursor: pointer;
}
button:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: 2px;
}
</style>
