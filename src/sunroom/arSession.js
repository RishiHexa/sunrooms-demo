/**
 * WebXR immersive-AR session for the sunroom (VISUAL ONLY): Chrome on ARCore Android phones.
 *
 * Uses its own renderer and scene: the viewer's renderer, post-processing and environment map are
 * not touched (a WebGL context's textures cannot be shared with another one). The AR model comes
 * from arExport.buildArModel (metres, origin on the floor at the footprint centre) and is only
 * placed / turned / scaled as a whole: its geometry is never changed.
 *
 * Flow: the floor is found with WebXR hit testing (horizontal planes only); a footprint outline
 * follows the floor under the screen centre; a tap places the sunroom there, turned to face the
 * phone. The caller's DOM overlay (dom-overlay feature, when the browser offers it) carries the
 * buttons; taps on it are not taken as placement taps (beforexrselect).
 */
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

/** Table-top preview scale (1:TABLETOP). */
export const TABLETOP = 20

const MIN_FLOOR_UP = 0.9 // cos of the steepest surface still taken as floor (~25°)

/**
 * Start an AR session. Must be called from a user gesture (tap): requestSession is the first await.
 * @param {{ group: THREE.Group }} ar     from buildArModel; added to the AR scene (not disposed here)
 * @param {HTMLElement} overlay           DOM overlay root (buttons / messages)
 * @param {{ onState?: (s: 'scanning'|'aim'|'placed') => void, onEnd?: () => void }} [cb]
 */
export async function startArSession(ar, overlay, { onState = () => {}, onEnd = () => {} } = {}) {
  const session = await navigator.xr.requestSession('immersive-ar', {
    requiredFeatures: ['hit-test'],
    optionalFeatures: ['dom-overlay'],
    domOverlay: { root: overlay },
  })

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.shadowMap.autoUpdate = false // the model is static: re-rendered when it is placed / turned / scaled
  renderer.xr.enabled = true
  renderer.xr.setReferenceSpaceType('local')

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera() // replaced by the XR camera while presenting
  const pmrem = new THREE.PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  const envMap = pmrem.fromScene(room, 0.04).texture
  pmrem.dispose()
  room.dispose?.()
  scene.environment = envMap
  scene.environmentIntensity = 0.6
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8d8a80, 1.2))

  // model + its own sun and contact shadow, moved together
  const box = new THREE.Box3().setFromObject(ar.group)
  const size = box.getSize(new THREE.Vector3())
  const r = Math.max(size.x, size.y, size.z, 0.5)
  const holder = new THREE.Group()
  holder.visible = false
  ar.group.traverse((o) => {
    if (!o.isMesh) return
    o.castShadow = !o.material.transparent // glass casts no solid shadow
    o.receiveShadow = true
  })
  holder.add(ar.group)
  const sun = new THREE.DirectionalLight(0xfff4e6, 2.2)
  sun.position.set(r * 0.6, r * 1.8, r * 0.9)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.bias = -0.0005
  sun.shadow.normalBias = 0.02
  Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 0.01, far: r * 5 })
  sun.shadow.camera.updateProjectionMatrix()
  holder.add(sun, sun.target)
  const catcherGeo = new THREE.PlaneGeometry(size.x + 2, size.z + 2).rotateX(-Math.PI / 2)
  const catcherMat = new THREE.ShadowMaterial({ opacity: 0.3 })
  const catcher = new THREE.Mesh(catcherGeo, catcherMat)
  catcher.position.y = 0.002
  catcher.receiveShadow = true
  holder.add(catcher)
  scene.add(holder)

  // floor marker: a ring at the hit point and the model's footprint outline around it
  const ringGeo = new THREE.RingGeometry(0.08, 0.1, 40).rotateX(-Math.PI / 2)
  const markMat = new THREE.MeshBasicMaterial({ color: 0xffffff })
  const lineMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 })
  const outlineGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(box.min.x, 0.003, box.min.z),
    new THREE.Vector3(box.max.x, 0.003, box.min.z),
    new THREE.Vector3(box.max.x, 0.003, box.max.z),
    new THREE.Vector3(box.min.x, 0.003, box.max.z),
  ])
  const outline = new THREE.LineLoop(outlineGeo, lineMat)
  const reticle = new THREE.Group()
  reticle.add(new THREE.Mesh(ringGeo, markMat), outline)
  reticle.visible = false
  scene.add(reticle)

  let state = ''
  const setState = (s) => {
    if (s === state) return
    state = s
    onState(s)
  }
  let placed = false
  let yaw = 0 // user turn, radians (added to "face the phone")
  let scale = 1

  const m4 = new THREE.Matrix4()
  const up = new THREE.Vector3()
  const viewerPos = new THREE.Vector3()
  const facing = (p) => Math.atan2(viewerPos.x - p.x, viewerPos.z - p.z) // model +Z towards the phone

  let hitSource = null
  session
    .requestReferenceSpace('viewer')
    .then((space) => session.requestHitTestSource({ space }))
    .then((src) => {
      hitSource = src
    })
    .catch(() => session.end())

  session.addEventListener('select', () => {
    if (placed || !reticle.visible) return
    placed = true
    holder.position.copy(reticle.position)
    holder.rotation.y = reticle.rotation.y
    holder.scale.setScalar(scale)
    holder.visible = true
    reticle.visible = false
    renderer.shadowMap.needsUpdate = true
    setState('placed')
  })

  renderer.setAnimationLoop((_, frame) => {
    if (frame && !placed) {
      const ref = renderer.xr.getReferenceSpace()
      const pose = frame.getViewerPose(ref)
      if (pose) viewerPos.set(pose.transform.position.x, pose.transform.position.y, pose.transform.position.z)
      let found = false
      if (hitSource) {
        for (const hit of frame.getHitTestResults(hitSource)) {
          const p = hit.getPose(ref)
          if (!p) continue
          m4.fromArray(p.transform.matrix)
          if (up.setFromMatrixColumn(m4, 1).normalize().y < MIN_FLOOR_UP) continue // walls, ramps
          reticle.position.setFromMatrixPosition(m4)
          reticle.rotation.set(0, facing(reticle.position) + yaw, 0)
          outline.scale.setScalar(scale)
          found = true
          break
        }
      }
      reticle.visible = found
      setState(found ? 'aim' : 'scanning')
    }
    renderer.render(scene, camera)
  })

  session.addEventListener('end', () => {
    renderer.setAnimationLoop(null)
    hitSource?.cancel?.()
    holder.remove(ar.group)
    for (const d of [catcherGeo, catcherMat, ringGeo, markMat, lineMat, outlineGeo, envMap]) d.dispose()
    sun.shadow.map?.dispose()
    renderer.dispose()
    onEnd()
  })

  try {
    await renderer.xr.setSession(session)
  } catch (e) {
    session.end()
    throw e
  }
  setState('scanning')

  return {
    /** Turn the sunroom (or the outline, before placing) by `deg` degrees about the vertical. */
    rotate(deg) {
      const a = THREE.MathUtils.degToRad(deg)
      yaw += a
      if (placed) {
        holder.rotation.y += a
        renderer.shadowMap.needsUpdate = true
      }
    },
    /** 1 = full size, or 1 / TABLETOP. */
    setScale(s) {
      scale = s
      if (placed) {
        holder.scale.setScalar(s)
        renderer.shadowMap.needsUpdate = true
      }
    },
    /** Pick the sunroom up again: the outline follows the floor until the next tap. */
    move() {
      placed = false
      holder.visible = false
      setState('scanning')
    },
    end() {
      return session.end()
    },
  }
}
