/**
 * Floor plan model — pure, deterministic numeric logic. No DOM / rendering here.
 *
 * Units: all coordinates and lengths are INCHES (canonical unit).
 * Axes: plan coordinates, x to the right, y DOWN (same as the 2D screen view).
 *       A later 3D step should map plan (x, y) -> world (x, z).
 *
 * Plan shape:
 *   {
 *     vertices: [{ x, y }, ...],                 // closed polygon, n >= 3
 *     walls:    [{ orientation, locked, house, panels, windows, sizes }, ...],  // wall i goes vertices[i] -> vertices[(i+1) % n]
 *   }
 *   orientation: 'h' (kept horizontal) | 'v' (kept vertical) | null (free)
 *   locked:      true = wall length is fixed
 *   house:       true = this side is the existing house wall (no sunroom wall is built there)
 *   panels:      requested panel count for this wall, or null = automatic
 *   windows:     per-panel options, or null. windows[k] = { type, transom, kneeSolid? } for panel k (0-based,
 *                left -> right seen from outside), or null = system default type, no transom.
 *                type: 'fixed' | 'slider' | 'casement' | 'solid' | 'door' (see spec panelTypes).
 *                kneeSolid: true = the knee opening is filled solid instead of glass (window types
 *                only; stored only when true, so a plan without it is byte-identical to before).
 *   sizes:       per-panel size overrides, or null. sizes[k] = { width, kneeTop, transomClear } for
 *                panel k, each a number (inches) or null = the supplier value (layout.js):
 *                  width        locked opening width; unlocked panels share the rest of the run
 *                  kneeTop      knee rail top of body above the panel bottom (supplier 25.125")
 *                  transomClear transom fin-to-fin clearance below the top receiver (supplier 10")
 *                Missing / null = supplier value, so plans without sizes lay out exactly as before.
 *   heights:     { front, back } room heights in inches, or null = system default (see layout.js).
 *                front = top of top channel on the low (front) wall's exterior line,
 *                back  = the same at the house wall; null = follows the default slope.
 *                Used by the lean-to roof only.
 *   roof:        OPTIONAL, absent = lean-to roof (every plan made before the Studio roof). When
 *                present: { style: 'studio', eave, pitch } (layout.js, spec studio):
 *                NAMING (supplier correction 2026-12-11): the stored 'studio' is the room the
 *                supplier calls the A-frame (gable, peaked front); the supplier's "Studio" is the
 *                single-slope roof, here 'leanto' / no roof key. The keys were kept on purpose so
 *                saved files keep their meaning (decision 2026-12-14): never reuse 'studio' for
 *                the single-slope roof. The UI and reports show "A-frame" and "Studio".
 *                  eave   top of top channel at the side walls, inches, or null = spec default
 *                  pitch  roof rise in inches per foot (12"), or null = spec default
 *                Absent and lean-to are the same thing: a lean-to plan carries no roof key, so
 *                its stored shape is exactly as before.
 *   roofPanels:  OPTIONAL, absent = every roof panel default (supplier width / depth, model
 *                overhangs, leftover panel last). When present (sunroom/roofPanels.js):
 *                  { overhang: { common, left, right, front }, fill, width, thickness, type }
 *                each null = default; per-edge overhang wins over common; fill is
 *                null | 'start' | 'end' | 'split' (where the partial panel goes).
 *
 * Every operation returns { ok: true, plan } or { ok: false, error } and never
 * mutates its input. Rejected operations leave the stored plan untouched.
 */

/** Numerical tolerance (inches) for equality checks. */
export const EPS = 1e-9

/**
 * Smallest wall length the editor accepts, in inches.
 * UI guard against collapsing walls — NOT a product rule. Confirm with product data.
 */
export const MIN_WALL_LENGTH_IN = 1

/** Drag positions snap to 1/16" (the display precision). */
export const SNAP_IN = 1 / 16

// ---------------------------------------------------------------------------
// Basic helpers
// ---------------------------------------------------------------------------

/** { panelLimits: {...} } with only the numeric min/max entries, or {} when none are left. */
function clonePanelLimits(src) {
  const out = {}
  for (const [type, o] of Object.entries(src)) {
    if (!o || typeof o !== 'object') continue
    const e = {}
    for (const f of ['min', 'max']) if (typeof o[f] === 'number' && Number.isFinite(o[f])) e[f] = o[f]
    if (Object.keys(e).length) out[type] = e
  }
  return Object.keys(out).length ? { panelLimits: out } : {}
}

export function clonePlan(plan) {
  return {
    vertices: plan.vertices.map((v) => ({ x: v.x, y: v.y })),
    walls: plan.walls.map((w) => ({
      orientation: w.orientation,
      locked: w.locked,
      house: !!w.house,
      panels: w.panels ?? null,
      windows: w.windows ? w.windows.map((e) => (e ? { type: e.type, transom: !!e.transom, ...(e.kneeSolid ? { kneeSolid: true } : {}) } : null)) : null,
      sizes: w.sizes ? w.sizes.map((e) => (e ? { width: e.width ?? null, kneeTop: e.kneeTop ?? null, transomClear: e.transomClear ?? null } : null)) : null,
    })),
    heights: {
      front: plan.heights?.front ?? null,
      back: plan.heights?.back ?? null,
    },
    // only plans that have a roof entry carry one (lean-to plans keep their old shape)
    ...(plan.roof ? { roof: { style: plan.roof.style, eave: plan.roof.eave ?? null, pitch: plan.roof.pitch ?? null } } : {}),
    // per-plan wall panel width limit overrides (sunroom/panelLimits.js): absent = supplier limits
    ...(plan.panelLimits ? clonePanelLimits(plan.panelLimits) : {}),
    // likewise the roof panel settings (sunroom/roofPanels.js): absent = all defaults
    ...(plan.roofPanels
      ? {
          roofPanels: {
            overhang: {
              common: plan.roofPanels.overhang?.common ?? null,
              left: plan.roofPanels.overhang?.left ?? null,
              right: plan.roofPanels.overhang?.right ?? null,
              front: plan.roofPanels.overhang?.front ?? null,
            },
            fill: plan.roofPanels.fill ?? null,
            width: plan.roofPanels.width ?? null,
            thickness: plan.roofPanels.thickness ?? null,
            type: plan.roofPanels.type ?? null,
          },
        }
      : {}),
    // framed floor (sunroom/floor.js): absent = no floor, so plans without one keep their shape
    ...(plan.floor ? { floor: { aboveGrade: plan.floor.aboveGrade ?? null, finish: plan.floor.finish ?? null } } : {}),
  }
}

const freshWall = () => ({ orientation: null, locked: false, house: false, panels: null, windows: null, sizes: null })

const mod = (i, n) => ((i % n) + n) % n

export function wallEndpoints(plan, i) {
  const n = plan.vertices.length
  return [plan.vertices[i], plan.vertices[mod(i + 1, n)]]
}

export function wallLength(plan, i) {
  const [a, b] = wallEndpoints(plan, i)
  return Math.hypot(b.x - a.x, b.y - a.y)
}

/** Shoelace signed area. Sign tells winding direction. */
export function signedArea(plan) {
  const v = plan.vertices
  let s = 0
  for (let i = 0; i < v.length; i++) {
    const a = v[i]
    const b = v[(i + 1) % v.length]
    s += a.x * b.y - b.x * a.y
  }
  return s / 2
}

/** Unit normal of wall i pointing OUT of the polygon. */
export function outwardNormal(plan, i) {
  const [a, b] = wallEndpoints(plan, i)
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = Math.hypot(dx, dy) || 1
  // For positive shoelace area the interior is on the (-dy, dx) side.
  return signedArea(plan) > 0 ? { x: dy / len, y: -dx / len } : { x: -dy / len, y: dx / len }
}

/** Interior angle at vertex i, in degrees (0, 360). */
export function interiorAngle(plan, i) {
  const v = plan.vertices
  const n = v.length
  const prev = v[mod(i - 1, n)]
  const cur = v[i]
  const next = v[mod(i + 1, n)]
  const ax = prev.x - cur.x
  const ay = prev.y - cur.y
  const bx = next.x - cur.x
  const by = next.y - cur.y
  // Angle swept from "to next" to "to prev", oriented by winding.
  let ang = Math.atan2(ax * by - ay * bx, ax * bx + ay * by) // (-pi, pi]
  const sign = signedArea(plan) > 0 ? -1 : 1
  ang = ang * sign
  if (ang < 0) ang += 2 * Math.PI
  return (ang * 180) / Math.PI
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function segmentsIntersect(p1, p2, p3, p4) {
  const d = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  const onSeg = (a, b, c) =>
    Math.min(a.x, b.x) - EPS <= c.x &&
    c.x <= Math.max(a.x, b.x) + EPS &&
    Math.min(a.y, b.y) - EPS <= c.y &&
    c.y <= Math.max(a.y, b.y) + EPS
  const d1 = d(p3, p4, p1)
  const d2 = d(p3, p4, p2)
  const d3 = d(p1, p2, p3)
  const d4 = d(p1, p2, p4)
  if (((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS))) {
    return true
  }
  if (Math.abs(d1) <= EPS && onSeg(p3, p4, p1)) return true
  if (Math.abs(d2) <= EPS && onSeg(p3, p4, p2)) return true
  if (Math.abs(d3) <= EPS && onSeg(p1, p2, p3)) return true
  if (Math.abs(d4) <= EPS && onSeg(p1, p2, p4)) return true
  return false
}

/** Returns an error string, or null when the plan is a valid editable floor. */
export function validatePlan(plan) {
  const v = plan.vertices
  const n = v.length
  if (n < 3) return 'A floor needs at least 3 walls.'
  if (plan.walls.length !== n) return 'Wall/vertex count mismatch.'
  for (const p of v) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return 'Invalid coordinate.'
  }
  for (let i = 0; i < n; i++) {
    if (wallLength(plan, i) < MIN_WALL_LENGTH_IN - EPS) return 'Wall would be too short.'
  }
  // Non-adjacent walls must not touch or cross.
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue
      const [a, b] = wallEndpoints(plan, i)
      const [c, d] = wallEndpoints(plan, j)
      if (segmentsIntersect(a, b, c, d)) return 'Walls would cross each other.'
    }
  }
  // Constraints must hold.
  for (let i = 0; i < n; i++) {
    const [a, b] = wallEndpoints(plan, i)
    const o = plan.walls[i].orientation
    if (o === 'h' && Math.abs(a.y - b.y) > 1e-6) return 'Horizontal constraint broken.'
    if (o === 'v' && Math.abs(a.x - b.x) > 1e-6) return 'Vertical constraint broken.'
  }
  return null
}

// ---------------------------------------------------------------------------
// Constraint propagation
// ---------------------------------------------------------------------------

/**
 * How a displacement (dx, dy) of one end of a wall is passed to its other end so
 * that the wall keeps its constraints:
 *   locked          -> whole wall translates          (dx, dy)
 *   horizontal      -> other end follows vertically   (0, dy)
 *   vertical        -> other end follows horizontally (dx, 0)
 *   free            -> nothing propagates             (0, 0)
 */
function transmit(wall, d) {
  if (wall.locked) return { x: d.x, y: d.y }
  if (wall.orientation === 'h') return { x: 0, y: d.y }
  if (wall.orientation === 'v') return { x: d.x, y: 0 }
  return { x: 0, y: 0 }
}

const isZero = (d) => Math.abs(d.x) <= EPS && Math.abs(d.y) <= EPS
const same = (a, b) => Math.abs(a.x - b.x) <= EPS && Math.abs(a.y - b.y) <= EPS

/**
 * Apply displacements to seed vertices and propagate them around the polygon
 * through constrained walls. Walls in `blocked` do not propagate (their both
 * ends are being controlled by the caller).
 *
 * @param {object} plan
 * @param {Map<number, {x:number,y:number}>} seeds vertex index -> displacement
 * @param {Set<number>} blocked wall indices
 * @returns {object|null} new plan, or null on conflicting constraints
 */
export function propagate(plan, seeds, blocked = new Set()) {
  const n = plan.vertices.length
  const deltas = new Map(seeds)

  for (const [start, d0] of seeds) {
    // Walk forward (wall j: j -> j+1) and backward (wall j-1: j-1 -> j).
    for (const dir of [1, -1]) {
      let j = start
      let d = d0
      for (let step = 0; step < n; step++) {
        const wallIdx = dir === 1 ? j : mod(j - 1, n)
        if (blocked.has(wallIdx)) break
        const nd = transmit(plan.walls[wallIdx], d)
        if (isZero(nd)) break
        const k = mod(j + dir, n)
        const existing = deltas.get(k)
        if (existing) {
          if (!same(existing, nd)) return null // two constraints disagree
          break
        }
        deltas.set(k, nd)
        j = k
        d = nd
      }
    }
  }

  const next = clonePlan(plan)
  for (const [i, d] of deltas) {
    next.vertices[i].x += d.x
    next.vertices[i].y += d.y
  }
  return next
}

function finish(next, fallbackError) {
  if (!next) return { ok: false, error: fallbackError }
  const err = validatePlan(next)
  return err ? { ok: false, error: err } : { ok: true, plan: next }
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

export function snap(value, step = SNAP_IN) {
  return Math.round(value / step) * step
}

/**
 * Move vertex i to `target`. If the full move conflicts with constraints, the
 * horizontal-only and vertical-only parts of the move are tried in turn.
 */
export function moveVertex(plan, i, target) {
  const cur = plan.vertices[i]
  const full = { x: target.x - cur.x, y: target.y - cur.y }
  if (isZero(full)) return { ok: true, plan: clonePlan(plan) } // no movement is a valid no-op
  const attempts = [full, { x: full.x, y: 0 }, { x: 0, y: full.y }]
  let lastError = 'That move conflicts with the wall constraints.'
  for (const d of attempts) {
    if (isZero(d)) continue
    const res = finish(propagate(plan, new Map([[i, d]])), lastError)
    if (res.ok) return res
    lastError = res.error
  }
  return { ok: false, error: lastError }
}

/**
 * Set wall i to `length` inches. Tries growing/shrinking symmetrically about the
 * wall's midpoint, then anchored at its start, then anchored at its end.
 * On success the wall becomes length-locked.
 */
export function setWallLength(plan, i, length) {
  if (!Number.isFinite(length) || length <= 0) return { ok: false, error: 'Enter a length greater than 0.' }
  if (length < MIN_WALL_LENGTH_IN) return { ok: false, error: `Minimum wall length is ${MIN_WALL_LENGTH_IN}".` }
  const n = plan.vertices.length
  const [a, b] = wallEndpoints(plan, i)
  const cur = Math.hypot(b.x - a.x, b.y - a.y)
  const ux = (b.x - a.x) / cur
  const uy = (b.y - a.y) / cur
  const c = length - cur
  const ia = i
  const ib = mod(i + 1, n)
  const blocked = new Set([i])
  const options = [
    new Map([
      [ia, { x: (-ux * c) / 2, y: (-uy * c) / 2 }],
      [ib, { x: (ux * c) / 2, y: (uy * c) / 2 }],
    ]),
    // Anchored variants pin the other end with a zero displacement so that
    // propagation arriving there is checked rather than silently moving it.
    new Map([
      [ia, { x: 0, y: 0 }],
      [ib, { x: ux * c, y: uy * c }],
    ]),
    new Map([
      [ia, { x: -ux * c, y: -uy * c }],
      [ib, { x: 0, y: 0 }],
    ]),
  ]
  let lastError = 'That length conflicts with locked or aligned walls.'
  for (const seeds of options) {
    const res = finish(propagate(plan, seeds, blocked), lastError)
    if (res.ok && Math.abs(wallLength(res.plan, i) - length) > 1e-6) {
      lastError = 'That length conflicts with locked or aligned walls.'
      continue
    }
    if (res.ok) {
      res.plan.walls[i].locked = true
      return res
    }
    lastError = res.error
  }
  return { ok: false, error: lastError }
}

/** Toggle the length lock of wall i (no geometry change). */
export function toggleLock(plan, i) {
  const next = clonePlan(plan)
  next.walls[i].locked = !next.walls[i].locked
  return { ok: true, plan: next }
}

/**
 * Toggle wall i's orientation constraint. Selecting the active orientation
 * clears it. Selecting a new one straightens the wall about its midpoint,
 * keeping its length; if that conflicts, it projects the ends onto the
 * midpoint line instead.
 */
export function toggleOrientation(plan, i, orientation) {
  if (orientation !== 'h' && orientation !== 'v') return { ok: false, error: 'Unknown orientation.' }
  if (plan.walls[i].orientation === orientation) {
    const next = clonePlan(plan)
    next.walls[i].orientation = null
    return { ok: true, plan: next }
  }
  const n = plan.vertices.length
  const [a, b] = wallEndpoints(plan, i)
  const mx = (a.x + b.x) / 2
  const my = (a.y + b.y) / 2
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  const ia = i
  const ib = mod(i + 1, n)
  let rotated
  let projected
  if (orientation === 'h') {
    const s = b.x >= a.x ? 1 : -1
    rotated = [
      { x: mx - (s * len) / 2, y: my },
      { x: mx + (s * len) / 2, y: my },
    ]
    projected = [
      { x: a.x, y: my },
      { x: b.x, y: my },
    ]
  } else {
    const s = b.y >= a.y ? 1 : -1
    rotated = [
      { x: mx, y: my - (s * len) / 2 },
      { x: mx, y: my + (s * len) / 2 },
    ]
    projected = [
      { x: mx, y: a.y },
      { x: mx, y: b.y },
    ]
  }

  // Set the constraint first so propagation through this wall is irrelevant
  // (it is blocked) but validation checks it.
  const base = clonePlan(plan)
  base.walls[i].orientation = orientation
  const blocked = new Set([i])
  const candidates = plan.walls[i].locked ? [rotated] : [rotated, projected]
  let lastError = 'Cannot straighten this wall with the current constraints.'
  for (const [pa, pb] of candidates) {
    // Both ends are seeded (even with zero) so neither can be moved by propagation.
    const seeds = new Map([
      [ia, { x: pa.x - a.x, y: pa.y - a.y }],
      [ib, { x: pb.x - b.x, y: pb.y - b.y }],
    ])
    const res = finish(propagate(base, seeds, blocked), lastError)
    if (res.ok) return res
    lastError = res.error
  }
  return { ok: false, error: lastError }
}

/** Insert a vertex at the midpoint of wall i, producing two free, unlocked walls. */
export function splitWall(plan, i) {
  if (plan.walls[i].house) return { ok: false, error: 'The house wall cannot be split.' }
  const n = plan.vertices.length
  const [a, b] = wallEndpoints(plan, i)
  const next = clonePlan(plan)
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  next.vertices.splice(i + 1, 0, mid)
  next.walls.splice(i, 1, freshWall(), freshWall())
  if (next.vertices.length !== n + 1) return { ok: false, error: 'Split failed.' }
  return finish(next, 'Split failed.')
}

/**
 * Insert a vertex at `point` on wall i (strictly between its ends, on its line within 1e-6"),
 * producing two walls in line (a 180° straight joint). Unlike splitWall (midpoint, free walls)
 * both halves keep the wall's orientation constraint, which stays true for a point on the line;
 * neither is length-locked, and panel data is not carried over (as splitWall). Used to put the
 * Studio roof's peak joint on the ridge.
 */
export function splitWallAt(plan, i, point) {
  if (!plan.walls[i]) return { ok: false, error: 'Unknown wall.' }
  if (plan.walls[i].house) return { ok: false, error: 'The house wall cannot be split.' }
  if (!(Number.isFinite(point?.x) && Number.isFinite(point?.y))) return { ok: false, error: 'Invalid split point.' }
  const n = plan.vertices.length
  const [a, b] = wallEndpoints(plan, i)
  const L = Math.hypot(b.x - a.x, b.y - a.y)
  const t = ((point.x - a.x) * (b.x - a.x) + (point.y - a.y) * (b.y - a.y)) / (L * L)
  const off = Math.abs((point.x - a.x) * (b.y - a.y) - (point.y - a.y) * (b.x - a.x)) / L
  if (off > 1e-6) return { ok: false, error: 'The split point is not on the wall.' }
  if (t * L < MIN_WALL_LENGTH_IN - EPS || (1 - t) * L < MIN_WALL_LENGTH_IN - EPS) {
    return { ok: false, error: `The split point must leave at least ${MIN_WALL_LENGTH_IN}" of wall on each side.` }
  }
  const next = clonePlan(plan)
  next.vertices.splice(i + 1, 0, { x: point.x, y: point.y })
  const half = () => ({ ...freshWall(), orientation: plan.walls[i].orientation })
  next.walls.splice(i, 1, half(), half())
  if (next.vertices.length !== n + 1) return { ok: false, error: 'Split failed.' }
  return finish(next, 'Split failed.')
}

/**
 * Whether vertex i can be turned into a 45° corner by chamferCorner: a square (90°) corner
 * between two sunroom walls (a corner on the house wall must stay square).
 */
export function canChamferCorner(plan, i) {
  const n = plan.vertices.length
  if (!(Number.isInteger(i) && i >= 0 && i < n)) return false
  if (plan.walls[mod(i - 1, n)].house || plan.walls[i].house) return false
  return Math.abs(interiorAngle(plan, i) - 90) <= 1e-6
}

/**
 * Replace the square corner at vertex i by a 45° corner wall (two 135° corners), in one step.
 * `setback` (inches) is how far back along each of the two walls the new corners sit, so the new
 * wall is setback * sqrt(2) long (the supplier's studio floor M40467: 18" set-backs, 25 7/16"
 * corner walls). The two walls keep their other end, orientation, lock flag and stored panel
 * data; they get `setback` shorter. The new corner wall is length-locked so later edits move it
 * without turning it (the 135° corners stay exact). Geometry only: the layout decides whether
 * the walls can be built.
 */
export function chamferCorner(plan, i, setback) {
  const n = plan.vertices.length
  if (!(Number.isInteger(i) && i >= 0 && i < n)) return { ok: false, error: 'Unknown corner.' }
  if (plan.walls[mod(i - 1, n)].house || plan.walls[i].house) return { ok: false, error: 'A corner on the house wall must stay square (90°).' }
  if (Math.abs(interiorAngle(plan, i) - 90) > 1e-6) return { ok: false, error: 'Only a square (90°) corner can be made into a 45° corner.' }
  if (!Number.isFinite(setback) || setback <= 0) return { ok: false, error: 'Enter a set-back greater than 0.' }
  const cur = plan.vertices[i]
  const prev = plan.vertices[mod(i - 1, n)]
  const nxt = plan.vertices[mod(i + 1, n)]
  const lPrev = Math.hypot(prev.x - cur.x, prev.y - cur.y)
  const lNext = Math.hypot(nxt.x - cur.x, nxt.y - cur.y)
  const maxSetback = Math.min(lPrev, lNext) - MIN_WALL_LENGTH_IN
  if (setback > maxSetback + EPS) {
    return { ok: false, error: `The set-back must leave at least ${MIN_WALL_LENGTH_IN}" of each wall: at most ${Math.round(maxSetback * 1000) / 1000}" here.` }
  }
  const toward = (p, l) => ({ x: cur.x + ((p.x - cur.x) / l) * setback, y: cur.y + ((p.y - cur.y) / l) * setback })
  const a = toward(prev, lPrev)
  const b = toward(nxt, lNext)
  const next = clonePlan(plan)
  next.vertices.splice(i, 1, a, b)
  // wall i-1 (prev -> a) keeps its index; the corner wall a -> b takes index i; old wall i moves to i + 1
  next.walls.splice(i, 0, { ...freshWall(), locked: true })
  if (next.vertices.length !== n + 1 || next.walls.length !== n + 1) return { ok: false, error: '45° corner failed.' }
  return finish(next, '45° corner failed.')
}

/**
 * Whether wall i can be removed by deleteWall: a sunroom wall (not the house wall) of a plan with
 * more than 3 walls. Whether the neighbours can meet is only known by trying (deleteWall).
 */
export function canDeleteWall(plan, i) {
  const n = plan.vertices.length
  if (!(Number.isInteger(i) && i >= 0 && i < n)) return false
  return n > 3 && !plan.walls[i].house
}

/**
 * Remove wall i; the walls on either side extend along their own lines until they meet (client
 * ticket 2026-12-21: "delete a wall, the other walls fill in the space"). So:
 *   - a wall in line with its neighbour (180° joint): the neighbour takes its length;
 *   - a 45° corner wall: the square corner comes back (undoes chamferCorner);
 * Both of wall i's corners are replaced by the one meeting point. The neighbours keep their
 * orientation, lock flag and stored panel data (as chamferCorner, which also changes their
 * lengths); the removed wall's panel data goes with it. Refused when the house wall is picked,
 * when 3 walls would be left, when the neighbours are parallel (they never meet), or when they
 * would have to turn back to meet. Geometry only: the layout decides whether the walls can be built.
 */
export function deleteWall(plan, i) {
  const n = plan.vertices.length
  if (!(Number.isInteger(i) && i >= 0 && i < n)) return { ok: false, error: 'Unknown wall.' }
  if (plan.walls[i].house) return { ok: false, error: 'The house wall cannot be deleted.' }
  if (n <= 3) return { ok: false, error: 'A floor needs at least 3 walls.' }
  const p0 = plan.vertices[mod(i - 1, n)] // start of the wall before
  const a = plan.vertices[i] // wall i: a -> b
  const b = plan.vertices[mod(i + 1, n)]
  const p3 = plan.vertices[mod(i + 2, n)] // end of the wall after
  const d1 = { x: a.x - p0.x, y: a.y - p0.y } // direction of the wall before
  const d2 = { x: p3.x - b.x, y: p3.y - b.y } // direction of the wall after
  const cross = d1.x * d2.y - d1.y * d2.x
  const scale = Math.hypot(d1.x, d1.y) * Math.hypot(d2.x, d2.y)
  if (!(scale > 0) || Math.abs(cross) <= 1e-9 * scale) {
    return { ok: false, error: 'The walls on either side are parallel, so they cannot meet. Drag a corner instead.' }
  }
  // meeting point X = a + t * d1 = b + u * d2
  const t = ((b.x - a.x) * d2.y - (b.y - a.y) * d2.x) / cross
  const u = ((b.x - a.x) * d1.y - (b.y - a.y) * d1.x) / cross
  // each neighbour must keep its direction: the wall before ends past p0, the wall after starts before p3
  if (!(1 + t > EPS) || !(1 - u > EPS)) {
    return { ok: false, error: 'The walls on either side would have to turn back to meet. Drag a corner instead.' }
  }
  const x = { x: a.x + t * d1.x, y: a.y + t * d1.y }
  // an axis-aligned neighbour keeps its exact coordinate (no float drift off its line)
  if (d1.y === 0) x.y = a.y
  if (d1.x === 0) x.x = a.x
  if (d2.y === 0) x.y = b.y
  if (d2.x === 0) x.x = b.x
  const next = clonePlan(plan)
  if (i + 1 < n) {
    next.vertices.splice(i, 2, x)
  } else {
    // wall n-1 runs from the last vertex to vertex 0
    next.vertices.splice(i, 1)
    next.vertices[0] = x
  }
  next.walls.splice(i, 1)
  if (next.vertices.length !== n - 1 || next.walls.length !== n - 1) return { ok: false, error: 'Delete failed.' }
  return finish(next, 'Delete failed.')
}

/** Corners within this many degrees of a snap angle are snapped onto it exactly while dragging. */
export const RIGHT_ANGLE_SNAP_DEG = 1.5

/**
 * Corner angles the plan editor snaps to: 90 (square, also 270), 45 (the 135° corner of a
 * 45° chamfer, also 45° / 225° / 315°) and 180 (two walls in line: a straight joint). Snapping is
 * a drawing aid only: the layout decides which corner angles can be built (90°, and 135° / 180°
 * on the statuses set in spec4season corner45 / straightJoint).
 */
export const SNAP_ANGLES_DEG = Object.freeze([90, 45, 180])

/** Square snap only (the original behaviour). */
export function snapToRightAngles(plan, i, target, tolDeg = RIGHT_ANGLE_SNAP_DEG) {
  return snapCornerAngles(plan, i, target, { tolDeg, angles: [90] })
}

/**
 * Adjust a drag target for vertex i so that corners near a snap angle land on it exactly.
 * Considers the corner at the dragged vertex and the corners at both neighbours (whose other
 * walls stay fixed). Returns a new target; the caller still runs moveVertex.
 * angles: subset of [90, 45, 180]; 45 snaps two walls to 45° / 135° from each other, 180 puts
 * them in line.
 */
export function snapCornerAngles(plan, i, target, { tolDeg = RIGHT_ANGLE_SNAP_DEG, angles = SNAP_ANGLES_DEG } = {}) {
  const v = plan.vertices
  const n = v.length
  if (n < 3) return target
  const A = v[mod(i - 1, n)]
  const B = v[mod(i + 1, n)]
  const Ap = v[mod(i - 2, n)]
  const Bn = v[mod(i + 2, n)]
  const sinTol = Math.sin((tolDeg * Math.PI) / 180)
  const sub2 = (p, q) => ({ x: p.x - q.x, y: p.y - q.y })
  const len2 = (p) => Math.hypot(p.x, p.y)
  const snap90 = angles.includes(90)
  const snap45 = angles.includes(45)
  const snap180 = angles.includes(180)
  const perp = (d) => ({ x: -d.y, y: d.x })
  const rot45 = (d) => ({ x: (d.x - d.y) * Math.SQRT1_2, y: (d.x + d.y) * Math.SQRT1_2 })
  const rotM45 = (d) => ({ x: (d.x + d.y) * Math.SQRT1_2, y: (d.y - d.x) * Math.SQRT1_2 })
  // directions of the lines that make a snap angle with direction d
  const snapDirs = (d) => [...(snap90 ? [perp(d)] : []), ...(snap45 ? [rot45(d), rotM45(d)] : []), ...(snap180 ? [d] : [])]
  // w runs along line direction D (either way) within the tolerance
  const nearLine = (D, w) => {
    const lD = len2(D)
    const lw = len2(w)
    if (lD < EPS || lw < EPS) return false
    return Math.abs((D.x * w.y - D.y * w.x) / (lD * lw)) < sinTol
  }
  const lineFor = (p, d, w) => {
    const D = snapDirs(d).find((x) => nearLine(x, w))
    return D ? { p, d: D } : null
  }

  // Walls that carry their neighbour along (orientation / length lock) keep their corners as the
  // constraints dictate; only FREE walls leave the neighbour fixed and so can be snapped against.
  const wPrev = plan.walls[mod(i - 1, n)] // A -> dragged vertex
  const wNext = plan.walls[i] // dragged vertex -> B
  const free = (w) => !w.orientation && !w.locked
  const knownDir = (w, from, to) =>
    w.orientation === 'h' ? { x: 1, y: 0 } : w.orientation === 'v' ? { x: 0, y: 1 } : w.locked ? sub2(to, from) : null

  // Lines the target should lie on.
  const lines = []
  const push = (L) => {
    if (L) lines.push(L)
  }
  // corner at A (A's other wall fixed) and corner at B
  if (free(wPrev) && Ap !== B) push(lineFor(A, sub2(Ap, A), sub2(target, A)))
  if (free(wNext) && Bn !== A) push(lineFor(B, sub2(Bn, B), sub2(target, B)))
  // corner at the dragged vertex, when exactly one of its walls has a known direction
  if (!free(wPrev) && free(wNext)) {
    const d = knownDir(wPrev, A, v[i])
    if (d) push(lineFor(B, d, sub2(B, target)))
  } else if (free(wPrev) && !free(wNext)) {
    const d = knownDir(wNext, v[i], B)
    if (d) push(lineFor(A, d, sub2(A, target)))
  }
  const project = (q, L) => {
    const l2 = L.d.x * L.d.x + L.d.y * L.d.y
    const t = ((q.x - L.p.x) * L.d.x + (q.y - L.p.y) * L.d.y) / l2
    return { x: L.p.x + L.d.x * t, y: L.p.y + L.d.y * t }
  }

  let out = target
  if (lines.length >= 2) {
    for (let a = 0; a < lines.length; a++) {
      for (let b = a + 1; b < lines.length; b++) {
        const L1 = lines[a]
        const L2 = lines[b]
        const den = L1.d.x * L2.d.y - L1.d.y * L2.d.x
        if (Math.abs(den) > EPS * len2(L1.d) * len2(L2.d)) {
          const t = ((L2.p.x - L1.p.x) * L2.d.y - (L2.p.y - L1.p.y) * L2.d.x) / den
          return { x: L1.p.x + L1.d.x * t, y: L1.p.y + L1.d.y * t }
        }
      }
    }
    out = project(target, lines[0])
  } else if (lines.length === 1) {
    out = project(target, lines[0])
  }

  // Corner at the dragged vertex with both walls free: the points that see A and B at a snap
  // angle lie on a circle through A and B (square: the circle with diameter AB).
  if (free(wPrev) && free(wNext)) {
    const circle = vertexCircle(out)
    if (circle) {
      const { c, r } = circle
      if (lines.length === 1) {
        // intersect the line with the circle, keep the point nearest the target
        const L = lines[0]
        const dl = len2(L.d)
        const d = { x: L.d.x / dl, y: L.d.y / dl }
        const f = sub2(L.p, c)
        const b = f.x * d.x + f.y * d.y
        const disc = b * b - (f.x * f.x + f.y * f.y - r * r)
        if (disc >= 0) {
          const s = Math.sqrt(disc)
          const cands = [-b - s, -b + s].map((t) => ({ x: L.p.x + d.x * t, y: L.p.y + d.y * t }))
          const dist = (p) => Math.hypot(p.x - target.x, p.y - target.y)
          out = dist(cands[0]) <= dist(cands[1]) ? cands[0] : cands[1]
        }
      } else {
        const off = sub2(out, c)
        const l = len2(off)
        if (l > EPS) out = { x: c.x + (off.x / l) * r, y: c.y + (off.y / l) * r }
      }
    } else if (snap180 && inLine(out)) {
      // straight (180°): the dragged vertex on the line AB, between A and B
      const AB = { p: A, d: sub2(B, A) }
      const L = lines[0]
      const den = L ? L.d.x * AB.d.y - L.d.y * AB.d.x : 0
      if (!L) out = project(out, AB)
      else if (Math.abs(den) > EPS * len2(L.d) * len2(AB.d)) {
        const t = ((AB.p.x - L.p.x) * AB.d.y - (AB.p.y - L.p.y) * AB.d.x) / den
        out = { x: L.p.x + L.d.x * t, y: L.p.y + L.d.y * t }
      }
    }
  }
  return out

  /** P sees A and B in opposite directions, within the snap tolerance (a straight joint). */
  function inLine(P) {
    const pa = sub2(A, P)
    const pb = sub2(B, P)
    const la = len2(pa)
    const lb = len2(pb)
    if (la < EPS || lb < EPS) return false
    return (pa.x * pb.x + pa.y * pb.y) / (la * lb) < 0 && Math.abs((pa.x * pb.y - pa.y * pb.x) / (la * lb)) < sinTol
  }

  /** Circle of the points that see A and B at the snap angle nearest P's angle, or null. */
  function vertexCircle(P) {
    const pa = sub2(A, P)
    const pb = sub2(B, P)
    if (snap90 && nearLine(perp(pa), pb)) {
      return { c: { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 }, r: len2(sub2(B, A)) / 2 }
    }
    if (!snap45) return null
    const la = len2(pa)
    const lb = len2(pb)
    if (la < EPS || lb < EPS) return null
    const cos = Math.max(-1, Math.min(1, (pa.x * pb.x + pa.y * pb.y) / (la * lb)))
    const phi = (Math.acos(cos) * 180) / Math.PI
    const theta = [45, 135].find((t) => Math.abs(phi - t) < tolDeg)
    if (theta == null) return null
    // inscribed angle theta: radius L / (2 sin theta); centre on the bisector of AB at
    // (L/2) / tan theta from the midpoint, on P's side (theta < 90) or the far side (theta > 90)
    const ab = sub2(B, A)
    const L = len2(ab)
    const m = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 }
    let nrm = { x: -ab.y / L, y: ab.x / L }
    if ((P.x - m.x) * nrm.x + (P.y - m.y) * nrm.y < 0) nrm = { x: -nrm.x, y: -nrm.y }
    const th = (theta * Math.PI) / 180
    const k = L / 2 / Math.tan(th)
    return { c: { x: m.x + nrm.x * k, y: m.y + nrm.y * k }, r: L / (2 * Math.sin(th)) }
  }
}

/** Make wall i the (single) house wall. Its panel request and panel options are cleared. */
export function setHouseWall(plan, i) {
  const next = clonePlan(plan)
  next.walls.forEach((w, k) => {
    w.house = k === i
  })
  next.walls[i].panels = null
  next.walls[i].windows = null
  next.walls[i].sizes = null
  return { ok: true, plan: next }
}

/** Panel types accepted by setPanelOption (the spec decides sizes and members). */
export const PANEL_OPTION_TYPES = Object.freeze(['fixed', 'slider', 'casement', 'solid', 'door'])

/**
 * Set the option of panel k on wall i. `option` = { type, transom }, or null to clear it back to
 * the default. `option.kneeSolid`: true / false sets the solid knee fill; left out (undefined) it keeps
 * the panel's stored value, so callers that only know type / transom never drop it (it is cleared
 * when the new type has no knee opening: solid, door). `currentCount` is the wall's panel count as laid out now: if the count is still
 * automatic it is pinned to that value, so the chosen options stay on the panels they were set
 * for (an automatic count could otherwise change and move or drop them). Only one door per wall.
 */
export function setPanelOption(plan, i, k, option, currentCount) {
  const w = plan.walls[i]
  if (!w || w.house) return { ok: false, error: 'The house wall has no panels.' }
  const count = w.panels ?? currentCount
  if (!(Number.isInteger(count) && count >= 1)) return { ok: false, error: 'This wall has no valid panel layout yet: fix its size or panel count first.' }
  if (!(Number.isInteger(k) && k >= 0 && k < count)) return { ok: false, error: `Panel ${k + 1} does not exist on this wall.` }
  if (option !== null) {
    if (!PANEL_OPTION_TYPES.includes(option?.type)) return { ok: false, error: 'Unknown panel type.' }
    if (option.type === 'door') {
      const other = (w.windows ?? []).findIndex((e, j) => j !== k && j < count && e?.type === 'door')
      if (other >= 0) return { ok: false, error: `Panel ${other + 1} is already the door. Only one door per wall is documented by the supplier.` }
    }
  }
  const next = clonePlan(plan)
  const nw = next.walls[i]
  nw.panels = count
  const list = nw.windows ? [...nw.windows] : []
  while (list.length <= k) list.push(null)
  if (option === null) list[k] = null
  else {
    const kneeType = option.type === 'fixed' || option.type === 'slider' || option.type === 'casement'
    const keep = option.kneeSolid === undefined ? !!list[k]?.kneeSolid : !!option.kneeSolid
    list[k] = { type: option.type, transom: !!option.transom, ...(kneeType && keep ? { kneeSolid: true } : {}) }
  }
  // trailing nulls carry no information
  while (list.length && list[list.length - 1] === null) list.pop()
  nw.windows = list.length ? list : null
  return { ok: true, plan: next }
}

/** Clear every panel option of wall i (all panels back to the default type). The count is kept. */
export function clearPanelOptions(plan, i) {
  if (!plan.walls[i] || plan.walls[i].house) return { ok: false, error: 'The house wall has no panels.' }
  const next = clonePlan(plan)
  next.walls[i].windows = null
  return { ok: true, plan: next }
}

/** Fields accepted by setPanelSize (see the plan shape at the top of this file). */
export const PANEL_SIZE_FIELDS = Object.freeze(['width', 'kneeTop', 'transomClear'])

/**
 * Set size overrides of panel k on wall i. `patch` = any of { width, kneeTop, transomClear },
 * each a number (inches) or null = back to the supplier value. Like setPanelOption, an automatic
 * panel count is pinned to `currentCount` so the overrides stay on the panel they were set for.
 * Only checks that cannot depend on product data are made here (finite, > 0); whether the sizes
 * fit (width limits, closing the run, rails fitting) is checked by the layout.
 */
export function setPanelSize(plan, i, k, patch, currentCount) {
  const w = plan.walls[i]
  if (!w || w.house) return { ok: false, error: 'The house wall has no panels.' }
  const count = w.panels ?? currentCount
  if (!(Number.isInteger(count) && count >= 1)) return { ok: false, error: 'This wall has no valid panel layout yet: fix its size or panel count first.' }
  if (!(Number.isInteger(k) && k >= 0 && k < count)) return { ok: false, error: `Panel ${k + 1} does not exist on this wall.` }
  for (const [key, v] of Object.entries(patch ?? {})) {
    if (!PANEL_SIZE_FIELDS.includes(key)) return { ok: false, error: `Unknown panel size field "${key}".` }
    if (v !== null && !(Number.isFinite(v) && v > 0)) return { ok: false, error: 'Enter a size greater than 0.' }
  }
  const next = clonePlan(plan)
  const nw = next.walls[i]
  nw.panels = count
  const list = nw.sizes ? [...nw.sizes] : []
  while (list.length <= k) list.push(null)
  const entry = { width: null, kneeTop: null, transomClear: null, ...(list[k] ?? {}), ...patch }
  list[k] = PANEL_SIZE_FIELDS.every((f) => entry[f] == null) ? null : entry
  while (list.length && list[list.length - 1] === null) list.pop()
  nw.sizes = list.length ? list : null
  return { ok: true, plan: next }
}

/** Clear every size override of wall i (all panels back to supplier sizes). The count is kept. */
export function clearPanelSizes(plan, i) {
  if (!plan.walls[i] || plan.walls[i].house) return { ok: false, error: 'The house wall has no panels.' }
  const next = clonePlan(plan)
  next.walls[i].sizes = null
  return { ok: true, plan: next }
}

/** Request a panel count for wall i (null = automatic). Validity is checked by the layout. */
export function setPanelCount(plan, i, count) {
  if (count !== null && !(Number.isInteger(count) && count >= 1)) return { ok: false, error: 'Panel count must be a whole number of at least 1.' }
  if (plan.walls[i].house) return { ok: false, error: 'The house wall has no panels.' }
  const next = clonePlan(plan)
  next.walls[i].panels = count
  return { ok: true, plan: next }
}

/**
 * Panel count change from the panel stepper (client ticket 2026-12-21). Like setPanelCount, but
 * when the count GROWS the new panels (added at the right end, indices currentCount .. count-1)
 * copy the style of an existing panel instead of starting at the defaults: the nearest panel to
 * their left that is not a door (so with one panel, that panel). Copied: the stored option
 * { type, transom, kneeSolid } and the stored kneeTop / transomClear overrides, as stored (null
 * stays null). Not copied: the width lock (new panels share the run, as before). Entries left
 * stored beyond the old count (from an earlier, larger count) are replaced by the copy, since the
 * user is adding a new panel there. When every panel is a door (or the count shrinks or goes to
 * automatic) this is exactly setPanelCount. Validity is checked by the layout.
 * @param currentCount the wall's panel count as laid out now (used when the count is automatic)
 */
export function growPanelCount(plan, i, count, currentCount) {
  const res = setPanelCount(plan, i, count)
  if (!res.ok || count === null) return res
  const w = plan.walls[i]
  const from = w.panels ?? currentCount
  if (!(Number.isInteger(from) && from >= 1 && count > from)) return res
  let src = -1
  for (let k = from - 1; k >= 0; k--) {
    if (w.windows?.[k]?.type !== 'door') {
      src = k
      break
    }
  }
  if (src < 0) return res
  const next = res.plan
  const nw = next.walls[i]
  const opt = nw.windows?.[src] ?? null
  const size = nw.sizes?.[src] ?? null
  const sizeCopy = size && (size.kneeTop != null || size.transomClear != null) ? { width: null, kneeTop: size.kneeTop ?? null, transomClear: size.transomClear ?? null } : null
  const fill = (list, make) => {
    const out = list ? [...list] : []
    while (out.length < count) out.push(null)
    for (let k = from; k < count; k++) out[k] = make()
    while (out.length && out[out.length - 1] === null) out.pop()
    return out.length ? out : null
  }
  nw.windows = fill(nw.windows, () => (opt ? { type: opt.type, transom: !!opt.transom, ...(opt.kneeSolid ? { kneeSolid: true } : {}) } : null))
  nw.sizes = fill(nw.sizes, () => (sizeCopy ? { ...sizeCopy } : null))
  return { ok: true, plan: next }
}

/**
 * Store explicit room heights (inches).
 *   back = null: only the front is stored; the back follows the system default slope (and depth).
 *   back = number: both stored, so later depth changes keep both heights and the slope follows.
 * Only checks that cannot depend on product data are made here: positive numbers, and the
 * lean-to must fall away from the house. Product height limits are not documented yet.
 */
export function setRoomHeights(plan, front, back) {
  if (!Number.isFinite(front) || front <= 0) return { ok: false, error: 'Enter a front height greater than 0.' }
  if (back !== null) {
    if (!Number.isFinite(back) || back <= 0) return { ok: false, error: 'Enter a back height greater than 0.' }
    if (back <= front) return { ok: false, error: 'Back height must be greater than the front height (the roof drains to the front gutter).' }
  }
  const next = clonePlan(plan)
  next.heights = { front, back }
  return { ok: true, plan: next }
}

/** Return to the system default heights (stored as null). */
export function resetRoomHeights(plan) {
  const next = clonePlan(plan)
  next.heights = { front: null, back: null }
  return { ok: true, plan: next }
}

/** Roof styles a plan can store (layout.js decides whether a style can be built). Shown to the
 * user as 'leanto' = "Studio" (single slope) and 'studio' = "A-frame" (see the plan notes above). */
export const ROOF_STYLES = Object.freeze(['leanto', 'studio'])

/**
 * Set the roof style. 'leanto' removes the roof entry (a lean-to plan has none, as before the
 * Studio roof); 'studio' stores { style: 'studio', eave: null, pitch: null } (spec defaults), or
 * keeps the stored Studio heights when the plan is already a Studio. Lean-to heights
 * (plan.heights) are kept either way, so switching back restores them. Walls are not changed
 * here: putting a peak joint on the ridge is a separate step (sunroom/studio.js).
 */
export function setRoofStyle(plan, style) {
  if (!ROOF_STYLES.includes(style)) return { ok: false, error: 'Unknown roof style.' }
  const next = clonePlan(plan)
  if (style === 'leanto') delete next.roof
  else if (next.roof?.style !== 'studio') next.roof = { style: 'studio', eave: null, pitch: null }
  return { ok: true, plan: next }
}

/**
 * Store the Studio eave height and pitch (inches; pitch = rise per foot). Each a number or null =
 * spec default. Only checks that cannot depend on product data: positive finite numbers. No
 * supplier height or pitch limits exist yet; the layout's rail fit checks still apply.
 */
export function setStudioHeights(plan, eave, pitch) {
  if (plan.roof?.style !== 'studio') return { ok: false, error: 'The roof is not an A-frame roof.' }
  if (eave !== null && !(Number.isFinite(eave) && eave > 0)) return { ok: false, error: 'Enter an eave height greater than 0.' }
  if (pitch !== null && !(Number.isFinite(pitch) && pitch > 0)) return { ok: false, error: 'Enter a pitch greater than 0.' }
  const next = clonePlan(plan)
  next.roof = { style: 'studio', eave, pitch }
  return { ok: true, plan: next }
}

/** Floor finishes (sunroom/floor.js): 'oak' = 1/4" oak click on the subfloor, 'none' = subfloor only. */
export const FLOOR_FINISH_KEYS = Object.freeze(['oak', 'none'])

/**
 * Turn the framed floor on / off or change its options. `floor` = null removes it (no floor, the
 * plan's stored shape as before); otherwise { aboveGrade, finish }, each null = default (36" above
 * grade, oak). Only shape checks here; the floor's own depth limit is checked by computeFloor.
 */
export function setFloor(plan, floor) {
  const next = clonePlan(plan)
  if (floor == null) {
    delete next.floor
    return { ok: true, plan: next }
  }
  const aboveGrade = floor.aboveGrade ?? null
  const finish = floor.finish ?? null
  if (aboveGrade !== null && !(Number.isFinite(aboveGrade) && aboveGrade > 0)) return { ok: false, error: 'Enter a height above grade greater than 0.' }
  if (finish !== null && !FLOOR_FINISH_KEYS.includes(finish)) return { ok: false, error: 'Unknown floor finish.' }
  next.floor = { aboveGrade, finish }
  return { ok: true, plan: next }
}

/** Axis-aligned bounds of the plan, in inches. */
export function bounds(plan) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of plan.vertices) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  return { minX, minY, maxX, maxY }
}
