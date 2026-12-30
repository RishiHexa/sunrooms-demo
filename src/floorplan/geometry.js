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
 *   orientation: RETIRED, always null. Walls used to be kept horizontal ('h') or vertical ('v');
 *                corners now move freely and snap to square instead. clonePlan clears the value of
 *                older files; the key is still written so older versions can read new files.
 *   locked:      true = wall length is fixed (set by the user only)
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
      orientation: null, // retired, see the plan shape above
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
  return null
}

// ---------------------------------------------------------------------------
// Length locks
// ---------------------------------------------------------------------------

const isZero = (d) => Math.abs(d.x) <= EPS && Math.abs(d.y) <= EPS

/**
 * Move vertex i by d. A length-locked wall moves as a whole, so d is passed along every run of
 * locked walls that starts at i; the first unlocked wall on each side takes up the change.
 */
function moveWithLocks(plan, i, d) {
  const n = plan.vertices.length
  const moved = new Set([i])
  for (let j = i; plan.walls[j].locked && moved.size < n; j = mod(j + 1, n)) moved.add(mod(j + 1, n))
  for (let j = i; plan.walls[mod(j - 1, n)].locked && moved.size < n; j = mod(j - 1, n)) moved.add(mod(j - 1, n))
  const next = clonePlan(plan)
  for (const k of moved) {
    next.vertices[k].x += d.x
    next.vertices[k].y += d.y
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
 * Move vertex i to `target`; the other corners stay (except across length-locked walls). If the
 * full move is not possible, its horizontal and vertical parts are tried in turn.
 */
export function moveVertex(plan, i, target) {
  const cur = plan.vertices[i]
  const full = { x: target.x - cur.x, y: target.y - cur.y }
  if (isZero(full)) return { ok: true, plan: clonePlan(plan) } // no movement is a valid no-op
  const attempts = [full, { x: full.x, y: 0 }, { x: 0, y: full.y }]
  let lastError = 'The corner cannot move there.'
  for (const d of attempts) {
    if (isZero(d)) continue
    const res = finish(moveWithLocks(plan, i, d), lastError)
    if (res.ok) return res
    lastError = res.error
  }
  return { ok: false, error: lastError }
}

// Directions closer than this (sine) count as parallel: the same 1.5° as the corner snapping.
const PARALLEL_SIN = Math.sin((1.5 * Math.PI) / 180)
// A wall at less than 15° to the one being moved is not slid along (its corner would shoot away).
const SHALLOW_SIN = Math.sin((15 * Math.PI) / 180)

const dot = (a, b) => a.x * b.x + a.y * b.y
const cross = (a, b) => a.x * b.y - a.y * b.x
const times = (a, k) => ({ x: a.x * k, y: a.y * k })

/** Unit direction of wall i, start to end. */
function wallDir(plan, i) {
  const [a, b] = wallEndpoints(plan, i)
  const l = Math.hypot(b.x - a.x, b.y - a.y)
  return { x: (b.x - a.x) / l, y: (b.y - a.y) / l }
}

/** Apply displacements (Map vertex index -> {x, y}); refused when a wall would turn end for end. */
function displace(plan, moves, error) {
  const next = clonePlan(plan)
  for (const [k, d] of moves) {
    next.vertices[k].x += d.x
    next.vertices[k].y += d.y
  }
  for (let k = 0; k < plan.walls.length; k++) {
    if (wallLength(next, k) < MIN_WALL_LENGTH_IN - EPS) return { ok: false, error: 'Wall would be too short.' }
    if (dot(wallDir(plan, k), wallDir(next, k)) <= 0) return { ok: false, error: 'Wall would be too short.' }
  }
  return finish(next, error)
}

/**
 * Set wall i to `length` inches, keeping the corner angles wherever the shape allows it:
 *   1. The walls between wall i and the next wall parallel to it move as they are, and that
 *      parallel wall takes up the change (a rectangle stays a rectangle; 45° corner walls keep
 *      their size). Tried about the wall's midpoint, then from its start, then from its end.
 *   2. No parallel wall (e.g. a 45° corner wall): the wall moves in or out between its neighbours.
 *   3. Neither (e.g. the base of a gable): the corner farthest from the wall stays, and the two
 *      walls that meet there turn.
 * Length-locked walls never change length.
 */
export function setWallLength(plan, i, length) {
  if (!Number.isFinite(length) || length <= 0) return { ok: false, error: 'Enter a length greater than 0.' }
  if (length < MIN_WALL_LENGTH_IN) return { ok: false, error: `Minimum wall length is ${MIN_WALL_LENGTH_IN}".` }
  const n = plan.vertices.length
  const u = wallDir(plan, i)
  const change = length - wallLength(plan, i)
  if (Math.abs(change) <= EPS) return { ok: true, plan: clonePlan(plan) }
  const ia = i
  const ib = mod(i + 1, n)
  let lastError = 'That length conflicts with locked walls.'

  // The corners from wall i up to (not past) the first wall that can take up the change.
  const absorbs = (k) => !plan.walls[k].locked && Math.abs(cross(wallDir(plan, k), u)) < PARALLEL_SIN
  const run = (dir) => {
    const out = []
    for (let step = 0, v = dir === 1 ? ib : ia; step < n - 1; step++, v = mod(v + dir, n)) {
      out.push(v)
      if (absorbs(dir === 1 ? v : mod(v - 1, n))) return out
    }
    return null
  }
  const shift = (after, before) => {
    for (const s of [0.5, 1, 0]) {
      const moves = new Map()
      for (const v of after) moves.set(v, times(u, s * change))
      for (const v of before) moves.set(v, times(u, (s - 1) * change))
      const res = displace(plan, moves, lastError)
      if (res.ok) return res
      lastError = res.error
    }
    return null
  }

  const after = run(1)
  const before = run(-1)
  if (after && before) return shift(after, before) ?? { ok: false, error: lastError }

  const nrm = outwardNormal(plan, i)
  const wa = wallDir(plan, mod(i - 1, n))
  const wb = wallDir(plan, ib)
  if (Math.min(Math.abs(dot(wa, nrm)), Math.abs(dot(wb, nrm))) >= SHALLOW_SIN) {
    const sa = times(wa, 1 / dot(wa, nrm))
    const sb = times(wb, 1 / dot(wb, nrm))
    const rate = dot(sb, u) - dot(sa, u) // length gained per inch moved outward
    if (Math.abs(rate) > 0.2 && !plan.walls[mod(i - 1, n)].locked && !plan.walls[ib].locked) {
      const off = change / rate
      const res = displace(plan, new Map([[ia, times(sa, off)], [ib, times(sb, off)]]), lastError)
      if (res.ok) return res
      lastError = res.error
    }
  }

  let far = -1
  let farDist = -1
  for (let v = 0; v < n; v++) {
    if (v === ia || v === ib || plan.walls[v].locked || plan.walls[mod(v - 1, n)].locked) continue
    const p = plan.vertices[v]
    const d = Math.abs(dot({ x: p.x - plan.vertices[ia].x, y: p.y - plan.vertices[ia].y }, nrm))
    if (d > farDist + EPS) {
      far = v
      farDist = d
    }
  }
  if (far < 0) return { ok: false, error: lastError }
  const forward = []
  for (let v = ib; v !== far; v = mod(v + 1, n)) forward.push(v)
  const backward = []
  for (let v = ia; v !== far; v = mod(v - 1, n)) backward.push(v)
  return shift(forward, backward) ?? { ok: false, error: lastError }
}

/**
 * What happens at one end of wall i when the wall is moved along its normal `nrm`.
 * dir = -1 for its start, 1 for its end. Returns { corners, along, stretch, far, turns }:
 *   corners  the corners that move at this end
 *   along    their displacement per inch the wall moves (its normal part is exactly 1)
 *   stretch  the wall that changes length
 *   turns    true when `stretch` also changes direction, about its fixed corner `far`
 * Cases: the neighbour is slid along (angles kept); a shorter angled neighbour with a square wall
 * behind it (a 45° corner wall) is carried along unchanged; a neighbour in line with the wall turns,
 * except in an A-frame, whose peak joint must stay straight: there it moves along.
 */
function wallEnd(plan, i, dir, nrm) {
  const n = plan.vertices.length
  const wallFrom = (v) => (dir === 1 ? v : mod(v - 1, n)) // wall leaving corner v, away from wall i
  const slide = (k) => times(wallDir(plan, k), 1 / dot(wallDir(plan, k), nrm))
  const slope = (k) => Math.abs(dot(wallDir(plan, k), nrm))
  const isSquare = (k) => slope(k) > Math.cos(1e-4)
  const corners = [dir === 1 ? mod(i + 1, n) : i]
  let k = wallFrom(corners[0])
  while (plan.roof?.style === 'studio' && slope(k) < PARALLEL_SIN && corners.length < n - 2) {
    corners.push(mod(corners[corners.length - 1] + dir, n))
    k = wallFrom(corners[corners.length - 1])
  }
  const next = mod(corners[corners.length - 1] + dir, n)
  if (slope(k) < SHALLOW_SIN) return { corners, along: nrm, stretch: k, far: next, turns: true }
  const beyond = wallFrom(next)
  if (beyond !== i && !isSquare(k) && wallLength(plan, k) < wallLength(plan, i) && isSquare(beyond)) {
    return { corners: [...corners, next], along: slide(beyond), stretch: beyond, far: mod(next + dir, n), turns: false }
  }
  return { corners, along: slide(k), stretch: k, far: next, turns: false }
}

/** Move wall i parallel to itself by `offset` inches (+ = outward); see wallEnd for its neighbours. */
export function moveWall(plan, i, offset) {
  if (!plan.walls[i]) return { ok: false, error: 'Unknown wall.' }
  if (!Number.isFinite(offset)) return { ok: false, error: 'Invalid move.' }
  if (Math.abs(offset) <= EPS) return { ok: true, plan: clonePlan(plan) }
  const nrm = outwardNormal(plan, i)
  const ends = [wallEnd(plan, i, -1, nrm), wallEnd(plan, i, 1, nrm)]
  if (ends.some((e) => plan.walls[e.stretch].locked)) {
    return { ok: false, error: 'The wall next to it has a locked length. Unlock it first.' }
  }
  const moves = new Map()
  for (const e of ends) {
    for (const v of e.corners) {
      if (moves.has(v)) return { ok: false, error: 'This wall cannot be moved.' }
      moves.set(v, times(e.along, offset))
    }
  }
  const res = displace(plan, moves, 'This wall cannot be moved.')
  if (res.ok && plan.walls[i].locked && Math.abs(wallLength(res.plan, i) - wallLength(plan, i)) > 1e-6) {
    return { ok: false, error: 'This wall has a locked length. Unlock it first.' }
  }
  return res
}

/**
 * Adjust a wall drag: a neighbour that turns snaps to 45° / 90° / in line with the walls around it;
 * otherwise the neighbour that stretches lands on the drag step (1/16"). Returns a new offset.
 */
export function snapWallOffset(plan, i, offset, tolDeg = RIGHT_ANGLE_SNAP_DEG) {
  const nrm = outwardNormal(plan, i)
  const n = plan.vertices.length
  const ends = [
    { dir: -1, ...wallEnd(plan, i, -1, nrm) },
    { dir: 1, ...wallEnd(plan, i, 1, nrm) },
  ]
  const sinTol = Math.sin((tolDeg * Math.PI) / 180)
  let best = null
  for (const e of ends) {
    if (!e.turns) continue
    const p = plan.vertices[e.corners[e.corners.length - 1]]
    const f = plan.vertices[e.far]
    const w = { x: p.x - f.x, y: p.y - f.y }
    const now = { x: w.x + nrm.x * offset, y: w.y + nrm.y * offset }
    const outer = wallDir(plan, e.dir === 1 ? e.far : mod(e.far - 1, n))
    for (const d of [wallDir(plan, i), outer]) {
      for (const D of [d, { x: -d.y, y: d.x }, { x: d.x - d.y, y: d.x + d.y }, { x: d.x + d.y, y: d.y - d.x }]) {
        const den = cross(nrm, D)
        if (Math.abs(den) < SHALLOW_SIN) continue
        if (Math.abs(cross(now, D)) / (Math.hypot(now.x, now.y) * Math.hypot(D.x, D.y)) >= sinTol) continue
        const o = -cross(w, D) / den
        if (best === null || Math.abs(o - offset) < Math.abs(best - offset)) best = o
      }
    }
  }
  if (best !== null) return best
  const e = ends.find((x) => !x.turns)
  if (!e) return snap(offset)
  const L = wallLength(plan, e.stretch)
  const p = plan.vertices[e.corners[e.corners.length - 1]]
  const f = plan.vertices[e.far]
  const rate = dot({ x: p.x - f.x, y: p.y - f.y }, e.along) / L // length gained per inch moved
  return (snap(L + offset * rate) - L) / rate
}

/** Toggle the length lock of wall i (no geometry change). */
export function toggleLock(plan, i) {
  const next = clonePlan(plan)
  next.walls[i].locked = !next.walls[i].locked
  return { ok: true, plan: next }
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
 * producing two walls in line (a 180° straight joint). As in splitWall, neither half is
 * length-locked and panel data is not carried over. Used to put the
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
  next.walls.splice(i, 1, freshWall(), freshWall())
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
 * corner walls). The two walls keep their other end, lock flag and stored panel data;
 * they get `setback` shorter. Later length edits and wall drags keep the 135° corners exact
 * (setWallLength, moveWall). Geometry only: the layout decides whether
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
  next.walls.splice(i, 0, freshWall())
  if (next.vertices.length !== n + 1 || next.walls.length !== n + 1) return { ok: false, error: '45° corner failed.' }
  return finish(next, '45° corner failed.')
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

  // A length-locked wall carries its neighbour along and keeps its direction; only FREE walls
  // leave the neighbour fixed and so can be snapped against.
  const wPrev = plan.walls[mod(i - 1, n)] // A -> dragged vertex
  const wNext = plan.walls[i] // dragged vertex -> B
  const free = (w) => !w.locked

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
    push(lineFor(B, sub2(v[i], A), sub2(B, target)))
  } else if (free(wPrev) && !free(wNext)) {
    push(lineFor(A, sub2(B, v[i]), sub2(A, target)))
  }
  const project = (q, L) => {
    const l2 = L.d.x * L.d.x + L.d.y * L.d.y
    const t = ((q.x - L.p.x) * L.d.x + (q.y - L.p.y) * L.d.y) / l2
    return { x: L.p.x + L.d.x * t, y: L.p.y + L.d.y * t }
  }

  // Two almost parallel lines can cross far from the pointer: such a crossing is not a snap.
  const reach = 3 * sinTol * Math.max(len2(sub2(target, A)), len2(sub2(target, B)))
  const near = (q) => len2(sub2(q, target)) <= reach

  let out = target
  if (lines.length >= 2) {
    for (let a = 0; a < lines.length; a++) {
      for (let b = a + 1; b < lines.length; b++) {
        const L1 = lines[a]
        const L2 = lines[b]
        const den = L1.d.x * L2.d.y - L1.d.y * L2.d.x
        if (Math.abs(den) > EPS * len2(L1.d) * len2(L2.d)) {
          const t = ((L2.p.x - L1.p.x) * L2.d.y - (L2.p.y - L1.p.y) * L2.d.x) / den
          const q = { x: L1.p.x + L1.d.x * t, y: L1.p.y + L1.d.y * t }
          if (near(q)) return q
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
      const t = L && Math.abs(den) > EPS * len2(L.d) * len2(AB.d) ? ((AB.p.x - L.p.x) * AB.d.y - (AB.p.y - L.p.y) * AB.d.x) / den : null
      const q = t === null ? null : { x: L.p.x + L.d.x * t, y: L.p.y + L.d.y * t }
      out = q && near(q) ? q : project(target, AB)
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
