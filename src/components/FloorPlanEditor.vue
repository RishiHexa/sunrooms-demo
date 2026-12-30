<script setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useFloorPlan } from '../floorplan/useFloorPlan.js'
import { useWallEditor } from '../floorplan/useWallEditor.js'
import {
  bounds,
  canChamferCorner,
  chamferCorner,
  interiorAngle,
  moveVertex,
  moveWall,
  outwardNormal,
  snap,
  snapCornerAngles,
  snapWallOffset,
  splitWall,
  toggleLock,
  wallEndpoints,
  wallLength,
} from '../floorplan/geometry.js'
import { editValue, formatAngle, formatInches, formatMm, parseLength, toFractionParts } from '../floorplan/units.js'
import DimensionEditor from './DimensionEditor.vue'
import LockToggle from './LockToggle.vue'
import CanvasToolbar from './CanvasToolbar.vue'
import { useCanvasUi } from '../useCanvasUi.js'
import { useViewPrefs } from '../useViewPrefs.js'
import { useSunroom } from '../sunroom/useSunroom.js'
import { wallLabel, wallNumbers } from '../sunroom/wallNumbers.js'

const { plan, unit, commit, preview, commitFrom, undo, redo } = useFloorPlan()
const { showDimensions } = useViewPrefs()
const { layout } = useSunroom()
// "Wall 2 (Front)": same numbering as the build summary (display only; see wallNumbers.js)
const wallNames = computed(() => {
  const nums = wallNumbers(layout.value.walls)
  return new Map(layout.value.walls.map((w) => [w.index, wallLabel(nums.get(w.index), w.name)]))
})

// ---------------------------------------------------------------------------
// View transform (screen px = inches * scale + offset). Visual only.
// ---------------------------------------------------------------------------
const root = ref(null)
const size = reactive({ w: 0, h: 0 })
const view = reactive({ scale: 4, tx: 0, ty: 0 })
const MIN_SCALE = 0.3
const MAX_SCALE = 40
const FIT_MARGIN_PX = 150
const FIT_FRACTION = 0.6
const BAR_SPACE_PX = 92 // height the canvas shell's bottom bar covers (canvas/CanvasBar.vue)

const DIM_OFFSET_PX = 65 // distance of dimension line from the wall
const TOGGLE_GAP_PX = 34 // gap between a dimension label and its lock button
const ARC_RADIUS_PX = 30

const toScreen = (p) => ({ x: p.x * view.scale + view.tx, y: p.y * view.scale + view.ty })
const toWorld = (sx, sy) => ({ x: (sx - view.tx) / view.scale, y: (sy - view.ty) / view.scale })

/** Fit the plan in the view; `animated` glides there (Fit button) instead of jumping. View only. */
function fitToView(animated = false) {
  if (!size.w || !size.h) return
  stopAnim()
  const b = bounds(plan.value)
  const bw = Math.max(b.maxX - b.minX, 1)
  const bh = Math.max(b.maxY - b.minY, 1)
  // Leave room for dimension lines / locks, and keep the shape at most ~60% of the view.
  const availW = Math.max(Math.min(size.w - FIT_MARGIN_PX * 2, size.w * FIT_FRACTION), 50)
  const h = size.h - (canvasUi.value ? BAR_SPACE_PX : 0) // the part above the canvas shell's bar
  const availH = Math.max(Math.min(h - FIT_MARGIN_PX * 2, h * FIT_FRACTION), 50)
  const scale = Math.min(Math.max(Math.min(availW / bw, availH / bh), MIN_SCALE), MAX_SCALE)
  const to = { scale, tx: size.w / 2 - ((b.minX + b.maxX) / 2) * scale, ty: h / 2 - ((b.minY + b.maxY) / 2) * scale }
  if (animated && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    fitAnim = { from: { scale: view.scale, tx: view.tx, ty: view.ty }, to, start: 0 }
    kickAnim()
    return
  }
  Object.assign(view, to)
}

/** The room was resized (not dragged) past the edges of the view: fit it again. */
let shape = ''
const shapeOf = () => JSON.stringify(bounds(plan.value))
function keepInView(animated) {
  if (pointer || !size.w || !size.h || shape === shapeOf()) return
  shape = shapeOf()
  const b = bounds(plan.value)
  const s = view.scale
  const over = b.minX * s + view.tx < 0 || b.minY * s + view.ty < 0 || b.maxX * s + view.tx > size.w || b.maxY * s + view.ty > size.h - BAR_SPACE_PX
  if (over) fitToView(animated)
}
watch(plan, () => canvasUi.value && keepInView(true), { flush: 'post' })

let resizeObserver
let fitted = false
let lastRect = null // the canvas position in the window, to keep the plan still when the canvas edge moves
onMounted(() => {
  resizeObserver = new ResizeObserver(([entry]) => {
    size.w = entry.contentRect.width
    size.h = entry.contentRect.height
    // dragging the sidebar edge moves the canvas's left edge: shift the view by the same amount so
    // the plan stays where it is on screen instead of sliding with the edge (view only)
    const r = root.value.getBoundingClientRect()
    if (lastRect && fitted && r.width && r.height) {
      view.tx -= r.left - lastRect.left
      view.ty -= r.top - lastRect.top
    }
    if (r.width && r.height) lastRect = { left: r.left, top: r.top }
    if (!fitted && size.w && size.h) {
      fitted = true
      shape = shapeOf()
      fitToView()
    } else if (canvasUi.value) keepInView(false) // resized in another view
  })
  resizeObserver.observe(root.value)
  window.addEventListener('keydown', onKeyDown)
})
onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  window.removeEventListener('keydown', onKeyDown)
  stopAnim()
  endPointer()
})

// ---------------------------------------------------------------------------
// Derived drawing data
// ---------------------------------------------------------------------------
const screenVertices = computed(() => plan.value.vertices.map(toScreen))

const polygonPoints = computed(() => screenVertices.value.map((p) => `${p.x},${p.y}`).join(' '))

function fractionLabel(inches) {
  const { negative, whole, num, den } = toFractionParts(inches)
  return { negative, whole, num, den }
}

/** Resize cursor for a wall that moves along direction d (screen axes = plan axes). */
function moveCursor(d) {
  const deg = ((Math.atan2(d.y, d.x) * 180) / Math.PI + 180) % 180
  return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][Math.round(deg / 45) % 4]
}

const walls = computed(() => {
  const p = plan.value
  return p.walls.map((wall, i) => {
    const [wa, wb] = wallEndpoints(p, i)
    const a = toScreen(wa)
    const b = toScreen(wb)
    const n = outwardNormal(p, i)
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const off = (pt, d) => ({ x: pt.x + n.x * d, y: pt.y + n.y * d })
    const lengthIn = wallLength(p, i)
    // Push the lock button clear of the label: project the label's half-size onto the normal.
    const labelText = unit.value === 'mm' ? formatMm(lengthIn) : formatInches(lengthIn)
    const labelHalfW = labelText.length * 5.6 + 10
    const toggleOffset = DIM_OFFSET_PX + Math.abs(n.x) * labelHalfW + Math.abs(n.y) * 14 + TOGGLE_GAP_PX
    // Wall name inside the room, written ALONG its wall (rotated, kept readable: never upside
    // down), so the names of two facing walls cannot run into each other in a narrow room (client
    // review: "WALL 1 (LEFT)" and "WALL 3 (RIGHT)" overlapped). Offset clear of the wall and of the
    // wall's "+" button. 13px uppercase: ~9px per character.
    const name = wall.house ? 'House' : wallNames.value.get(i) ?? ''
    const nameW = name.length * 9.2
    let nameAngle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI
    if (nameAngle > 90) nameAngle -= 180
    else if (nameAngle <= -90) nameAngle += 180
    const nameOffset = 34
    return {
      index: i,
      wall,
      a,
      b,
      mid,
      screenLength: Math.hypot(b.x - a.x, b.y - a.y),
      lengthIn,
      dimA: off(a, DIM_OFFSET_PX),
      dimB: off(b, DIM_OFFSET_PX),
      extA: [off(a, 6), off(a, DIM_OFFSET_PX + 8)],
      extB: [off(b, 6), off(b, DIM_OFFSET_PX + 8)],
      label: off(mid, DIM_OFFSET_PX),
      toggles: off(mid, toggleOffset),
      cursor: moveCursor(n),
      fraction: fractionLabel(lengthIn),
      mm: formatMm(lengthIn),
      name,
      nameAt: off(mid, -nameOffset),
      nameAngle,
      // only when the wall is long enough to hold the name along it (clear of the corner arcs)
      nameFits: Math.hypot(b.x - a.x, b.y - a.y) > nameW + 2 * ARC_RADIUS_PX + 16,
    }
  })
})

const houseWalls = computed(() => walls.value.filter((w) => w.wall.house))

const angles = computed(() => {
  const p = plan.value
  const sv = screenVertices.value
  const n = sv.length
  return sv.map((cur, i) => {
    const prev = sv[(i - 1 + n) % n]
    const next = sv[(i + 1) % n]
    const deg = interiorAngle(p, i)
    const tPrev = Math.atan2(prev.y - cur.y, prev.x - cur.x)
    const tNext = Math.atan2(next.y - cur.y, next.x - cur.x)
    const rad = (deg * Math.PI) / 180
    // Pick the sweep direction that walks from "next" to "prev" through the interior.
    const norm = (a) => Math.atan2(Math.sin(a), Math.cos(a))
    const positive = Math.abs(norm(tNext + rad - tPrev)) < 1e-6
    const dirSign = positive ? 1 : -1
    const R = ARC_RADIUS_PX
    const start = { x: cur.x + Math.cos(tNext) * R, y: cur.y + Math.sin(tNext) * R }
    const end = { x: cur.x + Math.cos(tPrev) * R, y: cur.y + Math.sin(tPrev) * R }
    const largeArc = deg > 180 ? 1 : 0
    const sweep = positive ? 1 : 0
    const bis = tNext + (dirSign * rad) / 2
    const labelR = R + 4
    return {
      index: i,
      path: `M ${start.x} ${start.y} A ${R} ${R} 0 ${largeArc} ${sweep} ${end.x} ${end.y}`,
      label: { x: cur.x + Math.cos(bis) * labelR, y: cur.y + Math.sin(bis) * labelR },
      text: formatAngle(deg),
    }
  })
})

// "45° corner" buttons: one outside each square corner between two sunroom walls, on the
// outward bisector, clear of the angle label.
const CHAMFER_BTN_PX = 50
const chamferButtons = computed(() => {
  const p = plan.value
  const sv = screenVertices.value
  const n = sv.length
  const out = []
  for (let i = 0; i < n; i++) {
    if (!canChamferCorner(p, i)) continue
    const cur = sv[i]
    const u = (q) => {
      const l = Math.hypot(q.x - cur.x, q.y - cur.y) || 1
      return { x: (q.x - cur.x) / l, y: (q.y - cur.y) / l }
    }
    const a = u(sv[(i - 1 + n) % n])
    const b = u(sv[(i + 1) % n])
    const bl = Math.hypot(a.x + b.x, a.y + b.y) || 1
    out.push({ index: i, at: { x: cur.x - ((a.x + b.x) / bl) * CHAMFER_BTN_PX, y: cur.y - ((a.y + b.y) / bl) * CHAMFER_BTN_PX } })
  }
  return out
})

// Background grid (visual only), step chosen so cells stay readable.
const grid = computed(() => {
  const steps = [3, 6, 12, 24, 48, 120, 240, 480]
  const stepIn = steps.find((s) => s * view.scale >= 22) ?? steps[steps.length - 1]
  const px = stepIn * view.scale
  return { px, ox: ((view.tx % px) + px) % px, oy: ((view.ty % px) + px) % px }
})

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------
const message = ref('')
let messageTimer
function flash(text) {
  message.value = text
  clearTimeout(messageTimer)
  messageTimer = setTimeout(() => (message.value = ''), 2800)
}

function apply(result) {
  if (result.ok) {
    commit(result.plan)
    return true
  }
  flash(result.error)
  return false
}

// ---------------------------------------------------------------------------
// Pointer interaction: corner drag, wall drag, background pan
// ---------------------------------------------------------------------------
const DRAG_START_PX = 3 // a press that moves less is a click: it must not nudge or round a size
let pointer = null // { kind: 'vertex'|'wall'|'pan'|'pinch', ... }

function localPoint(e) {
  const r = root.value.getBoundingClientRect()
  return { x: e.clientX - r.left, y: e.clientY - r.top }
}

function onVertexDown(i, e) {
  if (e.button !== 0) return
  e.preventDefault()
  e.stopPropagation()
  closeEditor()
  closeChamfer()
  stopAnim()
  const start = localPoint(e)
  const v = plan.value.vertices[i]
  const sv = toScreen(v)
  pointer = {
    kind: 'vertex',
    index: i,
    before: JSON.parse(JSON.stringify(plan.value)),
    start,
    grab: { x: start.x - sv.x, y: start.y - sv.y },
    lastError: null,
  }
  beginPointer()
}

function onWallDown(i, e) {
  if (e.button !== 0 || pointer) return
  e.preventDefault()
  e.stopPropagation()
  closeEditor()
  closeChamfer()
  stopAnim()
  const start = localPoint(e)
  pointer = {
    kind: 'wall',
    index: i,
    before: JSON.parse(JSON.stringify(plan.value)),
    start,
    from: toWorld(start.x, start.y),
    normal: outwardNormal(plan.value, i),
    lastError: null,
  }
  beginPointer()
}

// Touch pointers currently down on the background (view only: pan / pinch-zoom).
const touches = new Map()

function startPinch() {
  const [a, b] = [...touches.values()]
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  pointer = {
    kind: 'pinch',
    dist: Math.max(Math.hypot(a.x - b.x, a.y - b.y), 1),
    world: toWorld(mid.x, mid.y), // world point kept under the fingers' midpoint
    scale: view.scale,
  }
}

function onBackgroundDown(e) {
  if (e.button !== 0 && e.button !== 1) return
  if (pointer?.kind === 'vertex' || pointer?.kind === 'wall') return // finish the drag first
  closeEditor()
  closeChamfer()
  const start = localPoint(e)
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, start)
    if (touches.size === 2) {
      startPinch()
      return // listeners already attached by the first finger
    }
    if (touches.size > 2) return
  }
  stopAnim()
  pointer = { kind: 'pan', start, tx: view.tx, ty: view.ty }
  beginPointer()
}

function beginPointer() {
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerUp)
}

function endPointer() {
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('pointercancel', onPointerUp)
  pointer = null
  touches.clear()
}

function onPointerMove(e) {
  if (!pointer) return
  const p = localPoint(e)
  if (touches.has(e.pointerId)) touches.set(e.pointerId, p)
  if (pointer.kind === 'pinch') {
    if (touches.size < 2) return
    const [a, b] = [...touches.values()]
    const dist = Math.max(Math.hypot(a.x - b.x, a.y - b.y), 1)
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    view.scale = Math.min(Math.max((pointer.scale * dist) / pointer.dist, MIN_SCALE), MAX_SCALE)
    view.tx = mid.x - pointer.world.x * view.scale
    view.ty = mid.y - pointer.world.y * view.scale
    return
  }
  if (pointer.kind === 'pan') {
    if (touches.size && !touches.has(e.pointerId)) return
    pointer.moved ||= Math.hypot(p.x - pointer.start.x, p.y - pointer.start.y) >= DRAG_START_PX
    view.tx = pointer.tx + (p.x - pointer.start.x)
    view.ty = pointer.ty + (p.y - pointer.start.y)
    const t = performance.now()
    if (pointer.last && t > pointer.last.t) {
      const dtp = (t - pointer.last.t) / 1000
      // smoothed drag velocity, px / s
      pointer.vx = 0.6 * ((p.x - pointer.last.x) / dtp) + 0.4 * (pointer.vx ?? 0)
      pointer.vy = 0.6 * ((p.y - pointer.last.y) / dtp) + 0.4 * (pointer.vy ?? 0)
    }
    pointer.last = { x: p.x, y: p.y, t }
    return
  }
  if (!pointer.dragging && Math.hypot(p.x - pointer.start.x, p.y - pointer.start.y) < DRAG_START_PX) return
  pointer.dragging = true
  // Always solve from the plan as it was at drag start: deterministic, no drift.
  if (pointer.kind === 'wall') {
    const q = toWorld(p.x, p.y)
    let offset = (q.x - pointer.from.x) * pointer.normal.x + (q.y - pointer.from.y) * pointer.normal.y
    offset = e.altKey ? snap(offset) : snapWallOffset(pointer.before, pointer.index, offset)
    showDrag(moveWall(pointer.before, pointer.index, offset))
    return
  }
  const w = toWorld(p.x - pointer.grab.x, p.y - pointer.grab.y)
  let target = { x: snap(w.x), y: snap(w.y) }
  // Corners near 90°, 45° / 135° or 180° snap onto them exactly (hold Alt to drag freely).
  if (!e.altKey) target = snapCornerAngles(pointer.before, pointer.index, target)
  showDrag(moveVertex(pointer.before, pointer.index, target))
}

/** Show a drag step; a refused one leaves the last good shape, and its reason is shown on release. */
function showDrag(res) {
  if (res.ok) {
    preview(res.plan)
    pointer.lastError = null
  } else {
    pointer.lastError = res.error
  }
}

function onPointerUp(e) {
  if (touches.has(e.pointerId)) {
    touches.delete(e.pointerId)
    if (touches.size === 1 && pointer?.kind === 'pinch') {
      // one finger lifted: keep panning with the remaining finger, no jump
      const [rest] = touches.values()
      pointer = { kind: 'pan', start: rest, tx: view.tx, ty: view.ty, moved: true }
      return
    }
    if (touches.size > 0) return
  }
  if (pointer?.kind === 'vertex' || pointer?.kind === 'wall') {
    commitFrom(pointer.before)
    if (pointer.lastError) flash(pointer.lastError)
  }
  // canvas shell: a click selects a wall; a click on empty background clears the selection
  if (canvasUi.value && e.type === 'pointerup') {
    if (pointer?.kind === 'wall' && !pointer.dragging) selectWall(pointer.index)
    else if (pointer?.kind === 'pan' && !pointer.moved) shared?.close()
  }
  // glide after a quick mouse / pen pan (not touch, not after pausing before release)
  const flick = pointer?.kind === 'pan' && e.pointerType !== 'touch' && pointer.last && performance.now() - pointer.last.t < 60
  const gv = flick ? { vx: pointer.vx ?? 0, vy: pointer.vy ?? 0 } : null
  endPointer()
  if (gv && Math.hypot(gv.vx, gv.vy) > 150) {
    glide.vx = Math.max(-3000, Math.min(3000, gv.vx))
    glide.vy = Math.max(-3000, Math.min(3000, gv.vy))
    kickAnim()
  }
}

// Smooth zoom: a wheel notch moves a target scale; the view eases towards it each frame, keeping the
// world point under the cursor fixed. Pan: a mouse / pen drag glides on release. Visual only (view.*).
const zoomAnim = { target: 0, p: { x: 0, y: 0 }, world: { x: 0, y: 0 } }
const glide = { vx: 0, vy: 0 }
let animFrame = 0
let animLast = 0
// Fit glide: { from, to, start } (view transforms); eased over FIT_MS. View only.
let fitAnim = null
const FIT_MS = 450
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2)

function stopAnim() {
  cancelAnimationFrame(animFrame)
  animFrame = 0
  zoomAnim.target = 0
  glide.vx = glide.vy = 0
  fitAnim = null
}

function animate(now) {
  const dt = Math.min((now - (animLast || now)) / 1000, 0.05)
  animLast = now
  let busy = false
  if (fitAnim) {
    if (!fitAnim.start) fitAnim.start = now
    const k = Math.min(1, (now - fitAnim.start) / FIT_MS)
    const e = easeInOut(k)
    // scale eases in log space, so zooming in and out feel the same speed
    const s = Math.exp(Math.log(fitAnim.from.scale) + (Math.log(fitAnim.to.scale) - Math.log(fitAnim.from.scale)) * e)
    // keep the eased screen centre of the plan on a straight line while the scale changes
    const cx0 = (size.w / 2 - fitAnim.from.tx) / fitAnim.from.scale
    const cy0 = (size.h / 2 - fitAnim.from.ty) / fitAnim.from.scale
    const cx1 = (size.w / 2 - fitAnim.to.tx) / fitAnim.to.scale
    const cy1 = (size.h / 2 - fitAnim.to.ty) / fitAnim.to.scale
    const cx = cx0 + (cx1 - cx0) * e
    const cy = cy0 + (cy1 - cy0) * e
    view.scale = s
    view.tx = size.w / 2 - cx * s
    view.ty = size.h / 2 - cy * s
    if (k >= 1) {
      Object.assign(view, fitAnim.to)
      fitAnim = null
    } else busy = true
  }
  if (zoomAnim.target) {
    const k = 1 - Math.exp(-dt * 16)
    const next = view.scale + (zoomAnim.target - view.scale) * k
    const done = Math.abs(zoomAnim.target - view.scale) / zoomAnim.target < 0.002
    view.scale = done ? zoomAnim.target : next
    view.tx = zoomAnim.p.x - zoomAnim.world.x * view.scale
    view.ty = zoomAnim.p.y - zoomAnim.world.y * view.scale
    if (done) zoomAnim.target = 0
    else busy = true
  }
  if (glide.vx || glide.vy) {
    view.tx += glide.vx * dt
    view.ty += glide.vy * dt
    const decay = Math.exp(-dt * 6)
    glide.vx *= decay
    glide.vy *= decay
    if (Math.hypot(glide.vx, glide.vy) < 8) glide.vx = glide.vy = 0
    else busy = true
  }
  if (busy) animFrame = requestAnimationFrame(animate)
  else {
    animFrame = 0
    animLast = 0
  }
}

function kickAnim() {
  if (!animFrame) {
    animLast = 0
    animFrame = requestAnimationFrame(animate)
  }
}

function onWheel(e) {
  e.preventDefault()
  glide.vx = glide.vy = 0
  fitAnim = null // the wheel takes over from a Fit glide
  const p = localPoint(e)
  // normalise line / page wheels to pixels; clamp so one fast flick cannot jump the whole range
  const unitPx = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1
  const dy = Math.max(-240, Math.min(240, e.deltaY * unitPx))
  const from = zoomAnim.target || view.scale
  zoomAnim.target = Math.min(Math.max(from * Math.exp(-dy * 0.001), MIN_SCALE), MAX_SCALE)
  zoomAnim.p = p
  zoomAnim.world = toWorld(p.x, p.y)
  kickAnim()
}

// ---------------------------------------------------------------------------
// Wall actions
// ---------------------------------------------------------------------------
function onSplit(i) {
  closeEditor()
  closeChamfer()
  apply(splitWall(plan.value, i))
}

// ---------------------------------------------------------------------------
// 45° corner: replace a square corner by a corner wall (geometry.js chamferCorner)
// ---------------------------------------------------------------------------
// Pre-filled set-back: 18", the set-back on the supplier's studio floor drawing (M40467). A
// drawing aid only; the user types the value they want.
const CHAMFER_PREFILL_IN = 18
const chamfer = reactive({ vertex: null, at: null, text: '', error: '' })
const chamferInput = ref(null)

function openChamfer(btn) {
  closeEditor()
  chamfer.vertex = btn.index
  chamfer.at = btn.at
  chamfer.text = editValue(CHAMFER_PREFILL_IN, unit.value)
  chamfer.error = ''
  nextTick(() => {
    chamferInput.value?.focus()
    chamferInput.value?.select()
  })
}
function closeChamfer() {
  chamfer.vertex = null
  chamfer.error = ''
}
function submitChamfer() {
  const setback = parseLength(chamfer.text, unit.value)
  if (!Number.isFinite(setback)) {
    chamfer.error = unit.value === 'mm' ? 'Enter a number in mm.' : 'Enter inches, e.g. 18 or 18 1/2.'
    return
  }
  const res = chamferCorner(plan.value, chamfer.vertex, setback)
  if (!res.ok) {
    chamfer.error = res.error
    return
  }
  commit(res.plan)
  closeChamfer()
}
const chamferStyle = computed(() => {
  const W = 190
  const H = 120
  const x = chamfer.at?.x ?? 0
  const y = chamfer.at?.y ?? 0
  const left = Math.min(Math.max(x - W / 2, 8), Math.max(size.w - W - 8, 8))
  const top = Math.min(Math.max(y + 16, 8), Math.max(size.h - H - 8, 8))
  return { left: left + 'px', top: top + 'px', width: W + 'px' }
})

function onToggleLock(i) {
  apply(toggleLock(plan.value, i))
}

// ---------------------------------------------------------------------------
// Canvas shell selection: the wall editor shared with the 3D view (App.vue), not the popup below
// ---------------------------------------------------------------------------
const shared = inject('wall3d', null)
const shell = inject('canvasShell', null)
const selected = computed(() => (canvasUi.value && shared?.editor.open ? (walls.value[shared.editor.wall] ?? null) : null))
function selectWall(i) {
  shared?.open(i)
  // the wall's bar lives in the Walls topic (Doors & windows keeps its own)
  if (shell && shell.topic.value !== 'openings') shell.topic.value = 'walls'
}
function onDimClick(i) {
  openEditor(i)
  if (canvasUi.value) selectWall(i)
}

// ---------------------------------------------------------------------------
// Dimension editor
// ---------------------------------------------------------------------------
const {
  editor,
  open: openEditor,
  close: closeEditor,
  submit: submitEditor,
  lock: editorLock,
  house: editorHouse,
} = useWallEditor()

const editorWall = computed(() => (editor.open ? walls.value[editor.wall] : null))
// hiding the dimensions also closes a length editor that was open on one of them
watch(showDimensions, (on) => {
  if (!on) closeEditor()
})

// ---------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------
function onKeyDown(e) {
  const tag = (e.target?.tagName || '').toLowerCase()
  if (tag === 'input' || tag === 'textarea') return
  const ctrl = e.ctrlKey || e.metaKey
  if (ctrl && e.key.toLowerCase() === 'z' && !e.shiftKey) {
    e.preventDefault()
    undo()
  } else if (ctrl && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
    e.preventDefault()
    redo()
  } else if (e.key === 'Escape') {
    closeEditor()
    closeChamfer()
  }
}

function onUndo() {
  closeEditor()
  undo()
}
function onRedo() {
  closeEditor()
  redo()
}
function onFit() {
  nextTick(() => fitToView(true))
}

const { canvasUi } = useCanvasUi() // the canvas shell has these buttons in its own bars
/** Overlay for the canvas shell's bars (contract: components/canvas/overlay.js). */
const frameListeners = new Set()
const overlay = {
  is3d: false,
  project: (p) => ({ ...toScreen({ x: p.x, y: p.z }), front: true }),
  onFrame(fn) {
    frameListeners.add(fn)
    return () => frameListeners.delete(fn)
  },
}
watch([() => view.scale, () => view.tx, () => view.ty, () => size.w, () => size.h, plan], () => frameListeners.forEach((fn) => fn()), { flush: 'post' })
defineExpose({ undo: onUndo, redo: onRedo, fit: onFit, overlay })
</script>

<template>
  <div ref="root" class="plan" @wheel="onWheel">
    <svg class="plan-svg" :width="size.w" :height="size.h" @pointerdown="onBackgroundDown">
      <defs>
        <pattern
          id="plan-grid"
          patternUnits="userSpaceOnUse"
          :width="grid.px"
          :height="grid.px"
          :x="grid.ox"
          :y="grid.oy"
        >
          <path :d="`M ${grid.px} 0 L 0 0 0 ${grid.px}`" fill="none" class="grid-line" />
        </pattern>
      </defs>
      <rect x="0" y="0" :width="size.w" :height="size.h" fill="url(#plan-grid)" />

      <!-- dimension lines -->
      <g v-if="showDimensions" class="dims">
        <g v-for="w in walls" :key="'d' + w.index">
          <line :x1="w.extA[0].x" :y1="w.extA[0].y" :x2="w.extA[1].x" :y2="w.extA[1].y" />
          <line :x1="w.extB[0].x" :y1="w.extB[0].y" :x2="w.extB[1].x" :y2="w.extB[1].y" />
          <line :x1="w.dimA.x" :y1="w.dimA.y" :x2="w.dimB.x" :y2="w.dimB.y" />
        </g>
      </g>

      <!-- angle arcs -->
      <g class="arcs">
        <path v-for="a in angles" :key="'a' + a.index" :d="a.path" />
      </g>

      <!-- walls -->
      <polygon class="walls" :points="polygonPoints" />
      <line
        v-for="w in houseWalls"
        :key="'h' + w.index"
        class="house-line"
        :x1="w.a.x"
        :y1="w.a.y"
        :x2="w.b.x"
        :y2="w.b.y"
      />

      <line
        v-if="selected"
        class="selected-line"
        :class="{ house: selected.wall.house }"
        :x1="selected.a.x"
        :y1="selected.a.y"
        :x2="selected.b.x"
        :y2="selected.b.y"
      />

      <!-- wall handles: a wide invisible strip along each wall, dragged to move the wall in or out -->
      <line
        v-for="w in walls"
        :key="'m' + w.index"
        class="wall-hit"
        :x1="w.a.x"
        :y1="w.a.y"
        :x2="w.b.x"
        :y2="w.b.y"
        :style="{ cursor: w.cursor }"
        @pointerdown="onWallDown(w.index, $event)"
      />

      <!-- vertex handles -->
      <g class="handles">
        <!-- each corner: a big invisible grab area (26 px radius) around a 16 px square -->
        <g v-for="(v, i) in screenVertices" :key="'v' + i" class="handle" @pointerdown="onVertexDown(i, $event)">
          <circle class="touch-hit" :cx="v.x" :cy="v.y" r="32" />
          <rect :x="v.x - 11" :y="v.y - 11" width="22" height="22" rx="4" />
        </g>
      </g>
    </svg>

    <!-- HTML overlay: labels and buttons -->
    <div class="overlay">
      <div
        v-for="a in angles"
        :key="'al' + a.index"
        class="angle-label"
        :style="{ left: a.label.x + 'px', top: a.label.y + 'px' }"
      >
        {{ a.text }}
      </div>

      <template v-for="w in walls" :key="'w' + w.index">
        <div
          v-if="w.name && w.nameFits"
          class="wall-name"
          :class="{ house: w.wall.house }"
          :style="{ left: w.nameAt.x + 'px', top: w.nameAt.y + 'px', transform: `translate(-50%, -50%) rotate(${w.nameAngle}deg)` }"
        >
          {{ w.name }}
        </div>
        <button
          v-if="w.screenLength > 36 && !w.wall.house"
          class="split-btn"
          title="Add corner"
          :style="{ left: w.mid.x + 'px', top: w.mid.y + 'px' }"
          @pointerdown.stop
          @click="onSplit(w.index)"
        >
          <span class="material-icons" aria-hidden="true">add</span>
        </button>

        <button
          v-if="showDimensions"
          class="dim-label"
          :class="{ active: editor.wall === w.index }"
          title="Edit length"
          :style="{ left: w.label.x + 'px', top: w.label.y + 'px' }"
          @pointerdown.stop
          @click="onDimClick(w.index)"
        >
          <template v-if="unit === 'mm'">{{ w.mm }}</template>
          <template v-else>
            <span v-if="w.fraction.negative">-</span>
            <span v-if="w.fraction.whole || !w.fraction.num">{{ w.fraction.whole }}</span>
            <span v-if="w.fraction.num" class="frac"><sup>{{ w.fraction.num }}</sup>/<sub>{{ w.fraction.den }}</sub></span>"
          </template>
        </button>

        <LockToggle
          v-if="showDimensions && w.wall.locked"
          class="wall-toggles"
          :style="{ left: w.toggles.x + 'px', top: w.toggles.y + 'px' }"
          locked
          @pointerdown.stop
          @lock="onToggleLock(w.index)"
        />
      </template>

      <button
        v-for="c in chamferButtons"
        :key="'c' + c.index"
        class="chamfer-btn"
        :class="{ active: chamfer.vertex === c.index }"
        title="Make a 45° corner"
        aria-label="Make a 45° corner"
        :style="{ left: c.at.x + 'px', top: c.at.y + 'px' }"
        @pointerdown.stop
        @click="openChamfer(c)"
      >
        45°
      </button>

      <div v-if="chamfer.vertex != null" class="chamfer-pop" :style="chamferStyle" @pointerdown.stop>
        <label class="chamfer-label" for="chamfer-setback">Set-back along each wall</label>
        <div class="chamfer-row">
          <input
            id="chamfer-setback"
            ref="chamferInput"
            v-model="chamfer.text"
            class="chamfer-input"
            inputmode="decimal"
            @keydown.enter.prevent="submitChamfer"
            @keydown.esc.prevent="closeChamfer"
          />
          <span class="chamfer-unit">{{ unit === 'mm' ? 'mm' : 'in.' }}</span>
        </div>
        <div v-if="chamfer.error" class="chamfer-error">{{ chamfer.error }}</div>
        <div v-else class="chamfer-hint">Corner wall = set-back × 1.414</div>
        <div class="chamfer-actions">
          <button class="chamfer-act" @click="closeChamfer">Cancel</button>
          <button class="chamfer-act primary" @click="submitChamfer">Apply</button>
        </div>
      </div>

      <DimensionEditor
        v-if="editorWall"
        v-model="editor.text"
        :x="editorWall.label.x"
        :y="editorWall.label.y"
        :bounds-w="size.w"
        :bounds-h="size.h"
        :unit="unit"
        :error="editor.error"
        :locked="editorWall.wall.locked"
        :house="editorWall.wall.house"
        @house="editorHouse"
        @submit="submitEditor"
        @close="closeEditor"
        @lock="editorLock"
      />
    </div>

    <!-- toolbar -->
    <CanvasToolbar v-if="!canvasUi" @undo="onUndo" @redo="onRedo" @fit="onFit" />

    <transition name="fade">
      <div v-if="message" class="message" :class="{ raised: canvasUi }">{{ message }}</div>
    </transition>
  </div>
</template>

<style scoped>
.plan {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--surface);
  user-select: none;
  touch-action: none;
}
.plan-svg {
  position: absolute;
  inset: 0;
  display: block;
  cursor: grab;
}
.plan-svg:active {
  cursor: grabbing;
}
.grid-line {
  stroke: var(--line-grid);
  stroke-width: 1;
}
.dims line {
  stroke: var(--line-6);
  stroke-width: 1;
}
.arcs path {
  fill: none;
  stroke: var(--line-5);
  stroke-width: 1.2;
}
.walls {
  fill: none;
  stroke: var(--line-1);
  stroke-width: 4;
  stroke-linejoin: miter;
}
.house-line {
  stroke: var(--line-3);
  stroke-width: 9;
  stroke-dasharray: 3 3;
}
.selected-line {
  stroke: var(--sel-line);
  stroke-width: 8;
  stroke-linecap: round;
}
.selected-line.house {
  stroke-width: 11;
}
.wall-hit {
  stroke: transparent;
  stroke-width: 26;
  pointer-events: stroke;
}
.wall-hit:hover,
.wall-hit:active {
  stroke: color-mix(in srgb, var(--brand) 18%, transparent);
}
.wall-name {
  position: absolute;
  transform: translate(-50%, -50%); /* + rotate(), inline: the name runs along its wall */
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.4px;
  text-transform: uppercase;
  color: var(--ink-4);
  pointer-events: none !important;
  white-space: nowrap;
}
.wall-name.house {
  color: #6b7280;
}
.handles rect {
  fill: var(--brand);
  stroke: #fff;
  stroke-width: 2;
  cursor: move;
  pointer-events: none; /* the larger circle below takes the pointer */
}
/* big invisible grab area around each corner (all pointers, not only fingers) */
.handles .touch-hit {
  fill: transparent;
  cursor: move;
}
.handles .touch-hit:hover + rect {
  fill: var(--brand-hover);
}
@media (pointer: coarse) {
  .split-btn {
    width: 36px;
    height: 36px;
    font-size: 22px;
  }
  .dim-label {
    padding: 6px 10px;
  }
}

.overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.overlay > * {
  pointer-events: auto;
}
/* the length / 45° popups stay above the canvas shell's controls (CanvasLayers, z 8) */
.overlay > :deep(.editor),
.overlay > .chamfer-pop {
  z-index: 9;
}

.angle-label {
  position: absolute;
  transform: translate(-50%, -50%);
  font-size: 19px;
  font-weight: 500;
  color: var(--ink-1);
  background: var(--veil-85);
  border-radius: 8px;
  padding: 0 3px;
  pointer-events: none !important;
  white-space: nowrap;
}

.split-btn {
  position: absolute;
  transform: translate(-50%, -50%);
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: none;
  background: var(--surface);
  color: var(--brand-ink);
  display: grid;
  place-items: center;
  font-size: 26px;
  padding: 0;
  cursor: pointer;
  box-shadow: 0 0 0 1px var(--border), 0 1px 2px rgba(0, 0, 0, 0.15);
}
.split-btn .material-icons {
  font-size: 26px;
}
.split-btn:hover {
  background: var(--brand);
  color: #fff;
}

.dim-label {
  position: absolute;
  transform: translate(-50%, -50%);
  border: none;
  background: var(--surface);
  padding: 5px 10px;
  font-size: 20px;
  font-weight: 500;
  color: var(--text);
  cursor: pointer;
  white-space: nowrap;
  border-radius: 4px;
}
.dim-label:hover,
.dim-label.active {
  box-shadow: 0 0 0 1px var(--brand-ink);
}
.frac {
  font-size: 14px;
  margin-left: 1px;
}
.frac sup {
  vertical-align: 5px;
  font-size: 14px;
}
.frac sub {
  vertical-align: -1px;
  font-size: 14px;
}

.wall-toggles {
  position: absolute;
  transform: translate(-50%, -50%);
}


.chamfer-btn {
  position: absolute;
  transform: translate(-50%, -50%);
  height: 38px;
  min-width: 56px;
  padding: 0 8px;
  border-radius: 15px;
  border: none;
  background: var(--surface);
  color: var(--brand-ink);
  font-size: 17px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 0 0 1px var(--border), 0 1px 2px rgba(0, 0, 0, 0.15);
}
.chamfer-btn:hover,
.chamfer-btn.active {
  background: var(--brand);
  color: #fff;
}
@media (pointer: coarse) {
  .chamfer-btn {
    height: 36px;
    min-width: 52px;
    font-size: 15px;
  }
}
.chamfer-pop {
  position: absolute;
  background: var(--surface);
  border-radius: 6px;
  padding: 8px 10px;
  box-shadow: 0 0 0 1px var(--border), 0 4px 14px rgba(0, 0, 0, 0.15);
  font-size: 12px;
  z-index: 5;
}
.chamfer-label {
  display: block;
  font-weight: 600;
  margin-bottom: 4px;
}
.chamfer-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.chamfer-input {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  padding: 3px 6px;
  border: 1px solid var(--border);
  border-radius: 4px;
}
.chamfer-hint {
  color: var(--ink-4);
  margin-top: 4px;
}
.chamfer-error {
  color: var(--danger-ink-3);
  margin-top: 4px;
}
.chamfer-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 6px;
}
.chamfer-act {
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  border-radius: 4px;
  padding: 3px 10px;
  font-size: 12px;
  cursor: pointer;
}
.chamfer-act.primary {
  background: var(--brand);
  border-color: var(--brand);
  color: #fff;
}
.chamfer-act.primary:hover {
  background: var(--brand-hover);
}

.message {
  position: absolute;
  left: 50%;
  bottom: 68px; /* above the 2D / 3D toggle */
  transform: translateX(-50%);
  background: var(--canvas-btn);
  color: #fff;
  padding: 8px 12px;
  border-radius: 6px;
  font-size: 13px;
}
.message.raised {
  bottom: 104px; /* above the canvas shell's bar */
}
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
