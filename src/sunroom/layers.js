/**
 * Show / hide layers of the 3D view (visual only; nothing here touches the layout, cut list or
 * any stored value). Layers are stacked top -> bottom so the viewer can peel the room from the
 * roof down to the floor track:
 *
 *   roof    everything in the roof group (panels, seams, gutter, back channel, fascia, wedges)
 *   walls   panels, rails, glass, receivers, top / wall channels, corners, the house-wall context
 *   furniture  the staging props (furnish.js); ceiling props also need the roof
 *   track   the floor track: the walls' bottom channels (T05)
 *   deck    the framed floor under the room (floor3d.js; only when the plan has one)
 *   floor   the ground plane (key kept from before the framed floor; shown as "Ground")
 *
 * Classification is by the names build3d.js gives its objects.
 */
export const LAYERS = Object.freeze([
  Object.freeze({ key: 'roof', label: 'Roof', icon: 'roofing' }),
  Object.freeze({ key: 'walls', label: 'Walls', icon: 'view_week' }),
  Object.freeze({ key: 'furniture', label: 'Furniture', icon: 'chair' }), // staging props, not model meshes (layerOf never returns it)
  Object.freeze({ key: 'track', label: 'Floor track', icon: 'horizontal_rule' }),
  Object.freeze({ key: 'deck', label: 'Floor', icon: 'grid_on' }),
  Object.freeze({ key: 'floor', label: 'Ground', icon: 'crop_square' }),
])

export const ALL_LAYERS_ON = Object.freeze(Object.fromEntries(LAYERS.map((l) => [l.key, true])))

/**
 * Layer of a built mesh.
 * @param topGroup name of the model's top-level group holding the mesh ('roof', 'wall-2',
 *   'corner-1'), or '' for a mesh directly under the model (the house-wall context)
 * @param meshName the mesh's own name
 */
export function layerOf(topGroup, meshName) {
  if (topGroup === 'roof') return 'roof'
  if (topGroup === 'floor') return 'deck'
  if (meshName === 'bottom-channel') return 'track'
  return 'walls'
}

/**
 * Peel levels for the slider: level k hides the top k layers.
 * 0 = everything, 1 = no roof, 2 = furniture down, 3 = floor track + floor + ground,
 * 4 = floor + ground, 5 = ground only, 6 = nothing.
 */
export const PEEL_MAX = LAYERS.length

export function peel(level) {
  const k = Math.max(0, Math.min(PEEL_MAX, Math.round(level)))
  return Object.fromEntries(LAYERS.map((l, i) => [l.key, i >= k]))
}

/** Peel level matching a visibility map, or null when it is not a top-down peel (custom mix). */
export function peelLevel(vis) {
  for (let k = 0; k <= PEEL_MAX; k++) {
    const p = peel(k)
    if (LAYERS.every((l) => !!vis[l.key] === p[l.key])) return k
  }
  return null
}

/** Only `key` shown; soloing the layer that is already alone shows everything again. */
export function solo(vis, key) {
  const alone = LAYERS.every((l) => !!vis[l.key] === (l.key === key))
  return alone ? { ...ALL_LAYERS_ON } : Object.fromEntries(LAYERS.map((l) => [l.key, l.key === key]))
}
