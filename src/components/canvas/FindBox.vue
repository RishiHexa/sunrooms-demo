<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { searchFeatures } from './features.js'

/**
 * Header button "Find anything" with its search dropdown: "/" (outside text fields) or Ctrl+K.
 * Emits 'run' with the chosen entry of features.js; whoever mounts it does the action.
 */
const emit = defineEmits(['run'])

const open = ref(false)
const query = ref('')
const active = ref(0)
const results = computed(() => searchFeatures(query.value))
const button = ref(null)
const input = ref(null)
const drop = ref(null)
const place = ref({})
let returnTo = null

const WIDTH = 360
function show() {
  if (open.value) return input.value?.focus()
  returnTo = document.activeElement
  query.value = ''
  active.value = 0
  const r = button.value.getBoundingClientRect()
  const width = Math.min(WIDTH, window.innerWidth - 16)
  const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8))
  place.value = { top: `${r.bottom + 8}px`, left: `${left}px`, width: `${width}px` }
  open.value = true
  nextTick(() => input.value?.focus())
}
function close(restore = true) {
  if (!open.value) return
  open.value = false
  if (!restore) return
  const to = returnTo && returnTo !== document.body && returnTo.isConnected ? returnTo : button.value
  to?.focus({ preventScroll: true })
}
function run(feature) {
  if (!feature) return
  close()
  emit('run', feature)
}

watch(query, () => (active.value = 0))
watch([active, results], () => nextTick(() => drop.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })))

function onKey(e) {
  e.stopPropagation() // typing here must not reach the views' shortcuts
  const n = results.value.length
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    if (n) active.value = (active.value + (e.key === 'ArrowDown' ? 1 : n - 1)) % n
  } else if (e.key === 'Enter') {
    e.preventDefault()
    run(results.value[active.value])
  } else if (e.key === 'Escape' || e.key === 'Tab') {
    e.preventDefault()
    close()
  } else if (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault()
  }
}

const typing = (el) => !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
function onShortcut(e) {
  const k = e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey
  const slash = e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e.target)
  if (!k && !slash) return
  e.preventDefault()
  show()
}
function onDocDown(e) {
  if (open.value && !drop.value?.contains(e.target) && !button.value?.contains(e.target)) close(false)
}
onMounted(() => {
  window.addEventListener('keydown', onShortcut)
  document.addEventListener('pointerdown', onDocDown, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onShortcut)
  document.removeEventListener('pointerdown', onDocDown, true)
})
</script>

<template>
  <div class="find">
    <button
      ref="button"
      class="trigger"
      type="button"
      aria-label="Find anything"
      title="Find anything (/ or Ctrl+K)"
      aria-haspopup="listbox"
      :aria-expanded="open"
      @click="open ? close() : show()"
    >
      <span class="material-icons" aria-hidden="true">search</span>
      <span class="text">Find anything</span>
      <kbd aria-hidden="true">/</kbd>
    </button>
    <div v-if="open" ref="drop" class="drop" :style="place">
      <input
        ref="input"
        v-model="query"
        type="text"
        role="combobox"
        aria-label="Find anything"
        aria-autocomplete="list"
        aria-controls="find-results"
        :aria-expanded="results.length > 0"
        :aria-activedescendant="results[active] ? `find-${results[active].id}` : undefined"
        placeholder="Try door, height or color"
        autocomplete="off"
        spellcheck="false"
        @keydown="onKey"
      />
      <ul id="find-results" role="listbox" aria-label="Results">
        <li
          v-for="(r, i) in results"
          :id="`find-${r.id}`"
          :key="r.id"
          role="option"
          :aria-selected="i === active"
          @mousemove="active = i"
          @mousedown.prevent
          @click="run(r)"
        >
          <span class="label">{{ r.label }}</span>
          <span class="where">{{ r.where }}</span>
        </li>
      </ul>
      <p v-if="!results.length" class="none" role="status">Nothing found for “{{ query.trim() }}”</p>
    </div>
  </div>
</template>

<style scoped>
.trigger {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 34px;
  padding: 0 8px 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: var(--r-sm);
  background: var(--surface);
  color: var(--text-2);
  font: 500 var(--fs-body) / 1.2 var(--font);
  white-space: nowrap;
  cursor: pointer;
}
.trigger .material-icons {
  font-size: 20px;
}
kbd {
  padding: 1px 7px;
  border: 1px solid var(--border);
  border-radius: 5px;
  font: inherit;
  font-size: var(--fs-label);
  color: var(--text-muted);
}
.trigger:focus-visible,
input:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: 1px;
}
.drop {
  position: fixed;
  z-index: 100;
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: var(--r-lg);
  background: var(--surface);
  box-shadow: var(--panel-shadow);
  color: var(--text);
  font: 500 var(--fs-body) / 1.3 var(--font);
  text-align: left;
}
input {
  box-sizing: border-box;
  width: 100%;
  height: 40px;
  padding: 0 12px;
  border: 1px solid var(--border-strong);
  border-radius: var(--r-sm);
  background: var(--surface);
  color: var(--text);
  font: inherit;
}
ul {
  max-height: min(360px, calc(100vh - 170px));
  overflow-y: auto;
  margin: 6px 0 0;
  padding: 0;
  list-style: none;
}
li {
  padding: 7px 10px;
  border-radius: var(--r-md);
  cursor: pointer;
}
li[aria-selected='true'] {
  background: var(--brand-tint);
}
.label {
  display: block;
}
.where {
  display: block;
  font-weight: 400;
  font-size: var(--fs-label);
  color: var(--text-muted);
}
.none {
  margin: 0;
  padding: 8px 10px;
  color: var(--text-muted);
}
@media (max-width: 1099px) {
  .trigger {
    width: 34px;
    justify-content: center;
    padding: 0;
  }
  .text,
  kbd {
    display: none;
  }
}
</style>
