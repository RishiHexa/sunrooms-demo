import { computed, reactive } from 'vue'
import { useFloorPlan } from '../floorplan/useFloorPlan.js'
import { useSunroom } from './useSunroom.js'
import { mainRoleOf } from './rows.js'
import { pasteFormat, pasteTargets } from './copyFormat.js'

/**
 * Copy-formatting mode, shared by the 3D view, the wall elevation and the cursor chip
 * (module-level, like floorplan/useWallEditor.js's plan). UI state only: nothing here is stored on
 * the plan. Each paste is one edit through sunroom/copyFormat.js pasteFormat (the elevation's
 * manual type choice) committed as one undo step.
 *
 *   start(source)  enter the mode holding source = copySourceOf(...)
 *   paste(target)  paste onto one target of `targets`; refused pastes store nothing
 *   stop()         back to normal mode ("Done applying", Esc, view closed)
 */
const { plan, commit } = useFloorPlan()
const { layout } = useSunroom()

const state = reactive({
  active: false,
  source: null, // { wall, panel, role, type, label }
  applied: [], // [{ wall, panel, role }] pasted this session, in order
  last: null, // { wall, panel, role, id } the cell just pasted (brief "applied" mark)
  message: null, // { kind: 'error' | 'notice', text } from the last paste
})
let lastTimer = 0
let pasteId = 0

/** Cells the held formatting can go on, for the current plan (every wall). */
const targets = computed(() =>
  state.active && state.source ? pasteTargets(plan.value, layout.value, state.source, layout.value.spec) : [],
)

function start(source) {
  if (!source) return
  state.source = { ...source }
  state.active = true
  state.applied = []
  state.last = null
  state.message = null
}

function stop() {
  clearTimeout(lastTimer)
  state.active = false
  state.source = null
  state.applied = []
  state.last = null
  state.message = null
}

const wallName = (i) => layout.value.walls.find((w) => w.index === i)?.name ?? `Wall ${i + 1}`

/** @returns {boolean} whether the paste was stored */
function paste(target) {
  if (!state.active || !state.source || !target) return false
  const out = pasteFormat(plan.value, target, state.source, layout.value.spec)
  const where = `${wallName(target.wall)} wall P${target.panel + 1}`
  if (!out.ok) {
    state.message = { kind: 'error', text: `${where}: ${out.error}` }
    return false
  }
  commit(out.plan)
  const cell = { wall: target.wall, panel: target.panel, role: mainRoleOf(state.source.type) }
  state.applied.push(cell)
  state.last = { ...cell, id: ++pasteId }
  clearTimeout(lastTimer)
  lastTimer = setTimeout(() => (state.last = null), 1600)
  state.message = out.notice ? { kind: 'notice', text: `${where}: ${out.notice}` } : null
  return true
}

export function useCopyFormat() {
  return { state, targets, start, stop, paste }
}
