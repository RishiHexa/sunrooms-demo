/**
 * Light / dark colours for the 3D viewer's scene (visual only).
 *
 * Nothing here feeds the layout, cut list, BOM or pricing, and the model's own materials (frames,
 * glass, roof; see look.js) are not touched: only the backdrop, the ground tint and the dimension
 * lines, which have to stay readable against it.
 *
 * The 'light' entry is exactly what the viewer hard-coded before dark mode existed.
 */
import * as THREE from 'three'

export const SCENE_THEMES = Object.freeze({
  light: { background: 0xe8eef4, fog: 0xe8eef4, groundTint: 0xffffff, dimLine: 0x51627a },
  dark: { background: 0x0e1319, fog: 0x0e1319, groundTint: 0x474e57, dimLine: 0xa9bdd8 },
})

/**
 * Apply a theme to the scene. The ground's own colour (set by look.js, multiplied into its
 * textures) is remembered the first time and tinted from that, so switching back is exact.
 */
export function applySceneTheme(name, { scene, ground, dimMaterial }) {
  const t = SCENE_THEMES[name] ?? SCENE_THEMES.light
  scene.background = new THREE.Color(t.background)
  if (scene.fog) scene.fog.color.set(t.fog)
  if (ground) {
    ground.userData.baseColor ??= ground.material.color.clone()
    ground.material.color.copy(ground.userData.baseColor).multiply(new THREE.Color(t.groundTint))
  }
  if (dimMaterial) dimMaterial.color.set(t.dimLine)
}
