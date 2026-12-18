<script setup>
import { onBeforeUnmount, ref, watch } from 'vue'

/**
 * A small "?" button; the tip text (slot) stays hidden until it is pressed. Closes on a click
 * elsewhere or Esc. Help text only: nothing here changes the plan.
 */
defineProps({
  label: { type: String, default: 'Show help' },
})
const open = ref(false)
const root = ref(null)

function onDocDown(e) {
  if (root.value && !root.value.contains(e.target)) open.value = false
}
function onKey(e) {
  if (e.key === 'Escape') open.value = false
}
watch(open, (on) => {
  const f = on ? 'addEventListener' : 'removeEventListener'
  document[f]('pointerdown', onDocDown)
  document[f]('keydown', onKey)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocDown)
  document.removeEventListener('keydown', onKey)
})
</script>

<template>
  <span ref="root" class="help">
    <button class="help-btn" :class="{ on: open }" type="button" :aria-expanded="open" :aria-label="label" :title="label" @click="open = !open">
      <span class="material-icons" aria-hidden="true">question_mark</span>
    </button>
    <span v-if="open" class="help-pop" role="note"><slot /></span>
  </span>
</template>

<style scoped>
.help {
  position: relative;
  display: inline-flex;
}
.help-btn {
  width: 20px;
  height: 20px;
  padding: 0;
  display: grid;
  place-items: center;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: var(--surface);
  color: var(--text-muted);
  cursor: pointer;
  transition: background-color 0.15s, color 0.15s, border-color 0.15s;
}
.help-btn .material-icons {
  font-size: 13px;
}
.help-btn:hover,
.help-btn.on {
  border-color: var(--brand);
  background: var(--brand);
  color: #fff;
}
.help-btn:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: 1px;
}
.help-pop {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 20;
  width: min(250px, calc(100vw - 32px));
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text-2);
  box-shadow: var(--panel-shadow);
  font: 400 var(--fs-label) / 1.5 var(--font);
  text-align: left;
  text-transform: none;
  letter-spacing: normal;
  transform-origin: top right;
  animation: help-in 0.16s ease-out;
}
@keyframes help-in {
  from {
    opacity: 0;
    transform: translateY(-4px) scale(0.97);
  }
}
.help-pop :deep(ul),
.help-pop :deep(ol) {
  margin: 0;
  padding-left: 16px;
}
.help-pop :deep(li + li) {
  margin-top: 4px;
}
.help-pop :deep(p) {
  margin: 0;
}
.help-pop :deep(.material-icons) {
  font-size: 13px;
  vertical-align: -2px;
}
</style>
