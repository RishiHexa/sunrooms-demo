<script setup>
import { computed, defineAsyncComponent, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { TIMES, applyLight, lightOf, mixLight, useTimeOfDay } from '../sunroom/timeOfDay.js'
import { SCENES, buildScenery, useScenery } from '../sunroom/scenery.js'
import { TOUR, roomOutline, startPose, tourStops } from '../sunroom/tour.js'
import { createWalk } from '../sunroom/walkTour.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { buildSunroom, disposeGroup } from '../sunroom/build3d.js'
import { floorLevels, floorOptions } from '../sunroom/floor.js'
import { CEILING_PROPS, PROP_IDS, planFurniture } from '../sunroom/furnish.js'
import { applyFinish, dressGround, dressModel } from '../sunroom/look.js'
import { useLook } from '../sunroom/useLook.js'
import { RAIL_FIELD, RAIL_LABEL, useResizeGrips } from '../sunroom/useResizeGrips.js'
import { computeCutList } from '../sunroom/cutlist.js'
import PartsList from './PartsList.vue'
import CanvasToolbar from './CanvasToolbar.vue'
import { useViewPrefs } from '../useViewPrefs.js'
import { useCanvasUi } from '../useCanvasUi.js'
import { useDrillSelection } from '../sunroom/useDrillSelection.js'
import { downloadPartsList } from '../sunroom/downloadParts.js'
import { applyExplode, prepareExplode, wallExplodeOffset } from '../sunroom/explode.js'
import { SECTIONS_4SEASON } from '../sunroom/spec4season.js'
import { interiorAngle, outwardNormal, wallEndpoints, wallLength } from '../floorplan/geometry.js'
import { formatAngle, formatInches, formatMm } from '../floorplan/units.js'
import { useFloorPlan } from '../floorplan/useFloorPlan.js'
import { useWallEditor } from '../floorplan/useWallEditor.js'
import WallElevation from './WallElevation.vue'
import { buildArModel } from '../sunroom/arExport.js'
const ArPanel = defineAsyncComponent(() => import('./ArPanel.vue')) // AR code loads on first use
import { panelAt, panelRows, rowAt, rowBands, MAIN_ROLES } from '../sunroom/rows.js'
import { panelTopAt } from '../sunroom/layout.js'
import { SLIDER_MOTION, easeSlide } from '../sunroom/slider.js'
import {
  click as drillClick,
  doubleClick as drillDoubleClick,
  isCellSelected,
  isMultiWall,
  level as drillLevel,
  makeSelection,
  partOf,
  rolesOf,
  selectColumn,
  selectRow,
  selectedPanels,
  up as drillUp,
  wallParts,
} from '../sunroom/drill.js'
import { ModelBatches, STATE, disposeMerged, highlightMaterial, mergeStatic } from '../sunroom/renderBatch.js'
import { copySourceOf } from '../sunroom/copyFormat.js'
import { useCopyFormat } from '../sunroom/useCopyFormat.js'
import { ALL_LAYERS_ON, LAYERS, PEEL_MAX, layerOf, peel, peelLevel, solo } from '../sunroom/layers.js'
import { ASSEMBLE, partAt, staggerDelays } from '../sunroom/assemble.js'

const props = defineProps({
  layout: { type: Object, required: true },
  active: { type: Boolean, default: true },
  elevation: { type: Boolean, default: true }, // allow the wall elevation dock; independent of the config tabs (shows whenever a wall is selected)
})
const emit = defineEmits(['notes', 'tour', 'part'])

const { plan, unit, undo, redo } = useFloorPlan()
const { showDimensions } = useViewPrefs()
const { canvasUi } = useCanvasUi() // the canvas shell shows these tools in its own bar (components/canvas)
// The wall editor's open wall is the 3D selection (edited in the sidebar tabs). App.vue provides
// the instance so the sidebar acts on the same selection; standalone, the viewer makes its own.
const wallEditor = inject('wall3d', null) ?? useWallEditor()
const { editor, open: selectWall } = wallEditor

// Drill-down selection wall -> panel(s) -> row(s) (UI only, sunroom/drill.js). App.vue provides one
// shared instance, so the sidebar's Cells tab selects the same cells; standalone, the viewer makes
// its own (sunroom/useDrillSelection.js).
const { selection, applyDrill } = inject('select3d', null) ?? useDrillSelection(wallEditor, computed(() => props.layout))
const showElevation = computed(() => selection.value.wall >= 0 && !plan.value.walls[selection.value.wall]?.house)

const root = ref(null)
let renderer, labelRenderer, scene, camera, controls, sun, ground, model, dims, picks, resizeObserver, frame
let envMap
const GROUND_DIAMETER = 6000
let fitted = false
const sceneReady = ref(false)

// ---------------------------------------------------------------------------
// Draw-call batching (sunroom/renderBatch.js; visual only). The model's per-member meshes stay in
// the scene for picking, isolation, the parts list and the exploded view, but only on
// LOGICAL_LAYER, which the camera and the shadow camera do not draw. What is drawn is `batches`:
// the shown meshes merged per material, rebuilt when the set or the positions change (build,
// layers, isolation, explode / slide settled) and re-tinted per vertex when the selection or
// hover changes. What moves is drawn per member instead (the batches are baked at rest
// positions): everything while the exploded view animates, only the moving sashes while a slider
// window opens or closes.
// The shadow map is static between such changes, so it is re-rendered only when invalidated.
// ---------------------------------------------------------------------------
const LOGICAL_LAYER = 1
const batches = new ModelBatches()
const arRevision = ref(0) // bumped when what is shown changes (the AR panel re-exports); visual only
let arActive = false // an AR session is running: the viewer stops drawing
const meshState = new WeakMap() // model mesh -> STATE (highlight tint), set by applySelection
let batchesDirty = true
let statesDirty = true
let drawAllDirect = false // every model mesh drawn per member (explode animation)
let drawDirect = new Set() // model meshes drawn per member (moving sashes)

function invalidateShadows() {
  if (renderer) renderer.shadowMap.needsUpdate = true
}

// ---- time of day (sunroom/timeOfDay.js; visual only) -------------------------------------------
let hemi = null
let sunFrame = null // { center, radius } of the assembled model, set in rebuild()
const timeOfDay = useTimeOfDay()
const showTime = ref(false)
let light = null // the light state shown now (timeOfDay.js lightOf / mixLight)
let lightFade = null // { from, to, start } while one time of day blends into another
const LIGHT_FADE_MS = 900
const lightCtx = () => ({ scene, renderer, sun, hemi, center: sunFrame?.center, radius: sunFrame?.radius })
/** Light for the chosen time of day at once (first light, and the model moved: the sun follows). */
function lightForTime() {
  if (!scene || !sun || !hemi) return
  if (lightFade) return stepLight(performance.now()) // mid-blend: keep blending, around the new model
  light = lightOf(timeOfDay.value)
  applyLight(light, lightCtx())
  tintScenery()
  invalidateShadows() // the sun moved: shadows follow
}
/** Called every frame from loop(): advances a blend between two times of day. */
function stepLight(now) {
  if (!lightFade) return
  if (!lightFade.start) lightFade.start = now
  const k = Math.min(1, (now - lightFade.start) / LIGHT_FADE_MS)
  light = mixLight(lightFade.from, lightFade.to, k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2)
  applyLight(light, lightCtx())
  tintScenery()
  invalidateShadows()
  if (k >= 1) lightFade = null
}
watch(timeOfDay, (id) => {
  if (!scene) return
  if (!light || reduceMotion()) {
    lightFade = null
    return lightForTime()
  }
  lightFade = { from: light, to: lightOf(id), start: 0 } // from what is shown now, also mid-blend
})
function toggleTimePanel() {
  showTime.value = !showTime.value
  if (showTime.value) {
    showLayers.value = false
    showParts.value = false
    showAr.value = false
    showScenery.value = false
  }
}

// ---- outside view (sunroom/scenery.js; visual only) ---------------------------------------------
// A Poly Haven HDRI on a grounded skybox round the room, for the view out of the glass. 'plain' is
// the viewer as before. While one shows, the textured ground and the fog are off (the photo has its
// own ground and haze) and a shadow catcher keeps the room's shadow on the photo's ground.
const scenery = useScenery()
const showScenery = ref(false)
const sceneryLoading = ref(false)
const sceneryError = ref('')
let sceneryObj = null // buildScenery result, or null ('plain')
let sceneryKey = '' // scene + room centre it was built for
let sceneryReq = 0 // the latest request: an older load that finishes late is dropped
let shadowCatcher = null
let savedFog = null
const MIDDAY_BG = lightOf('midday').background
/** The photo follows the time of day: the backdrop colour relative to midday's (white at midday). */
function tintScenery() {
  if (!sceneryObj || !light) return
  const b = light.background
  const k = (x, m) => Math.min(1.1, Math.sqrt(x / m))
  sceneryObj.setTint(new THREE.Color(k(b.r, MIDDAY_BG.r), k(b.g, MIDDAY_BG.g), k(b.b, MIDDAY_BG.b)))
}
function showSceneryObj(obj) {
  if (sceneryObj) {
    scene.remove(sceneryObj.mesh)
    sceneryObj.dispose()
  }
  sceneryObj = obj
  const on = !!obj
  if (on) {
    obj.mesh.userData.baseY ??= obj.mesh.position.y
    obj.mesh.position.y = obj.mesh.userData.baseY + groundY // its ground at grade
    scene.add(obj.mesh)
    tintScenery()
    if (scene.fog) savedFog = scene.fog
    scene.fog = null
  } else if (savedFog) {
    scene.fog = savedFog
    savedFog = null
    if (light) scene.fog.color.copy(light.background)
  }
  if (!shadowCatcher) {
    shadowCatcher = new THREE.Mesh(new THREE.CircleGeometry(GROUND_DIAMETER / 2, 64), new THREE.ShadowMaterial({ opacity: 0.3 }))
    shadowCatcher.rotation.x = -Math.PI / 2
    shadowCatcher.position.y = groundY - 0.05
    shadowCatcher.receiveShadow = true
    // The photo is drawn without depth, so on its own it hides nothing: an invisible disc at grade
    // (depth only, drawn before the model) keeps what is below ground, the floor's piles, out of
    // sight, as the textured ground does in the plain view. Shown and moved with the catcher.
    const occluder = new THREE.Mesh(shadowCatcher.geometry, new THREE.MeshBasicMaterial({ colorWrite: false }))
    occluder.name = 'ground-occluder'
    occluder.renderOrder = -0.5 // after the photo (-1), before the model
    shadowCatcher.add(occluder)
    scene.add(shadowCatcher)
  }
  shadowCatcher.visible = on && layers.value.floor
  if (ground) ground.visible = !on && layers.value.floor
  applySceneryLimits()
  invalidateShadows()
}
// The photo is projected for a camera near where it was taken (SKYBOX.height above the ground at
// the room): from far out or high above, its ground and trees smear. While a scene shows, the
// orbit stays within a few room sizes and does not look down steeper than ~50°; the plain view
// keeps the full range.
const ORBIT = { maxDistance: 3000, maxPolarAngle: Math.PI * 0.495, minPolarAngle: 0 }
function applySceneryLimits() {
  if (!controls) return
  if (!sceneryObj) {
    controls.maxDistance = ORBIT.maxDistance
    controls.minPolarAngle = ORBIT.minPolarAngle
    return
  }
  const r = sunFrame?.radius ?? 200
  controls.maxDistance = Math.max(r * 4, 500) // "fit" frames the room at ~3.4 r
  controls.minPolarAngle = Math.PI * 0.22 // ~40° from straight down at the steepest
  if (walk?.active) return // the walk-through has its own camera
  // already outside: glide back in along the same direction
  const off = camera.position.clone().sub(controls.target)
  const sph = new THREE.Spherical().setFromVector3(off)
  const d = Math.min(sph.radius, controls.maxDistance)
  const phi = Math.max(sph.phi, controls.minPolarAngle)
  if (d !== sph.radius || phi !== sph.phi) {
    sph.radius = d
    sph.phi = phi
    flyTo(controls.target.clone().add(new THREE.Vector3().setFromSpherical(sph)), controls.target.clone())
  }
}
// ---- ground level: y = 0 is the finished floor; with a framed floor the ground is at grade ------
let groundY = 0
function setGroundLevel(y) {
  groundY = y
  if (ground) ground.position.y = y - 0.05
  if (shadowCatcher) shadowCatcher.position.y = y - 0.05
  if (sceneryObj) sceneryObj.mesh.position.y = (sceneryObj.mesh.userData.baseY ?? sceneryObj.mesh.position.y) + y
  invalidateShadows()
}

/** Show the chosen outside view round the room; skipped when the scene and room centre are unchanged. */
async function syncScenery(force = false) {
  if (!scene) return
  const v = props.layout?.planRef?.vertices ?? []
  const c = v.length ? { x: v.reduce((t, p) => t + p.x, 0) / v.length, y: v.reduce((t, p) => t + p.y, 0) / v.length } : { x: 0, y: 0 }
  const key = `${scenery.value}|${c.x.toFixed(0)},${c.y.toFixed(0)}`
  if (!force && key === sceneryKey) return
  sceneryKey = key
  const req = ++sceneryReq
  sceneryError.value = ''
  sceneryLoading.value = scenery.value !== 'plain'
  try {
    const obj = await buildScenery(scenery.value, c)
    if (req !== sceneryReq || unmounted) return obj?.dispose()
    showSceneryObj(obj)
  } catch {
    if (req !== sceneryReq) return
    sceneryError.value = 'The outside view could not be loaded.'
    sceneryKey = ''
    showSceneryObj(null)
  } finally {
    if (req === sceneryReq) sceneryLoading.value = false
  }
}
watch(scenery, () => syncScenery(true))
function toggleSceneryPanel() {
  showScenery.value = !showScenery.value
  if (showScenery.value) {
    showLayers.value = false
    showParts.value = false
    showAr.value = false
    showTime.value = false
  }
}

// ---- walk-through tour (sunroom/tour.js + walkTour.js; visual only) ------------------------------
// First-person view from inside the room at standing eye height. Where the visitor may stand comes
// from the plan outline (numbers), never from the 3D model. The orbit camera is put back on exit.
let walk = null
const touring = ref(false) // walking, or flying in / out
const tourGuided = ref(false)
let orbitView = null // { position, target } of the orbit camera before the walk
const tourStop = ref(null) // the guided-tour stop being held, { wall?, ... }, else null
function onWalkState(st) {
  touring.value = st.active
  tourGuided.value = st.guided
  tourStop.value = st.active && st.guided ? st.stop : null
}

// Guided tour: at each stop, a callout with a pointer names the wall in view and gives its length
// (from the plan, as the dimensions). Placed each frame from the wall's middle (visual only).
const calloutEl = ref(null)
const tourCallout = computed(() => {
  const i = tourStop.value?.wall
  const w = i == null ? null : plan.value.walls[i]
  if (!w) return null
  const len = wallLength(plan.value, i)
  return {
    wall: i,
    title: w.house ? 'House wall' : `Wall ${i + 1}`,
    name: w.house ? '' : w.name ?? '',
    length: unit.value === 'mm' ? formatMm(len) : formatInches(len),
  }
})
const calloutAt = new THREE.Vector3()
function placeCallout() {
  const el = calloutEl.value
  const c = tourCallout.value
  if (!el || !c) return
  const [a, b] = wallEndpoints(plan.value, c.wall)
  calloutAt.set((a.x + b.x) / 2, TOUR.eyeHeight * 0.8, (a.y + b.y) / 2).project(camera)
  const r = renderer.domElement
  const off = calloutAt.z > 1 || Math.abs(calloutAt.x) > 1.2 || Math.abs(calloutAt.y) > 1.2
  el.style.visibility = off ? 'hidden' : ''
  if (off) return
  const x = ((calloutAt.x + 1) / 2) * r.clientWidth
  const y = ((1 - calloutAt.y) / 2) * r.clientHeight
  el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
}
const canTour = computed(() => !!startPose(props.layout))
function enterTour() {
  if (!walk || walk.active) return
  const outline = roomOutline(props.layout)
  const pose = startPose(props.layout, outline)
  if (!pose) return
  if (copy.state.active) copy.stop()
  if (isolated.value) exitIsolation()
  if (exploded.value) toggleExplode()
  showParts.value = false
  showLayers.value = false
  showAr.value = false
  cancelFlight()
  wheelPending = 0
  orbitView = { position: camera.position.clone(), target: controls.target.clone() }
  controls.enabled = false
  setHover(null)
  setHoverCell(null)
  renderer.domElement.style.cursor = 'grab'
  walk.enter(outline, pose)
}
function exitTour() {
  if (!walk?.active) return
  const view = orbitView ?? { position: camera.position.clone(), target: controls.target.clone() }
  walk.exit(view, () => {
    controls.target.copy(view.target)
    controls.enabled = true
    controls.update()
    renderer.domElement.style.cursor = ''
    orbitView = null
  })
}
const toggleTour = () => (walk?.active ? exitTour() : enterTour())
function toggleGuidedTour() {
  walk?.toggleGuide(tourStops(props.layout))
}
/** On-screen walk buttons (touch): held while pressed. */
function holdWalk(action, on) {
  walk?.hold(action, on)
}
const WALK_PAD = Object.freeze([
  { action: 'turnL', icon: 'rotate_left', label: 'Turn left' },
  { action: 'fwd', icon: 'arrow_upward', label: 'Walk forward' },
  { action: 'turnR', icon: 'rotate_right', label: 'Turn right' },
  { action: 'left', icon: 'arrow_back', label: 'Step left' },
  { action: 'back', icon: 'arrow_downward', label: 'Walk back' },
  { action: 'right', icon: 'arrow_forward', label: 'Step right' },
])
// walking: the dimension labels, wall tabs and grips are hidden (they are for editing from outside)
watch(touring, (on) => {
  emit('tour', on) // App.vue hides the 2D / 3D switch while walking
  if (labelRenderer) labelRenderer.domElement.style.display = on ? 'none' : ''
})
const onWalkPointerDown = (e) => walk?.pointerDown(e)
const onWalkPointerMove = (e) => walk?.pointerMove(e)
const onWalkPointerUp = (e) => walk?.pointerUp(e)

const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x))

/** Which model meshes are drawn per member rather than from the batches. */
function setDrawDirect(all, set) {
  if (all === drawAllDirect && (all || sameSet(set, drawDirect))) return
  drawAllDirect = all
  drawDirect = set
  model?.traverse((o) => {
    if (!o.isMesh) return
    if (all || set.has(o)) o.layers.enable(0)
    else o.layers.disable(0)
  })
  batches.group.visible = !all
  batchesDirty = true
  invalidateShadows()
}

/** Meshes of the slider sashes that are opening or closing this frame. */
function movingSashMeshes() {
  const out = new Set()
  for (const { key, group } of sliders) {
    if ((slideProgress.get(key) ?? 0) !== (slideGoals.value[key] ? 1 : 0)) for (const m of group.children) out.add(m)
  }
  return out
}

/** Bring the batches up to date before a frame is drawn. */
function syncBatches() {
  if (!model) return
  const exploding = explodeLinear !== (exploded.value ? 1 : 0)
  const moving = exploding ? new Set() : movingSashMeshes()
  if (!exploding) for (const o of assembly.keys()) moving.add(o) // layers building up / coming down
  setDrawDirect(exploding, moving)
  if (exploding || moving.size) invalidateShadows() // things move: the shadow map follows every frame
  if (exploding) return
  if (batchesDirty) {
    model.updateMatrixWorld(true)
    const shown = []
    model.traverse((o) => o.isMesh && isShown(o) && !drawDirect.has(o) && shown.push(o))
    batches.build(shown, (o) => o.userData.baseMaterial ?? o.material)
    batchesDirty = false
    statesDirty = true
    invalidateShadows()
  }
  if (statesDirty) {
    batches.setStates((o) => meshState.get(o) ?? STATE.base)
    statesDirty = false
  }
}

/** The merged meshes keep no CPU copy once uploaded (renderBatch.js): after a lost GPU context, merge again. */
function onContextRestored() {
  batchesDirty = true
  buildFurniture()
  invalidateShadows()
}

function init() {
  renderer = new THREE.WebGLRenderer({ antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.shadowMap.enabled = true
  // three r187 dropped PCFSoftShadowMap and swaps in PCFShadowMap at the first shadow render, which
  // with an on-demand shadow map comes after the first materials compile (they would then keep the
  // old shadow sampling). Ask for the type actually used, from the start.
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.shadowMap.autoUpdate = false // re-rendered on invalidateShadows() only
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.85
  renderer.info.autoReset = false // reset once per frame in loop() (render stats)
  root.value.appendChild(renderer.domElement)

  // HTML labels (wall dimensions) projected from 3D; only the labels take pointer events
  labelRenderer = new CSS2DRenderer()
  labelRenderer.domElement.className = 'label-layer'
  root.value.appendChild(labelRenderer.domElement)

  scene = new THREE.Scene()
  scene.background = new THREE.Color(0xe8eef4)
  scene.fog = new THREE.Fog(0xe8eef4, 1500, 4000)

  camera = new THREE.PerspectiveCamera(40, 1, 1, 10000)
  camera.position.set(300, 220, 400)

  controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.zoomToCursor = true
  controls.maxPolarAngle = Math.PI * 0.495
  controls.minDistance = 20
  controls.maxDistance = 3000
  controls.dampingFactor = 0.08
  controls.rotateSpeed = 0.5
  controls.panSpeed = 0.6
  controls.zoomSpeed = 0.6
  // wheel zoom is eased (see onWheelCapture) instead of jumping one notch at a time
  root.value.addEventListener('wheel', onWheelCapture, { capture: true, passive: false })

  // image-based light: gives the painted aluminium and the glass something to reflect
  const pmrem = new THREE.PMREMGenerator(renderer)
  envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  pmrem.dispose()
  scene.environment = envMap
  scene.environmentIntensity = 0.3

  hemi = new THREE.HemisphereLight(0xffffff, 0xb8b0a0, 0.6)
  scene.add(hemi)
  sun = new THREE.DirectionalLight(0xfff4e6, 2.6)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.bias = -0.0005
  sun.shadow.normalBias = 0.5
  scene.add(sun, sun.target)
  lightForTime() // colours / strengths for the chosen time of day (the sun is placed with the model)

  ground = new THREE.Mesh(new THREE.CircleGeometry(GROUND_DIAMETER / 2, 64), new THREE.MeshStandardMaterial({ color: 0xcfd3cc, roughness: 1 }))
  ground.rotation.x = -Math.PI / 2
  ground.position.y = -0.05
  ground.receiveShadow = true
  dressGround(ground, GROUND_DIAMETER)
  scene.add(ground)
  walk = createWalk({ camera, dom: renderer.domElement, reduceMotion, onState: onWalkState })
  scene.add(batches.group)
  // picking works on the per-member meshes and the hidden wall pick surfaces (LOGICAL_LAYER)
  raycaster.layers.enable(LOGICAL_LAYER)

  const el = renderer.domElement
  el.addEventListener('pointerdown', onPointerDown)
  el.addEventListener('pointerup', onPointerUp)
  el.addEventListener('pointermove', onPointerMove)
  el.addEventListener('pointerleave', onPointerLeave)
  el.addEventListener('dblclick', onDoubleClick)
  el.addEventListener('webglcontextrestored', onContextRestored)
  el.addEventListener('pointerdown', onWalkPointerDown)
  el.addEventListener('pointermove', onWalkPointerMove)
  el.addEventListener('pointerup', onWalkPointerUp)
  el.addEventListener('pointercancel', onWalkPointerUp)
  controls.addEventListener('start', cancelFlight) // user takes over the camera
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)
  window.addEventListener('resize', onWindowResize)

  resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(root.value)
  resize()
  loop()
}

// The camera frames a fixed rectangle of the window (the anchor): the canvas as it was when the view
// was last fitted or the window last resized. When only the canvas moves or changes size inside the
// window (dragging the sidebar edge), the canvas shows more or less of that same picture, so the
// model stays where it is on screen instead of sliding and rescaling with the canvas edge. A window
// resize or Fit re-anchors to the canvas as it is. View only.
let anchor = null // { left, top, w, h } in window px
let reanchor = true
const onWindowResize = () => (reanchor = true)

function resize() {
  const w = root.value.clientWidth
  const h = root.value.clientHeight
  if (!w || !h) return
  renderer.setSize(w, h)
  labelRenderer.setSize(w, h)
  if (reanchor || !anchor) setAnchor()
  applyView()
}

function setAnchor() {
  const r = root.value.getBoundingClientRect()
  if (!r.width || !r.height) return
  anchor = { left: r.left, top: r.top, w: r.width, h: r.height }
  reanchor = false
}
function applyView() {
  if (!anchor) return
  const r = root.value.getBoundingClientRect()
  if (!r.width || !r.height) return
  camera.aspect = anchor.w / anchor.h
  camera.setViewOffset(anchor.w, anchor.h, r.left - anchor.left, r.top - anchor.top, r.width, r.height)
  camera.updateProjectionMatrix()
}

// Smooth wheel zoom. OrbitControls applies each wheel event as an instant dolly step, which feels
// steppy with a mouse. The wheel is caught first, its delta is queued, and every frame a share of it
// is handed to OrbitControls as a small synthetic wheel event at the same cursor position, so
// zoom-to-cursor, distance limits and the camera-flight cancel keep working. View only.
let wheelPending = 0
let wheelAt = { x: 0, y: 0 }
function onWheelCapture(e) {
  if (e.__smooth) return // our own event on its way to OrbitControls
  if (e.target instanceof Element && e.target.closest('.elev-dock')) return // the elevation dock scrolls itself (tips card, side panel)
  e.preventDefault()
  e.stopPropagation()
  const unitPx = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1
  if (walk?.active) return // walking: the wheel does nothing (the view angle stays fixed)
  wheelPending += Math.max(-240, Math.min(240, e.deltaY * unitPx))
  wheelAt = { x: e.clientX, y: e.clientY }
}
function stepWheel(dt) {
  if (Math.abs(wheelPending) < 0.5) {
    wheelPending = 0
    return
  }
  const share = Math.abs(wheelPending) < 4 ? wheelPending : wheelPending * (1 - Math.exp(-dt * 14))
  wheelPending -= share
  const ev = new WheelEvent('wheel', { deltaY: share, clientX: wheelAt.x, clientY: wheelAt.y, bubbles: true, cancelable: true })
  ev.__smooth = true
  renderer.domElement.dispatchEvent(ev)
}

let lastTime = 0
function loop(now = performance.now()) {
  frame = requestAnimationFrame(loop)
  const dt = Math.min((now - (lastTime || now)) / 1000, 0.1)
  lastTime = now
  if (!props.active || arActive) return // an AR session draws with its own renderer
  unliftParts() // explode / slide work from rest positions; the lift goes back on in stepAssembly
  stepExplode(dt)
  stepSlides(dt)
  stepAssembly()
  stepFlight(now)
  stepLight(now)
  stepWheel(dt)
  // frame-rate independent damping: same glide at 60, 120 or 144 Hz, and with uneven frame times
  // (about 0.10 per frame at 60 Hz: a short glide; lower the 6.5 for a longer one)
  if (walk?.active) {
    walk.update(dt) // walking: the walk moves the camera, the orbit is off
    placeCallout()
  } else {
    controls.dampingFactor = 1 - Math.exp(-dt * 6.5)
    controls.update()
  }
  syncBatches()
  // renderer.info is reset once per frame (autoReset off) so the stats count the whole frame,
  // shadow-map pass included.
  renderer.info.reset()
  renderer.render(scene, camera)
  batches.flushRetired() // the new model has drawn: the old batch materials can go
  updateDimOcclusion()
  labelRenderer.render(scene, camera)
  for (const fn of frameListeners) fn()
  sampleStats(now)
}

// ---------------------------------------------------------------------------
// Render stats (viewer diagnostics only): frame rate, draw calls and triangles of the last frame,
// from three's own renderer.info. Draw calls include the shadow-map pass. Published to Vue
// twice a second, and only while the panel is open.
// ---------------------------------------------------------------------------
const showStats = ref(false)
const stats = ref({ fps: 0, ms: 0, calls: 0, triangles: 0 })
const STATS_INTERVAL_MS = 500
let statsFrom = 0
let statsFrames = 0
function sampleStats(now) {
  if (!showStats.value) return
  statsFrames++
  if (!statsFrom) statsFrom = now
  const span = now - statsFrom
  if (span < STATS_INTERVAL_MS) return
  const r = renderer.info.render
  stats.value = { fps: (statsFrames * 1000) / span, ms: span / statsFrames, calls: r.calls, triangles: r.triangles }
  statsFrom = now
  statsFrames = 0
}
function toggleStats() {
  showStats.value = !showStats.value
  statsFrom = 0
  statsFrames = 0
}
const fmtCount = (n) => Math.round(n).toLocaleString()

// ---------------------------------------------------------------------------
// Wall dimensions in 3D (visual; edits go through the shared wall editor)
// ---------------------------------------------------------------------------
const DIM_OFFSET_IN = 30 // dimension line distance from the wall's exterior line, inches
const DIM_HEIGHT_IN = 0.5
const dimMaterial = new THREE.LineBasicMaterial({ color: 0x51627a })

function disposeDims() {
  if (!dims) return
  scene.remove(dims)
  dims.traverse((o) => {
    if (o.isLineSegments) o.geometry.dispose()
    if (o.isCSS2DObject) o.element.remove()
  })
  dims = null
}

/**
 * Why plan wall i is not drawn in 3D, from the layout's own errors (display only): the wall's
 * error, or the error at an end vertex (an unsupported corner angle drops both walls meeting
 * there). null when the wall is built, or is the house wall.
 */
function unbuiltReason(i) {
  const lay = props.layout
  if (plan.value.walls[i]?.house) return null
  const lw = lay.walls.find((q) => q.index === i)
  if (!lw) return lay.errors.find((e) => e.wall == null && e.vertex == null)?.message ?? 'This wall is not built.'
  if (lw.buildable) return null
  if (lw.error) return lw.error
  const ends = [lw.leftEnd.vertex, lw.rightEnd.vertex]
  return lay.errors.find((e) => e.vertex != null && ends.includes(e.vertex))?.message ?? 'This wall is not built.'
}

function buildDims() {
  disposeDims()
  dims = new THREE.Group()
  dims.name = 'dimensions'
  const p = plan.value
  const pts = []
  const at = (q, y = DIM_HEIGHT_IN) => new THREE.Vector3(q.x, y, q.y)
  // a chip at every corner the layout refuses, so a wall missing from the model says why
  for (const e of props.layout.errors) {
    if (e.vertex == null || !p.vertices[e.vertex]) continue
    const chip = document.createElement('div')
    chip.className = 'corner3d-error'
    chip.textContent = `⚠ ${formatAngle(interiorAngle(p, e.vertex))} corner: walls not built`
    chip.title = e.message
    const label = new CSS2DObject(chip)
    label.position.copy(at(p.vertices[e.vertex], props.layout.spec.lowWallHeight + 12))
    label.userData.keep = true // the reason a wall is missing stays up when the dimensions are hidden
    dims.add(label)
  }
  p.walls.forEach((w, i) => {
    const [a, b] = wallEndpoints(p, i)
    const n = outwardNormal(p, i)
    // the house wall's outside is inside the house: draw its dimension inside the room
    const k = w.house ? -DIM_OFFSET_IN : DIM_OFFSET_IN
    const a2 = { x: a.x + n.x * k, y: a.y + n.y * k }
    const b2 = { x: b.x + n.x * k, y: b.y + n.y * k }
    const ext = (q) => ({ x: q.x + n.x * Math.sign(k) * 6, y: q.y + n.y * Math.sign(k) * 6 })
    pts.push(at(a2), at(b2)) // dimension line
    pts.push(at(a), at(ext(a2)), at(b), at(ext(b2))) // extension lines

    const el = document.createElement('button')
    const reason = unbuiltReason(i)
    el.className = 'dim3d' + (w.house ? ' house' : '') + (reason ? ' unbuilt' : '') + (editor.open && editor.wall === i ? ' active' : '')
    const len = wallLength(p, i)
    el.textContent = unit.value === 'mm' ? formatMm(len) : formatInches(len)
    el.title = w.house ? 'House wall — select to edit width' : reason ? `Not built: ${reason}` : 'Select wall to edit width'
    el.addEventListener('pointerdown', (e) => e.stopPropagation())
    el.addEventListener('click', () => selectWall(i))
    const label = new CSS2DObject(el)
    label.position.copy(at({ x: (a2.x + b2.x) / 2, y: (a2.y + b2.y) / 2 }))
    dims.add(label)
  })
  dims.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), dimMaterial))
  scene.add(dims)
  applyDimsVisible()
}

/** Show / hide the wall dimensions (lines and length labels); the unbuilt-corner chips stay. */
function applyDimsVisible() {
  if (!dims) return
  for (const c of dims.children) c.visible = showDimensions.value || c.userData.keep === true
}
watch(showDimensions, applyDimsVisible)

// The dimension labels are HTML (CSS2D), drawn over the canvas: the depth test never hides them, so
// a wall's length showed through the walls / the house in front of it (client review). Each frame,
// a wall dimension is faded out while a wall surface or the house wall lies between it and the
// camera. Visual only: the labels' values and the plan are untouched; the unbuilt-corner chips
// (userData.keep) always stay.
const occluder = new THREE.Raycaster()
occluder.layers.enableAll() // the pick surfaces live on LOGICAL_LAYER
const occTo = new THREE.Vector3()
const occDir = new THREE.Vector3()
function updateDimOcclusion() {
  if (!dims) return
  const targets = picks && picks.visible && layers.value.walls ? [...picks.children] : []
  const house = model?.getObjectByName('house-wall')
  if (house && house.visible && layers.value.walls) targets.push(house)
  const from = camera.position
  for (const o of dims.children) {
    if (!o.isCSS2DObject || o.userData.keep) continue
    o.getWorldPosition(occTo)
    const dist = from.distanceTo(occTo)
    let behind = false
    if (targets.length && dist > 2) {
      occluder.set(from, occDir.subVectors(occTo, from).divideScalar(dist))
      occluder.far = dist - 1 // a surface right at the label is not "in front of" it
      behind = occluder.intersectObjects(targets, false).length > 0
    }
    if (o.element.classList.contains('behind') !== behind) o.element.classList.toggle('behind', behind)
  }
}

// ---------------------------------------------------------------------------
// Wall selection (visual only). Each plan wall gets an invisible pick surface on its exterior
// line, from the floor to the top-of-channel heights the layout computed. Picking uses these
// surfaces rather than the members, so a click through a panel opening selects the wall in
// front instead of a wall behind it, and walls that are not built (errors) stay selectable.
// ---------------------------------------------------------------------------
const pickHidden = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide })
// The selected wall's tint lies in the same plane as the members' exterior faces (channels,
// posts, receivers), which made it flicker (z-fighting). Polygon offset pulls it toward the camera
// in the depth test only, so it wins consistently at any distance; the surface itself (and so
// picking) does not move.
const pickSelected = new THREE.MeshBasicMaterial({
  color: 0xe0a100, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide,
  polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
})
// A wall the layout does not build (unsupported corner, no panel count fits, ...) has no members,
// so it would simply be missing from the model. Its pick surface is shown as a red ghost instead,
// so the gap reads as "not built" rather than as a rendering failure. Display only.
const pickUnbuilt = new THREE.MeshBasicMaterial({
  color: 0xc62828, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide,
  polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
})
const highlightMats = new Map() // base material -> highlighted clone (per build)
const hoverMats = new Map() // base material -> hover clone (per build)
const raycaster = new THREE.Raycaster()
const ndc = new THREE.Vector2()

function disposePicks() {
  if (!picks) return
  scene.remove(picks)
  picks.traverse((o) => o.isMesh && o.geometry.dispose())
  picks = null
}

function buildPicks() {
  disposePicks()
  picks = new THREE.Group()
  picks.name = 'wall-picks'
  const p = plan.value
  const lay = props.layout
  const fallback = lay.spec.lowWallHeight // visual fallback only, when the layout has no heights
  p.walls.forEach((w, i) => {
    const [a, b] = wallEndpoints(p, i)
    let ha = fallback
    let hb = fallback
    if (w.house && lay.house) {
      ha = hb = lay.house.heightAtHouse
    } else {
      const lw = lay.walls.find((q) => q.index === i)
      if (lw) {
        const aIsLeft = Math.hypot(a.x - lw.origin.x, a.y - lw.origin.y) < 1e-6
        ha = aIsLeft ? lw.topLeft : lw.topRight
        hb = aIsLeft ? lw.topRight : lw.topLeft
      }
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute([
      a.x, 0, a.y, b.x, 0, b.y, b.x, hb, b.y,
      a.x, 0, a.y, b.x, hb, b.y, a.x, ha, a.y,
    ], 3))
    const m = new THREE.Mesh(geo, pickHidden)
    m.userData.wallIndex = i
    m.userData.unbuilt = !!unbuiltReason(i)
    m.renderOrder = 10
    picks.add(m)
  })
  scene.add(picks)
}

// Highlight clones are drawn only while the per-member meshes are drawn directly (animations);
// otherwise the batches draw the same tints (HIGHLIGHT_LOOK in sunroom/renderBatch.js). On glass
// (transparent) the drill / preview looks also tint and thicken it so the selected lite reads.
function cachedHighlight(cache, mat, state) {
  if (!cache.has(mat)) cache.set(mat, highlightMaterial(mat, state))
  return cache.get(mat)
}
const highlightOf = (mat) => cachedHighlight(highlightMats, mat, STATE.highlight)
const hoverOf = (mat) => cachedHighlight(hoverMats, mat, STATE.hover)
const drillMats = new Map() // base material -> drill-selection clone (selected panel / rows)
const drillOf = (mat) => cachedHighlight(drillMats, mat, STATE.drill)
const previewMats = new Map() // base material -> preview clone (what a click / tab would select)
const previewOf = (mat) => cachedHighlight(previewMats, mat, STATE.preview)

function clearHighlightMats() {
  for (const m of highlightMats.values()) m.dispose()
  highlightMats.clear()
  for (const m of hoverMats.values()) m.dispose()
  hoverMats.clear()
  for (const m of drillMats.values()) m.dispose()
  drillMats.clear()
  for (const m of previewMats.values()) m.dispose()
  previewMats.clear()
}

/**
 * Mesh-name test for the drilled panels / rows of a selected wall (names from build3d.js:
 * p<n>-..., lite j glass p<n>-glass-<j+1>[a|b], the main lite's sash / door leaf / solid infill).
 * Several panels, or rows on several panels, can be selected (sunroom/drill.js). `part` is one
 * wall's part of the selection (default: the primary wall's).
 */
function drillMatcher(part = selection.value) {
  return selectionMatcher(part)
}
/** Mesh-name test for any selection-shaped object (the selection itself, or a hover preview). */
function selectionMatcher(s) {
  const ks = selectedPanels(s)
  if (!ks.length) return null
  const lw = props.layout.walls.find((w) => w.index === s.wall)
  const tests = ks.map((k) => panelMatcher(lw, k, rolesOf(s, k))).filter(Boolean)
  return tests.length ? (name) => tests.some((t) => t(name)) : null
}
/** Mesh-name test for panel k (0-based): the whole panel, or only the given rows of it. */
function panelMatcher(lw, k, roles) {
  const n = k + 1
  const prefix = `p${n}-`
  if (!roles.length) return (name) => name.startsWith(prefix)
  const p = lw?.panels[k]
  if (!p) return null
  const rows = panelRows(lw, p, props.layout.spec).rows.filter((r) => roles.includes(r.role))
  const glass = new Set(rows.map((r) => r.index + 1))
  const main = rows.some((r) => MAIN_ROLES.includes(r.role))
  const mainRe = new RegExp(`^p${n}-(sash|door-leaf|solid-infill|door-handle|sash-handle)`)
  const glassRe = new RegExp(`^p${n}-glass-(\\d+)[ab]?$`)
  return (name) => {
    const g = glassRe.exec(name)
    if (g) return glass.has(Number(g[1]))
    return main && mainRe.test(name)
  }
}

/**
 * Tint the selected walls' members (or the house wall), the hovered component, and show the
 * selected walls' pick surfaces. Every wall of a multi-wall selection (sunroom/drill.js
 * wallParts) gets the same looks as a single selected wall.
 */
function applySelection() {
  if (!model || !picks) return
  const sel = editor.open ? editor.wall : -1
  const houseSelected = sel >= 0 && !!plan.value.walls[sel]?.house
  // wall group name -> mesh-name test of that wall's drilled panels / rows (null: the wall alone)
  const parts = new Map()
  if (sel >= 0) parts.set(`wall-${sel}`, drillMatcher())
  for (const p of wallParts(selection.value)) {
    if (p.wall !== sel) parts.set(`wall-${p.wall}`, drillMatcher(p))
  }
  const previewed = previewMatcher()
  model.traverse((o) => {
    if (!o.isMesh) return
    if (o.userData.baseMaterial === undefined) o.userData.baseMaterial = o.material
    let wallGroup = null
    for (let q = o.parent; q && q !== model; q = q.parent) {
      if (q.name.startsWith('wall-')) wallGroup = q
    }
    const on = (!!wallGroup && parts.has(wallGroup.name)) || (houseSelected && o.name === 'house-wall')
    const drilled = wallGroup ? parts.get(wallGroup.name) : null
    const hovered = hoverKey !== null && !o.userData.context && componentKey(o) === hoverKey
    const base = o.userData.baseMaterial
    // a wall selected alone (no panels / rows drilled) has the same yellow look as a selected panel
    const drill = on && (drilled ? !!wallGroup && drilled(o.name) : true)
    const prev = wallGroup && previewed && wallGroup.name === `wall-${previewed.wall}` && previewed.test(o.name)
    // only what is selected lights up: with panels / cells drilled, the rest of their wall stays
    // plain (it used to take the light-yellow wall highlight, which read as "all of it selected")
    const state = hovered ? STATE.hover : drill ? STATE.drill : prev ? STATE.preview : on && !drilled ? STATE.highlight : STATE.base
    o.material = state === STATE.hover ? hoverOf(base) : state === STATE.drill ? drillOf(base) : state === STATE.preview ? previewOf(base) : state === STATE.highlight ? highlightOf(base) : base
    meshState.set(o, state)
  })
  statesDirty = true
  for (const m of picks.children) {
    // the yellow wash over the wall only when the wall itself is the selection (no panels / cells)
    const key = `wall-${m.userData.wallIndex}`
    m.material = parts.has(key) && !parts.get(key) ? pickSelected : m.userData.unbuilt ? pickUnbuilt : pickHidden
    // a hidden pick surface draws nothing (colour and depth writes off): keep it off the drawn layer
    m.layers.set(LOGICAL_LAYER)
    if (m.material !== pickHidden) m.layers.enable(0)
  }
}

function pickAt(e) {
  return pickHit(e)?.wall ?? -1
}

/**
 * Drill hit under the pointer: { wall, panel, role }, or null on empty space. The panel / row
 * come from the hit point on the wall's pick surface mapped to wall-local (s, z) and looked up
 * in the layout openings and rails — selection only, never fed back into any size.
 */
function drillHitAt(e) {
  const h = pickHit(e)
  if (!h) return null
  const lw = props.layout.walls.find((w) => w.index === h.wall)
  if (!lw || !h.point || !lw.panels.length) return { wall: h.wall, panel: -1, role: null }
  const q = h.point.clone().sub(h.object.position) // undo the exploded-view offset
  const s = (q.x - lw.origin.x) * lw.right.x + (q.z - lw.origin.y) * lw.right.y
  const k = panelAt(lw, s, props.layout.spec.panelJoint)
  if (k < 0) return { wall: h.wall, panel: -1, role: null }
  const role = rowAt(panelRows(lw, lw.panels[k], props.layout.spec).rows, q.y)
  return { wall: h.wall, panel: k, role }
}

/** { wall, point, object } of the wall pick surface under the pointer, or null. */
function pickHit(e) {
  if (!picks) return null
  const r = renderer.domElement.getBoundingClientRect()
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
  raycaster.setFromCamera(ndc, camera)
  // the house context mesh is wider than the house wall: it also selects the house wall
  const house = model?.getObjectByName('house-wall')
  const houseMesh = house && house.visible ? house : null
  const houseIdx = plan.value.walls.findIndex((w) => w.house)
  const targets = houseMesh && houseIdx >= 0 ? [...picks.children, houseMesh] : picks.children
  const hit = raycaster.intersectObjects(targets, false)[0]
  if (!hit) return null
  if (hit.object === houseMesh) return { wall: houseIdx, point: null, object: hit.object }
  // the roof hides the walls under it: a nearer roof hit wins
  const roof = model?.getObjectByName('roof')
  if (roof) {
    const roofHit = raycaster.intersectObject(roof, true).find((h) => h.object.visible)
    if (roofHit && roofHit.distance < hit.distance - 0.5) return null
  }
  return { wall: hit.object.userData.wallIndex, point: hit.point, object: hit.object }
}

const CLICK_SLOP_PX = 5
let down = null
function onPointerDown(e) {
  if (walk?.active) return (down = null) // walking: walkTour.js has the pointer
  down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null
}
function onPointerUp(e) {
  if (!down || e.button !== 0) return
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y)
  down = null
  if (moved > CLICK_SLOP_PX) return // orbit drag, not a click
  if (copy.state.active) return // copy formatting mode: only its apply buttons act
  if (e.shiftKey) {
    if (isolated.value) return exitIsolation() // Shift+click again leaves the isolation, like Esc
    const mesh = pickComponent(e)
    if (mesh) isolate(componentKey(mesh), { frame: true })
    return
  }
  if (isolated.value) return // wall selection is off while a component is isolated
  if (canvasUi.value && partAtPointer(e)) return emit('part', partAtPointer(e)) // the roof / floor have no selection of their own
  applyDrill(drillClick(selection.value, drillHitAt(e), e.ctrlKey || e.metaKey))
}
// Double-click drills down: wall -> panel -> row (see sunroom/drill.js)
function onDoubleClick(e) {
  if (walk?.active) return
  if (e.shiftKey || isolated.value || copy.state.active) return
  applyDrill(drillDoubleClick(selection.value, drillHitAt(e)))
}
// ---------------------------------------------------------------------------
// Hover: while Shift is held, the component under the cursor (what Shift+click would isolate)
// is highlighted. Visual only.
// ---------------------------------------------------------------------------
let hoverKey = null
let lastPointer = null // { clientX, clientY } of the last move over the canvas
let shiftDown = false
let hoverQueued = false

function setHover(key) {
  if (key === hoverKey) return
  hoverKey = key
  applySelection()
}
function updateHover() {
  if (!renderer || !lastPointer || walk?.active) return
  if (copy.state.active) return clearHoverForCopy() // copy formatting mode: no hover tints / tabs / grips
  const mesh = shiftDown ? pickComponent(lastPointer) : null
  setHover(mesh ? componentKey(mesh) : null)
  setHoverCell(shiftDown || isolated.value ? null : hoverCellAt(lastPointer))
  const over = shiftDown ? !!mesh : !isolated.value && pickAt(lastPointer) >= 0
  renderer.domElement.style.cursor = over ? 'pointer' : ''
}
function onPointerMove(e) {
  if (walk?.active) return
  shiftDown = e.shiftKey
  if (e.buttons) {
    // orbit / pan drag: no hover feedback
    setHover(null)
    setHoverCell(null)
    return
  }
  lastPointer = { clientX: e.clientX, clientY: e.clientY }
  if (hoverQueued) return
  hoverQueued = true
  requestAnimationFrame(() => {
    hoverQueued = false
    updateHover()
  })
}
function onPointerLeave() {
  lastPointer = null
  setHover(null)
  setHoverCell(null)
}

// ---------------------------------------------------------------------------
// Multi-select in 3D, as in the elevation (sunroom/drill.js; visual only). Every wall with a
// panel layout has hover tabs: one above each panel (selects it) and one left of the wall per
// row band (selects that row on every panel). They appear while their panel / row is hovered,
// on any wall: a tab on a wall that is not selected selects that wall and the panel / row in
// one click. Ctrl + click adds / removes, on the selected walls or on another wall (which joins
// the selection, drill.js). On every selected wall the panel / row under the pointer is also
// previewed (what a click would select: the row at row level, otherwise the panel). Tab
// positions come from the layout openings and rails, like the elevation.
// ---------------------------------------------------------------------------
let hoverCell = null // { wall, panel, role } under the pointer (any wall with panels)
let tabPreview = null // selection-shaped: what the hovered tab would select
let tabs = null // THREE.Group: one child group of CSS2D tab buttons per wall
let tabsFor = null // the layout the tabs were built for
let tabEls = [] // { el, wall, kind: 'col' | 'row', k, band }
const tabOffset = new THREE.Vector3()
const TAB_OUT_IN = 3 // in front of the wall's exterior line, inches
const TAB_COL_UP_IN = 7 // panel tabs: above the panel top
const TAB_ROW_S_IN = -9 // row tabs: left of the wall's start (seen from outside)
const TAB_ROW_GAP_IN = 9 // row tabs: least height between two tabs

function hoverCellAt(e) {
  const h = drillHitAt(e)
  return h && h.wall >= 0 && h.panel >= 0 ? { wall: h.wall, panel: h.panel, role: h.role } : null
}
function setHoverCell(cell) {
  if (cell?.wall === hoverCell?.wall && cell?.panel === hoverCell?.panel && cell?.role === hoverCell?.role) return
  hoverCell = cell
  updateTabs()
  applySelection()
}
function setTabPreview(sel) {
  tabPreview = sel
  applySelection()
}
/**
 * Preview: { wall, test } — the hovered tab's selection (any wall), else, on a selected wall (any
 * wall of a multi-wall selection), what a click on the hovered cell would act on. null = nothing
 * previewed.
 */
function previewMatcher() {
  if (isolated.value) return null
  if (tabPreview) return { wall: tabPreview.wall, test: selectionMatcher(tabPreview) }
  const s = selection.value
  if (s.wall < 0 || !hoverCell || !partOf(s, hoverCell.wall)) return null
  const w = hoverCell.wall
  const cell = { panel: hoverCell.panel, role: hoverCell.role }
  const sel = drillLevel(s) === 'row' && cell.role ? makeSelection(w, [], [cell]) : makeSelection(w, [cell.panel])
  return { wall: w, test: selectionMatcher(sel) }
}

function disposeTabs() {
  if (tabs) {
    scene.remove(tabs)
    tabs.traverse((o) => o.isCSS2DObject && o.element.remove())
  }
  tabs = null
  tabsFor = null
  tabEls = []
  tabPreview = null
}
function tabButton(kind, label) {
  const el = document.createElement('button')
  el.type = 'button'
  el.className = `tab3d ${kind}`
  el.title = label
  el.setAttribute('aria-label', label)
  el.innerHTML = '<span class="material-icons" aria-hidden="true">drag_indicator</span>'
  el.addEventListener('pointerdown', (e) => e.stopPropagation())
  el.addEventListener('dblclick', (e) => e.stopPropagation())
  el.addEventListener('pointerleave', () => setTabPreview(null))
  return el
}
const tabAdditive = (e) => e.ctrlKey || e.metaKey || e.shiftKey
/**
 * Selection a tab click starts from: the current one (Ctrl adds to it, on this wall or, from
 * another wall, as a new part of a multi-wall selection; drill.js selectColumn / selectRow take the
 * tab's wall); without Ctrl, that wall alone.
 */
function tabBase(wall, e) {
  const s = selection.value
  return tabAdditive(e) || s.wall === wall ? { base: s, additive: tabAdditive(e) } : { base: makeSelection(wall), additive: false }
}
/** Build the tabs of every wall with panels (only when the layout changed); otherwise refresh their state. */
function syncTabs() {
  if (tabsFor === props.layout) return updateTabs()
  disposeTabs()
  if (hoverCell) setHoverCell(null) // it belonged to the previous layout
  const spec = props.layout.spec
  tabs = new THREE.Group()
  tabs.name = 'selection-tabs'
  for (const lw of props.layout.walls) {
    if (plan.value.walls[lw.index]?.house || !lw.panels.length) continue
    const wi = lw.index
    const g = new THREE.Group()
    g.userData.wallIndex = wi
    tabs.add(g)
    // wall-local (s, height) -> world, just outside the exterior line (layout.wallPoint with d < 0)
    const at = (sv, z) =>
      new THREE.Vector3(lw.origin.x + lw.right.x * sv - lw.inward.x * TAB_OUT_IN, z, lw.origin.y + lw.right.y * sv - lw.inward.y * TAB_OUT_IN)
    const add = (el, pos, info) => {
      const o = new CSS2DObject(el)
      o.position.copy(pos)
      g.add(o)
      tabEls.push({ el, wall: wi, ...info })
    }
    lw.panels.forEach((p, k) => {
      const el = tabButton('col', `${lw.name} wall · select panel ${k + 1} · Ctrl + click to add or remove it`)
      el.addEventListener('click', (e) => {
        const { base, additive } = tabBase(wi, e)
        applyDrill(selectColumn(base, k, additive, wi))
      })
      el.addEventListener('pointerenter', () => setTabPreview(makeSelection(wi, [k])))
      const top = Math.max(panelTopAt(lw, p.s0, spec), panelTopAt(lw, p.s1, spec))
      add(el, at((p.s0 + p.s1) / 2, top + TAB_COL_UP_IN), { kind: 'col', k })
    })
    // row bands at their row on the leftmost panel that has them, kept apart
    const bands = rowBands(lw, spec)
      .map((b) => {
        const row = panelRows(lw, lw.panels[b.cells[0].panel], spec).rows.find((r) => r.role === b.role)
        return { ...b, z: (row.z0 + (row.top0 + row.top1) / 2) / 2 }
      })
      .sort((a, b) => a.z - b.z)
    for (let j = 1; j < bands.length; j++) bands[j].z = Math.max(bands[j].z, bands[j - 1].z + TAB_ROW_GAP_IN)
    for (const b of bands) {
      const el = tabButton('row', `${lw.name} wall · select every ${b.label.toLowerCase()} row (${b.cells.length}) · Ctrl + click to add or remove them`)
      el.addEventListener('click', (e) => {
        const { base, additive } = tabBase(wi, e)
        applyDrill(selectRow(base, b.cells, additive, wi))
      })
      el.addEventListener('pointerenter', () => setTabPreview(makeSelection(wi, [], b.cells)))
      add(el, at(TAB_ROW_S_IN, b.z), { kind: 'row', band: b })
    }
  }
  scene.add(tabs)
  tabsFor = props.layout
  updateTabs()
  updateOverlays()
}
/** Tab states: shown while their panel / row is hovered, highlighted while all of it is selected (on any selected wall). */
function updateTabs() {
  if (!tabs) return
  const s = selection.value
  const lv = drillLevel(s)
  const h = hoverCell
  for (const t of tabEls) {
    const mine = partOf(s, t.wall) // this tab's wall's part of the selection, or null
    const on =
      !!mine &&
      (t.kind === 'col'
        ? lv === 'panel' && mine.panels.includes(t.k)
        : lv === 'row' && t.band.cells.every((c) => isCellSelected(mine, c.panel, c.role)))
    const over = !!h && h.wall === t.wall
    const show = over && (t.kind === 'col' ? h.panel === t.k : h.role === t.band.role)
    t.el.classList.toggle('on', on)
    t.el.classList.toggle('show', show)
  }
  updateGrips()
}

// ---------------------------------------------------------------------------
// Resize grips in 3D: the same edits as the elevation's grips (sunroom/useResizeGrips.js: panel
// widths at a joint, knee / transom rail heights; validated, previewed live, one undo step per
// drag, Esc cancels). Only on the selected wall: an arrow button on every joint between two
// panels (drag along the wall) and on every knee / transom rail (drag up / down), shown while the
// panel next to them is hovered. A drag is measured on the wall's plane just outside the wall,
// so the grip follows the pointer whatever the camera angle. Positions come from the layout.
// ---------------------------------------------------------------------------
const resizeMsg = ref('') // why the last resize was refused
let resizeMsgTimer = 0
function sayResize(msg) {
  resizeMsg.value = msg
  clearTimeout(resizeMsgTimer)
  if (msg) resizeMsgTimer = setTimeout(() => (resizeMsg.value = ''), 6000)
}
/** The selected wall's layout, when it has panels to resize (not the house wall). */
function gripWallLayout() {
  const w = selection.value.wall
  if (w < 0 || plan.value.walls[w]?.house) return null
  // Several walls selected: no grips. A grip drag resizes one wall (a joint, or a rail on that
  // wall's selected panels); with other walls in the selection it would look as if the drag
  // applied to all of them, and it cannot (each wall's sizes come from its own run). Select
  // panels on one wall to drag; the fields in the elevation apply to every selected wall.
  if (isMultiWall(selection.value)) return null
  const lw = props.layout.walls.find((x) => x.index === w)
  return lw && lw.panels.length ? lw : null
}
const rz = useResizeGrips({
  wall: gripWallLayout,
  spec: () => props.layout.spec,
  unit: () => unit.value,
  selected: () => selectedPanels(selection.value),
  onStart: () => sayResize(''),
  onError: sayResize,
})

let grips = null // THREE.Group of CSS2D grip buttons for the selected wall
let gripEls = [] // { el, obj, key, kind, k, name, s, z }
let gripSig = '' // which grips exist; positions are only updated while it stays the same (a drag rebuilds the layout every move)
let gripWall = -1
const gripOffset = new THREE.Vector3()
const gripPlane = new THREE.Plane()
const gripNormal = new THREE.Vector3()
const gripHit = new THREE.Vector3()

/** Wall-local (s, height) -> world, just outside the exterior line (the same spot the tabs use). */
function outsidePoint(lw, s, z, out = new THREE.Vector3()) {
  return out.set(lw.origin.x + lw.right.x * s - lw.inward.x * TAB_OUT_IN, z, lw.origin.y + lw.right.y * s - lw.inward.y * TAB_OUT_IN)
}
function gripSpecs(lw, spec) {
  const out = []
  lw.panels.forEach((p, k) => {
    const next = lw.panels[k + 1]
    if (next && !(p.door && next.door)) {
      const top = Math.min(panelTopAt(lw, p.s1, spec), panelTopAt(lw, next.s0, spec))
      out.push({ key: `j${k}`, kind: 'joint', k, s: (p.s1 + next.s0) / 2, z: top / 2 })
    }
    for (const r of panelRows(lw, p, spec).rails) {
      if (r.name in RAIL_FIELD) out.push({ key: `r${k}${r.name}`, kind: 'rail', k, name: r.name, s: (p.s0 + p.s1) / 2, z: (r.z0 + r.z1) / 2 })
    }
  })
  return out
}
/** Point on the wall plane under the pointer, as wall-local (s, z); null when the ray misses it. */
function wallCoords(ev, lw) {
  const r = renderer.domElement.getBoundingClientRect()
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1)
  raycaster.setFromCamera(ndc, camera)
  gripNormal.set(lw.inward.x, 0, lw.inward.y)
  gripPlane.setFromNormalAndCoplanarPoint(gripNormal, outsidePoint(lw, 0, 0, gripHit).add(grips.position))
  if (!raycaster.ray.intersectPlane(gripPlane, gripHit)) return null
  gripHit.sub(grips.position) // undo the exploded-view offset
  return { s: (gripHit.x - lw.origin.x) * lw.right.x + (gripHit.z - lw.origin.y) * lw.right.y, z: gripHit.y }
}
/** How far the pointer has moved since the drag began, in wall inches. */
function measureGrip(e) {
  const lw = gripWallLayout()
  const start = lw && grips ? wallCoords(e, lw) : null
  if (!start) return () => null
  return (ev) => {
    const p = wallCoords(ev, lw)
    return p ? { dx: p.s - start.s, dz: p.z - start.z } : null
  }
}
/** Double-headed arrow (line + open heads), up / down for a rail, left / right for a joint. */
const GRIP_ARROW_D = 'M0,-7 V7 M-4,-3 L0,-7 L4,-3 M-4,3 L0,7 L4,3'
const gripArrowSvg = (horizontal) =>
  `<svg class="grip3d-arrow" viewBox="-10 -10 20 20" width="20" height="20" aria-hidden="true"><path d="${GRIP_ARROW_D}"${horizontal ? ' transform="rotate(90)"' : ''}/></svg>`
function gripButton(g) {
  const el = document.createElement('button')
  el.type = 'button'
  el.className = `grip3d ${g.kind}`
  el.innerHTML = `${gripArrowSvg(g.kind === 'joint')}<span class="grip3d-val"></span>`
  el.setAttribute('aria-label', g.kind === 'joint' ? `Resize panels ${g.k + 1} and ${g.k + 2}` : `Move the ${RAIL_LABEL[g.name].toLowerCase()} of panel ${g.k + 1}`)
  el.addEventListener('pointerdown', (e) => {
    e.stopPropagation() // not an orbit drag
    e.preventDefault()
    if (g.kind === 'joint') rz.beginJoint(e, g.k, measureGrip(e))
    else rz.beginRail(e, g.k, g.name, measureGrip(e))
  })
  el.addEventListener('keydown', (e) => (g.kind === 'joint' ? rz.keyJoint(e, g.k) : rz.keyRail(e, g.k, g.name)))
  el.addEventListener('click', (e) => e.stopPropagation())
  el.addEventListener('dblclick', (e) => {
    e.stopPropagation()
    if (g.kind === 'joint') rz.resetJoint(g.k)
    else rz.resetRail(g.k, g.name)
  })
  return el
}
function disposeGrips() {
  if (grips) {
    scene.remove(grips)
    grips.traverse((o) => o.isCSS2DObject && o.element.remove())
  }
  grips = null
  gripEls = []
  gripSig = ''
  gripWall = -1
}
/** Build / refresh the grips of the selected wall (call after the layout or the selection changed). */
function syncGrips() {
  const lw = gripWallLayout()
  const list = lw ? gripSpecs(lw, props.layout.spec) : []
  const sig = lw ? `${lw.index}|${list.map((g) => g.key).join(',')}` : ''
  if (grips && sig === gripSig) {
    // same grips, new sizes: move each one to where the new layout puts it (a joint moves with the
    // panel widths, a rail with its height)
    const at = new Map(list.map((g) => [g.key, g]))
    for (const g of gripEls) {
      const n = at.get(g.key)
      if (!n) continue
      g.s = n.s
      g.z = n.z
      outsidePoint(lw, g.s, g.z, g.obj.position)
    }
    return updateGrips()
  }
  disposeGrips()
  if (!lw || !list.length) return
  grips = new THREE.Group()
  grips.name = 'resize-grips'
  gripWall = lw.index
  gripSig = sig
  for (const g of list) {
    const obj = new CSS2DObject(gripButton(g))
    outsidePoint(lw, g.s, g.z, obj.position)
    grips.add(obj)
    gripEls.push({ ...g, el: obj.element, obj })
  }
  scene.add(grips)
  updateGrips()
  updateOverlays()
}
/** Grip states: shown while the panel next to them is hovered; the one being dragged stays up. */
function updateGrips() {
  if (!grips) return
  const h = hoverCell
  const dragId = rz.drag.value?.id
  for (const g of gripEls) {
    const over = !!h && h.wall === gripWall
    const show = over && (g.kind === 'joint' ? h.panel === g.k || h.panel === g.k + 1 : h.panel === g.k)
    g.el.classList.toggle('show', show)
    g.el.classList.toggle('drag', dragId === g.key)
    g.el.title = g.kind === 'joint' ? rz.jointTitle(g.k) : rz.railTitle(g.k, g.name)
  }
}
// the size read-out lives inside the grip being dragged
watch(rz.readout, (r) => {
  for (const g of gripEls) {
    const mine = !!r && r.id === g.key
    g.el.querySelector('.grip3d-val').textContent = mine ? r.text : ''
    g.el.classList.toggle('error', mine && r.error)
  }
  updateGrips()
})
// ---------------------------------------------------------------------------
// ---- copy formatting mode (sunroom/copyFormat.js + useCopyFormat.js; UI only) ----
// Normal mode: an icon-only copy button at the centre of the selected cell when the selection is
// copyable (one panel, or one cell of one panel: the whole panel's configuration is copied).
// Copy mode: the normal selection is off (clicks, double-clicks, hover tints, selection tabs,
// resize grips) and every panel the copied configuration can be pasted onto (pasteTargets: the
// real paste works and changes something), on every wall, gets an icon-only apply button at the
// centre of its main cell; its tooltip says what will change, a click pastes (one undo step).
// Panels it cannot go on get no mark. The copied cell shows an icon-only "Copied" badge, a pasted
// panel a brief check. Done (top bar) or Esc ends the mode.
// Positions are cell centres from the layout openings and panelRows, like the tabs; nothing is
// read from the 3D geometry.
// ---------------------------------------------------------------------------
const copy = useCopyFormat()
const copyState = copy.state
const copyOk = computed(() => copy.targets.value.length)
/** What the selection would copy, or null (sunroom/copyFormat.js). */
const copySrc = computed(() => (copyState.active ? null : copySourceOf(selection.value, plan.value, props.layout, props.layout.spec)))
let copyMarks = null // THREE.Group: one child group of CSS2D buttons per wall (travels with its wall)
const copyOffset = new THREE.Vector3()

function clearHoverForCopy() {
  setHover(null)
  setHoverCell(null)
  if (tabPreview) setTabPreview(null)
  if (renderer) renderer.domElement.style.cursor = ''
}
/** Wall-local centre (s, z) of cell { panel k, role } of laid-out wall lw (panelRows), or null. */
function cellCentre(lw, k, role) {
  const p = lw?.panels[k]
  const row = p && panelRows(lw, p, props.layout.spec).rows.find((r) => r.role === role)
  return row ? { s: (p.s0 + p.s1) / 2, z: (row.z0 + (row.top0 + row.top1) / 2) / 2 } : null
}
/** Icon-only round button; `label` is its accessible name, `title` its hover tooltip. */
function copyButton(kind, icon, label, title = label) {
  const el = document.createElement('button')
  el.type = 'button'
  el.className = `copy3d ${kind}`
  el.title = title
  el.setAttribute('aria-label', label)
  el.innerHTML = `<span class="material-icons" aria-hidden="true">${icon}</span>`
  el.addEventListener('pointerdown', (e) => e.stopPropagation())
  el.addEventListener('dblclick', (e) => e.stopPropagation())
  return el
}
function disposeCopyMarks() {
  if (copyMarks) {
    scene.remove(copyMarks)
    copyMarks.traverse((o) => o.isCSS2DObject && o.element.remove())
  }
  copyMarks = null
}
/** Rebuild the copy buttons / apply marks (selection, layout or mode changed). */
function syncCopyMarks() {
  if (!scene) return
  disposeCopyMarks()
  const root = new THREE.Group()
  root.name = 'copy-format'
  const byWall = new Map()
  const wallName = (i) => props.layout.walls.find((w) => w.index === i)?.name ?? ''
  const add = (cell, el, onClick) => {
    const lw = props.layout.walls.find((w) => w.index === cell.wall)
    const c = cellCentre(lw, cell.panel, cell.role)
    if (!c) return
    if (!byWall.has(cell.wall)) {
      const g = new THREE.Group()
      g.userData.wallIndex = cell.wall
      byWall.set(cell.wall, g)
      root.add(g)
    }
    if (onClick) {
      el.addEventListener('click', (e) => {
        e.stopPropagation()
        onClick()
      })
    }
    const o = new CSS2DObject(el)
    outsidePoint(lw, c.s, c.z, o.position)
    byWall.get(cell.wall).add(o)
  }
  const src = copyState.source
  if (!copyState.active) {
    const s = copySrc.value
    if (s) {
      const tip = `Copy this panel's formatting\n${s.label}${s.widthNote ? `\n${s.widthNote}` : ''}`
      add(s, copyButton('start', 'content_copy', "Copy this panel's formatting", tip), () => copy.start(s))
    }
  } else if (src) {
    add(src, copyButton('src', 'content_copy', `Copied: ${src.label}`))
    for (const t of copy.targets.value) {
      const tip = `${wallName(t.wall)} wall, ${t.title}`
      add(t, copyButton('apply', 'check', `Paste here: ${tip}`, tip), () => copy.paste(t))
    }
    if (copyState.last) add(copyState.last, copyButton('done', 'check_circle', 'Pasted'))
  }
  scene.add(root)
  copyMarks = root
  updateOverlays()
}
/** Called from updateOverlays: hide the normal tabs / grips in copy mode; marks follow their walls. */
function updateCopyOverlay() {
  if (copyState.active) {
    if (tabs) tabs.visible = false
    if (grips) grips.visible = false
  }
  if (!copyMarks) return
  copyMarks.visible = !isolated.value && !!layers.value.walls
  if (model) for (const g of copyMarks.children) g.position.copy(wallExplodeOffset(model, g.userData.wallIndex, explodeT, copyOffset))
}
watch(
  () => copyState.active,
  (on) => {
    if (on) clearHoverForCopy()
    else if (lastPointer) updateHover()
  },
)
watch([() => props.layout, copySrc, () => copyState.active, () => copyState.last, copy.targets], syncCopyMarks)

// ---- quick cell type: an anchor at the one selected cell, which the wall drawing (WallElevation)
// fills with a small type dropdown (same edits as its side panel). Placed like the copy button,
// from the layout's cell centre (cellCentre), never from the 3D geometry. View only. ----
const cellPopEl = document.createElement('div')
cellPopEl.className = 'cell-pop'
let cellPop = null // CSS2DObject holding cellPopEl
const cellPopBase = new THREE.Vector3()
const cellPopOffset = new THREE.Vector3()
function syncCellPop() {
  if (!scene) return
  if (!cellPop) {
    cellPop = new CSS2DObject(cellPopEl)
    cellPop.name = 'cell-pop'
    scene.add(cellPop)
  }
  const sel = selection.value
  const one = drillLevel(sel) === 'row' && sel.cells.length === 1 && !isMultiWall(sel)
  const lw = one ? props.layout.walls.find((w) => w.index === sel.wall) : null
  const c = lw ? cellCentre(lw, sel.cells[0].panel, sel.cells[0].role) : null
  cellPop.userData.on = !!c
  cellPop.userData.wallIndex = sel.wall
  if (c) outsidePoint(lw, c.s, c.z, cellPopBase)
  updateOverlays()
}
/** Called from updateOverlays: follows its wall in the exploded view, hidden where tabs are. */
function updateCellPop() {
  if (!cellPop) return
  cellPop.visible = !!cellPop.userData.on && !isolated.value && !!layers.value.walls && !copyState.active
  if (cellPop.visible) {
    cellPop.position.copy(cellPopBase)
    if (model) cellPop.position.add(wallExplodeOffset(model, cellPop.userData.wallIndex, explodeT, cellPopOffset))
  }
}
watch([() => props.layout, selection], syncCellPop)
// the mode belongs to this view: leaving the 3D view or unmounting ends it
watch(
  () => props.active,
  (a) => {
    if (!a && copyState.active) copy.stop()
  },
)
onBeforeUnmount(() => {
  if (copyState.active) copy.stop()
  if (scene) disposeCopyMarks()
})

function onKeyDown(e) {
  if (walk?.active && props.active) {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName ?? '') || e.target?.isContentEditable
    if (e.key === 'Escape') return exitTour()
    if (!typing && walk.keyDown(e)) e.preventDefault()
    return // walking: selection keys are off
  }
  if (e.key === 'Escape' && props.active && copy.state.active) return copy.stop() // ends copy formatting mode, nothing else
  if (e.key === 'Escape' && props.active) {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName ?? '')
    if (isolated.value) exitIsolation()
    else if (!typing && drillLevel(selection.value) !== 'none') applyDrill(drillUp(selection.value))
  }
  if (e.key === 'Shift' && !shiftDown && props.active) {
    shiftDown = true
    updateHover()
  }
}
function onKeyUp(e) {
  walk?.keyUp(e)
  if (e.key === 'Shift') {
    shiftDown = false
    updateHover()
  }
}
function onBlur() {
  walk?.releaseAll() // keys released outside the window never send keyup here
  shiftDown = false // a Shift released outside the window never sends keyup here
  setHover(null)
}

// ---------------------------------------------------------------------------
// Component isolation (Shift+click) — visual only. A component is one built mesh, or the meshes
// sharing userData.component (a roof panel's skins + foam). The info shown is identification
// only (names, part codes, wall/panel numbers); no dimensions are read from the geometry.
// ---------------------------------------------------------------------------
const isolated = ref(null) // { key, title, part, where } | null
let isolatedMeshes = []
let savedView = null // camera before isolating, restored on exit

/** Top-level group under the model ('wall-2', 'corner-3', 'roof'), or '' for direct meshes. */
function topGroupOf(o) {
  let q = o
  while (q.parent && q.parent !== model) q = q.parent
  return q === o ? '' : q.name
}
function componentKey(mesh) {
  return `${topGroupOf(mesh)}/${mesh.userData.component ?? mesh.name}`
}
function isShown(o) {
  for (let q = o; q; q = q.parent) if (!q.visible) return false
  return true
}

function pickComponent(e) {
  if (!model) return null
  const r = renderer.domElement.getBoundingClientRect()
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
  raycaster.setFromCamera(ndc, camera)
  // the raycaster ignores visibility: skip hidden meshes (isolation) and the house context
  const hit = raycaster.intersectObject(model, true).find((h) => h.object.isMesh && !h.object.userData.context && isShown(h.object))
  return hit ? hit.object : null
}

const PART_NAMES = [
  [/^p\d+-left-male$/, 'Left male'],
  [/^p\d+-right-male$/, 'Right male'],
  [/^p\d+-right-female$/, 'Right female'],
  [/^p\d+-receiver-bottom$/, 'Bottom receiver'],
  [/^p\d+-receiver-top$/, 'Top receiver'],
  [/^p\d+-knee-rail$/, 'Knee rail'],
  [/^p\d+-header-rail$/, 'Header rail'],
  [/^p\d+-transom-rail$/, 'Transom rail'],
  [/^p\d+-door-header-rail$/, 'Door header'],
  [/^p\d+-gs-/, 'Glass stop'],
  [/^p\d+-(door|sash)-handle$/, 'Handle (visual)'],
  [/^p\d+-glass-/, 'Glass (visual)'],
  [/^p\d+-sash/, 'Sash (visual)'],
  [/^p\d+-door-leaf$/, 'Door leaf (visual)'],
  [/^p\d+-solid-infill$/, 'Solid infill (visual)'],
  [/^bottom-channel$/, 'Bottom channel'],
  [/^top-channel$/, 'Top channel'],
  [/^wall-channel-left$/, 'Wall channel (left)'],
  [/^wall-channel-right$/, 'Wall channel (right)'],
  [/^corner-post$/, 'Corner post'],
  [/^inside-corner$/, 'Inside corner'],
  [/^corner-skin-45$/, '45° corner skin (AS35877)'],
  [/^corner-clip-45$/, '45° corner inside clip'],
  [/^gutter$/, 'Gutter'],
  [/^back-channel$/, 'Roof back channel'],
  [/^fascia-left$/, 'Fascia (left)'],
  [/^fascia-right$/, 'Fascia (right)'],
  [/^gutter-(left|right)$/, 'Gutter'],
  [/^fascia-front-left$/, 'Front fascia (left)'],
  [/^fascia-front-right$/, 'Front fascia (right)'],
  [/^ridge-cap$/, 'Ridge cap (visual stand-in)'],
  [/^wedge-wall-\d+$/, 'Wood wedge'],
  [/^floor-joist$/, 'Floor joist, 2x10'],
  [/^floor-end-joist$/, 'Doubled end joist, 2x10'],
  [/^floor-ledger$/, 'Ledger, 2x10'],
  [/^floor-beam$/, 'Beam, 3-ply 2x10'],
  [/^floor-blocking$/, 'Blocking, 2x10'],
  [/^floor-hanger$/, 'Joist hanger'],
  [/^floor-anchor$/, 'Ledger anchor'],
  [/^floor-(pile|pile-below|helix|saddle)$/, 'Helical pile + saddle bracket'],
  [/^floor-subfloor$/, 'Subfloor sheet, 5/8" T&G plywood'],
  [/^floor-finish$/, 'Oak click finish floor'],
  [/^floor-batt$/, 'Bay insulation'],
  [/^floor-rigid$/, 'Rigid insulation, 1"'],
  [/^floor-soffit$/, 'Soffit board, 1/2"'],
]
const fmtRoofDim = (v) => `${parseFloat(v.toFixed(3))}"`
function describe(mesh) {
  const u = mesh.userData
  const group = topGroupOf(mesh)
  let title = PART_NAMES.find(([re]) => re.test(mesh.name))?.[1] ?? mesh.name
  const half = u.roofSide ? ` (${u.roofSide} half)` : ''
  if (u.roofPanel) title = `Roof panel ${u.roofPanel}${half}${u.partial ? ' (partial)' : ''}`
  else if (u.seamAfter) title = `Roof seam ${u.seamAfter}${half}`
  const where = []
  const wm = /^wall-(\d+)$/.exec(group)
  if (wm) where.push(`Wall ${Number(wm[1]) + 1}`)
  if (u.panel) where.push(`Panel ${u.panel}`)
  if (group.startsWith('corner-')) where.push('Corner')
  if (group === 'floor') where.push('Floor')
  if (group === 'roof') where.push(u.panelWidth ? `${fmtRoofDim(u.panelWidth)} wide × ${fmtRoofDim(u.panelLength)} long × ${fmtRoofDim(u.panelDepth)} deep` : 'Roof')
  return { title, part: u.part ?? null, where: where.join(' · ') }
}

/** Show only the meshes of `key`. Returns false (and changes nothing) if none exist. */
function isolate(key, { frame = false } = {}) {
  if (!model) return false
  const meshes = []
  model.traverse((o) => o.isMesh && componentKey(o) === key && meshes.push(o))
  if (!meshes.length) return false
  if (!isolated.value) savedView = { position: camera.position.clone(), target: controls.target.clone() }
  isolatedMeshes = meshes
  applyVisibility()
  isolated.value = { key, ...describe(meshes[0]) }
  buildIsoDims()
  updateOverlays()
  if (frame) frameObjects(meshes, true)
  return true
}

function exitIsolation() {
  if (!isolated.value) return
  disposeIsoDims()
  isolatedMeshes = []
  applyVisibility()
  isolated.value = null
  updateOverlays()
  if (savedView) flyTo(savedView.position, savedView.target)
  savedView = null
}

// ---------------------------------------------------------------------------
// Layers (sunroom/layers.js) — show / hide roof, walls, floor track, floor. Visual only. An
// isolated component (Shift+click, parts list "View in 3D") is shown even if its layer is hidden.
// ---------------------------------------------------------------------------
// shared with the sidebar's Floor tab when App.vue provides it
const layers = inject('layers3d', null) ?? ref({ ...ALL_LAYERS_ON })
const showLayers = ref(false)
const layersHidden = computed(() => LAYERS.some((l) => !layers.value[l.key]))
const peelValue = computed(() => peelLevel(layers.value))
function toggleLayer(key) {
  layers.value = { ...layers.value, [key]: !layers.value[key] }
}
function soloLayer(key) {
  layers.value = solo(layers.value, key)
}
function onPeel(e) {
  layers.value = peel(Number(e.target.value))
}
function toggleLayersPanel() {
  showLayers.value = !showLayers.value
  if (showLayers.value) {
    showScenery.value = false
    showParts.value = false
    showAr.value = false
    showTime.value = false
  }
}

/**
 * Mesh / ground visibility from the layer toggles, or the isolated component alone.
 * animate: parts that appear drop in and parts that go lift off (sunroom/assemble.js), instead
 * of switching at once (layer changes by the user; a rebuild or isolation switches at once).
 */
function applyVisibility(animate = false) {
  const vis = layers.value
  if (ground) ground.visible = vis.floor && !sceneryObj
  if (shadowCatcher) shadowCatcher.visible = vis.floor && !!sceneryObj
  if (!model) return syncFurnitureVisibility()
  const iso = isolatedMeshes.length > 0
  const want = (o) => (iso ? isolatedMeshes.includes(o) : !!vis[layerOf(topGroupOf(o), o.name)])
  if (!animate || iso || reduceMotion()) {
    finishAssembly()
    model.traverse((o) => {
      if (o.isMesh) o.visible = want(o)
    })
  } else startAssembly(want)
  syncFurnitureVisibility()
  batchesDirty = true // the batches hold only what is shown
  arRevision.value++ // AR shows only what is shown
}
watch(layers, () => {
  applyVisibility(true)
  updateOverlays()
})

// ---- build-up / take-down of layers (sunroom/assemble.js; visual only) ------------------------
// A moving part carries userData.assembleLift: inches it is raised above where the rest of the
// viewer puts it. The lift is taken off at the start of each frame (unliftParts) so explode and
// slider motion see rest positions, and put back after them (stepAssembly).
const assembly = new Map() // mesh -> { dir, delay, from }
let assemblyStart = 0
function liftOf(o) {
  return o.userData.assembleLift ?? 0
}
function setLift(o, lift) {
  o.position.y += lift - liftOf(o)
  o.userData.assembleLift = lift
}
// build order of a layer: the bottom row of the Layers panel goes up first
const buildRank = (key) => LAYERS.length - 1 - LAYERS.findIndex((l) => l.key === key)
function startAssembly(want) {
  const now = performance.now() / 1000
  const t = now - assemblyStart
  const ins = []
  const outs = []
  const consider = (o, w, layer) => {
    const a = assembly.get(o)
    const shownNow = a ? a.dir === 'in' : o.visible // where it is heading
    if (shownNow === w) return
    const fade = layer === 'furniture' // props are not craned in: they fade where they stand
    const travel = fade ? 0 : ASSEMBLE.lift
    // a part already on its way: one on screen turns round at once (it must not hang mid-path
    // waiting for a new turn); one not on screen yet / any more starts afresh or simply stays off
    let now_ = a ? partAt(a, t) : null
    if (now_ && !now_.visible) {
      if (!w) {
        setLift(o, 0)
        if (a.fade) setFade(o, 1, true)
        o.visible = false
        assembly.delete(o)
        return
      }
      now_ = null
    }
    const from = now_ ? now_.lift : w ? travel : 0
    const box = new THREE.Box3().setFromObject(o)
    const c = box.getCenter(new THREE.Vector3())
    ;(w ? ins : outs).push({
      o, from, travel, fade,
      turn: !!now_,
      fromAmount: now_?.amount,
      rank: buildRank(layer), y: box.min.y - liftOf(o), s: c.x + c.z,
    })
  }
  model.updateMatrixWorld(true)
  model.traverse((o) => {
    if (o.isMesh) consider(o, want(o), layerOf(topGroupOf(o), o.name))
  })
  // the staging props move as whole pieces (floor props, ceiling props), only while they are staged
  if (furniture && furnitureStaged()) for (const o of furniture.children) consider(o, furnitureWanted(o), 'furniture')
  if (!ins.length && !outs.length) return
  // parts already moving keep their place in time: re-base them on the new start
  for (const a of assembly.values()) a.delay -= now - assemblyStart
  assemblyStart = now
  for (const [list, dir] of [[ins, 'in'], [outs, 'out']]) {
    const delays = staggerDelays(list, dir)
    list.forEach(({ o, from, travel, fade, fromAmount, turn }, i) => {
      const a = { dir, delay: turn ? 0 : delays[i], from, travel, fade, fromAmount, seconds: fade ? ASSEMBLE.fadeSeconds : undefined }
      assembly.set(o, a)
      setLift(o, from)
      const s = partAt(a, 0)
      o.visible = s.visible
      if (fade) setFade(o, s.amount)
    })
  }
}
/**
 * See-through for a fading prop piece: its meshes get their own transparent copy of the material
 * (the templates' materials are shared) and cast no shadow; amount 1 with clear = true puts the
 * solid material back.
 */
function setFade(o, amount, clear = false) {
  o.traverse((m) => {
    if (!m.isMesh) return
    const u = m.userData
    if (clear) {
      if (!u.solidMat) return
      m.material.dispose()
      m.material = u.solidMat
      m.castShadow = u.solidCast
      delete u.solidMat
      return
    }
    if (!u.solidMat) {
      u.solidMat = m.material
      u.solidCast = m.castShadow
      m.material = m.material.clone()
      m.material.transparent = true
      m.castShadow = false
    }
    m.material.opacity = u.solidMat.opacity * amount
  })
  invalidateShadows()
}
function unliftParts() {
  for (const o of assembly.keys()) {
    o.position.y -= liftOf(o)
    o.userData.assembleLift = 0
  }
}
function stepAssembly() {
  if (!assembly.size) return
  const t = performance.now() / 1000 - assemblyStart
  let done = true
  for (const [o, a] of assembly) {
    const s = partAt(a, t)
    setLift(o, s.lift)
    o.visible = s.visible
    if (a.fade) setFade(o, s.amount)
    if (!s.done) done = false
  }
  if (done) {
    // every part has settled: drop them back into the batches in one go (syncBatches)
    for (const [o, a] of assembly) {
      setLift(o, 0)
      if (a.fade) setFade(o, 1, true)
    }
    assembly.clear()
    batchesDirty = true
    arRevision.value++
    syncFurnitureVisibility()
  }
}
/** Put every moving part where it is heading, at once. */
function finishAssembly() {
  if (!assembly.size) return
  for (const [o, a] of assembly) {
    setLift(o, 0)
    if (a.fade) setFade(o, 1, true)
    o.visible = a.dir === 'in'
  }
  assembly.clear()
  batchesDirty = true
}

// ---------------------------------------------------------------------------
// Furniture staging (sunroom/furnish.js + public/props/*.glb). VISUAL ONLY: a separate group, not
// part of `model`, so it is never picked, isolated, exploded, matched to the parts list or drawn
// in the PDF. Placement comes from the layout's numbers; the only thing read from the 3D scene is
// the roof underside a ceiling prop hangs from (visual consuming visual). Hidden while a part is
// isolated or the view is exploded; ceiling props also hide with the roof layer.
// ---------------------------------------------------------------------------
const INCH_PER_M = 39.3701 // props are authored in metres; the scene is in inches
const showFurniture = computed(() => !!layers.value.furniture) // the Furniture layer (sunroom/layers.js)
const furnitureState = ref('idle') // idle | loading | ready | error
let furniture = null // THREE.Group of the placed props
let unmounted = false
const propTemplates = new Map() // id -> prepared template (scaled to inches)

function toggleFurniture() {
  toggleLayer('furniture') // animated like any layer (watch(layers))
}

/**
 * Template of one prop: scaled to inches. A ceiling prop is recentred on the vertices of its
 * very top (canopy / hook ring), so its origin is the mounting point whatever the file's x/z
 * origin is (int_ceiling_fan as delivered has its canopy 56 mm off the origin).
 */
function prepareProp(id, root) {
  root.updateMatrixWorld(true)
  if (CEILING_PROPS.includes(id)) {
    const v = new THREE.Vector3()
    let topY = -Infinity
    root.traverse((o) => {
      if (!o.isMesh) return
      const pos = o.geometry.attributes.position
      for (let i = 0; i < pos.count; i++) topY = Math.max(topY, v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).y)
    })
    const top = new THREE.Box3()
    root.traverse((o) => {
      if (!o.isMesh) return
      const pos = o.geometry.attributes.position
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld)
        if (v.y >= topY - 0.005) top.expandByPoint(v)
      }
    })
    if (!top.isEmpty()) {
      const c = top.getCenter(v)
      root.position.x -= c.x
      root.position.y -= topY
      root.position.z -= c.z
    }
  }
  root.traverse((o) => {
    if (!o.isMesh) return
    o.castShadow = id !== 'int_rug' // a 13 mm rug shadow is only acne
    o.receiveShadow = true
  })
  const holder = new THREE.Group()
  holder.name = id
  holder.scale.setScalar(INCH_PER_M)
  holder.add(root)
  return holder
}

/** FNV-1a hash of a byte array (identifies identical embedded images). */
function fnv1a(bytes) {
  let h = 0x811c9dc5
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193)
  return (h >>> 0).toString(16)
}

/**
 * Share one material between props whose glTF materials are the same: same definition (factors,
 * flags, texture slots and samplers) with byte-identical images, and the same three.js-side
 * settings the loader derives per mesh. The prop files each embed their own copy of shared
 * materials (frame_wood, weave_rattan, ...); sharing them lets the staged furniture be drawn in
 * one call per material. A material without loader associations is kept as it is.
 */
async function shareIdenticalMaterials(gltfs) {
  const shared = new Map() // key -> material
  for (const gltf of gltfs) {
    const { parser } = gltf
    const json = parser.json
    const imageKeys = new Map()
    const imageKey = async (i) => {
      if (!imageKeys.has(i)) {
        const im = json.images[i]
        let k = `uri:${im.uri}`
        if (im.bufferView != null) {
          const buf = new Uint8Array(await parser.getDependency('bufferView', im.bufferView))
          k = `${im.mimeType}:${buf.length}:${fnv1a(buf)}`
        }
        imageKeys.set(i, k)
      }
      return imageKeys.get(i)
    }
    // the material definition with every texture reference replaced by what it points at
    const resolve = async (v, key = '') => {
      if (Array.isArray(v)) return Promise.all(v.map((x) => resolve(x)))
      if (!v || typeof v !== 'object') return v
      if (key.endsWith('Texture') && Number.isInteger(v.index)) {
        const t = json.textures[v.index]
        const { index, ...ref } = v
        return { ...ref, sampler: json.samplers?.[t.sampler] ?? null, image: await imageKey(t.source), ext: t.extensions ?? null }
      }
      const out = {}
      for (const k of Object.keys(v).sort()) if (k !== 'name') out[k] = await resolve(v[k], k)
      return out
    }
    const meshes = []
    gltf.scene.traverse((o) => o.isMesh && !Array.isArray(o.material) && meshes.push(o))
    for (const o of meshes) {
      const m = o.material
      const idx = parser.associations.get(m)?.materials
      if (idx == null) continue
      const key = JSON.stringify({
        name: m.name, def: await resolve(json.materials[idx]), type: m.type, side: m.side, transparent: m.transparent,
        alphaTest: m.alphaTest, vertexColors: m.vertexColors, flatShading: m.flatShading, normalScale: m.normalScale?.toArray() ?? null,
      })
      if (!shared.has(key)) shared.set(key, m)
      o.material = shared.get(key)
    }
  }
}

async function loadProps() {
  if (furnitureState.value !== 'idle') return
  furnitureState.value = 'loading'
  const loader = new GLTFLoader()
  const base = import.meta.env.BASE_URL
  const results = await Promise.allSettled(PROP_IDS.map((id) => loader.loadAsync(`${base}props/${id}.glb`).then((g) => [id, g])))
  if (unmounted) return disposePropTemplates(results) // unmounted while loading
  try {
    await shareIdenticalMaterials(results.filter((r) => r.status === 'fulfilled').map((r) => r.value[1]))
  } catch (e) {
    console.warn('[props] materials not shared (furniture drawn per material copy):', e)
  }
  if (unmounted) return disposePropTemplates(results)
  for (const r of results) {
    if (r.status === 'fulfilled') propTemplates.set(r.value[0], prepareProp(r.value[0], r.value[1].scene))
    else console.warn('[props] could not load a prop:', r.reason)
  }
  furnitureState.value = propTemplates.size ? 'ready' : 'error'
  buildFurniture()
}

function disposePropTemplates(results) {
  const roots = results ? results.filter((r) => r.status === 'fulfilled').map((r) => r.value[1].scene) : [...propTemplates.values()]
  for (const root of roots) {
    root.traverse((o) => {
      if (!o.isMesh) return
      o.geometry.dispose()
      for (const m of [o.material].flat()) {
        for (const k of Object.keys(m)) if (m[k]?.isTexture) m[k].dispose()
        m.dispose()
      }
    })
  }
  propTemplates.clear()
}

/** Ceiling height above plan point (x, y): the roof underside of the assembled model, or null. */
const roofRay = new THREE.Raycaster()
roofRay.layers.enable(LOGICAL_LAYER) // the roof's per-member meshes
function roofUndersideAt(x, y, roofMeshes) {
  roofRay.set(new THREE.Vector3(x, 1, y), new THREE.Vector3(0, 1, 0))
  roofRay.far = 2000
  const hit = roofRay.intersectObjects(roofMeshes, false)[0]
  return hit ? hit.point.y : null
}

function disposeFurniture() {
  if (!furniture) return
  scene.remove(furniture)
  disposeMerged(furniture)
  furniture = null
  invalidateShadows()
}

/**
 * Place the props for the current layout, then merge them per material for drawing: one group per
 * mount (floor, ceiling), since the ceiling props hide with the roof layer.
 */
function buildFurniture() {
  finishAssembly() // the roof is measured at rest positions below; old prop pieces leave the map
  disposeFurniture()
  if (!propTemplates.size || !model) return
  const items = planFurniture(props.layout)
  const placed = { floor: new THREE.Group(), ceiling: new THREE.Group() }
  // the roof as assembled (explode offsets off while measuring, then restored)
  const roofMeshes = []
  if (items.some((it) => it.mount === 'ceiling')) {
    applyExplode(model, 0)
    model.updateMatrixWorld(true)
    model.traverse((o) => o.isMesh && topGroupOf(o) === 'roof' && roofMeshes.push(o))
  }
  for (const it of items) {
    const tpl = propTemplates.get(it.id)
    if (!tpl) continue
    let y = it.z
    if (it.mount === 'ceiling') {
      const under = roofUndersideAt(it.x, it.y, roofMeshes)
      if (under == null) continue // no roof above: nothing to hang from
      y = under
    }
    const o = tpl.clone(true)
    o.name = it.key
    o.position.set(it.x, y, it.y)
    o.rotation.order = 'YXZ' // yaw about +Y, then the prop's own tilt
    o.rotation.set(it.tilt ?? 0, it.yaw, 0)
    o.userData = { prop: it.id, mount: it.mount }
    placed[it.mount === 'ceiling' ? 'ceiling' : 'floor'].add(o)
  }
  if (roofMeshes.length) applyExplode(model, explodeT)
  const group = new THREE.Group()
  group.name = 'furniture'
  for (const [mount, g] of Object.entries(placed)) {
    if (!g.children.length) continue
    const merged = mergeStatic(g) // clones share the templates' geometry: nothing to dispose
    merged.name = `furniture-${mount}`
    merged.userData = { mount }
    group.add(merged)
  }
  furniture = group
  scene.add(furniture)
  syncFurnitureVisibility()
}

/** Props are staged at all: not while a part is isolated or the view is exploded. */
const furnitureStaged = () => isolatedMeshes.length === 0 && explodeT === 0
/** A prop piece is wanted by the layers: the Furniture layer, and the roof for ceiling props. */
const furnitureWanted = (o) => !!layers.value.furniture && (o.userData.mount !== 'ceiling' || !!layers.value.roof)
function syncFurnitureVisibility() {
  if (!furniture) return
  invalidateShadows()
  furniture.visible = furnitureStaged()
  for (const o of furniture.children) if (!assembly.has(o)) o.visible = furnitureWanted(o) // a moving piece is shown by stepAssembly
}

// ---------------------------------------------------------------------------
// Parts list (sunroom/cutlist.js). The cut list is numeric (layout + die sections); the viewer
// only displays it: "View in 3D" isolates the row's mesh, and an isolated part shows the row's
// running length and angles plus a dimension line along its long-point edge. Nothing measured
// from the meshes is shown or fed back.
// ---------------------------------------------------------------------------
const showParts = ref(false)
const partsError = ref('')

function toggleParts() {
  showParts.value = !showParts.value
  if (showParts.value) {
    showScenery.value = false
    showLayers.value = false
    showAr.value = false
    showTime.value = false
  }
}

// ---------------------------------------------------------------------------
// Look (sunroom/look.js): finish colour preview. A viewer preference only —
// not part of the plan, the estimate, the parts list or pricing. State lives in useLook (shared
// with App.vue): remembered per browser, and the colours are saved in configuration files. The
// swatches are on the sidebar's Color tab (config/LookSection.vue); the viewer applies them.
// ---------------------------------------------------------------------------
const { look } = useLook()

// AR view (ArPanel.vue + sunroom/arExport.js / arSession.js). VISUAL ONLY: a metre-scaled copy of
// the shown model; nothing is stored or fed back. Built from the assembled model only.
const showAr = ref(false)
const arAutoOpen = inject('arAutoOpen', null) // set by App.vue when the page was opened from a phone link
if (arAutoOpen?.value) {
  showAr.value = true
  arAutoOpen.value = false
}
const arBlocked = computed(() =>
  exploded.value ? 'Collapse the exploded view first.' : isolated.value ? 'Exit the isolated part first.' : '',
)
function toggleArPanel() {
  showAr.value = !showAr.value
  if (showAr.value) {
    showScenery.value = false
    showLayers.value = false
    showParts.value = false
    showTime.value = false
  }
}
function makeArModel(opts) {
  if (!model || explodeT !== 0 || arBlocked.value) return null
  return buildArModel(model, opts)
}
function onArSession(on) {
  arActive = on
  if (!on) lastTime = 0 // no huge first step after the session
}
// closing the panel ends its session (ArPanel unmount); its end event may not arrive after unmount
watch(showAr, (open) => {
  if (!open) onArSession(false)
})
watch(look, (v, old) => {
  if (model && (v.frame !== old.frame || v.roof !== old.roof)) {
    applyFinish(model, v)
    batches.syncMaterials() // batch copies follow the new colours
    clearHighlightMats() // tint clones were made from the old colours
    applySelection()
    arRevision.value++
  }
})

const cutList = computed(() => {
  try {
    return computeCutList(props.layout, SECTIONS_4SEASON)
  } catch (e) {
    // never show a partial list: block it with the reason
    return { ok: false, blocked: `Parts list could not be computed: ${e.message}`, rows: [], notes: [] }
  }
})
const isolatedRow = computed(() => (isolated.value ? cutList.value.rows.find((r) => r.meshKey === isolated.value.key) ?? null : null))
const cutLen = (v) => (unit.value === 'mm' ? formatMm(v) : `${v.toFixed(4)}"`)

function viewPart(row) {
  partsError.value = ''
  if (!isolate(row.meshKey, { frame: true })) partsError.value = `${row.mark} is not in the 3D model.`
}

function exportParts() {
  partsError.value = ''
  try {
    downloadPartsList(cutList.value, props.layout)
  } catch (e) {
    partsError.value = e.message
  }
}

const ISO_DIM_OFFSET_IN = 4 // visual: dimension line distance outside the part
const isoDimMaterial = new THREE.LineBasicMaterial({ color: 0xe0a100, depthTest: false, transparent: true })
let isoDims = null

function disposeIsoDims() {
  if (!isoDims) return
  isoDims.parent?.remove(isoDims)
  isoDims.traverse((o) => {
    if (o.isLineSegments) o.geometry.dispose()
    if (o.isCSS2DObject) o.element.remove()
  })
  isoDims = null
}

/** Dimension of the isolated part, drawn from its cut-list row (visual consumer only). */
function buildIsoDims() {
  disposeIsoDims()
  const row = isolatedRow.value
  if (!row || !isolatedMeshes.length) return
  const w = (p) => new THREE.Vector3(p.x, p.z, p.y) // plan x/y + z up -> world
  const a = w(row.line.from)
  const b = w(row.line.to)
  // offset to the outside of the wall (corners: outside of both walls)
  const outward = new THREE.Vector3()
  const wallOut = (lw) => lw && outward.add(new THREE.Vector3(-lw.inward.x, 0, -lw.inward.y))
  if (row.wall != null) wallOut(props.layout.walls.find((x) => x.index === row.wall))
  else {
    const c = props.layout.corners.find((x) => x.vertex === row.corner)
    if (c) for (const i of [c.wallLeft, c.wallRight]) wallOut(props.layout.walls.find((x) => x.index === i))
  }
  if (outward.lengthSq() > 0) outward.normalize().multiplyScalar(ISO_DIM_OFFSET_IN)
  const a2 = a.clone().add(outward)
  const b2 = b.clone().add(outward)
  isoDims = new THREE.Group()
  isoDims.name = 'iso-dims'
  const lines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([a2, b2, a, a2, b, b2]), isoDimMaterial)
  lines.renderOrder = 20
  isoDims.add(lines)
  const label = (text, pos, cls, title) => {
    const el = document.createElement('div')
    el.className = `iso-dim ${cls}`
    el.textContent = text
    if (title) el.title = title
    const o = new CSS2DObject(el)
    o.position.copy(pos)
    isoDims.add(o)
  }
  const sp = Math.abs(row.runningLength - row.shortPoint) > 1e-6 ? ` · SP ${cutLen(row.shortPoint)}` : ''
  label(`${cutLen(row.runningLength)}${sp}`, a2.clone().lerp(b2, 0.5), 'len', 'Running length (long point to long point)')
  const endText = (n, e) => `A${n} ${formatAngle(e.angle)}${e.bevel != null ? ` / bev ${formatAngle(e.bevel)}` : ''}`
  label(endText(1, row.end1), a2, 'end', `End 1: ${row.end1.orientation}`)
  label(endText(2, row.end2), b2, 'end', `End 2: ${row.end2.orientation}`)
  // child of the mesh: its geometry is in world coordinates, so the line follows explode offsets
  isolatedMeshes[0].add(isoDims)
}

/** Dimensions and wall pick surfaces only make sense on the assembled, un-isolated model. */
function updateOverlays() {
  if (dims) dims.visible = !isolated.value && explodeT === 0
  if (picks) picks.visible = !isolated.value
  // selection tabs: with the walls, travelling with their wall in the exploded view
  if (tabs) {
    tabs.visible = !isolated.value && !!layers.value.walls
    if (model) for (const g of tabs.children) g.position.copy(wallExplodeOffset(model, g.userData.wallIndex, explodeT, tabOffset))
  }
  // resize grips: same rules as the tabs
  if (grips) {
    grips.visible = !isolated.value && !!layers.value.walls
    if (model) grips.position.copy(wallExplodeOffset(model, gripWall, explodeT, gripOffset))
  }
  updateCopyOverlay()
  updateCellPop()
}

// ---------------------------------------------------------------------------
// Exploded view (visual only; offsets from sunroom/explode.js, animated)
// ---------------------------------------------------------------------------
const EXPLODE_SECONDS = 0.45
const exploded = ref(false)
let explodeT = 0 // animated 0..1
const pickOffset = new THREE.Vector3()

function toggleExplode() {
  exploded.value = !exploded.value
}
const ease = (x) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2)
let explodeLinear = 0 // un-eased progress
function stepExplode(dt) {
  const goal = exploded.value ? 1 : 0
  if (explodeLinear === goal) return
  explodeLinear = goal > explodeLinear ? Math.min(1, explodeLinear + dt / EXPLODE_SECONDS) : Math.max(0, explodeLinear - dt / EXPLODE_SECONDS)
  explodeT = ease(explodeLinear)
  applyExplodeNow()
}
function applyExplodeNow() {
  if (!model) return
  applyExplode(model, explodeT)
  batchesDirty = true // re-baked at the new positions once the motion settles (syncBatches)
  syncFurnitureVisibility()
  // wall pick surfaces travel with their walls so wall selection keeps working while exploded
  if (picks) for (const m of picks.children) m.position.copy(wallExplodeOffset(model, m.userData.wallIndex, explodeT, pickOffset))
  updateOverlays()
}

// ---------------------------------------------------------------------------
// Slider windows open / close (visual only; motion rule from the 225 slider macros, see
// sunroom/slider.js). build3d.js puts each movable interior sash in a group carrying
// userData.slide = { dir, travel }; the sash meshes inside it are moved along dir.
// Key = `${wallIndex}:${panelIndex}` (panel index 0-based, left -> right seen from outside).
// ---------------------------------------------------------------------------
const slideGoals = ref({}) // key -> true when the window should be open
const slidable = ref([]) // keys of the sliders in the current build that can move
const slideProgress = new Map() // key -> un-eased progress 0..1
let sliders = [] // [{ key, group }] of the current build

function collectSliders() {
  sliders = []
  model?.traverse((o) => {
    if (!o.userData.slide) return
    const wm = /^wall-(\d+)$/.exec(o.parent?.name ?? '')
    if (wm) sliders.push({ key: `${wm[1]}:${o.userData.panel - 1}`, group: o })
  })
  slidable.value = sliders.map((s) => s.key)
  // forget windows that are no longer sliders (type changed, panel removed)
  const keep = new Set(slidable.value)
  const goals = Object.fromEntries(Object.entries(slideGoals.value).filter(([k]) => keep.has(k)))
  if (Object.keys(goals).length !== Object.keys(slideGoals.value).length) slideGoals.value = goals
  for (const k of [...slideProgress.keys()]) if (!keep.has(k)) slideProgress.delete(k)
}
function applySlides() {
  for (const { key, group } of sliders) {
    const { dir, travel } = group.userData.slide
    const x = travel * easeSlide(slideProgress.get(key) ?? 0)
    for (const m of group.children) m.position.copy(dir).multiplyScalar(x)
  }
  // a moving sash is drawn per member (syncBatches); the batches are re-baked when it stops
}
function stepSlides(dt) {
  let moved = false
  for (const { key } of sliders) {
    const goal = slideGoals.value[key] ? 1 : 0
    const x = slideProgress.get(key) ?? 0
    if (x === goal) continue
    const step = dt / SLIDER_MOTION.seconds
    slideProgress.set(key, goal > x ? Math.min(1, x + step) : Math.max(0, x - step))
    moved = true
  }
  if (moved) {
    applySlides()
    if (sliders.every(({ key }) => (slideProgress.get(key) ?? 0) === (slideGoals.value[key] ? 1 : 0))) arRevision.value++ // sashes at rest: AR follows
  }
}
function setSlide(key, open) {
  slideGoals.value = { ...slideGoals.value, [key]: open }
}
const anySliderClosed = computed(() => slidable.value.some((k) => !slideGoals.value[k]))
function toggleAllSliders() {
  const open = anySliderClosed.value
  slideGoals.value = Object.fromEntries(slidable.value.map((k) => [k, open]))
}

// ---------------------------------------------------------------------------
// Camera flights (fit / isolate / restore)
// ---------------------------------------------------------------------------
const FLIGHT_MS = 380
let flight = null
function flyTo(position, target, ms = FLIGHT_MS) {
  flight = {
    p0: camera.position.clone(), p1: position.clone(),
    t0: controls.target.clone(), t1: target.clone(),
    start: performance.now(),
    ms,
  }
}
function cancelFlight() {
  flight = null
}
function stepFlight(now) {
  if (!flight) return
  const k = Math.min(1, (now - flight.start) / flight.ms)
  const e = ease(k)
  camera.position.lerpVectors(flight.p0, flight.p1, e)
  controls.target.lerpVectors(flight.t0, flight.t1, e)
  if (k >= 1) flight = null
}

/** Frame a set of meshes keeping the current viewing direction. */
function frameObjects(objects, animate) {
  model.updateMatrixWorld(true)
  const box = new THREE.Box3()
  for (const o of objects) box.expandByObject(o)
  if (box.isEmpty()) return
  const c = box.getCenter(new THREE.Vector3())
  const r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 6)
  // bounding-sphere fit with a margin, so long thin members (posts, channels) are not cropped
  const dist = Math.max((r / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.15, controls.minDistance)
  const dir = camera.position.clone().sub(controls.target).normalize()
  const pos = c.clone().addScaledVector(dir, dist)
  camera.near = Math.max(Math.min(dist / 200, camera.near), 0.1)
  camera.far = Math.max(camera.far, dist * 20)
  camera.updateProjectionMatrix()
  if (animate) flyTo(pos, c)
  else {
    cancelFlight()
    controls.target.copy(c)
    camera.position.copy(pos)
    controls.update()
  }
}

function rebuild() {
  disposeIsoDims() // attached to a mesh of the old model; isolate() below rebuilds it
  finishAssembly() // its parts belong to the old model (fade materials released); the new one is shown at rest
  if (model) {
    scene.remove(model)
    disposeGroup(model)
    model = null
  }
  clearHighlightMats()
  batches.reset(true) // its baked geometry belongs to the old model; its materials are released after the new model's first frame (flushRetired), or the shader programs are recompiled
  batchesDirty = true
  const { group, notes } = buildSunroom(props.layout, SECTIONS_4SEASON)
  dressModel(group, look.value, { envMap }) // surface maps + finish colours, before materials are cached
  // per-member meshes: picked, not drawn (the batches draw them; see syncBatches)
  group.traverse((o) => {
    if (!o.isMesh) return
    o.layers.set(LOGICAL_LAYER)
    if (drawAllDirect) o.layers.enable(0)
  })
  drawDirect = new Set() // members of the old model; syncBatches picks the moving sashes again
  model = group
  scene.add(model)
  // the framed floor (when built): the shown ground meets the underside of the floor, so the
  // piles stay out of sight (display choice; the drawings and parts list keep the real grade)
  const floorGroup = model.children.find((c) => c.name === 'floor')
  setGroundLevel(floorGroup ? floorLevels(floorOptions(props.layout.planRef)).soffitBot : 0)
  arRevision.value++
  buildDims()
  syncTabs() // the layout changed: tabs follow the new openings / rails
  syncGrips()
  syncCellPop()
  buildPicks()
  applySelection()
  applyVisibility()
  emit('notes', notes)

  // light + shadow camera around the assembled model (before explode offsets are applied)
  const box = new THREE.Box3().setFromObject(model)
  const c = box.getCenter(new THREE.Vector3())
  const r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 50)
  sunFrame = { center: c, radius: r }
  lightForTime() // places the sun around the model for the chosen time of day
  const sc = sun.shadow.camera
  sc.left = -r * 1.3
  sc.right = r * 1.3
  sc.top = r * 1.3
  sc.bottom = -r * 1.3
  sc.near = 1
  sc.far = r * 6
  sc.updateProjectionMatrix()

  // keep the exploded state and the isolated component across layout edits
  prepareExplode(model, props.layout)
  applyExplodeNow()
  buildFurniture() // after prepareExplode: it measures the roof unexploded, then restores
  syncScenery() // follows the room's position (rebuilt only when that or the scene changed)
  applySceneryLimits() // the orbit range follows the room's size
  if (walk?.active) {
    const outline = roomOutline(props.layout)
    const pose = startPose(props.layout, outline)
    if (outline && pose) walk.setOutline(outline, pose)
    else exitTour() // the room is no longer valid or too small to stand in
  }
  // keep open windows open across layout edits
  collectSliders()
  applySlides()
  if (isolated.value) {
    const key = isolated.value.key
    if (!isolate(key)) {
      // the component no longer exists in the new layout (e.g. a panel was removed)
      isolated.value = { key, title: '', part: null, where: '' } // so exitIsolation restores the camera
      exitIsolation()
    }
  }

  if (!fitted) {
    fitted = true
    fit()
  }
}

/** Frame the model. `animate` (the Fit button) flies the camera there; the first fit jumps. View only. */
function fit(animate = false) {
  if (!model) return
  if (walk?.active) return exitTour() // Fit while walking: back to the outside view
  // frame the canvas as it is now (see setAnchor)
  setAnchor()
  applyView()
  if (isolated.value) return frameObjects(isolatedMeshes, true)
  const fly = animate && !reduceMotion()
  const box = new THREE.Box3()
  // frame what is shown (hidden layers excluded); everything when nothing is shown
  model.traverse((o) => {
    if (o.isMesh && !o.userData.context && isShown(o)) box.expandByObject(o)
  })
  if (box.isEmpty()) {
    model.traverse((o) => {
      if (o.isMesh && !o.userData.context) box.expandByObject(o)
    })
  }
  if (box.isEmpty()) box.setFromObject(model)
  const c = box.getCenter(new THREE.Vector3())
  const size = box.getSize(new THREE.Vector3())
  const r = size.length() / 2
  // frame by the narrower FOV: on portrait (phone) screens that is the horizontal one; on
  // landscape screens (aspect >= 1) it is the vertical one, as before
  const halfV = THREE.MathUtils.degToRad(camera.fov / 2)
  const half = Math.min(halfV, Math.atan(Math.tan(halfV) * camera.aspect))
  // canvas shell: frame the room in the part of the canvas above the bottom bar
  const covered = canvasUi.value && !isFullscreen.value ? Math.min(BAR_SPACE_PX / root.value.clientHeight, 0.3) : 0
  const dist = ((r / Math.sin(half)) * 0.9) / (1 - covered)
  // view from the outside, opposite the house wall
  const h = props.layout.house
  const out = h ? new THREE.Vector3(h.eout.x, 0, h.eout.y) : new THREE.Vector3(0, 0, 1)
  const side = new THREE.Vector3(h ? h.ea.x : 1, 0, h ? h.ea.y : 0)
  const dir = out.multiplyScalar(0.8).addScaledVector(side, 0.55).add(new THREE.Vector3(0, 0.45, 0)).normalize()
  if (covered) {
    // look a little below the room (along the screen's up direction), which moves it up the screen
    const right = new THREE.Vector3(0, 1, 0).cross(dir).normalize()
    c.addScaledVector(dir.clone().cross(right), -covered * dist * Math.tan(halfV))
  }
  const pos = c.clone().addScaledVector(dir, dist)
  // near / far cover both ends of the flight, so nothing is clipped on the way
  camera.near = Math.max(Math.min(dist / 200, fly ? camera.near : Infinity), 0.5)
  camera.far = Math.max(dist * 20, fly ? camera.far : 0)
  camera.updateProjectionMatrix()
  if (fly) {
    flyTo(pos, c, FIT_FLIGHT_MS)
    return
  }
  cancelFlight()
  controls.target.copy(c)
  camera.position.copy(pos)
  controls.update()
}
const FIT_FLIGHT_MS = 650
const BAR_SPACE_PX = 92 // height the canvas shell's bottom bar covers (components/canvas/CanvasBar.vue)
const reduceMotion = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

let pending = false
watch(
  () => props.layout,
  () => {
    if (pending) return
    pending = true
    requestAnimationFrame(() => {
      pending = false
      if (renderer) rebuild()
    })
  },
)
watch(
  () => props.active,
  (a) => {
    if (a) requestAnimationFrame(resize)
  },
)
// the isolated part's dimension labels follow the unit
watch(unit, () => {
  if (isolated.value) buildIsoDims()
})
// label text follows the unit; label + wall highlight follow the selection
watch([unit, () => editor.open, () => editor.wall, selection], () => {
  if (renderer && model) {
    buildDims()
    syncTabs()
    syncGrips()
    applySelection()
    updateOverlays()
  }
})

onMounted(() => {
  init()
  rebuild()
  loadProps()
  sceneReady.value = true
})
// Fill-window mode: the viewer (canvas + its overlays) covers the browser window
// via CSS, not the browser Fullscreen API; the ResizeObserver above resizes the
// renderer. Display only.
const isFullscreen = ref(false)
function toggleFullscreen() { isFullscreen.value = !isFullscreen.value }
function onFullscreenKey(e) {
  if (e.key === 'Escape' && isFullscreen.value && !touring.value) isFullscreen.value = false
}
window.addEventListener('keydown', onFullscreenKey)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onFullscreenKey)
  unmounted = true
  cancelAnimationFrame(frame)
  resizeObserver?.disconnect()
  root.value?.removeEventListener('wheel', onWheelCapture, { capture: true })
  renderer?.domElement.removeEventListener('pointerdown', onPointerDown)
  renderer?.domElement.removeEventListener('pointerup', onPointerUp)
  renderer?.domElement.removeEventListener('pointermove', onPointerMove)
  renderer?.domElement.removeEventListener('pointerleave', onPointerLeave)
  renderer?.domElement.removeEventListener('dblclick', onDoubleClick)
  renderer?.domElement.removeEventListener('webglcontextrestored', onContextRestored)
  renderer?.domElement.removeEventListener('pointerdown', onWalkPointerDown)
  renderer?.domElement.removeEventListener('pointermove', onWalkPointerMove)
  renderer?.domElement.removeEventListener('pointerup', onWalkPointerUp)
  renderer?.domElement.removeEventListener('pointercancel', onWalkPointerUp)
  sceneryObj?.dispose()
  shadowCatcher?.geometry.dispose()
  shadowCatcher?.material.dispose()
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('blur', onBlur)
  window.removeEventListener('resize', onWindowResize)
  disposeDims()
  disposePicks()
  disposeTabs()
  disposeGrips()
  clearTimeout(resizeMsgTimer)
  disposeIsoDims()
  isoDimMaterial.dispose()
  clearHighlightMats()
  envMap?.dispose()
  pickHidden.dispose()
  pickSelected.dispose()
  pickUnbuilt.dispose()
  labelRenderer?.domElement.remove()
  if (model) disposeGroup(model)
  batches.dispose()
  disposeFurniture()
  disposePropTemplates()
  controls?.dispose()
  renderer?.dispose()
  renderer?.domElement.remove()
})

// ---------------------------------------------------------------------------
// Toolbar: one list for both app shells (the icon row here, the View menu of CanvasBar.vue).
//   toggle  a plain on / off switch (aria-pressed); the others open a panel or a mode
//   panel   opens a popover of this view (aria-expanded)
// ---------------------------------------------------------------------------
const tools = computed(() => {
  const slidersOpen = slidable.value.length > 0 && !anySliderClosed.value
  const slidersTip = !slidable.value.length
    ? 'No sliding windows to open (choose Slider for a panel)'
    : slidersOpen
      ? 'Close all sliding windows'
      : 'Open all sliding windows'
  const propsReady = furnitureState.value === 'ready'
  const propsOn = showFurniture.value && propsReady
  return [
    { id: 'fullscreen', label: 'Full screen', tip: isFullscreen.value ? 'Exit full screen (Esc)' : 'Full screen', icon: isFullscreen.value ? 'fullscreen_exit' : 'fullscreen', on: isFullscreen.value, run: toggleFullscreen },
    { id: 'explode', label: 'Explode view', toggle: true, tip: exploded.value ? 'Collapse View' : 'Explode View', icon: exploded.value ? 'close_fullscreen' : 'open_in_full', on: exploded.value, altered: exploded.value, disabled: touring.value, run: toggleExplode },
    { id: 'sliders', label: 'Open sliding windows', toggle: true, tip: slidersTip, icon: 'window', on: slidersOpen, disabled: !slidable.value.length, run: toggleAllSliders },
    { id: 'layers', label: 'Layers', panel: true, open: showLayers.value, tip: 'Show / hide layers', icon: 'layers', on: showLayers.value || layersHidden.value, altered: layersHidden.value, run: toggleLayersPanel },
    { id: 'time', label: 'Time of day', panel: true, open: showTime.value, tip: 'Time of day', icon: TIMES.find((t) => t.id === timeOfDay.value)?.icon ?? 'light_mode', on: showTime.value, run: toggleTimePanel },
    { id: 'scenery', label: 'Outside view', panel: true, open: showScenery.value, tip: 'Outside view', icon: 'landscape', on: showScenery.value || scenery.value !== 'plain', run: toggleSceneryPanel },
    { id: 'tour', label: 'Walk inside', tip: touring.value ? 'Leave the walk-through' : canTour.value ? 'Walk inside the room' : 'The room needs a valid layout to walk inside', icon: 'directions_walk', on: touring.value, disabled: !touring.value && !canTour.value, run: toggleTour },
    { id: 'parts', label: 'Parts list', tip: 'Parts list', icon: 'list_alt', on: showParts.value, disabled: touring.value, run: toggleParts },
    { id: 'furniture', label: 'Furniture', toggle: true, tip: furnitureState.value === 'loading' ? 'Loading props…' : furnitureState.value === 'error' ? 'Props could not be loaded' : propsOn ? 'Hide props' : 'Show props', icon: 'chair', on: propsOn, disabled: !propsReady, run: toggleFurniture },
    { id: 'ar', label: 'View in AR', panel: true, open: showAr.value, tip: 'View in AR', icon: 'view_in_ar', on: showAr.value, disabled: touring.value, run: toggleArPanel },
  ]
})
// ---------------------------------------------------------------------------
// Overlay for the canvas shell's bars and handles (contract: components/canvas/overlay.js)
// ---------------------------------------------------------------------------
const frameListeners = new Set()
const projected = new THREE.Vector3()
/** 'roof' | 'floor' when that is what the pointer is on, else null. */
function partAtPointer(e) {
  if (!model || pickHit(e)) return null
  const r = renderer.domElement.getBoundingClientRect()
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
  raycaster.setFromCamera(ndc, camera)
  const hits = ['roof', 'floor'].flatMap((name) => {
    const g = model.getObjectByName(name)
    const h = g && raycaster.intersectObject(g, true).find((x) => x.object.visible)
    return h ? [{ name, d: h.distance }] : []
  })
  return hits.sort((a, b) => a.d - b.d)[0]?.name ?? null
}
const overlayApi = {
  is3d: true,
  project(p) {
    projected.set(p.x, p.y, p.z).project(camera)
    const w = root.value?.clientWidth ?? 0
    const h = root.value?.clientHeight ?? 0
    return { x: ((projected.x + 1) / 2) * w, y: ((1 - projected.y) / 2) * h, front: projected.z < 1 }
  },
  onFrame(fn) {
    frameListeners.add(fn)
    return () => frameListeners.delete(fn)
  },
  ray(e) {
    const r = renderer.domElement.getBoundingClientRect()
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
    raycaster.setFromCamera(ndc, camera)
    const { origin: o, direction: d } = raycaster.ray
    return { o: { x: o.x, y: o.y, z: o.z }, d: { x: d.x, y: d.y, z: d.z } }
  },
  cellAt: hoverCellAt,
  preview: setTabPreview,
  lookAt,
}
/** Turn the camera to a part (view only): a wall from its outside, the roof from above the front. */
function lookAt(part, wall = -1) {
  if (!model || walk?.active) return
  if (part === 'all') return fit(true)
  setAnchor()
  applyView()
  const h = props.layout.house
  const lw = part === 'wall' ? props.layout.walls.find((w) => w.index === wall) : null
  const group = part === 'wall' ? model.getObjectByName(`wall-${wall}`) : model.getObjectByName(part)
  if (!group || (part === 'wall' && !lw)) return fit(true)
  const box = new THREE.Box3().setFromObject(group)
  if (box.isEmpty()) return
  const c = box.getCenter(new THREE.Vector3())
  const r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 30)
  const out = lw ? new THREE.Vector3(-lw.inward.x, 0, -lw.inward.y) : new THREE.Vector3(h?.eout.x ?? 0, 0, h?.eout.y ?? 1)
  const side = new THREE.Vector3(-out.z, 0, out.x) // a little from one side, so depth stays readable
  const up = part === 'roof' ? 1.05 : part === 'floor' ? 0.3 : 0.28
  const dir = out.addScaledVector(side, 0.35).add(new THREE.Vector3(0, up, 0)).normalize()
  const halfV = THREE.MathUtils.degToRad(camera.fov / 2)
  const half = Math.min(halfV, Math.atan(Math.tan(halfV) * camera.aspect))
  const covered = Math.min(BAR_SPACE_PX / root.value.clientHeight, 0.3)
  const dist = Math.max(r / Math.sin(half) / (1 - covered), controls.minDistance)
  c.y -= covered * dist * Math.tan(halfV) * 0.8 // clear the bottom bar
  camera.far = Math.max(camera.far, dist * 20)
  camera.updateProjectionMatrix()
  flyTo(c.clone().addScaledVector(dir, dist), c, reduceMotion() ? 1 : FIT_FLIGHT_MS)
}
const overlay = computed(() => (sceneReady.value && !isolated.value && !exploded.value && !touring.value && !copyState.active && !isFullscreen.value && !showParts.value ? overlayApi : null))

/** Close the popovers and the parts list (the canvas shell opens its own panel in their place). */
function closePanels() {
  for (const r of [showLayers, showTime, showScenery, showParts, showAr]) r.value = false
}

defineExpose({ fit, undo, redo, tools, closePanels, overlay })
</script>

<template>
  <div ref="root" class="viewer" :class="{ 'fill-window': isFullscreen, 'canvas-ui': canvasUi && !isFullscreen }">
    <template v-if="!canvasUi || isFullscreen">
      <CanvasToolbar @undo="undo" @redo="redo" @fit="fit(true)" />
      <div class="tools dv-bar">
        <button
          v-for="t in tools"
          :key="t.id"
          class="dv-btn"
          :class="{ on: t.on }"
          :disabled="t.disabled"
          :data-tip="t.tip"
          :aria-label="t.tip"
          :aria-pressed="t.panel ? null : !!t.on"
          :aria-expanded="t.panel ? t.open : null"
          @click="t.run()"
        >
          <span class="material-icons" aria-hidden="true">{{ t.icon }}</span>
        </button>
      </div>
    </template>

    <ArPanel
      v-if="showAr"
      :build="makeArModel"
      :revision="arRevision"
      :blocked="arBlocked"
      @close="showAr = false"
      @session="onArSession"
    />

    <div v-if="showLayers" class="layers-pop" role="group" aria-label="Layers">
      <div class="layers-head">
        <span>Layers</span>
        <button class="layers-all" :disabled="!layersHidden" @click="layers = { ...ALL_LAYERS_ON }">Show all</button>
        <button v-if="canvasUi" class="pop-x" type="button" aria-label="Close" title="Close" @click="closePanels"><span class="material-icons" aria-hidden="true">close</span></button>
      </div>
      <div class="layers-body">
        <input
          class="peel"
          :style="{ '--rows': LAYERS.length }"
          type="range"
          min="0"
          :max="PEEL_MAX"
          step="1"
          :value="peelValue ?? 0"
          :class="{ mixed: peelValue === null }"
          aria-label="Peel layers from the top"
          title="Drag down to hide layers from the roof down"
          @input="onPeel"
        />
        <ul class="layer-rows">
          <li v-for="l in LAYERS" :key="l.key" :class="{ off: !layers[l.key] }">
            <button class="layer-toggle" :aria-pressed="layers[l.key]" :title="layers[l.key] ? `Hide ${l.label.toLowerCase()}` : `Show ${l.label.toLowerCase()}`" @click="toggleLayer(l.key)">
              <span class="material-icons" aria-hidden="true">{{ layers[l.key] ? 'visibility' : 'visibility_off' }}</span>
              <span class="layer-label">{{ l.label }}</span>
              <span v-if="l.key === 'furniture' && furnitureState !== 'ready'" class="layer-note">{{ furnitureState === 'error' ? 'unavailable' : 'loading' }}</span>
            </button>
            <button class="layer-solo" :title="`Show only ${l.label.toLowerCase()}`" @click="soloLayer(l.key)">only</button>
          </li>
        </ul>
      </div>
    </div>

    <div v-if="showTime" class="layers-pop time-pop" role="radiogroup" aria-label="Time of day">
      <div class="layers-head"><span>Time of day</span><button v-if="canvasUi" class="pop-x" type="button" aria-label="Close" title="Close" @click="closePanels"><span class="material-icons" aria-hidden="true">close</span></button></div>
      <button
        v-for="t in TIMES"
        :key="t.id"
        class="time-opt"
        :class="{ on: timeOfDay === t.id }"
        role="radio"
        :aria-checked="timeOfDay === t.id"
        @click="timeOfDay = t.id"
      >
        <span class="material-icons" aria-hidden="true">{{ t.icon }}</span>
        {{ t.label }}
      </button>
    </div>

    <div v-if="showScenery" class="layers-pop time-pop" role="radiogroup" aria-label="Outside view">
      <div class="layers-head"><span>Outside view</span><button v-if="canvasUi" class="pop-x" type="button" aria-label="Close" title="Close" @click="closePanels"><span class="material-icons" aria-hidden="true">close</span></button></div>
      <button
        v-for="sc in SCENES"
        :key="sc.id"
        class="time-opt"
        :class="{ on: scenery === sc.id }"
        role="radio"
        :aria-checked="scenery === sc.id"
        @click="scenery = sc.id"
      >
        <span class="material-icons" aria-hidden="true">{{ sc.icon }}</span>
        {{ sc.label }}
        <span v-if="sceneryLoading && scenery === sc.id" class="material-icons scenery-spin" aria-label="Loading">autorenew</span>
      </button>
      <p v-if="sceneryError" class="scenery-err" role="alert">{{ sceneryError }}</p>
      <p class="scenery-credit">Photos: Poly Haven (CC0)</p>
    </div>

    <!-- ---- walk-through: hints, guided tour, exit; walk buttons for touch ---- -->
    <Transition name="dock">
      <div v-if="touring" class="tour-hud" role="toolbar" aria-label="Walk-through">
        <span class="tour-hint">Drag to look · <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> or arrows to walk · click the floor to go there</span>
        <button type="button" class="tour-btn" :class="{ on: tourGuided }" :aria-pressed="tourGuided" @click="toggleGuidedTour">
          <span class="material-icons" aria-hidden="true">{{ tourGuided ? 'pause' : 'play_arrow' }}</span>
          {{ tourGuided ? 'Stop tour' : 'Guided tour' }}
        </button>
        <button type="button" class="tour-btn" :class="{ on: showScenery }" :aria-expanded="showScenery" @click="toggleSceneryPanel">
          <span class="material-icons" aria-hidden="true">landscape</span>
          Outside
        </button>
        <button type="button" class="tour-btn tour-exit" title="Back to the outside view (Esc)" @click="exitTour">
          <span class="material-icons" aria-hidden="true">logout</span>
          Exit
          <kbd>Esc</kbd>
        </button>
      </div>
    </Transition>
    <Transition name="callout">
      <div v-if="tourCallout" :key="tourCallout.wall" ref="calloutEl" class="tour-callout" role="status">
        <div class="tc-card">
          <span class="tc-title">{{ tourCallout.title }}<template v-if="tourCallout.name"> · {{ tourCallout.name }}</template></span>
          <span class="tc-len"><span class="material-icons" aria-hidden="true">straighten</span>{{ tourCallout.length }}</span>
        </div>
        <span class="tc-stem" aria-hidden="true"></span>
        <span class="tc-dot" aria-hidden="true"></span>
      </div>
    </Transition>
    <div v-if="touring" class="tour-pad" role="group" aria-label="Walk buttons">
      <button
        v-for="b in WALK_PAD"
        :key="b.action"
        type="button"
        class="tour-pad-btn"
        :style="{ gridArea: b.action }"
        :aria-label="b.label"
        :title="b.label"
        @pointerdown.prevent="holdWalk(b.action, true)"
        @pointerup="holdWalk(b.action, false)"
        @pointerleave="holdWalk(b.action, false)"
        @pointercancel="holdWalk(b.action, false)"
        @contextmenu.prevent
      >
        <span class="material-icons" aria-hidden="true">{{ b.icon }}</span>
      </button>
    </div>

    <PartsList
      v-if="showParts"
      class="parts-dock"
      :cut-list="cutList"
      :walls="layout.walls"
      :unit="unit"
      :active-key="isolatedRow ? isolated.key : null"
      :error="partsError"
      @view="viewPart"
      @export="exportParts"
      @close="showParts = false"
    />

    <div v-if="isolated" class="isolation" role="status">
      <span class="iso-tag">Isolated</span>
      <span class="iso-title">{{ isolatedRow ? isolatedRow.partName : isolated.title }}</span>
      <span v-if="isolated.part" class="iso-part">{{ isolated.part }}</span>
      <span v-if="isolatedRow" class="iso-where">{{ isolatedRow.mark }}</span>
      <span v-else-if="isolated.where" class="iso-where">{{ isolated.where }}</span>
      <span v-if="isolatedRow" class="iso-dims dv-mono" title="From the parts list (cut list), not measured from the 3D model">
        <span>L {{ cutLen(isolatedRow.runningLength) }}</span>
        <span v-if="Math.abs(isolatedRow.runningLength - isolatedRow.shortPoint) > 1e-6">SP {{ cutLen(isolatedRow.shortPoint) }}</span>
        <span>A1 {{ formatAngle(isolatedRow.angle1) }}<template v-if="isolatedRow.bevel1 != null"> / {{ formatAngle(isolatedRow.bevel1) }}</template></span>
        <span>A2 {{ formatAngle(isolatedRow.angle2) }}<template v-if="isolatedRow.bevel2 != null"> / {{ formatAngle(isolatedRow.bevel2) }}</template></span>
        <span>{{ isolatedRow.orientation }}</span>
      </span>
      <button class="iso-exit" title="Show all (Esc)" @click="exitIsolation">
        <span class="material-icons" aria-hidden="true">visibility</span>
        Show all
        <kbd>Esc</kbd>
      </button>
    </div>
    <div v-if="resizeMsg" class="resize-msg" role="alert">
      <span class="material-icons" aria-hidden="true">error_outline</span>
      <span>{{ resizeMsg }}</span>
      <button type="button" aria-label="Dismiss" @click="sayResize('')"><span class="material-icons" aria-hidden="true">close</span></button>
    </div>
    <!-- ---- copy formatting mode: what is held, the last paste's result, Done ---- -->
    <div v-if="copyState.active && copyState.source" class="copy-bar" role="status">
      <div class="copy-row">
        <span class="material-icons copy-ico" aria-hidden="true">content_copy</span>
        <span class="copy-what" :title="copyState.source.widthNote ?? ''">
          Copying <b>{{ copyState.source.label }}</b> —
          <template v-if="copyOk">click <span class="material-icons copy-check" aria-hidden="true">check</span> on a panel to paste</template>
          <template v-else>no other panel can take it</template>
        </span>
        <span v-if="copyState.applied.length" class="copy-n">{{ copyState.applied.length }} applied</span>
        <button class="copy-done" type="button" title="Back to normal mode (Esc)" @click="copy.stop()">
          Done applying
          <kbd>Esc</kbd>
        </button>
      </div>
      <p v-if="copyState.message" class="copy-msg" :class="copyState.message.kind" :role="copyState.message.kind === 'error' ? 'alert' : null">
        {{ copyState.message.text }}
      </p>
    </div>
    <!-- keyed by shell: its controls live in the sidebar in one and in the dock in the other, and the sidebar comes and goes -->
    <Transition name="dock">
    <WallElevation
      v-if="elevation && showElevation && !isolated && !showParts && !touring"
      :key="canvasUi ? 'canvas' : 'form'"
      class="elev-dock"
      :quick-target="cellPopEl"
      :layout="layout"
      :unit="unit"
      :selection="selection"
      :slidable="slidable"
      :slide-goals="slideGoals"
      @select="applyDrill"
      @slide="setSlide"
    />
    </Transition>
  </div>
</template>

<style scoped>
.viewer.fill-window {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100dvh;
  z-index: 1000;
  background: var(--bg, #fff);
}
.viewer {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  container: viewer / inline-size; /* the elevation dock sizes itself from the canvas width */
}
.viewer :deep(canvas) {
  display: block;
}
.viewer :deep(.label-layer) {
  position: absolute;
  inset: 0;
  pointer-events: none;
  /* own stacking context: CSS2DRenderer gives each label a depth-based z-index (can be in the
     thousands), which must never rise above the dock, popovers and bars (z-index 5 and up) */
  z-index: 1;
}
.viewer :deep(.dim3d) {
  pointer-events: auto;
  border: 1px solid var(--line-key);
  background: var(--veil-92);
  color: var(--ink-0);
  font: 600 12px/1 var(--font);
  padding: 4px 7px;
  border-radius: 4px;
  cursor: pointer;
  white-space: nowrap;
}
/* a wall dimension behind a wall / the house (updateDimOcclusion): hidden, and not clickable */
.viewer :deep(.dim3d) {
  transition: opacity 0.15s;
}
.viewer :deep(.dim3d.behind) {
  opacity: 0;
  pointer-events: none;
}
.viewer :deep(.dim3d:hover),
.viewer :deep(.dim3d.active) {
  border-color: var(--brand-ink);
  box-shadow: 0 0 0 1px var(--brand-ink);
}
.viewer :deep(.dim3d.unbuilt) {
  color: var(--danger-ink-4);
  border-color: var(--danger-border-3);
  background: var(--danger-bg-3);
}
.viewer :deep(.corner3d-error) {
  pointer-events: auto;
  border: 1px solid var(--danger-border-3);
  background: var(--danger-bg-3);
  color: var(--danger-ink-4);
  font: 600 11px/1.2 var(--font);
  padding: 3px 6px;
  border-radius: 4px;
  white-space: nowrap;
  cursor: help;
}
.viewer :deep(.dim3d.house) {
  color: var(--ink-3);
  background: var(--veil-house);
}
/* selection tabs on the selected wall (same roles as the elevation's tabs). Hidden tabs take no
   pointer events, so they never block the model; a tab stays up for a moment after its panel /
   row is left so the pointer can reach it, and stays while hovered. */
.viewer :deep(.tab3d) {
  pointer-events: auto;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--line-2);
  border-radius: 5px;
  background: var(--veil-95);
  color: var(--ink-3);
  cursor: pointer;
  opacity: 0;
  visibility: hidden;
  transition: opacity 0.12s, visibility 0s linear 0.6s;
}
.viewer :deep(.tab3d .material-icons) {
  font-size: 16px;
}
.viewer :deep(.tab3d.col .material-icons) {
  transform: rotate(90deg);
}
.viewer :deep(.tab3d.show),
.viewer :deep(.tab3d.on),
.viewer :deep(.tab3d:hover) {
  opacity: 1;
  visibility: visible;
  transition-delay: 0s;
}
.viewer :deep(.tab3d:hover) {
  background: var(--acc-soft);
  border-color: var(--acc-ink);
  color: var(--acc-ink);
}
.viewer :deep(.tab3d.col.on) {
  background: var(--acc-fill);
  border-color: var(--acc-fill);
  color: #fff;
}
.viewer :deep(.tab3d.row.on) {
  background: var(--sel-fill);
  border-color: var(--sel-line);
  color: var(--sel-ink);
}
@media (hover: none) {
  .viewer :deep(.tab3d) {
    opacity: 0.7;
    visibility: visible;
  }
}
/* resize grips on the selected wall: dark round buttons with a white double arrow (the tabs are
   light and dotted). Same show / hide rules as the tabs; while dragging, the grip also reads out the size. */
.viewer :deep(.grip3d) {
  pointer-events: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-width: 30px;
  height: 30px;
  padding: 0 5px;
  border: 0;
  border-radius: 15px;
  background: rgba(34, 34, 34, 0.92);
  color: #fff;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
  cursor: ew-resize;
  touch-action: none;
  opacity: 0;
  visibility: hidden;
  transition: opacity 0.12s, background 0.12s, visibility 0s linear 0.6s;
}
.viewer :deep(.grip3d.rail) {
  cursor: ns-resize;
}
.viewer :deep(.grip3d-arrow) {
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.viewer :deep(.grip3d-val) {
  display: none;
  padding-right: 6px;
  font: 600 11px/1 var(--font);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.viewer :deep(.grip3d.drag .grip3d-val) {
  display: inline;
}
.viewer :deep(.grip3d.show),
.viewer :deep(.grip3d.drag),
.viewer :deep(.grip3d:hover),
.viewer :deep(.grip3d:focus-visible) {
  opacity: 1;
  visibility: visible;
  transition-delay: 0s;
}
.viewer :deep(.grip3d:hover) {
  background: #000;
}
.viewer :deep(.grip3d:focus-visible) {
  outline: 2px solid var(--acc-ink);
  outline-offset: 2px;
}
.viewer :deep(.grip3d.drag) {
  background: var(--acc-fill);
}
.viewer :deep(.grip3d.drag.error) {
  background: var(--danger-ink-2);
}
@media (hover: none) {
  .viewer :deep(.grip3d) {
    opacity: 0.85;
    visibility: visible;
  }
}
.resize-msg {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 7;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: min(520px, calc(100% - 160px));
  padding: 6px 8px 6px 10px;
  border: 1px solid var(--danger-border-3);
  border-radius: 8px;
  background: var(--danger-bg-3);
  color: var(--danger-ink-4);
  font: 12px/1.4 var(--font);
}
.resize-msg .material-icons {
  font-size: 18px;
}
.resize-msg button {
  display: grid;
  place-items: center;
  padding: 2px;
  border: none;
  border-radius: 4px;
  background: none;
  color: inherit;
  cursor: pointer;
}
.tools {
  position: absolute;
  top: 12px;
  left: 12px;
  /* above the popovers and docks it opens (z 5-7): its tooltips hang down over them and must not be
     drawn underneath ("Parts list" used to hide behind the Layers popover's "Show all") */
  z-index: 8;
}
.isolation {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  max-width: calc(100% - 200px);
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 2px 4px 2px 12px;
  border-radius: 6px;
  background: var(--canvas-btn);
  color: #fff;
  font: 13px/1.2 var(--font);
  z-index: 5;
  white-space: nowrap;
}
.iso-tag {
  font-family: var(--font-title);
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.14em;
  color: rgba(255, 255, 255, 0.6);
}
.iso-title {
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
}
.iso-part {
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--brand);
  font-weight: 700;
  font-size: 12px;
}
.iso-where {
  color: rgba(255, 255, 255, 0.7);
}
.iso-dims {
  display: flex;
  gap: 10px;
  padding-left: 8px;
  border-left: 1px solid rgba(255, 255, 255, 0.25);
  font-size: 12px;
  color: #ffd770;
}
.layers-pop {
  position: absolute;
  top: 60px;
  left: 12px;
  z-index: 7;
  width: 200px;
  padding: 8px 8px 10px;
  border-radius: 6px;
  background: var(--canvas-btn);
  color: #fff;
  font: 13px/1.2 var(--font);
}
.layers-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 2px 6px 4px;
  font-family: var(--font-title);
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.14em;
  color: rgba(255, 255, 255, 0.6);
}
.layers-all,
.layer-solo {
  border: none;
  border-radius: 4px;
  background: transparent;
  color: rgba(255, 255, 255, 0.75);
  font: 600 11px/1 var(--font);
  letter-spacing: normal;
  text-transform: none;
  padding: 4px 6px;
  cursor: pointer;
}
.layers-all:hover:not(:disabled),
.layer-solo:hover {
  background: var(--canvas-btn-hover);
  color: #fff;
}
.layers-all:disabled {
  opacity: 0.4;
  cursor: default;
}
.layers-body {
  display: flex;
  gap: 4px;
}
/* vertical peel slider: one stop per row edge (top = everything, bottom = nothing). The track is
   the rows' height plus one thumb (16px), so the thumb centre runs from the top edge of the first
   row to the bottom edge of the last; --rows is the number of layer rows. */
.peel {
  writing-mode: vertical-lr;
  width: 20px;
  height: calc(var(--rows) * 32px + 16px);
  margin: -8px 0;
  accent-color: var(--brand);
  cursor: pointer;
}
.peel.mixed {
  opacity: 0.45;
}
.layer-rows {
  flex: 1;
  margin: 0;
  padding: 0;
  list-style: none;
}
.layer-rows li {
  display: flex;
  align-items: center;
  height: 32px;
  border-bottom: 1px dashed rgba(255, 255, 255, 0.18);
}
.layer-rows li:first-child {
  border-top: 1px dashed rgba(255, 255, 255, 0.18);
}
.layer-toggle {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 100%;
  padding: 0 4px;
  border: none;
  background: transparent;
  color: #fff;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.layer-toggle:hover {
  background: rgba(255, 255, 255, 0.08);
}
.layer-toggle .material-icons {
  font-size: 18px;
}
.layer-rows li.off .layer-toggle {
  color: rgba(255, 255, 255, 0.45);
}
.layer-note {
  margin-left: auto;
  padding: 0 6px;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.45);
}
.stats-pop {
  z-index: 6; /* under the Layers / Look popovers */
  width: 190px;
  pointer-events: none;
}
.stats-rows {
  margin: 0;
}
.stats-rows > div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  height: 28px;
  padding: 0 4px;
  border-top: 1px dashed rgba(255, 255, 255, 0.18);
}
.stats-rows > div:last-child {
  border-bottom: 1px dashed rgba(255, 255, 255, 0.18);
}
.stats-rows dt {
  color: rgba(255, 255, 255, 0.85);
  line-height: 28px;
}
.stats-rows dd {
  margin: 0;
  font-variant-numeric: tabular-nums;
}
.stats-rows small {
  color: rgba(255, 255, 255, 0.55);
}
.look-note {
  margin: 8px 4px 0;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.55);
}
.parts-dock {
  position: absolute;
  top: 60px;
  left: 12px;
  bottom: 68px; /* clear the 2D/3D toggle */
  width: min(600px, calc(100% - 24px));
  z-index: 6;
}
.viewer :deep(.iso-dim) {
  padding: 3px 6px;
  border-radius: 4px;
  background: rgba(32, 26, 6, 0.85);
  color: #ffd770;
  font: 600 12px/1 var(--font-mono);
  white-space: nowrap;
  pointer-events: auto;
}
.viewer :deep(.iso-dim.end) {
  font-size: 11px;
  background: rgba(0, 0, 0, 0.7);
  color: #fff;
  margin-top: -22px; /* CSS2DRenderer owns `transform` */
}
.iso-exit {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: #fff;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}
.iso-exit .material-icons {
  font-size: 20px;
}
.iso-exit:hover {
  background: var(--canvas-btn-hover);
}
.iso-exit kbd {
  background: rgba(255, 255, 255, 0.15);
  border-color: rgba(255, 255, 255, 0.3);
  color: #fff;
}
kbd {
  background: rgba(255, 255, 255, 0.15);
  border-color: rgba(255, 255, 255, 0.3);
  color: #fff;
}
kbd {
  font: 600 10px/1 var(--font);
  padding: 2px 4px;
  border: 1px solid var(--line-key);
  border-bottom-width: 2px;
  border-radius: 3px;
  background: var(--key-bg);
  color: var(--ink-3);
}
.elev-dock {
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: 68px; /* clear the 2D/3D toggle at the bottom centre (44px + gutters) */
  max-width: 740px; /* a wall is a few hundred px wide at most; keep the dock from stretching across the screen */
  z-index: 5;
}
/* desktop: drawing only, in the bottom-right corner, on the same bottom line as the 2D / 3D toggle
   (App.vue: centred, bottom 12px). It stays right of the toggle: at most half the canvas less the
   toggle's half width and a gap. The panel / cell controls are in the sidebar (WallElevation
   teleports them there). */
.elev-dock.narrow {
  left: auto;
  bottom: 12px;
  bottom: calc(12px + env(safe-area-inset-bottom, 0px));
  width: min(560px, calc(50% - 84px));
  max-width: none;
}
/* a narrow canvas has no room beside the toggle: the dock goes back above it, wider */
@container viewer (max-width: 860px) {
  .elev-dock.narrow {
    bottom: 68px;
    width: min(560px, calc(100% - 24px));
  }
}
/* the dock rises in from the corner and sinks back (transform + opacity only: cheap on phones) */
.dock-enter-active,
.dock-leave-active {
  transition: opacity 0.22s ease, transform 0.26s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.dock-enter-from,
.dock-leave-to {
  opacity: 0;
  transform: translateY(16px) scale(0.98);
  transform-origin: bottom right;
}
/* walk-through: a dark bar at the bottom centre (centred with margins, not a transform, so the
   dock transition's transform does not fight it) and a walk pad for touch at the bottom left */
.tour-callout {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 5;
  pointer-events: none;
}
/* the dot sits on the wall's middle; stem and card rise above it */
.tour-callout > * {
  position: absolute;
  left: 0;
}
.tc-dot {
  width: 12px;
  height: 12px;
  margin: -6px 0 0 -6px;
  border-radius: 50%;
  background: #e0a100;
  box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.85), 0 2px 6px rgba(0, 0, 0, 0.35);
}
.tc-stem {
  top: -64px;
  width: 2px;
  height: 64px;
  margin-left: -1px;
  background: linear-gradient(to top, #e0a100, rgba(255, 255, 255, 0.9));
  transform-origin: bottom;
}
.tc-card {
  top: -64px;
  transform: translate(-50%, -100%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 8px 14px;
  border-radius: 8px;
  border-bottom: 3px solid #e0a100;
  background: var(--canvas-btn);
  color: #fff;
  font: 13px/1.2 var(--font);
  white-space: nowrap;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.25);
}
.tc-title {
  font-weight: 600;
}
.tc-len {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 15px;
  font-variant-numeric: tabular-nums;
}
.tc-len .material-icons {
  font-size: 16px;
  color: #e0a100;
}
.callout-enter-active,
.callout-leave-active {
  transition: opacity 0.25s ease;
}
.callout-enter-active .tc-card {
  transition: opacity 0.3s ease 0.15s, translate 0.3s ease 0.15s;
}
.callout-enter-active .tc-stem {
  transition: scale 0.2s ease;
}
.callout-enter-from,
.callout-leave-to {
  opacity: 0;
}
.callout-enter-from .tc-card {
  opacity: 0;
  translate: 0 6px;
}
.callout-enter-from .tc-stem {
  scale: 1 0;
}
@media (prefers-reduced-motion: reduce) {
  .callout-enter-active,
  .callout-leave-active,
  .callout-enter-active .tc-card,
  .callout-enter-active .tc-stem {
    transition: none;
  }
}
.tour-hud {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 16px;
  margin: 0 auto;
  width: max-content;
  max-width: calc(100% - 24px);
  z-index: 6;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 4px 4px 14px;
  border-radius: 8px;
  background: var(--canvas-btn);
  color: #fff;
  font: 13px/1.2 var(--font);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.22);
}
.tour-hint {
  color: rgba(255, 255, 255, 0.75);
  white-space: nowrap;
  margin-right: 6px;
}
.tour-hint kbd {
  margin: 0 1px;
}
.tour-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border: none;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  font: inherit;
  cursor: pointer;
  white-space: nowrap;
}
.tour-btn .material-icons {
  font-size: 18px;
}
.tour-btn:hover {
  background: rgba(255, 255, 255, 0.18);
}
.tour-btn.on {
  background: var(--brand);
}
.tour-btn:focus-visible,
.tour-pad-btn:focus-visible {
  outline: 2px solid #fff;
  outline-offset: -2px;
}
.tour-pad {
  position: absolute;
  left: 16px;
  bottom: 16px;
  z-index: 6;
  display: grid;
  grid-template-areas: 'turnL fwd turnR' 'left back right';
  grid-template-columns: repeat(3, 44px);
  grid-template-rows: repeat(2, 44px);
  gap: 4px;
  touch-action: none;
  user-select: none;
}
.tour-pad-btn {
  display: grid;
  place-items: center;
  border: none;
  border-radius: 8px;
  background: var(--canvas-btn);
  color: #fff;
  cursor: pointer;
  touch-action: none;
}
.tour-pad-btn:hover {
  background: var(--canvas-btn-hover);
}
.tour-pad-btn:active {
  background: var(--brand);
}
@media (max-width: 900px) {
  .tour-hint {
    display: none;
  }
  .tour-hud {
    bottom: 124px; /* above the walk pad */
    padding-left: 4px;
  }
}
@media (hover: hover) and (pointer: fine) {
  /* mouse and keyboard: the pad is a help, smaller and quieter */
  .tour-pad {
    grid-template-columns: repeat(3, 36px);
    grid-template-rows: repeat(2, 36px);
    opacity: 0.75;
  }
  .tour-pad:hover {
    opacity: 1;
  }
}
.scenery-spin {
  margin-left: auto;
  animation: scenery-spin 1s linear infinite;
}
@keyframes scenery-spin {
  to {
    transform: rotate(360deg);
  }
}
.scenery-err,
.scenery-credit {
  margin: 6px 10px 0;
  font: 11px/1.3 var(--font);
  color: rgba(255, 255, 255, 0.55);
}
.scenery-err {
  color: #ffb4a8;
}
/* time of day: a short list of lighting choices, the same dark card as Layers */
.time-pop {
  width: 170px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.time-opt {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 34px;
  padding: 0 10px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: rgba(255, 255, 255, 0.85);
  font: 13px var(--font);
  text-align: left;
  cursor: pointer;
}
.time-opt .material-icons {
  font-size: 18px;
  opacity: 0.8;
}
.time-opt:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
}
.time-opt.on {
  background: var(--brand);
  color: #fff;
}
.time-opt:focus-visible {
  outline: 2px solid #fff;
  outline-offset: -2px;
}
/* popovers opened from the toolbar fade and drop in */
.layers-pop,
.parts-dock {
  animation: pop-in 0.18s ease-out;
  transform-origin: top left;
}
@keyframes pop-in {
  from {
    opacity: 0;
    transform: translateY(-6px) scale(0.98);
  }
}
.hint {
  position: absolute;
  left: 12px;
  bottom: 24px;
  max-width: calc(50% - 72px); /* stay clear of the 2D/3D toggle */
  font: 12px/1.4 var(--font);
  color: var(--text-muted);
  pointer-events: none;
}

/* ---- copy formatting mode: copy button, apply marks, top bar (all marks icon-only) ---- */
.viewer :deep(.copy3d) {
  pointer-events: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 2px solid #fff;
  border-radius: 50%;
  background: rgba(34, 34, 34, 0.92);
  color: #fff;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
  cursor: pointer;
}
.viewer :deep(.copy3d .material-icons) {
  font-size: 16px;
}
.viewer :deep(.copy3d.start:hover) {
  background: #000;
}
.viewer :deep(.copy3d.apply) {
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 2px solid #fff;
  border-radius: 50%;
  background: #2e7d32;
}
.viewer :deep(.copy3d.apply:hover) {
  background: #1b5e20;
  box-shadow: 0 0 0 3px rgba(46, 125, 50, 0.35), 0 1px 4px rgba(0, 0, 0, 0.35);
}
.viewer :deep(.copy3d.src) {
  background: var(--acc-fill);
  cursor: default;
}
.viewer :deep(.copy3d.done) {
  background: #2e7d32;
  pointer-events: none;
}
.copy-bar {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 7;
  max-width: min(640px, calc(100% - 160px));
  padding: 3px 4px 3px 12px;
  border-radius: 8px;
  background: var(--canvas-btn);
  color: #fff;
  font: 13px/1.3 var(--font);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25);
}
.copy-row {
  display: flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}
.copy-ico {
  font-size: 18px;
  color: #ffd770;
}
.copy-what {
  overflow: hidden;
  text-overflow: ellipsis;
}
.copy-check {
  font-size: 16px;
  vertical-align: -3px;
  color: #7ee08a;
}
.copy-n {
  padding: 2px 7px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.16);
  font-size: 12px;
}
.copy-done {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  margin-left: 4px;
  padding: 0 8px 0 10px;
  border: none;
  border-radius: 6px;
  background: var(--brand);
  color: #fff;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}
.copy-done:hover {
  filter: brightness(1.1);
}
.copy-msg {
  margin: 2px 0 4px;
  font-size: 12px;
  white-space: normal;
}
.copy-msg.error {
  color: #ffb4a8;
}
.copy-msg.notice {
  color: #b9f0c0;
}
.copy-done kbd {
  background: rgba(255, 255, 255, 0.15);
  border-color: rgba(255, 255, 255, 0.3);
  color: #fff;
}
@media (max-width: 768px), (pointer: coarse) and (max-height: 500px) {
  .copy-bar {
    top: 52px;
    left: 8px;
    right: 8px;
    transform: none;
    max-width: none;
  }
  .copy-row {
    white-space: normal;
    flex-wrap: wrap;
  }
  .copy-done kbd {
    display: none;
  }
}

/* ---- phone: full-width docks ---- */
@media (max-width: 768px), (pointer: coarse) and (max-height: 500px) {
  .tools {
    top: 8px;
    left: 8px;
    right: 8px;
    gap: 6px; /* 9 buttons fit a 390px-wide phone; narrower ones wrap */
    flex-wrap: wrap;
  }
  .layers-pop {
    top: 52px;
    left: 8px;
  }
  .viewer > .elev-dock.narrow {
    left: 8px;
    width: auto;
  }
  .viewer > .parts-dock {
    top: 52px;
    left: 8px;
    right: 8px;
    bottom: 64px;
    width: auto;
  }
  .viewer > .elev-dock {
    left: 8px;
    right: 8px;
    bottom: 64px;
    max-width: none;
  }
  .isolation {
    top: 52px;
    left: 8px;
    right: 8px;
    transform: none;
    max-width: none;
    flex-wrap: wrap;
    row-gap: 2px;
    padding: 4px 4px 4px 10px;
    white-space: normal;
  }
  .iso-dims {
    flex-wrap: wrap;
    gap: 2px 10px;
    padding-left: 0;
    border-left: none;
    flex-basis: 100%;
    order: 5;
  }
  .iso-exit {
    margin-left: auto;
  }
  .iso-exit kbd {
    display: none;
  }
}
/* ---- canvas shell (components/canvas): no toolbar here, and a bar along the bottom ---- */
.viewer.canvas-ui > .layers-pop,
.viewer.canvas-ui > .ar-pop,
.viewer.canvas-ui > .parts-dock {
  top: 12px;
}
.viewer.canvas-ui > .parts-dock {
  bottom: 104px;
}
/* the drawing keeps its own side panel (there is no sidebar), beside an open topic panel */
.viewer.canvas-ui > .elev-dock {
  left: auto;
  bottom: 104px;
  width: min(640px, calc(100% - 366px));
}
.pop-x {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: #fff;
  cursor: pointer;
}
.pop-x .material-icons {
  font-size: 18px;
}
.pop-x:hover {
  background: var(--canvas-btn-hover);
}
.pop-x:focus-visible {
  outline: 2px solid #fff;
  outline-offset: -2px;
}
</style>
