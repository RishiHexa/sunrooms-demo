/**
 * First-person walk inside the room for the 3D viewer (VISUAL ONLY). Moves the camera and nothing
 * else: no layout, cut list, BOM, pricing or stored value is read from or written by it. Where the
 * visitor may stand comes from the numeric plan outline (tour.js), never from the 3D geometry.
 *
 * Controls: drag to look round (the world follows the pointer, as a street-level photo viewer),
 * W/S or Up/Down to walk, A/D to step sideways, Left/Right or Q/E to turn, (the wheel does nothing: the view angle is fixed),
 * click the floor to walk there. The guided tour plays tour.js stops; any input takes over.
 */
import * as THREE from 'three'
import { TOUR, canStand, headingOf, rightOf, stepWalk, turnBetween } from './tour.js'

const WALK_FOV = 62 // degrees: a little wider than the orbit view, closer to being in the room
const FOV_MIN = 30
const FOV_MAX = 80
const PITCH_MAX = 1.25 // radians up / down
const LOOK_PER_PX = 0.0042 // radians of turn per pixel dragged (scaled by the zoom)
const ENTER_MS = 1100
const EXIT_MS = 800
const GLIDE_SPEED = 70 // inches per second for click-to-walk
const GUIDE_TURN = 0.8 // radians per second while the guided tour turns
const GUIDE_HOLD = 2.8 // seconds at each stop (long enough to read the wall's callout)
const DRAG_SLOP_PX = 5

const ease = (x) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2)
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

const KEY_ACTIONS = {
  KeyW: 'fwd', ArrowUp: 'fwd',
  KeyS: 'back', ArrowDown: 'back',
  KeyA: 'left', KeyD: 'right',
  ArrowLeft: 'turnL', KeyQ: 'turnL',
  ArrowRight: 'turnR', KeyE: 'turnR',
}

/**
 * @param {{ camera: THREE.PerspectiveCamera, dom: HTMLElement, reduceMotion: () => boolean,
 *   onState?: (s: { active: boolean, guided: boolean, moving: boolean }) => void }} opts
 */
export function createWalk({ camera, dom, reduceMotion = () => false, onState = () => {} }) {
  const s = {
    active: false, // walking (also true during the fly-in)
    outline: null,
    pos: { x: 0, y: 0 },
    yaw: 0,
    pitch: -0.04,
    fov: WALK_FOV,
    held: new Set(), // actions held by keys or the on-screen buttons
    drag: null, // { id, x, y, moved }
    glide: null, // { x, y } click-to-walk target
    guide: null, // { stops, i, phase: 'move'|'hold', t, from, T }
    trans: null, // { p0, q0, f0, p1, q1, f1, t, ms, done }
    saved: null, // orbit camera { near, far, fov }
  }
  const raycaster = new THREE.Raycaster()
  const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
  const ndc = new THREE.Vector2()
  const tmp = new THREE.Object3D()

  // stop: the guided-tour stop being held (the viewer labels its wall), else null
  const publish = () =>
    onState({
      active: s.active,
      guided: !!s.guide,
      moving: !!s.trans,
      stop: s.guide?.phase === 'hold' ? s.guide.stops[s.guide.i] : null,
    })

  function eye() {
    return new THREE.Vector3(s.pos.x, TOUR.eyeHeight, s.pos.y)
  }
  /** Camera orientation looking from `p` toward `target`, as a quaternion. */
  function quatLooking(p, target) {
    tmp.position.copy(p)
    tmp.up.set(0, 1, 0)
    tmp.lookAt(target)
    return tmp.quaternion.clone()
  }
  function lookTarget(p = eye()) {
    const c = Math.cos(s.pitch)
    return p.clone().add(new THREE.Vector3(Math.sin(s.yaw) * c, Math.sin(s.pitch), Math.cos(s.yaw) * c))
  }
  function applyPose() {
    const p = eye()
    camera.position.copy(p)
    camera.up.set(0, 1, 0)
    camera.lookAt(lookTarget(p))
    if (camera.fov !== s.fov) {
      camera.fov = s.fov
      camera.updateProjectionMatrix()
    }
  }
  function startTransition(p1, q1, f1, ms, done) {
    if (reduceMotion()) {
      camera.position.copy(p1)
      camera.quaternion.copy(q1)
      camera.fov = f1
      camera.updateProjectionMatrix()
      s.trans = null
      done?.()
      return
    }
    s.trans = { p0: camera.position.clone(), q0: camera.quaternion.clone(), f0: camera.fov, p1, q1, f1, t: 0, ms, done }
  }
  function stepTransition(dt) {
    const tr = s.trans
    tr.t += dt * 1000
    const k = Math.min(1, tr.t / tr.ms)
    const e = ease(k)
    camera.position.lerpVectors(tr.p0, tr.p1, e)
    camera.quaternion.slerpQuaternions(tr.q0, tr.q1, e)
    camera.fov = tr.f0 + (tr.f1 - tr.f0) * e
    camera.updateProjectionMatrix()
    if (k >= 1) {
      s.trans = null
      tr.done?.()
      publish()
    }
  }

  /** Stop the guided tour / glide: the visitor takes over. */
  function takeOver() {
    const had = !!s.guide
    s.guide = null
    s.glide = null
    if (had) publish()
  }

  // ---- public ------------------------------------------------------------------------------------

  /** Start walking at `pose` ({ x, y, yaw }) inside `outline`, flying in from the orbit camera. */
  function enter(outline, pose) {
    if (!outline || !pose) return false
    s.outline = outline
    s.pos = { x: pose.x, y: pose.y }
    s.yaw = pose.yaw
    s.pitch = -0.04
    s.fov = WALK_FOV
    s.held.clear()
    s.glide = null
    s.guide = null
    s.saved = { near: camera.near, far: camera.far, fov: camera.fov }
    camera.near = 1
    camera.far = Math.max(camera.far, 12000)
    camera.updateProjectionMatrix()
    s.active = true
    const p = eye()
    startTransition(p, quatLooking(p, lookTarget(p)), s.fov, ENTER_MS, null)
    publish()
    return true
  }

  /** Leave: fly back to the orbit view `{ position, target }`, then `done()` (re-enable the orbit). */
  function exit(view, done) {
    if (!s.active) return done?.()
    s.held.clear()
    s.guide = null
    s.glide = null
    s.drag = null
    const saved = s.saved
    const finish = () => {
      s.active = false
      if (saved) {
        camera.near = saved.near
        camera.far = saved.far
        camera.fov = saved.fov
        camera.updateProjectionMatrix()
      }
      publish()
      done?.()
    }
    startTransition(view.position.clone(), quatLooking(view.position, view.target), saved?.fov ?? camera.fov, EXIT_MS, finish)
    publish()
  }

  /** The layout changed while walking: keep the spot when it is still clear, else go to `fallback`. */
  function setOutline(outline, fallback) {
    s.outline = outline
    if (!s.active) return
    s.guide = null
    if (!canStand(s.pos, outline) && fallback) {
      s.pos = { x: fallback.x, y: fallback.y }
      s.yaw = fallback.yaw
    }
    publish()
  }

  /** Play the guided tour through `stops` ([{ x, y, yaw }]); a second call stops it. */
  function toggleGuide(stops) {
    if (s.guide) return takeOver()
    if (!s.active || !stops?.length) return
    s.glide = null
    s.guide = { stops, i: 0, phase: 'move', t: 0, from: null, T: 0 }
    publish()
  }

  function beginGuideSegment() {
    const g = s.guide
    const to = g.stops[g.i]
    const dist = Math.hypot(to.x - s.pos.x, to.y - s.pos.y)
    const turn = Math.abs(turnBetween(s.yaw, to.yaw))
    g.from = { x: s.pos.x, y: s.pos.y, yaw: s.yaw, pitch: s.pitch }
    g.T = Math.max(dist / TOUR.walkSpeed, turn / GUIDE_TURN, 1.2)
    g.t = 0
    g.phase = 'move'
  }

  function stepGuide(dt) {
    const g = s.guide
    if (!g.from) beginGuideSegment()
    g.t += dt
    if (g.phase === 'move') {
      const to = g.stops[g.i]
      const e = ease(Math.min(1, g.t / g.T))
      const q = { x: g.from.x + (to.x - g.from.x) * e, y: g.from.y + (to.y - g.from.y) * e }
      if (canStand(q, s.outline)) s.pos = q
      s.yaw = g.from.yaw + turnBetween(g.from.yaw, to.yaw) * e
      s.pitch = g.from.pitch + (-0.04 - g.from.pitch) * e
      if (g.t >= g.T) {
        g.phase = 'hold'
        g.t = 0
        publish()
      }
    } else if (g.t >= GUIDE_HOLD) {
      g.i++
      g.from = null
      if (g.i >= g.stops.length) s.guide = null
      publish()
    }
  }

  /** Called every frame while active. */
  function update(dt) {
    if (!s.active) return
    if (s.trans) return stepTransition(dt)
    const h = s.held
    const turn = (h.has('turnR') ? 1 : 0) - (h.has('turnL') ? 1 : 0)
    const fwd = (h.has('fwd') ? 1 : 0) - (h.has('back') ? 1 : 0)
    const side = (h.has('right') ? 1 : 0) - (h.has('left') ? 1 : 0)
    if (turn || fwd || side) takeOver()
    if (turn) s.yaw -= turn * TOUR.turnSpeed * dt
    if (fwd || side) {
      const f = headingOf(s.yaw)
      const r = rightOf(s.yaw)
      let dx = f.x * fwd + r.x * side
      let dy = f.y * fwd + r.y * side
      const n = Math.hypot(dx, dy) || 1
      const step = TOUR.walkSpeed * dt
      dx = (dx / n) * step
      dy = (dy / n) * step
      s.pos = stepWalk(s.pos, dx, dy, s.outline)
    } else if (s.glide) {
      const dx = s.glide.x - s.pos.x
      const dy = s.glide.y - s.pos.y
      const d = Math.hypot(dx, dy)
      const step = Math.min(d, GLIDE_SPEED * dt * clamp(d / 24, 0.35, 1)) // eases in at the end
      if (d < 0.5) s.glide = null
      else {
        const next = stepWalk(s.pos, (dx / d) * step, (dy / d) * step, s.outline)
        if (next.x === s.pos.x && next.y === s.pos.y) s.glide = null // blocked
        s.pos = next
      }
    } else if (s.guide) stepGuide(dt)
    applyPose()
  }

  function hold(action, on) {
    if (!s.active) return
    if (on) s.held.add(action)
    else s.held.delete(action)
  }

  /** A key went down: true when the walk used it. */
  function keyDown(e) {
    if (!s.active || e.ctrlKey || e.metaKey || e.altKey) return false
    const a = KEY_ACTIONS[e.code]
    if (!a) return false
    s.held.add(a)
    return true
  }
  function keyUp(e) {
    const a = KEY_ACTIONS[e.code]
    if (a) s.held.delete(a)
  }
  function releaseAll() {
    s.held.clear()
    s.drag = null
  }

  function zoom(deltaY) {
    if (!s.active || s.trans) return
    s.fov = clamp(s.fov * Math.exp(deltaY * 0.0012), FOV_MIN, FOV_MAX)
  }

  function pointerDown(e) {
    if (!s.active || s.trans) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    s.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false }
    dom.setPointerCapture?.(e.pointerId)
  }
  function pointerMove(e) {
    const d = s.drag
    if (!s.active || !d || d.id !== e.pointerId || s.trans) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    d.x = e.clientX
    d.y = e.clientY
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > DRAG_SLOP_PX) {
      d.moved = true
      takeOver()
    }
    if (!d.moved) return
    const k = LOOK_PER_PX * (s.fov / WALK_FOV)
    s.yaw += dx * k
    s.pitch = clamp(s.pitch + dy * k, -PITCH_MAX, PITCH_MAX)
  }
  function pointerUp(e) {
    const d = s.drag
    if (!s.active || !d || d.id !== e.pointerId) return
    s.drag = null
    dom.releasePointerCapture?.(e.pointerId)
    if (d.moved || s.trans) return
    // a click: walk to the floor point under it, when there is room to stand there
    const r = dom.getBoundingClientRect()
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
    raycaster.setFromCamera(ndc, camera)
    const hit = raycaster.ray.intersectPlane(floor, new THREE.Vector3())
    if (!hit) return
    const p = { x: hit.x, y: hit.z }
    if (!canStand(p, s.outline)) return
    takeOver()
    s.glide = p
  }

  return {
    get active() {
      return s.active
    },
    get guided() {
      return !!s.guide
    },
    enter,
    exit,
    setOutline,
    toggleGuide,
    update,
    hold,
    keyDown,
    keyUp,
    releaseAll,
    zoom,
    pointerDown,
    pointerMove,
    pointerUp,
  }
}
