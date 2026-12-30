import { inject, onBeforeUnmount, watch } from 'vue'

/**
 * Canvas shell: what the layers (WallsLayer.vue, RoofLayer.vue, ...) are built on.
 *
 * A layer is drawn over the plan or the 3D view by CanvasLayers.vue while its topic is open. It
 * reads the plan / layout, and edits ONLY through the plan operations (geometry.js, roofPanels.js,
 * panelOptions.js, ...), which return { ok, plan } or { ok: false, error }. Nothing is measured
 * from rendered geometry. World coordinates: { x: plan x, y: up, z: plan y }, inches.
 *
 * useShell()    { topic, more(id), parts(tab), show(view), say(kind, text), view }
 *     topic     ref: 'walls' | 'openings' | 'roof' | 'floor' | 'colors' | 'summary' | null
 *     view      ref: '2d' | '3d' | 'wall' (the flat wall drawing)
 *     more(id)  opens the panel with the rarely used settings of a topic (TopicPanel.vue)
 *     parts(tab) opens the parts list on 'frame' | 'roof' | 'floor' (PartsList.vue)
 *     say       'ok' | 'error' toast
 * useOverlay()  computed: the overlay of the view on screen, or null while it cannot take overlays
 *               (isolated part, exploded, walk-through, copy mode, the wall drawing):
 *     is3d
 *     project(p)            world point -> { x, y, front } in px of the stage
 *     onFrame(fn) -> off    called whenever the projection may have changed
 *   3D only:
 *     ray(event)            pointer -> { o, d } world ray
 *     cellAt(event)         pointer -> { wall, panel, role } or null
 *     preview(sel | null)   tint a drill.js selection without selecting it
 *     slider(wall, panel)   { open, toggle } of a sliding window, or null (display only)
 *     lookAt(part, wall?)   turn the camera: 'wall' | 'roof' | 'floor' | 'all'
 * Building blocks: Anchored.vue (put anything at a world point), ContextBar.vue (the bar of the
 * selected part), DragHandle.vue (drag along a world axis, or type the value). Styles: canvas.css.
 */
export const useShell = () => inject('canvasShell')
export const useOverlay = () => inject('canvasOverlay')

/** Run fn on every frame of whichever overlay is active (and at once when it changes). */
export function useOverlayFrame(overlay, fn) {
  let off = null
  watch(
    overlay,
    (o) => {
      off?.()
      off = o ? o.onFrame(fn) : null
      fn()
    },
    { immediate: true, flush: 'post' },
  )
  onBeforeUnmount(() => off?.())
}

/**
 * Where the ray { o, d } passes closest to the axis at + t * dir: t in inches, or null when they
 * are (nearly) parallel. dir is a unit vector. Pure.
 */
export function axisParam(ray, at, dir) {
  const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z
  const w = { x: at.x - ray.o.x, y: at.y - ray.o.y, z: at.z - ray.o.z }
  const b = dot(dir, ray.d)
  const c = dot(ray.d, ray.d)
  const den = c - b * b
  if (den < 1e-4 * c) return null
  return (b * dot(ray.d, w) - c * dot(dir, w)) / den
}
