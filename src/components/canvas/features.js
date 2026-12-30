/**
 * Every feature of the app, for the "Find anything" box (FindBox.vue). The single source of its
 * search: add an entry here when a feature is added.
 *
 *   { id, label, where, words, topic, action }
 *   where   where it is on screen, in a few plain words
 *   words   synonyms people might type
 *   topic   the tab it belongs to (useCanvasUi.js TOPICS), or null
 *   action  { type: 'topic' }  open the topic
 *           { type: 'more' }   open the topic's panel of rarely used settings
 *           { type: 'view', tool }  run a 3D view tool (SunroomViewer3D.vue `tools`)
 *           { type: 'show', view: '2d' | '3d' }
 *           { type: 'app', name }   save, open, pdf, parts-excel, undo, redo, fit, dimensions,
 *                                   units, theme, summary
 */

const TOPIC = { type: 'topic' }
const MORE = { type: 'more' }

const f = (id, label, where, words, topic, action = TOPIC) =>
  Object.freeze({ id, label, where, words: Object.freeze(words.split(', ')), topic, action: Object.freeze(action) })
const tool = (id, label, words, where = 'Buttons at the top left of the 3D view') => f(`tool-${id}`, label, where, words, null, { type: 'view', tool: id })
const app = (id, label, where, words, name = id) => f(id, label, where, words, null, { type: 'app', name })

export const FEATURES = Object.freeze([
  // walls
  f('wall-width', 'Wall width', 'Walls: drag a wall, or type its length', 'length, size, resize, dimension', 'walls'),
  f('wall-lock', 'Lock wall length', 'Walls: click a wall, then the lock', 'fix, freeze, keep, width', 'walls'),
  f('house-wall', 'House wall', 'Walls: click a wall, then House wall', 'attach, back, existing', 'walls'),
  f('add-corner', 'Add corner', '2D plan: click a wall, then Add corner', 'split wall, point, vertex, shape', 'walls', { type: 'show', view: '2d' }),
  f('corner-45', '45 degree corner', '2D plan: the 45° button at a corner', '45°, chamfer, angled, angle, bay, cut', 'walls', { type: 'show', view: '2d' }),
  f('move-wall', 'Move a wall', '2D plan: drag the wall', 'drag, position, depth, shape', 'walls', { type: 'show', view: '2d' }),
  f('panel-count', 'Panel count', 'Walls: click a wall, then minus or plus', 'number of panels, divide, how many, windows', 'walls'),
  f('panel-count-auto', 'Automatic panel count', 'Walls: click a wall, then Auto', 'auto, default, reset panels', 'walls'),
  f('panel-limits', 'Panel width limits', 'Walls, more settings', 'minimum, maximum, min, max, range', 'walls', MORE),

  // doors and windows
  f('type-fixed', 'Fixed window', 'Doors & windows: click a panel', 'type, picture window, glass, non opening', 'openings'),
  f('type-slider', 'Sliding window', 'Doors & windows: click a panel', 'type, slider, horizontal', 'openings'),
  f('type-casement', 'Casement window', 'Doors & windows: click a panel', 'type, hinged, crank, swing', 'openings'),
  f('type-solid', 'Solid wall panel', 'Doors & windows: click a panel', 'type, window, insulated, no glass, blank', 'openings'),
  f('type-door', 'Door', 'Doors & windows: click a panel', 'type, entry, entrance, exit, hinged door', 'openings'),
  f('transom', 'Transom', 'Doors & windows: click a panel', 'top window, transom rail, upper', 'openings'),
  f('knee-solid', 'Solid knee', 'Doors & windows: click a panel', 'knee wall fill, bottom, kick panel', 'openings'),
  f('panel-width', 'Panel width', 'Doors & windows: click a panel, then its width', 'window width, door position, resize, size', 'openings'),
  f('panel-width-lock', 'Lock panel width', 'Doors & windows: click a panel, then the lock', 'fix, freeze, unlock, window size', 'openings'),
  f('knee-height', 'Knee rail height', 'Doors & windows: click a panel, then its knee rail', 'knee wall, sill, window height, bottom rail', 'openings'),
  f('rows-merge', 'Merge rows', 'Doors & windows: double-click a row, Shift-click another', 'join, combine, cells', 'openings'),
  f('rows-split', 'Split rows', 'Doors & windows: double-click a row', 'divide, cells, add rail', 'openings'),
  f('copy-format', 'Copy formatting', 'Doors & windows: click a panel, then Copy to', 'paste, duplicate, same as, windows', 'openings'),

  // roof and room heights
  f('front-height', 'Front height', 'Roof: drag the front roof edge, or type', 'wall height, room height, eave, low side', 'roof'),
  f('house-height', 'Height at the house', 'Roof: drag the roof at the house, or type', 'back height, wall height, room height, ridge, high side', 'roof'),
  f('roof-studio', 'Studio roof', 'Roof: shape', 'style, lean-to, leanto, single slope, shed', 'roof'),
  f('roof-aframe', 'A-frame roof', 'Roof: shape', 'style, gable, peaked, cathedral', 'roof'),
  f('roof-pitch', 'Roof pitch', 'Roof, with A-frame chosen: drag the ridge, or type', 'slope, angle, fall, steep', 'roof'),
  f('overhang-front', 'Front overhang', 'Roof: drag the front roof edge, or type', 'eave, gutter, gable, extend', 'roof'),
  f('overhang-sides', 'Left and right overhang', 'Roof: drag a side roof edge, or type', 'eaves, sides, extend', 'roof'),
  f('overhang-all', 'Overhang on all edges', 'Roof, more settings', 'eaves, every side, same, extend', 'roof', MORE),
  f('roof-partial', 'Partial roof panel', 'Roof: Partial panel', 'cut panel, leftover, position, split evenly', 'roof'),
  f('roof-panel-type', 'Roof panel type', 'Roof, more settings', 'material, foam, insulated', 'roof', MORE),
  f('roof-panel-width', 'Roof panel width', 'Roof, more settings', 'size, sheet', 'roof', MORE),
  f('roof-panel-length', 'Roof panel length', 'Roof, more settings', 'size, sheet', 'roof', MORE),
  f('roof-panel-depth', 'Roof panel depth', 'Roof, more settings', 'thickness, size', 'roof', MORE),

  // colors
  f('frame-color', 'Frame color', 'Colors', 'colour, paint, finish, white, bronze', 'colors'),
  f('roof-color', 'Roof color', 'Colors', 'colour, paint, finish', 'colors'),

  // floor
  f('floor-framed', 'Framed floor', 'Floor', 'deck, joists, piles, foundation, add floor', 'floor'),
  f('floor-height', 'Floor height above ground', 'Floor', 'grade, elevation, raised, deck height', 'floor'),
  f('floor-finish', 'Floor finish', 'Floor', 'covering, wood, tile, carpet, colour, color, surface', 'floor'),
  f('floor-materials', 'Floor materials', 'Parts, Floor tab', 'lumber, what it takes, quantities, takeoff, joists', 'floor', { type: 'parts', tab: 'floor' }),

  // 3D view tools
  tool('fullscreen', 'Full screen', 'maximize, big, present'),
  tool('explode', 'Explode view', 'take apart, parts apart, assembly'),
  tool('sliders', 'Open sliding windows', 'sliders, slide, animate'),
  tool('layers', 'Layers', 'show, hide, visibility, walls, roof'),
  tool('time', 'Time of day', 'light, sun, night, evening, shadows, lighting'),
  tool('scenery', 'Outside view', 'scenery, background, garden, landscape'),
  tool('tour', 'Walk inside', 'tour, walkthrough, walk-through, first person'),
  tool('parts', 'Parts list', 'cut list, bill of materials, bom, profiles'),
  tool('furniture', 'Furniture', 'props, chairs, sofa, decorate, staging'),
  tool('ar', 'View in AR on your phone', 'phone, qr, qr code, augmented reality, mobile, share, link'),

  // app
  app('dimensions', 'Dimensions', 'Buttons at the top right of the canvas', 'measurements, sizes, labels, show, hide'),
  app('units', 'Inches or mm', 'Top right of the canvas', 'units, millimetres, millimeters, mm, metric, imperial, inch'),
  app('fit', 'Fit to view', 'Buttons at the top right of the canvas', 'zoom, center, centre, reset view, recenter'),
  app('undo', 'Undo', 'Top right of the canvas, or Ctrl+Z', 'back, revert, mistake'),
  app('redo', 'Redo', 'Top right of the canvas, or Ctrl+Y', 'again, forward'),
  app('theme', 'Dark mode', 'Top bar', 'light mode, theme, night, appearance'),
  app('save', 'Save', 'Top bar', 'download, file, keep, export, json'),
  app('open', 'Open', 'Top bar', 'load, file, upload, import'),
  app('pdf', 'Drawing set (PDF)', 'Top bar, Export', 'print, drawings, plans, report, permit'),
  app('parts-excel', 'Parts list (Excel)', 'Top bar, Export', 'cut list, spreadsheet, xlsx, export, bom'),
  app('summary', 'Build summary', 'Top bar, Summary', 'problems, errors, warnings, sizes, overview, area'),
])

/** Shown before anything is typed: what people look for most. */
const DEFAULT_IDS = ['wall-width', 'panel-count', 'type-door', 'front-height', 'overhang-front', 'frame-color', 'units', 'pdf']

const tokens = (text) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)

const INDEX = FEATURES.map((feature) => ({
  feature,
  label: tokens(feature.label),
  named: tokens(`${feature.label} ${feature.words.join(' ')}`),
  all: tokens(`${feature.label} ${feature.words.join(' ')} ${feature.where}`),
}))

/**
 * Features matching every typed word as the start of a word in the label, synonyms or place.
 * Label matches come first, then synonym matches, then matches that need the place.
 */
export function searchFeatures(query) {
  const text = String(query ?? '').trim()
  if (!text) return DEFAULT_IDS.map((id) => FEATURES.find((x) => x.id === id))
  const typed = tokens(text)
  if (!typed.length) return []
  const has = (words) => typed.every((t) => words.some((w) => w.startsWith(t)))
  const rank = (e) => (has(e.label) ? 0 : has(e.named) ? 1 : 2)
  return INDEX.filter((e) => has(e.all))
    .sort((a, b) => rank(a) - rank(b)) // stable: list order within a rank
    .map((e) => e.feature)
}
