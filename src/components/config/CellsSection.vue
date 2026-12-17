<script setup>
import { computed, inject } from 'vue'
import WallPicker from './WallPicker.vue'
import HelpTip from './HelpTip.vue'
import { useFloorPlan } from '../../floorplan/useFloorPlan.js'
import { ROW_LABELS, panelRows } from '../../sunroom/rows.js'
import { isCellSelected, level, makeSelection, selectColumn, selectRow } from '../../sunroom/drill.js'

/**
 * Cells tab: the selected wall as a grid, one column per panel and one line per row (header,
 * transom, main, knee, door / solid), top to bottom as drawn. Pressing a cell selects that panel's
 * row, the same cell the wall elevation selects with a double-click; Ctrl / Shift / Cmd adds or
 * removes cells. A panel's number selects the whole panel, a row's name selects that row on every
 * panel that has it (the elevation's tabs). The cell controls (rail heights, type, merge / split)
 * stay in the wall elevation under the 3D view, which edits them through sunroom/rows.js and
 * panelOptions.js. Selection only: nothing here is stored.
 */
const props = defineProps({
  layout: { type: Object, required: true },
})

const { plan } = useFloorPlan()
const wall3d = inject('wall3d')
const select3d = inject('select3d')
const wall = computed(() => (wall3d.editor.open ? wall3d.editor.wall : -1))
const planWall = computed(() => (wall.value >= 0 ? plan.value.walls[wall.value] ?? null : null))
const layoutWall = computed(() => props.layout.walls.find((w) => w.index === wall.value) ?? null)
const sel = select3d.selection

// top -> bottom as drawn; door / solid lites are full-height cells of their own panel
const ROLE_ORDER = ['header', 'transom', 'main', 'knee', 'door', 'solid']

/** { panels: n, lines: [{ role, label, cells: (boolean per panel: has this row)[] }] } or null. */
const grid = computed(() => {
  const w = layoutWall.value
  if (!w || planWall.value?.house || !w.panels.length) return null
  const has = w.panels.map((p) => new Set(panelRows(w, p, props.layout.spec).rows.map((r) => r.role)))
  const lines = ROLE_ORDER.filter((r) => has.some((h) => h.has(r))).map((role) => ({
    role,
    label: ROW_LABELS[role] ?? role,
    cells: has.map((h) => h.has(role)),
  }))
  return { panels: w.panels.length, lines }
})

const here = computed(() => sel.value.wall === wall.value)
const isOn = (k, role) => here.value && isCellSelected(sel.value, k, role)
const additive = (e) => e.ctrlKey || e.metaKey || e.shiftKey

function pickCell(k, role, e) {
  const cell = { panel: k, role }
  if (!additive(e)) {
    select3d.applyDrill(makeSelection(wall.value, [], [cell]))
    return
  }
  const cur = here.value && level(sel.value) === 'row' ? sel.value.cells : []
  const next = cur.some((c) => c.panel === k && c.role === role) ? cur.filter((c) => !(c.panel === k && c.role === role)) : [...cur, cell]
  select3d.applyDrill(next.length ? makeSelection(wall.value, [], next) : makeSelection(wall.value))
}
function pickPanel(k, e) {
  select3d.applyDrill(selectColumn(here.value ? sel.value : makeSelection(wall.value), k, additive(e), wall.value))
}
function pickRow(line, e) {
  const cells = line.cells.flatMap((ok, k) => (ok ? [{ panel: k, role: line.role }] : []))
  select3d.applyDrill(selectRow(here.value ? sel.value : makeSelection(wall.value), cells, additive(e), wall.value))
}
</script>

<template>
  <section>
    <div class="sec-head">
      <span class="dv-title">Cells</span>
      <HelpTip label="How cells work">
        <ol>
          <li>Press a cell to select it: that panel's row. Ctrl or Shift + press adds or removes cells.</li>
          <li>A panel's number selects the whole panel; a row's name selects that row on every panel that has it.</li>
          <li>Set the cells' rail heights, type, merge or split in the wall elevation under the 3D view.</li>
        </ol>
      </HelpTip>
    </div>
    <WallPicker :layout="layout" />
    <p v-if="!planWall" class="empty">Pick a wall above, or click a wall in the 3D view.</p>
    <p v-else-if="planWall.house" class="empty">The house wall has no panels. Pick another wall.</p>
    <p v-else-if="!grid" class="empty">Fix this wall's width or panel count first; cells need a valid layout.</p>
    <div v-else class="scroller">
      <div class="grid" :style="{ gridTemplateColumns: `78px repeat(${grid.panels}, minmax(34px, 1fr))` }" role="group" aria-label="Cells of the selected wall">
        <span />
        <button v-for="k in grid.panels" :key="'p' + k" class="head" :title="`Select panel ${k}`" @click="pickPanel(k - 1, $event)">P{{ k }}</button>
        <template v-for="line in grid.lines" :key="line.role">
          <button class="head side" :title="`Select the ${line.label.toLowerCase()} row`" @click="pickRow(line, $event)">{{ line.label }}</button>
          <template v-for="(ok, k) in line.cells" :key="line.role + k">
            <button
              v-if="ok"
              class="cell"
              :class="{ on: isOn(k, line.role) }"
              :aria-pressed="isOn(k, line.role)"
              :aria-label="`Panel ${k + 1}, ${line.label}`"
              :title="`Panel ${k + 1} · ${line.label}`"
              @click="pickCell(k, line.role, $event)"
            />
            <span v-else class="none" aria-hidden="true" />
          </template>
        </template>
      </div>
    </div>
  </section>
</template>

<style scoped>
.scroller {
  overflow-x: auto;
  padding-bottom: 4px;
}
.grid {
  display: grid;
  gap: 4px;
  align-items: center;
}
.head {
  height: 26px;
  padding: 0 4px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  font: 600 11px var(--font-mono);
  cursor: pointer;
}
.head.side {
  padding: 0 6px;
  font-family: var(--font);
  text-align: left;
  white-space: nowrap;
}
.head:hover {
  background: var(--border-soft);
  color: var(--text);
}
.cell {
  height: 34px;
  min-width: 0;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  cursor: pointer;
  transition: background-color 0.15s, border-color 0.15s;
}
.cell:hover:not(.on) {
  border-color: var(--brand-ink);
  background: var(--brand-tint);
}
.cell.on {
  background: var(--brand);
  border-color: var(--brand);
}
.cell:focus-visible,
.head:focus-visible {
  outline: 2px solid var(--focus-border);
  outline-offset: 1px;
}
.none {
  height: 34px;
  border-radius: 6px;
  background: repeating-linear-gradient(135deg, transparent 0 4px, var(--border-soft) 4px 5px);
}
</style>
