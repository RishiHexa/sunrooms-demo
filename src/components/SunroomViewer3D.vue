<script setup>
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { buildSunroom, disposeGroup } from '../sunroom/build3d.js'
import { CEILING_PROPS, PROP_IDS, planFurniture } from '../sunroom/furnish.js'
import { FRAME_FINISHES, ROOF_FINISHES, applyFinish, dressGround, dressModel } from '../sunroom/look.js'
import { useLook } from '../sunroom/useLook.js'
import { RAIL_FIELD, RAIL_LABEL, useResizeGrips } from '../sunroom/useResizeGrips.js'
import { computeCutList } from '../sunroom/cutlist.js'
import { buildCutListWorkbook } from '../sunroom/cutlistExport.js'
import PartsList from './PartsList.vue'
import { applyExplode, prepareExplode, wallExplodeOffset } from '../sunroom/explode.js'
import { SECTIONS_4SEASON } from '../sunroom/spec4season.js'
import { interiorAngle, outwardNormal, wallEndpoints, wallLength } from '../floorplan/geometry.js'
import { formatAngle, formatInches, formatMm } from '../floorplan/units.js'
import { useFloorPlan } from '../floorplan/useFloorPlan.js'
import { useWallEditor } from '../floorplan/useWallEditor.js'
import DimensionsPanel from './DimensionsPanel.vue'
import WallElevation from './WallElevation.vue'
import { buildArModel } from '../sunroom/arExport.js'
const ArPanel = defineAsyncComponent(() => import('./ArPanel.vue')) // AR code loads on first use
import { panelAt, panelRows, rowAt, rowBands, MAIN_ROLES } from '../sunroom/rows.js'
import { panelTopAt } from '../sunroom/layout.js'
import { SLIDER_MOTION, easeSlide } from '../sunroom/slider.js'
import {
  NO_SELECTION,
  click as drillClick,
  doubleClick as drillDoubleClick,
  isCellSelected,
  isMultiWall,
  level as drillLevel,
  makeSelection,
  partOf,
  reconcile,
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
import { useIsPhone } from '../useMedia.js'
import { ALL_LAYERS_ON, LAYERS, PEEL_MAX, layerOf, peel, peelLevel, solo } from '../sunroom/layers.js'

const props = defineProps({
  layout: { type: Object, required: true },
  active: { type: Boolean, default: true },
})
const emit = defineEmits(['notes'])

const { plan, unit } = useFloorPlan()
// The wall editor's open wall is the 3D selection (edited in the Dimensions panel).
const { editor, open: selectWall, close: deselectWall, setLength, orientation, lock, house } = useWallEditor()

// Drill-down selection wall -> panel(s) -> row(s) (UI only, sunroom/drill.js). The wall part is the
// wall editor's open wall; panels / rows are kept per wall, so changing the wall resets them.
// Ctrl + click adds parts on other walls (selection.others); the primary wall stays the wall
// editor's open wall, the elevation's wall and the resize grips' wall.
const drill = ref(NO_SELECTION)
const selection = computed(() => {
  const wall = editor.open ? editor.wall : -1
  const d = drill.value
  return reconcile(d.wall === wall && wall >= 0 ? d : makeSelection(wall), props.layout)
})
const showElevation = computed(() => selection.value.wall >= 0 && !plan.value.walls[selection.value.wall]?.house)
function applyDrill(next) {
  const cur = selection.value
  if (next.wall !== cur.wall) {
    if (next.wall >= 0) selectWall(next.wall)
    else deselectWall()
  }
  drill.value = makeSelection(next.wall, next.panels, next.cells, next.others)
}

const root = ref(null)
let renderer, labelRenderer, scene, camera, controls, sun, ground, model, dims, picks, resizeObserver, frame
let envMap, composer, gtaoPass
const GROUND_DIAMETER = 6000
let fitted = false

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

  // image-based light: gives the painted aluminium and the glass something to reflect
  const pmrem = new THREE.PMREMGenerator(renderer)
  envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  pmrem.dispose()
  scene.environment = envMap
  scene.environmentIntensity = 0.3

  scene.add(new THREE.HemisphereLight(0xffffff, 0xb8b0a0, 0.6))
  sun = new THREE.DirectionalLight(0xfff4e6, 2.6)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.bias = -0.0005
  sun.shadow.normalBias = 0.5
  scene.add(sun, sun.target)

  ground = new THREE.Mesh(new THREE.CircleGeometry(GROUND_DIAMETER / 2, 64), new THREE.MeshStandardMaterial({ color: 0xcfd3cc, roughness: 1 }))
  ground.rotation.x = -Math.PI / 2
  ground.position.y = -0.05
  ground.receiveShadow = true
  dressGround(ground, GROUND_DIAMETER)
  scene.add(ground)
  scene.add(batches.group)
  // picking works on the per-member meshes and the hidden wall pick surfaces (LOGICAL_LAYER)
  raycaster.layers.enable(LOGICAL_LAYER)

  initComposer()

  const el = renderer.domElement
  el.addEventListener('pointerdown', onPointerDown)
  el.addEventListener('pointerup', onPointerUp)
  el.addEventListener('pointermove', onPointerMove)
  el.addEventListener('pointerleave', onPointerLeave)
  el.addEventListener('dblclick', onDoubleClick)
  el.addEventListener('webglcontextrestored', onContextRestored)
  controls.addEventListener('start', cancelFlight) // user takes over the camera
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)

  resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(root.value)
  resize()
  loop()
}

function resize() {
  const w = root.value.clientWidth
  const h = root.value.clientHeight
  if (!w || !h) return
  renderer.setSize(w, h)
  composer?.setSize(w, h)
  labelRenderer.setSize(w, h)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
}

let lastTime = 0
function loop(now = performance.now()) {
  frame = requestAnimationFrame(loop)
  const dt = Math.min((now - (lastTime || now)) / 1000, 0.1)
  lastTime = now
  if (!props.active || arActive) return // an AR session draws with its own renderer
  stepExplode(dt)
  stepSlides(dt)
  stepFlight(now)
  controls.update()
  syncBatches()
  // renderer.info resets on every render() call by default, so with AO (several composer passes)
  // it would only report the last pass. Reset once per frame instead to count the whole frame.
  renderer.info.reset()
  if (look.value.ao && composer) {
    // AO reads the depth the scene pass just wrote (composer.readBuffer)
    const depth = composer.readBuffer.depthTexture
    if (gtaoPass.depthTexture !== depth) gtaoPass.setGBuffer(depth)
    composer.render(dt)
  } else renderer.render(scene, camera)
  batches.flushRetired() // the new model has drawn: the old batch materials can go
  labelRenderer.render(scene, camera)
  sampleStats(now)
}

// ---------------------------------------------------------------------------
// Render stats (viewer diagnostics only): frame rate, draw calls and triangles of the last frame,
// from three's own renderer.info. Draw calls include shadow-map and AO passes. Published to Vue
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

/**
 * Screen-space ambient occlusion (GTAO) between members, roof and house; visual only. Scene units
 * are inches, so the AO radius is in inches. AO works from the depth the scene pass already wrote
 * (normals reconstructed from depth), so the scene is drawn once per frame, not twice. Meshes that
 * write no depth cast no occlusion: glass, ghosted / tint overlays and the pick surfaces
 * (depthWrite off). Dimension lines do write depth; they are thin and their occlusion is negligible.
 */
function initComposer() {
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(1, 1) })
  composer = new EffectComposer(renderer, target) // each of its two buffers gets its own depth texture
  composer.setPixelRatio(renderer.getPixelRatio())
  composer.addPass(new RenderPass(scene, camera))
  gtaoPass = new GTAOPass(scene, camera, 1, 1, { depthTexture: composer.readBuffer.depthTexture })
  gtaoPass.updateGtaoMaterial({ radius: 10, distanceExponent: 1.5, thickness: 4, scale: 1, samples: 16 })
  gtaoPass.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 })
  gtaoPass.blendIntensity = 1
  composer.addPass(gtaoPass)
  composer.addPass(new OutputPass())
}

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
    const state = hovered ? STATE.hover : drill ? STATE.drill : prev ? STATE.preview : on ? STATE.highlight : STATE.base
    o.material = state === STATE.hover ? hoverOf(base) : state === STATE.drill ? drillOf(base) : state === STATE.preview ? previewOf(base) : state === STATE.highlight ? highlightOf(base) : base
    meshState.set(o, state)
  })
  statesDirty = true
  for (const m of picks.children) {
    m.material = parts.has(`wall-${m.userData.wallIndex}`) ? pickSelected : m.userData.unbuilt ? pickUnbuilt : pickHidden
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
  down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null
}
function onPointerUp(e) {
  if (!down || e.button !== 0) return
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y)
  down = null
  if (moved > CLICK_SLOP_PX) return // orbit drag, not a click
  if (copy.state.active) return // copy formatting mode: only its apply buttons act
  if (e.shiftKey) {
    const mesh = pickComponent(e)
    if (mesh) isolate(componentKey(mesh), { frame: true })
    return
  }
  if (isolated.value) return // wall selection is off while a component is isolated
  applyDrill(drillClick(selection.value, drillHitAt(e), e.ctrlKey || e.metaKey))
}
// Double-click drills down: wall -> panel -> row (see sunroom/drill.js)
function onDoubleClick(e) {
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
  if (!renderer || !lastPointer) return
  if (copy.state.active) return clearHoverForCopy() // copy formatting mode: no hover tints / tabs / grips
  const mesh = shiftDown ? pickComponent(lastPointer) : null
  setHover(mesh ? componentKey(mesh) : null)
  setHoverCell(shiftDown || isolated.value ? null : hoverCellAt(lastPointer))
  const over = shiftDown ? !!mesh : !isolated.value && pickAt(lastPointer) >= 0
  renderer.domElement.style.cursor = over ? 'pointer' : ''
}
function onPointerMove(e) {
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
// Normal mode: a "Copy" button at the centre of the selected cell when the selection is copyable
// (one main cell, or one panel = its main cell). Copy mode: the normal selection is off (clicks,
// double-clicks, hover tints, selection tabs, resize grips) and every cell the copied type can go
// on, on every wall, gets an apply button at its centre; a click pastes it (one undo step).
// Cells that cannot take it get a faded button whose tooltip says why. The copied cell shows a
// "Copied" badge, a pasted cell a brief "Applied" check. Done (top bar) or Esc ends the mode.
// Positions are cell centres from the layout openings and panelRows, like the tabs; nothing is
// read from the 3D geometry.
// ---------------------------------------------------------------------------
const copy = useCopyFormat()
const copyState = copy.state
const copyOk = computed(() => copy.targets.value.filter((t) => t.ok).length)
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
function copyButton(kind, icon, text, title) {
  const el = document.createElement('button')
  el.type = 'button'
  el.className = `copy3d ${kind}`
  el.title = title
  el.setAttribute('aria-label', title)
  el.innerHTML = `<span class="material-icons" aria-hidden="true">${icon}</span>`
  if (text) {
    const t = document.createElement('span')
    t.textContent = text
    el.appendChild(t)
  }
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
    if (s) add(s, copyButton('start', 'content_copy', 'Copy', `Copy this cell's formatting (${s.label}) and paste it on other cells`), () => copy.start(s))
  } else if (src) {
    add(src, copyButton('src', 'content_copy', 'Copied', `${src.label} copied from here`))
    for (const t of copy.targets.value) {
      const where = `${wallName(t.wall)} wall, panel ${t.panel + 1}`
      const el = copyButton(t.ok ? 'apply' : 'apply off', t.ok ? 'check' : 'block', '', t.ok ? `Paste ${src.label} here (${where})` : `${where}: ${t.reason}`)
      if (!t.ok) el.setAttribute('aria-disabled', 'true')
      add(t, el, t.ok ? () => copy.paste(t) : null)
    }
    if (copyState.last) add(copyState.last, copyButton('done', 'check_circle', 'Applied', 'Pasted'))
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
  if (e.key === 'Shift') {
    shiftDown = false
    updateHover()
  }
}
function onBlur() {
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
const layers = ref({ ...ALL_LAYERS_ON })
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
    showParts.value = false
    showLook.value = false
    showAr.value = false
  }
}

/** Mesh / ground visibility from the layer toggles, or the isolated component alone. */
function applyVisibility() {
  const vis = layers.value
  if (ground) ground.visible = vis.floor
  syncFurnitureVisibility()
  if (!model) return
  const iso = isolatedMeshes.length > 0
  model.traverse((o) => {
    if (o.isMesh) o.visible = iso ? isolatedMeshes.includes(o) : !!vis[layerOf(topGroupOf(o), o.name)]
  })
  batchesDirty = true // the batches hold only what is shown
  arRevision.value++ // AR shows only what is shown
}
watch(layers, () => {
  applyVisibility()
  updateOverlays()
})

// ---------------------------------------------------------------------------
// Furniture staging (sunroom/furnish.js + public/props/*.glb). VISUAL ONLY: a separate group, not
// part of `model`, so it is never picked, isolated, exploded, matched to the parts list or drawn
// in the PDF. Placement comes from the layout's numbers; the only thing read from the 3D scene is
// the roof underside a ceiling prop hangs from (visual consuming visual). Hidden while a part is
// isolated or the view is exploded; ceiling props also hide with the roof layer.
// ---------------------------------------------------------------------------
const INCH_PER_M = 39.3701 // props are authored in metres; the scene is in inches
const showFurniture = ref(true)
const furnitureState = ref('idle') // idle | loading | ready | error
let furniture = null // THREE.Group of the placed props
let unmounted = false
const propTemplates = new Map() // id -> prepared template (scaled to inches)

function toggleFurniture() {
  showFurniture.value = !showFurniture.value
  syncFurnitureVisibility()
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

function syncFurnitureVisibility() {
  if (!furniture) return
  invalidateShadows()
  furniture.visible = showFurniture.value && isolatedMeshes.length === 0 && explodeT === 0
  for (const o of furniture.children) o.visible = o.userData.mount !== 'ceiling' || !!layers.value.roof
}

// ---------------------------------------------------------------------------
// Parts list (sunroom/cutlist.js). The cut list is numeric (layout + die sections); the viewer
// only displays it: "View in 3D" isolates the row's mesh, and an isolated part shows the row's
// running length and angles plus a dimension line along its long-point edge. Nothing measured
// from the meshes is shown or fed back.
// ---------------------------------------------------------------------------
const showParts = ref(false)
const partsError = ref('')

// Phones: the Dimensions panel is a bottom sheet toggled from the toolbar, and only one bottom
// dock (Dimensions / Parts list / wall elevation) is shown at a time. Layout only.
const isPhone = useIsPhone()
const dimsOpen = ref(false)
const showDims = computed(() => !isPhone.value || dimsOpen.value)
function toggleDims() {
  dimsOpen.value = !dimsOpen.value
  if (dimsOpen.value) showParts.value = false
}
function toggleParts() {
  showParts.value = !showParts.value
  if (showParts.value) {
    showLayers.value = false
    showLook.value = false
    showAr.value = false
  }
  if (showParts.value && isPhone.value) dimsOpen.value = false
}

// ---------------------------------------------------------------------------
// Look (sunroom/look.js): finish colour preview + ambient occlusion. A viewer preference only —
// not part of the plan, the estimate, the parts list or pricing. State lives in useLook (shared
// with App.vue): remembered per browser, and the colours are saved in configuration files.
// ---------------------------------------------------------------------------
const { look, setLook } = useLook()
const showLook = ref(false)
const frameFinishes = FRAME_FINISHES
const roofFinishes = ROOF_FINISHES
const swatch = (c) => '#' + c.toString(16).padStart(6, '0')
function toggleLookPanel() {
  showLook.value = !showLook.value
  if (showLook.value) {
    showLayers.value = false
    showParts.value = false
    showAr.value = false
  }
}

// AR view (ArPanel.vue + sunroom/arExport.js / arSession.js). VISUAL ONLY: a metre-scaled copy of
// the shown model; nothing is stored or fed back. Built from the assembled model only.
const showAr = ref(false)
const arBlocked = computed(() =>
  exploded.value ? 'Collapse the exploded view first.' : isolated.value ? 'Exit the isolated part first.' : '',
)
function toggleArPanel() {
  showAr.value = !showAr.value
  if (showAr.value) {
    showLayers.value = false
    showParts.value = false
    showLook.value = false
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

function closeDims() {
  if (isPhone.value) dimsOpen.value = false
  deselectWall()
}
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
    const now = new Date()
    const bytes = buildCutListWorkbook(cutList.value, { layout: props.layout, generatedAt: now })
    const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    const url = URL.createObjectURL(blob)
    const p = (n) => String(n).padStart(2, '0')
    const a = document.createElement('a')
    a.href = url
    a.download = `sunroom-parts-list-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.xlsx`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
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
function flyTo(position, target) {
  flight = {
    p0: camera.position.clone(), p1: position.clone(),
    t0: controls.target.clone(), t1: target.clone(),
    start: performance.now(),
  }
}
function cancelFlight() {
  flight = null
}
function stepFlight(now) {
  if (!flight) return
  const k = Math.min(1, (now - flight.start) / FLIGHT_MS)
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
  arRevision.value++
  buildDims()
  syncTabs() // the layout changed: tabs follow the new openings / rails
  syncGrips()
  buildPicks()
  applySelection()
  applyVisibility()
  emit('notes', notes)

  // light + shadow camera around the assembled model (before explode offsets are applied)
  const box = new THREE.Box3().setFromObject(model)
  const c = box.getCenter(new THREE.Vector3())
  const r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 50)
  sun.position.set(c.x + r * 0.8, c.y + r * 1.6, c.z + r * 1.1)
  sun.target.position.copy(c)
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

function fit() {
  if (!model) return
  if (isolated.value) return frameObjects(isolatedMeshes, true)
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
  const dist = r / Math.sin(half) * 0.9
  // view from the outside, opposite the house wall
  const h = props.layout.house
  const out = h ? new THREE.Vector3(h.eout.x, 0, h.eout.y) : new THREE.Vector3(0, 0, 1)
  const side = new THREE.Vector3(h ? h.ea.x : 1, 0, h ? h.ea.y : 0)
  const dir = out.multiplyScalar(0.8).addScaledVector(side, 0.55).add(new THREE.Vector3(0, 0.45, 0)).normalize()
  controls.target.copy(c)
  camera.position.copy(c).addScaledVector(dir, dist)
  camera.near = Math.max(dist / 200, 0.5)
  camera.far = dist * 20
  camera.updateProjectionMatrix()
  controls.update()
}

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
})
onBeforeUnmount(() => {
  unmounted = true
  cancelAnimationFrame(frame)
  resizeObserver?.disconnect()
  renderer?.domElement.removeEventListener('pointerdown', onPointerDown)
  renderer?.domElement.removeEventListener('pointerup', onPointerUp)
  renderer?.domElement.removeEventListener('pointermove', onPointerMove)
  renderer?.domElement.removeEventListener('pointerleave', onPointerLeave)
  renderer?.domElement.removeEventListener('dblclick', onDoubleClick)
  renderer?.domElement.removeEventListener('webglcontextrestored', onContextRestored)
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('blur', onBlur)
  disposeDims()
  disposePicks()
  disposeTabs()
  disposeGrips()
  clearTimeout(resizeMsgTimer)
  disposeIsoDims()
  isoDimMaterial.dispose()
  clearHighlightMats()
  gtaoPass?.dispose()
  composer?.dispose()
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

defineExpose({ fit })
</script>

<template>
  <div ref="root" class="viewer">
    <DimensionsPanel
      v-show="showDims"
      class="panel"
      :layout="layout"
      :unit="unit"
      :wall="editor.open ? editor.wall : -1"
      :wall-error="editor.error"
      @width="setLength"
      @orientation="orientation"
      @lock="lock"
      @house="house"
      @close="closeDims"
    />
    <div class="tools dv-bar">
      <button class="dv-btn" data-tip="Fit to view" aria-label="Fit to view" @click="fit">
        <span class="material-icons" aria-hidden="true">restart_alt</span>
      </button>
      <button
        class="dv-btn"
        :class="{ on: exploded }"
        :data-tip="exploded ? 'Collapse View' : 'Explode View'"
        :aria-label="exploded ? 'Collapse View' : 'Explode View'"
        :aria-pressed="exploded"
        @click="toggleExplode"
      >
        <span class="material-icons" aria-hidden="true">{{ exploded ? 'close_fullscreen' : 'open_in_full' }}</span>
      </button>
      <button
        class="dv-btn"
        :class="{ on: slidable.length && !anySliderClosed }"
        :disabled="!slidable.length"
        :data-tip="!slidable.length ? 'No sliding windows to open (choose Slider for a panel)' : anySliderClosed ? 'Open all sliding windows' : 'Close all sliding windows'"
        :aria-label="!slidable.length ? 'No sliding windows to open' : anySliderClosed ? 'Open all sliding windows' : 'Close all sliding windows'"
        :aria-pressed="slidable.length > 0 && !anySliderClosed"
        @click="toggleAllSliders"
      >
        <span class="material-icons" aria-hidden="true">window</span>
      </button>
      <button
        class="dv-btn"
        :class="{ on: showLayers || layersHidden }"
        data-tip="Show / hide layers"
        aria-label="Show / hide layers"
        :aria-expanded="showLayers"
        @click="toggleLayersPanel"
      >
        <span class="material-icons" aria-hidden="true">layers</span>
      </button>
      <button
        class="dv-btn"
        :class="{ on: showLook }"
        data-tip="Finish &amp; look"
        aria-label="Finish and look"
        :aria-expanded="showLook"
        @click="toggleLookPanel"
      >
        <span class="material-icons" aria-hidden="true">palette</span>
      </button>
      <button
        class="dv-btn"
        :class="{ on: showParts }"
        data-tip="Parts list"
        aria-label="Parts list"
        :aria-pressed="showParts"
        @click="toggleParts"
      >
        <span class="material-icons" aria-hidden="true">list_alt</span>
      </button>
      <button
        class="dv-btn"
        :class="{ on: showFurniture && furnitureState === 'ready' }"
        :disabled="furnitureState !== 'ready'"
        :data-tip="furnitureState === 'loading' ? 'Loading props…' : furnitureState === 'error' ? 'Props could not be loaded' : showFurniture ? 'Hide props' : 'Show props'"
        :aria-label="showFurniture ? 'Hide props' : 'Show props'"
        :aria-pressed="showFurniture && furnitureState === 'ready'"
        @click="toggleFurniture"
      >
        <span class="material-icons" aria-hidden="true">chair</span>
      </button>
      <button
        class="dv-btn"
        :class="{ on: showAr }"
        data-tip="View in AR"
        aria-label="View in AR"
        :aria-expanded="showAr"
        @click="toggleArPanel"
      >
        <span class="material-icons" aria-hidden="true">view_in_ar</span>
      </button>
      <button
        class="dv-btn"
        :class="{ on: showStats }"
        data-tip="Render stats"
        aria-label="Render stats"
        :aria-pressed="showStats"
        @click="toggleStats"
      >
        <span class="material-icons" aria-hidden="true">speed</span>
      </button>
      <button
        v-if="isPhone"
        class="dv-btn"
        :class="{ on: dimsOpen }"
        aria-label="Dimensions"
        :aria-pressed="dimsOpen"
        @click="toggleDims"
      >
        <span class="material-icons" aria-hidden="true">straighten</span>
      </button>
    </div>

    <ArPanel
      v-if="showAr"
      :build="makeArModel"
      :revision="arRevision"
      :blocked="arBlocked"
      @close="showAr = false"
      @session="onArSession"
    />

    <div v-if="showStats && !showLayers && !showLook && !showParts && !showAr" class="layers-pop stats-pop" role="status" aria-label="Render stats">
      <div class="layers-head"><span>Render stats</span></div>
      <dl class="stats-rows dv-mono">
        <div><dt>Frame rate</dt><dd>{{ stats.fps.toFixed(0) }} fps <small>{{ stats.ms.toFixed(1) }} ms</small></dd></div>
        <div><dt>Draw calls</dt><dd>{{ fmtCount(stats.calls) }}</dd></div>
        <div><dt>Triangles</dt><dd>{{ fmtCount(stats.triangles) }}</dd></div>
      </dl>
      <p class="look-note">Last frame, incl. shadow{{ look.ao ? ' and AO' : '' }} passes.</p>
    </div>

    <div v-if="showLayers" class="layers-pop" role="group" aria-label="Layers">
      <div class="layers-head">
        <span>Layers</span>
        <button class="layers-all" :disabled="!layersHidden" @click="layers = { ...ALL_LAYERS_ON }">Show all</button>
      </div>
      <div class="layers-body">
        <input
          class="peel"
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
            </button>
            <button class="layer-solo" :title="`Show only ${l.label.toLowerCase()}`" @click="soloLayer(l.key)">only</button>
          </li>
        </ul>
      </div>
      <ul class="layer-rows layer-extra">
        <li :class="{ off: !showFurniture || furnitureState !== 'ready' }">
          <button
            class="layer-toggle"
            :aria-pressed="showFurniture"
            :disabled="furnitureState !== 'ready'"
            :title="furnitureState === 'loading' ? 'Loading furniture…' : furnitureState === 'error' ? 'Furniture could not be loaded' : showFurniture ? 'Hide furniture' : 'Show furniture'"
            @click="toggleFurniture"
          >
            <span class="material-icons" aria-hidden="true">{{ showFurniture && furnitureState === 'ready' ? 'visibility' : 'visibility_off' }}</span>
            <span class="layer-label">Furniture</span>
          </button>
          <span class="layer-note">{{ furnitureState === 'loading' ? 'loading' : furnitureState === 'error' ? 'unavailable' : 'staging' }}</span>
        </li>
      </ul>
    </div>

    <div v-if="showLook" class="layers-pop look-pop" role="group" aria-label="Finish and look">
      <div class="layers-head"><span>Finish preview</span></div>
      <div class="look-row">
        <span class="look-label">Frame</span>
        <div class="swatches" role="radiogroup" aria-label="Frame colour">
          <button
            v-for="f in frameFinishes"
            :key="f.key"
            class="swatch"
            :class="{ on: look.frame === f.key }"
            :style="{ background: swatch(f.color) }"
            role="radio"
            :aria-checked="look.frame === f.key"
            :aria-label="f.label"
            :title="f.label"
            @click="setLook({ frame: f.key })"
          />
        </div>
      </div>
      <div class="look-row">
        <span class="look-label">Roof</span>
        <div class="swatches" role="radiogroup" aria-label="Roof colour">
          <button
            v-for="f in roofFinishes"
            :key="f.key"
            class="swatch"
            :class="{ on: look.roof === f.key }"
            :style="{ background: swatch(f.color) }"
            role="radio"
            :aria-checked="look.roof === f.key"
            :aria-label="f.label"
            :title="f.label"
            @click="setLook({ roof: f.key })"
          />
        </div>
      </div>
      <label class="look-ao">
        <input type="checkbox" :checked="look.ao" @change="setLook({ ao: $event.target.checked })" />
        Ambient occlusion
      </label>
      <p class="look-note">Preview only — kept in the saved file, not in the plan or parts list.</p>
    </div>

    <PartsList
      v-if="showParts"
      class="parts-dock"
      :cut-list="cutList"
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
        <span class="copy-what">
          Copying <b>{{ copyState.source.label }}</b> —
          <template v-if="copyOk">click <span class="material-icons copy-check" aria-hidden="true">check</span> on cells to paste</template>
          <template v-else>no other cell can take it</template>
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
    <WallElevation
      v-if="showElevation && !isolated && !showParts && !(isPhone && dimsOpen)"
      class="elev-dock"
      :layout="layout"
      :unit="unit"
      :selection="selection"
      :slidable="slidable"
      :slide-goals="slideGoals"
      @select="applyDrill"
      @slide="setSlide"
    />
  </div>
</template>

<style scoped>
.viewer {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
}
.viewer :deep(canvas) {
  display: block;
}
.viewer :deep(.label-layer) {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.viewer :deep(.dim3d) {
  pointer-events: auto;
  border: 1px solid var(--line-key);
  background: var(--veil-92);
  color: var(--ink-0);
  font: 600 12px/1 Roboto, 'Segoe UI', system-ui, sans-serif;
  padding: 4px 7px;
  border-radius: 4px;
  cursor: pointer;
  white-space: nowrap;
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
  font: 600 11px/1.2 Roboto, 'Segoe UI', system-ui, sans-serif;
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
  font: 12px/1.4 Roboto, 'Segoe UI', system-ui, sans-serif;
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
.panel {
  position: absolute;
  top: 12px;
  right: 12px;
  max-height: calc(100% - 80px); /* clear the 2D/3D toggle row */
  z-index: 6;
}
.tools {
  position: absolute;
  top: 12px;
  left: 12px;
  z-index: 5;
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
/* vertical peel slider: one stop per row edge (top = everything, bottom = nothing) */
.peel {
  writing-mode: vertical-lr;
  width: 20px;
  height: calc(4 * 32px + 16px);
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
/* rows outside the roof -> floor peel order (furniture staging): aligned with the rows above */
.layer-extra {
  margin: 8px 0 0 24px;
}
.layer-toggle:disabled {
  cursor: default;
}
.layer-note {
  padding: 0 6px;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.45);
}
.look-pop {
  width: 220px;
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
.look-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 34px;
  padding: 0 4px;
  border-top: 1px dashed rgba(255, 255, 255, 0.18);
}
.look-label {
  color: rgba(255, 255, 255, 0.85);
}
.swatches {
  display: flex;
  gap: 6px;
}
.swatch {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 2px solid rgba(255, 255, 255, 0.25);
  border-radius: 50%;
  cursor: pointer;
}
.swatch:hover {
  border-color: rgba(255, 255, 255, 0.7);
}
.swatch.on {
  border-color: #fff;
  box-shadow: 0 0 0 2px var(--brand);
}
.look-ao {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 34px;
  padding: 0 4px;
  border-top: 1px dashed rgba(255, 255, 255, 0.18);
  border-bottom: 1px dashed rgba(255, 255, 255, 0.18);
  cursor: pointer;
}
.look-ao input {
  accent-color: var(--brand);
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
  width: min(600px, calc(100% - 336px)); /* clear the Dimensions panel */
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
  font: 600 10px/1 Roboto, 'Segoe UI', system-ui, sans-serif;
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
  right: 324px; /* clear the Dimensions panel (300px + gutters) */
  bottom: 68px; /* clear the 2D/3D toggle at the bottom centre (44px + gutters) */
  max-width: 740px; /* a wall is a few hundred px wide at most; keep the dock from stretching across the screen */
  z-index: 5;
}
.hint {
  position: absolute;
  left: 12px;
  bottom: 24px;
  max-width: calc(50% - 72px); /* stay clear of the 2D/3D toggle */
  font: 12px/1.4 Roboto, 'Segoe UI', system-ui, sans-serif;
  color: var(--text-muted);
  pointer-events: none;
}

/* ---- copy formatting mode: Copy button, apply marks, top bar ---- */
.viewer :deep(.copy3d) {
  pointer-events: auto;
  display: flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px 0 8px;
  border: 0;
  border-radius: 14px;
  background: rgba(34, 34, 34, 0.92);
  color: #fff;
  font: 600 12px/1 var(--font);
  white-space: nowrap;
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
.viewer :deep(.copy3d.apply.off) {
  width: 22px;
  height: 22px;
  border-width: 1px;
  background: rgba(110, 110, 110, 0.6);
  box-shadow: none;
  cursor: not-allowed;
}
.viewer :deep(.copy3d.apply.off .material-icons) {
  font-size: 13px;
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
@media (max-width: 768px) {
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

/* ---- phone: full-width docks; one bottom dock at a time (see showDims / toggleParts) ---- */
@media (max-width: 768px) {
  .tools {
    top: 8px;
    left: 8px;
    right: 8px;
    gap: 6px; /* 9 buttons fit a 390px-wide phone; narrower ones wrap */
    flex-wrap: wrap;
  }
  .viewer > .panel {
    top: auto;
    left: 8px;
    right: 8px;
    bottom: 64px; /* above the 2D/3D toggle */
    width: auto;
    max-height: min(60%, calc(100% - 124px)); /* keep the toolbar row free */
  }
  .layers-pop {
    top: 52px;
    left: 8px;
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
</style>
