<script setup>
import { computed, inject } from 'vue'
import WallPicker from './WallPicker.vue'
import HelpTip from './HelpTip.vue'
import { useFloorPlan } from '../../floorplan/useFloorPlan.js'
import { ROW_LABELS, panelRows } from '../../sunroom/rows.js'
import { isCellSelected, level, makeSelection, selectColumn, selectRow } from '../../sunroom/drill.js'
import { useIsPhone } from '../../useMedia.js'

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
const isPhone = useIsPhone()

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
/** What is selected on this wall, in words ("2 cells", "Panel 3"), or '' (display only). */
const picked = computed(() => {
  if (!here.value) return ''
  const lvl = level(sel.value)
  if (lvl === 'row') {
    const n = sel.value.cells.length
    if (n === 1) {
      const c = sel.value.cells[0]
      return `P${c.panel + 1} · ${ROW_LABELS[c.role] ?? c.role}`
    }
    return `${n} cells`
  }
  if (lvl === 'panel') {
    const n = sel.value.panels?.length ?? 0
    return n === 1 ? `Panel ${sel.value.panels[0] + 1}` : `${n} panels`
  }
  return ''
})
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
    <div class="field-label">Wall</div>
    <WallPicker :layout="layout" />
  </section>
  <section>
    <div class="sec-head">
      <span class="dv-title">Cells</span>
      <HelpTip label="How cells work">
        <ol>
          <li>Press a cell to select it: that panel's row. Ctrl or Shift + press adds or removes cells.</li>
          <li>A panel's number selects the whole panel; a row's name selects that row on every panel that has it.</li>
          <li>Set the cells' rail heights, type, merge or split under this grid (on a phone: in the wall drawing under the 3D view).</li>
        </ol>
      </HelpTip>
    </div>
    <p v-if="!planWall" class="empty">Pick a wall above to see its cells.</p>
    <p v-else-if="planWall.house" class="empty">The house wall has no windows.</p>
    <p v-else-if="!grid" class="empty">This wall can't be built yet: change its width or panel count.</p>
    <template v-else>
    <div class="scroller">
      <div class="grid" :style="{ gridTemplateColumns: `max-content repeat(${grid.panels}, 40px)` }" role="group" aria-label="Cells of the selected wall">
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
    <!-- phone: the controls stay in the wall drawing, so say where they are -->
    <p v-if="picked && isPhone" class="picked">
      <span class="material-icons" aria-hidden="true">check_circle</span>
      {{ picked }} selected. Change it in the wall drawing under the 3D view.
    </p>
    </template>
  </section>
  <!-- desktop: the wall drawing's controls for what is selected in it, in place under the grid
       (WallElevation teleports its side panel here; nothing selected = nothing shown) -->
  <div id="cfg-inspector" class="inspector" role="region" aria-label="Selected in the wall drawing"></div>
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
  height: 28px;
  padding: 0 4px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-2);
  font: 600 var(--fs-label) var(--font-mono);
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
/* the teleported controls: part of the section, not a pop-up */
.inspector {
  /* the Cells section above draws the divider (it is no longer the last child) */
  min-width: 0;
}
/* hidden while nothing is teleported in (Teleport leaves empty text anchors, so not :empty) */
.inspector:not(:has(> *)) {
  display: none;
}
.picked {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 10px 0 0;
  padding: 8px 10px;
  border-radius: var(--r-md);
  background: var(--brand-tint);
  font-size: var(--fs-label);
  font-weight: 500;
  line-height: 1.4;
  color: var(--brand-ink);
}
.picked .material-icons {
  font-size: 16px;
}
.cell {
  height: 30px;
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
  height: 30px;
  border-radius: 6px;
  background: repeating-linear-gradient(135deg, transparent 0 4px, var(--border-soft) 4px 5px);
}
</style>
