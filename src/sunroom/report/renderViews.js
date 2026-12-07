/**
 * 3D views for the drawing set (browser only): the sunroom built and dressed exactly as in the
 * 3D viewer, rendered off-screen with orthographic (parallel) cameras so the pictures read like
 * drawings, and returned as JPEG bytes for buildReport. Nothing is measured from these images:
 * every dimension in the set is drawn from the layout numbers.
 */
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { buildSunroom, disposeGroup } from '../build3d.js'
import { DEFAULT_LOOK, dressModel } from '../look.js'
import { SECTIONS_4SEASON } from '../spec4season.js'

/**
 * Views, in the order buildReport places them (first = the large one). `side` is how far the
 * camera swings to the viewer's right (+) or left (-) of the front, `up` how high it looks down
 * from; both are ratios of the front distance.
 */
const VIEWS = [
  { label: 'Axonometric view from the front left', side: -0.8, up: 0.5, w: 1960, h: 1272 },
  { label: 'Axonometric view from the front right', side: 0.8, up: 0.5, w: 960, h: 596 },
  { label: 'Front view (parallel projection)', side: 0, up: 0.12, w: 960, h: 596 },
]

/**
 * @param layout computeLayout result (ok)
 * @param look   the 3D finish (useLook), default the standard white
 * @returns {Promise<{ images: { bytes: Uint8Array, label: string }[], notes: string[] }>}
 *          rejects when WebGL is not available
 */
export async function renderReportViews(layout, look = DEFAULT_LOOK) {
  const canvas = document.createElement('canvas')
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true })
  let envMap = null
  let model = null
  const extra = []
  try {
    renderer.setPixelRatio(1)
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 0.9

    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0xffffff)
    const pmrem = new THREE.PMREMGenerator(renderer)
    envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    pmrem.dispose()
    scene.environment = envMap
    scene.environmentIntensity = 0.35

    const { group, notes } = buildSunroom(layout, SECTIONS_4SEASON)
    dressModel(group, look, { envMap })
    model = group
    scene.add(model)

    // frame the sunroom itself: the house wall runs on past the room and is cropped
    const box = new THREE.Box3()
    model.updateMatrixWorld(true)
    model.traverse((o) => {
      if (o.isMesh && o.name !== 'house-wall') box.expandByObject(o)
    })
    const c = box.getCenter(new THREE.Vector3())
    const r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 50)

    // light from the front left, high, as in the viewer; soft fill from the sky
    const h = layout.house
    const F = new THREE.Vector3(h.eout.x, 0, h.eout.y).normalize() // world: X = plan x, Z = plan y
    const R = new THREE.Vector3(h.eout.y, 0, -h.eout.x).normalize() // the viewer's right, seen from the front (as planAxes)
    scene.add(new THREE.HemisphereLight(0xffffff, 0xc8c2b4, 0.75))
    const sun = new THREE.DirectionalLight(0xfff6ea, 2.4)
    sun.position.copy(c).addScaledVector(F, r * 1.2).addScaledVector(R, -r * 0.9).add(new THREE.Vector3(0, r * 1.8, 0))
    sun.target.position.copy(c)
    sun.castShadow = true
    sun.shadow.mapSize.set(4096, 4096)
    sun.shadow.bias = -0.0005
    sun.shadow.normalBias = 0.5
    Object.assign(sun.shadow.camera, { left: -r * 1.4, right: r * 1.4, top: r * 1.4, bottom: -r * 1.4, near: 1, far: r * 8 })
    sun.shadow.camera.updateProjectionMatrix()
    scene.add(sun, sun.target)

    // shadow catcher: white page, soft shadow under the room
    const catcher = new THREE.Mesh(new THREE.PlaneGeometry(r * 12, r * 12), new THREE.ShadowMaterial({ opacity: 0.16 }))
    catcher.rotation.x = -Math.PI / 2
    catcher.position.set(c.x, box.min.y - 0.05, c.z)
    catcher.receiveShadow = true
    scene.add(catcher)
    extra.push(catcher)

    const corners = []
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z))

    const images = []
    for (const v of VIEWS) {
      renderer.setSize(v.w, v.h, false)
      const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, r * 20)
      const dir = F.clone().addScaledVector(R, v.side).add(new THREE.Vector3(0, v.up, 0)).normalize()
      cam.position.copy(c).addScaledVector(dir, r * 6)
      cam.up.set(0, 1, 0)
      cam.lookAt(c)
      cam.updateMatrixWorld()
      // fit the model's box to the frame, with a margin
      const inv = cam.matrixWorldInverse
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
      for (const p of corners) {
        const q = p.clone().applyMatrix4(inv)
        x0 = Math.min(x0, q.x)
        x1 = Math.max(x1, q.x)
        y0 = Math.min(y0, q.y)
        y1 = Math.max(y1, q.y)
      }
      const aspect = v.w / v.h
      let hw = ((x1 - x0) / 2) * 1.06
      let hh = ((y1 - y0) / 2) * 1.06
      if (hw / hh > aspect) hh = hw / aspect
      else hw = hh * aspect
      const mx = (x0 + x1) / 2
      const my = (y0 + y1) / 2
      Object.assign(cam, { left: mx - hw, right: mx + hw, top: my + hh, bottom: my - hh })
      cam.updateProjectionMatrix()
      renderer.render(scene, cam)
      images.push({ bytes: await canvasJpeg(canvas, 0.9), label: v.label })
    }
    return { images, notes }
  } finally {
    if (model) disposeGroup(model)
    for (const m of extra) {
      m.geometry.dispose()
      m.material.dispose()
    }
    envMap?.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}

function canvasJpeg(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) return reject(new Error('The 3D view could not be encoded.'))
        blob.arrayBuffer().then((b) => resolve(new Uint8Array(b)), reject)
      },
      'image/jpeg',
      quality,
    )
  })
}
