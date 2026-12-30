/**
 * Drag handles that resize panels and rails, shared by the 2D elevation and the 3D view.
 *
 * A handle only produces the per-panel size overrides the Width / Knee rail / Transom fields set
 * (see resize.js), through the same validation (choosePanelSizeEdits / choosePanelSizes), so a drag
 * can never leave the wall broken. Each view supplies:
 *   wall()      the laid-out wall being edited (layout.walls entry) or null
 *   spec()      the layout spec
 *   unit()      'in' | 'mm' (snap step and read-out)
 *   selected()  indexes of the selected panels (a rail drag applies to all of them)
 *   onStart()   called before every action (clear old messages)
 *   onError(m)  called with the reason when a change is refused
 * and a `measure(ev)` for each drag: how far the pointer has moved since the drag began, in wall
 * inches ({ dx: along the wall, dz: up }), or null when it cannot be told.
 *
 * A drag previews on the plan itself (preview), always computed from the plan at the start of the
 * drag, so nothing refused is ever shown; it records one undo step on release (commitFrom). Esc or
 * a cancelled pointer puts the plan back.
 */
import { computed, onBeforeUnmount, shallowRef } from 'vue'
import { useFloorPlan } from '../floorplan/useFloorPlan.js'
import { formatMm } from '../floorplan/units.js'
import { choosePanelSizeEdits, choosePanelSizes } from './panelOptions.js'
import { jointEdits, jointUnlockEdits, railEdits, railInLine, railSnapTargets, snapReach, SNAP_PX, stepFor } from './resize.js'

export const RAIL_FIELD = Object.freeze({ knee: 'kneeTop', transom: 'transomClear' })
export const RAIL_LABEL = Object.freeze({ knee: 'Knee rail', transom: 'Transom' })

export function useResizeGrips({ wall, spec, unit, selected, onStart = () => {}, onError = () => {} }) {
  const { plan, commit, preview, commitFrom } = useFloorPlan()
  const step = computed(() => stepFor(unit()))
  const exact = (v) => (unit() === 'mm' ? formatMm(v) : `${parseFloat(v.toFixed(4))}"`)

  const railValue = (k, name) => wall()?.panels[k]?.[RAIL_FIELD[name]] ?? null
  /** Panels a rail drag applies to: the selected panels if this one is among several, else just this one; only those that draw the rail. */
  function railTargets(k, name) {
    const sel = selected()
    const ks = sel.length > 1 && sel.includes(k) ? sel : [k]
    return ks.filter((j) => wall()?.panels[j]?.rails.some((r) => r.name === name && r.fits))
  }

  // ---- drag --------------------------------------------------------------------------------------
  const drag = shallowRef(null) // { id, kind, k, name?, ks?, start?, before, wall, measure, error }
  let stop = null
  const dragging = (id) => drag.value?.id === id

  function begin(e, d, measure) {
    const w = wall()
    if (drag.value || !w || (e.pointerType === 'mouse' && e.button !== 0)) return
    onStart()
    drag.value = { ...d, before: plan.value, wall: w, measure, error: '' }
    const onMove = (ev) => move(ev)
    const onUp = () => end(false)
    const onCancel = () => end(true)
    const onKey = (ev) => {
      if (ev.key !== 'Escape') return
      ev.preventDefault()
      ev.stopPropagation() // Esc ends the drag, not the selection level
      end(true)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKey, true)
    stop = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKey, true)
      stop = null
    }
  }

  function move(ev) {
    const d = drag.value
    if (!d) return
    const m = d.measure(ev)
    if (!m) return
    let res
    if (d.kind === 'joint') {
      const je = jointEdits(d.wall, d.k, m.dx, step.value)
      res = je.ok ? choosePanelSizeEdits(d.before, d.wall.index, je.edits, spec()) : je
    } else {
      // snap to the same rail on the other panels (hold Alt to place it freely)
      const at = (snaps) => {
        const edits = railEdits(d.wall, d.ks, d.k, d.name, d.start, m.dz, step.value, spec(), snaps, d.reach)
        return edits ? choosePanelSizeEdits(d.before, d.wall.index, edits, spec()) : { ok: true, plan: d.before }
      }
      const snaps = ev.altKey ? [] : d.snaps
      res = at(snaps)
      if (!res.ok && snaps.length) res = at([]) // the other panel's height does not fit here: follow the pointer
    }
    if (res.ok) {
      preview(res.plan)
      if (d.error) drag.value = { ...d, error: '' }
    } else if (res.error !== d.error) {
      drag.value = { ...d, error: res.error } // keep showing the last accepted size
    }
  }

  function end(cancel) {
    const d = drag.value
    stop?.()
    drag.value = null
    if (!d) return
    if (cancel) {
      preview(d.before)
      return
    }
    commitFrom(d.before)
    if (d.error) onError(d.error)
  }
  onBeforeUnmount(() => end(true))

  const beginJoint = (e, k, measure) => begin(e, { id: `j${k}`, kind: 'joint', k }, measure)
  function beginRail(e, k, name, measure) {
    const ks = railTargets(k, name)
    const w = wall()
    const snaps = w ? railSnapTargets(w, k, name, spec(), ks.includes(k) ? ks : [k, ...ks]) : []
    const reach = snapReach(measure({ clientX: e.clientX, clientY: e.clientY - SNAP_PX })?.dz) // that many pixels, in wall inches
    begin(e, { id: `r${k}${name}`, kind: 'rail', k, name, ks, start: railValue(k, name), snaps, reach }, measure)
  }

  // ---- one-off edits (keyboard, double-click): one undo step each, refusals reported ---------------
  function applyOnce(res) {
    if (!res.ok) {
      onError(res.error)
      return
    }
    if (res.plan !== plan.value) commit(res.plan)
  }
  const wallIndex = () => wall()?.index ?? -1
  const sizeEdits = (edits) => {
    onStart()
    applyOnce(choosePanelSizeEdits(plan.value, wallIndex(), edits, spec()))
  }

  /** ← → on a focused joint handle moves it one step (Shift: ten). */
  function keyJoint(e, k) {
    const dir = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    if (!dir || !wall()) return
    e.preventDefault()
    const je = jointEdits(wall(), k, dir * step.value * (e.shiftKey ? 10 : 1), step.value)
    if (je.ok) sizeEdits(je.edits)
    else onError(je.error)
  }
  /** ↑ ↓ on a focused rail handle. */
  function keyRail(e, k, name) {
    const dir = { ArrowUp: 1, ArrowDown: -1 }[e.key]
    if (!dir) return
    e.preventDefault()
    if (!wall()) return
    const ks = railTargets(k, name)
    const edits = railEdits(wall(), ks, k, name, railValue(k, name), dir * step.value * (e.shiftKey ? 10 : 1), step.value, spec())
    if (!edits) return
    onStart()
    applyOnce(choosePanelSizeEdits(plan.value, wallIndex(), edits, spec()))
  }
  /** Double-click: unlock the two panels, or put the rail(s) back to the supplier height. */
  const resetJoint = (k) => wall() && sizeEdits(jointUnlockEdits(wall(), k))
  function resetRail(k, name) {
    onStart()
    applyOnce(choosePanelSizes(plan.value, wallIndex(), railTargets(k, name), { [RAIL_FIELD[name]]: null }, spec()))
  }

  /** " · in line with P1, P3": the panels (not dragged along) whose rail this one now lines up with. */
  function inLine(w, d) {
    const ns = railInLine(w, d.k, d.name).filter((n) => !d.ks.includes(n - 1))
    return ns.length ? ` · in line with ${ns.map((n) => `P${n}`).join(', ')}` : ''
  }
  /** Size read-out of the drag in progress (from the live layout). */
  const readout = computed(() => {
    const d = drag.value
    const w = wall()
    if (!d || !w || !w.panels[d.k]) return null
    const text = d.error
      ? 'Limit reached'
      : d.kind === 'joint'
        ? `${exact(w.panels[d.k].width)} | ${exact(w.panels[d.k + 1]?.width ?? 0)}`
        : `${RAIL_LABEL[d.name]} ${exact(railValue(d.k, d.name) ?? 0)}${inLine(w, d)}`
    return { id: d.id, kind: d.kind, k: d.k, name: d.name, text, error: !!d.error }
  })

  const jointTitle = (k) => `Drag to resize panels ${k + 1} and ${k + 2} (their widths lock) · double-click to unlock · arrow keys nudge`
  const railTitle = (k, name) => {
    const n = railTargets(k, name).length
    return `Drag to move the ${RAIL_LABEL[name].toLowerCase()}${n > 1 ? ` on ${n} selected panels` : ''} · snaps in line with the other panels (hold Alt to place it freely) · double-click to reset to standard · arrow keys nudge`
  }

  return { drag, dragging, readout, beginJoint, beginRail, keyJoint, keyRail, resetJoint, resetRail, railTargets, railValue, jointTitle, railTitle }
}
