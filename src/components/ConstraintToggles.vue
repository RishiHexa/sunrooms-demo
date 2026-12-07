<script setup>
defineProps({
  orientation: { type: String, default: null }, // 'h' | 'v' | null
  locked: { type: Boolean, default: false },
  showLock: { type: Boolean, default: true },
  layout: { type: String, default: 'row' }, // 'row' | 'column'
})
const emit = defineEmits(['orientation', 'lock'])
</script>

<template>
  <div class="toggles" :class="layout">
    <button
      v-if="showLock"
      class="tg"
      :class="{ on: locked }"
      :title="locked ? 'Unlock length' : 'Lock length'"
      @click="emit('lock')"
    >
      <span class="material-icons" aria-hidden="true">{{ locked ? 'lock' : 'lock_open' }}</span>
    </button>
    <button
      class="tg"
      :class="{ on: orientation === 'h' }"
      title="Keep horizontal"
      @click="emit('orientation', 'h')"
    >
      <span class="bar h" />
    </button>
    <button
      class="tg"
      :class="{ on: orientation === 'v' }"
      title="Keep vertical"
      @click="emit('orientation', 'v')"
    >
      <span class="bar v" />
    </button>
  </div>
</template>

<style scoped>
.toggles {
  display: flex;
  gap: 4px;
}
.toggles.column {
  flex-direction: column;
}
.tg {
  width: 16px;
  height: 16px;
  padding: 0;
  border: none;
  border-radius: 3px;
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
  width: 9px;
  height: 2px;
}
.bar.v {
  width: 2px;
  height: 9px;
}
.tg .material-icons {
  font-size: 12px;
}
</style>
