<script setup>
/** Length lock of a wall: an icon button on the 2D plan, or with its word (`labels`) in panels. */
defineProps({
  locked: { type: Boolean, default: false },
  labels: { type: Boolean, default: false },
})
const emit = defineEmits(['lock'])
</script>

<template>
  <button
    class="tg"
    :class="{ on: locked, labelled: labels }"
    :title="locked ? 'Unlock length' : 'Lock length'"
    :aria-pressed="locked"
    aria-label="Lock length"
    @click="emit('lock')"
  >
    <span class="material-icons" aria-hidden="true">{{ locked ? 'lock' : 'lock_open' }}</span>
    <span v-if="labels">{{ locked ? 'Length locked' : 'Lock length' }}</span>
  </button>
</template>

<style scoped>
.tg {
  width: 34px;
  height: 34px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: var(--tg-off);
  color: #fff;
  cursor: pointer;
  display: grid;
  place-items: center;
}
.tg:hover {
  background: var(--tg-off-hover);
}
.tg.on {
  background: var(--brand);
}
.tg.on:hover {
  background: var(--brand-hover);
}
.tg .material-icons {
  font-size: 24px;
}
.tg:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: 2px;
}
/* with its word (panels): outlined; locked fills navy */
.tg.labelled {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 6px;
  border: 1px solid var(--border-strong);
  border-radius: var(--r-sm);
  background: var(--surface);
  color: var(--text-2);
  font-size: var(--fs-label);
  font-weight: 500;
}
.tg.labelled:hover {
  border-color: var(--text-faint);
  color: var(--text);
}
.tg.labelled.on,
.tg.labelled.on:hover {
  border-color: var(--brand);
  background: var(--brand);
  color: #fff;
}
.tg.labelled .material-icons {
  font-size: 16px;
}
</style>
