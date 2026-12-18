/**
 * Save / load of a configuration as a JSON file (pure: no DOM here, see saveLoadFile.js).
 *
 * A configuration is the floor plan (corners, wall constraints, panel counts / types / sizes,
 * heights, roof style, roof panel settings), the display unit and the frame / roof colour chosen in
 * the 3D viewer. Lengths are always stored in inches. The light / dark theme is a viewer
 * preference, not part of the build, so it is not saved.
 *
 * File shape:
 *   { "format": "sunroom-config", "version": 1, "savedAt": "<ISO time>", "unit": "in" | "mm",
 *     "look": { "frame": "<finish key>", "roof": "<finish key>" },   (optional: older files have none)
 *     "plan": { ...plan } }
 *
 * parseConfig never trusts the file: it checks every field, rebuilds the plan from known fields
 * only (so a hand-edited or foreign file cannot smuggle in odd keys) and runs the same
 * validatePlan the editor uses. It returns { ok, plan, unit, look } or { ok: false, error };
 * `look` is null when the file has none (so loading it leaves the current colours alone), and an
 * unknown finish key falls back to the default finish instead of refusing the file.
 */
import { clonePlan, FLOOR_FINISH_KEYS, validatePlan } from './geometry.js'
import { normalizeLook } from '../sunroom/finishes.js'
import { SPEC_4SEASON } from '../sunroom/spec4season.js'

export const CONFIG_FORMAT = 'sunroom-config'
export const CONFIG_VERSION = 1

const PANEL_TYPES = ['fixed', 'slider', 'casement', 'solid', 'door'] // spec panelTypes
// 'studio' = the A-frame roof (named Studio before the supplier's 2026-12-11 correction; the key is
// kept so older files load unchanged, see geometry.js). Single-slope ("Studio") = no roof key.
const ROOF_STYLES = ['studio']
const LIMIT_TYPES = Object.keys(SPEC_4SEASON.panelLimits) // panel types with width limits (door has none)
const ROOF_FILLS = ['start', 'end', 'split'] // where the partial roof panel goes
const MAX_WALLS = 200 // sanity bound, nobody builds a 200-sided sunroom

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
const numOrNull = (v) => v == null || isNum(v)

/** The JSON text of a configuration. `look` = the viewer's finish ({ frame, roof, ... }), optional. */
export function serializeConfig(plan, unit = 'in', now = new Date(), look = null) {
  const finish = look ? normalizeLook(look) : null
  return JSON.stringify(
    {
      format: CONFIG_FORMAT,
      version: CONFIG_VERSION,
      savedAt: now.toISOString(),
      unit: unit === 'mm' ? 'mm' : 'in',
      ...(finish && { look: { frame: finish.frame, roof: finish.roof } }),
      plan: clonePlan(plan),
    },
    null,
    2,
  )
}

/** A download file name such as "sunroom-2026-12-07.json". */
export function configFileName(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `sunroom-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.json`
}

const bad = (error) => ({ ok: false, error })

function checkWall(w, i) {
  const at = `Wall ${i + 1}`
  if (!isObj(w)) return `${at} is not an object.`
  if (w.orientation !== null && w.orientation !== 'h' && w.orientation !== 'v') return `${at}: orientation must be "h", "v" or null.`
  if (typeof w.locked !== 'boolean') return `${at}: "locked" must be true or false.`
  if (w.house != null && typeof w.house !== 'boolean') return `${at}: "house" must be true or false.`
  if (w.panels != null && !(Number.isInteger(w.panels) && w.panels >= 1 && w.panels <= 100)) return `${at}: the panel count must be a whole number of 1 or more.`
  if (w.windows != null) {
    if (!Array.isArray(w.windows) || w.windows.length > 100) return `${at}: "windows" must be a list.`
    for (const e of w.windows) {
      if (e == null) continue
      if (!isObj(e) || !PANEL_TYPES.includes(e.type)) return `${at}: unknown panel type "${isObj(e) ? e.type : e}".`
      if (e.transom != null && typeof e.transom !== 'boolean') return `${at}: "transom" must be true or false.`
      if (e.kneeSolid != null && typeof e.kneeSolid !== 'boolean') return `${at}: "kneeSolid" must be true or false.`
    }
  }
  if (w.sizes != null) {
    if (!Array.isArray(w.sizes) || w.sizes.length > 100) return `${at}: "sizes" must be a list.`
    for (const e of w.sizes) {
      if (e == null) continue
      if (!isObj(e) || !numOrNull(e.width) || !numOrNull(e.kneeTop) || !numOrNull(e.transomClear)) return `${at}: panel sizes must be numbers.`
      if ([e.width, e.kneeTop, e.transomClear].some((x) => x != null && x <= 0)) return `${at}: panel sizes must be greater than 0.`
    }
  }
  return null
}

/**
 * Validate a parsed JSON value as a configuration.
 * @returns {{ ok: true, plan: object, unit: 'in'|'mm', look: {frame: string, roof: string}|null } | { ok: false, error: string }}
 */
export function validateConfig(data) {
  if (!isObj(data) || data.format !== CONFIG_FORMAT) return bad('This is not a sunroom configuration file.')
  if (!Number.isInteger(data.version) || data.version < 1) return bad('The file has no valid version number.')
  if (data.version > CONFIG_VERSION) return bad(`The file was saved by a newer version of the configurator (file version ${data.version}, this one reads up to ${CONFIG_VERSION}).`)
  const unit = data.unit === 'mm' ? 'mm' : 'in'

  const p = data.plan
  if (!isObj(p) || !Array.isArray(p.vertices) || !Array.isArray(p.walls)) return bad('The file has no floor plan.')
  const n = p.vertices.length
  if (n < 3 || n > MAX_WALLS) return bad(`A floor plan needs between 3 and ${MAX_WALLS} corners.`)
  if (p.walls.length !== n) return bad('The number of walls does not match the number of corners.')
  for (const [i, v] of p.vertices.entries()) {
    if (!isObj(v) || !isNum(v.x) || !isNum(v.y)) return bad(`Corner ${i + 1} has an invalid position.`)
  }
  for (const [i, w] of p.walls.entries()) {
    const err = checkWall(w, i)
    if (err) return bad(err)
  }
  if (p.heights != null) {
    if (!isObj(p.heights) || !numOrNull(p.heights.front) || !numOrNull(p.heights.back)) return bad('The room heights must be numbers.')
    if ([p.heights.front, p.heights.back].some((x) => x != null && x <= 0)) return bad('The room heights must be greater than 0.')
  }
  if (p.roof != null) {
    if (!isObj(p.roof) || !ROOF_STYLES.includes(p.roof.style)) return bad(`Unknown roof style "${isObj(p.roof) ? p.roof.style : p.roof}".`)
    if (!numOrNull(p.roof.eave) || !numOrNull(p.roof.pitch)) return bad('The roof eave and pitch must be numbers.')
    if ([p.roof.eave, p.roof.pitch].some((x) => x != null && x <= 0)) return bad('The roof eave and pitch must be greater than 0.')
  }
  if (p.panelLimits != null) {
    if (!isObj(p.panelLimits)) return bad('The panel width limits are not valid.')
    for (const [type, o] of Object.entries(p.panelLimits)) {
      if (!LIMIT_TYPES.includes(type)) return bad(`Unknown panel type "${type}" in the panel width limits.`)
      if (!isObj(o) || !numOrNull(o.min) || !numOrNull(o.max)) return bad('The panel width limits must be numbers.')
      if ([o.min, o.max].some((x) => x != null && x <= 0)) return bad('The panel width limits must be greater than 0.')
      const base = SPEC_4SEASON.panelLimits[type]
      if ((o.min ?? base.min) > (o.max ?? base.max)) return bad(`${base.label}: the minimum width is above the maximum.`)
    }
  }
  if (p.roofPanels != null) {
    const r = p.roofPanels
    if (!isObj(r)) return bad('The roof panel settings are not valid.')
    const o = r.overhang ?? {}
    if (!isObj(o) || ![o.common, o.left, o.right, o.front].every(numOrNull)) return bad('The roof overhangs must be numbers.')
    if ([o.common, o.left, o.right, o.front].some((x) => x != null && x < 0)) return bad('The roof overhangs cannot be negative.')
    if (r.fill != null && !ROOF_FILLS.includes(r.fill)) return bad(`Unknown placement "${r.fill}" for the partial roof panel.`)
    if (!numOrNull(r.width) || !numOrNull(r.thickness)) return bad('The roof panel width and depth must be numbers.')
    if ([r.width, r.thickness].some((x) => x != null && x <= 0)) return bad('The roof panel width and depth must be greater than 0.')
    if (r.type != null && typeof r.type !== 'string') return bad('The roof panel type must be text.')
  }

  if (p.floor != null) {
    const f = p.floor
    if (!isObj(f) || !numOrNull(f.aboveGrade)) return bad('The floor settings are not valid.')
    if (f.aboveGrade != null && f.aboveGrade <= 0) return bad('The floor height above grade must be greater than 0.')
    if (f.finish != null && !FLOOR_FINISH_KEYS.includes(f.finish)) return bad(`Unknown floor finish "${f.finish}".`)
  }

  const plan = clonePlan({ ...p, heights: p.heights ?? {} }) // known fields only
  const err = validatePlan(plan)
  if (err) return bad(`The floor plan is not valid: ${err}`)
  let look = null
  if (data.look != null) {
    if (!isObj(data.look)) return bad('The colour settings are not valid.')
    const { frame, roof } = normalizeLook(data.look)
    look = { frame, roof }
  }
  return { ok: true, plan, unit, look }
}

/** Parse the text of a configuration file. */
export function parseConfig(text) {
  let data
  try {
    data = JSON.parse(text)
  } catch {
    return bad('The file is not valid JSON.')
  }
  return validateConfig(data)
}
