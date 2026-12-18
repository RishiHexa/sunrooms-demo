<script setup>
defineProps({
  orientation: { type: String, default: null }, // 'h' | 'v' | null
  locked: { type: Boolean, default: false },
  showLock: { type: Boolean, default: true },
  layout: { type: String, default: 'row' }, // 'row' | 'column'
  labels: { type: Boolean, default: false }, // show the words next to the icons (sidebar)
})
const emit = defineEmits(['orientation', 'lock'])
</script>

<template>
  <div class="toggles" :class="[layout, { labelled: labels }]">
    <button
      v-if="showLock"
      class="tg"
      :class="{ on: locked }"
      :title="locked ? 'Unlock length' : 'Lock length'"
      :aria-pressed="locked"
      :aria-label="labels ? null : locked ? 'Unlock length' : 'Lock length'"
      @click="emit('lock')"
    >
      <span class="material-icons" aria-hidden="true">{{ locked ? 'lock' : 'lock_open' }}</span>
      <span v-if="labels" class="tg-text">Length</span>
    </button>
    <button
      class="tg"
      :class="{ on: orientation === 'h' }"
      title="Keep horizontal"
      :aria-pressed="orientation === 'h'"
      :aria-label="labels ? null : 'Keep horizontal'"
      @click="emit('orientation', 'h')"
    >
      <span class="bar h" />
      <span v-if="labels" class="tg-text">Horizontal</span>
    </button>
    <button
      class="tg"
      :class="{ on: orientation === 'v' }"
      title="Keep vertical"
      :aria-pressed="orientation === 'v'"
      :aria-label="labels ? null : 'Keep vertical'"
      @click="emit('orientation', 'v')"
    >
      <span class="bar v" />
      <span v-if="labels" class="tg-text">Vertical</span>
    </button>
  </div>
</template>

<style scoped>
.toggles {
  display: flex;
  gap: 6px;
}
.toggles.column {
  flex-direction: column;
}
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
.bar {
  display: block;
  background: currentColor;
  border-radius: 1px;
}
.bar.h {
  width: 18px;
  height: 3px;
}
.bar.v {
  width: 3px;
  height: 18px;
}
.tg .material-icons {
  font-size: 24px;
}
.tg:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: 2px;
}
/* labelled (sidebar): outlined segments with words; the chosen one fills navy */
.toggles.labelled {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.labelled .tg {
  width: auto;
  height: 34px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 6px;
  border: 1px solid var(--border-strong);
  border-radius: var(--r-sm);
  background: var(--surface);
  color: var(--text-2);
}
.labelled .tg:hover {
  background: var(--surface);
  border-color: var(--text-faint);
  color: var(--text);
}
.labelled .tg.on,
.labelled .tg.on:hover {
  border-color: var(--brand);
  background: var(--brand);
  color: #fff;
}
.labelled .tg .material-icons {
  font-size: 16px;
}
.labelled .bar.h {
  width: 12px;
  height: 2px;
}
.labelled .bar.v {
  width: 2px;
  height: 12px;
}
.tg-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--fs-label);
  font-weight: 500;
}
</style>
