/**
 * Sunroom layout — pure, deterministic numeric logic (INCHES). No rendering here.
 *
 * Input: the floor plan (outside corners of the corner posts, plan coords x right / y down) and
 * a system spec. Output: per-wall panel layout, corner and house-end conditions, heights, and
 * the lean-to roof frame. The 3D builder only consumes this; it never feeds back into it.
 *
 * Wall-local frame used throughout:
 *   s  along the wall, LEFT -> RIGHT as seen from OUTSIDE (s = 0 at the outside-left end)
 *   d  depth, from the exterior plane inward
 *   z  height above the underside of the bottom channel (floor level)
 *
 * Rules applied (sources in spec4season.js):
 *   - Panels are M-F (male left, female right, seen from outside); the last panel of a run is
 *     M-M so a male enters the corner post / wall channel at both ends.
 *   - Panel size  X = (L - A_left - A_right - (N-1)*P) / N,  A = C at a corner, W at the house.
 *   - Opening k spans  [A_left + k*(X+P),  A_left + k*(X+P) + X].
 *   - Lean-to: top-of-channel height rises with distance toward the house wall at `roofSlope`,
 *     lowest point = `lowWallHeight`. If the plan stores explicit heights (plan.heights), the
 *     front height replaces `lowWallHeight` and slope = (back - front) / depth.
 *   (Lean-to = the supplier's "Studio" room; 'studio' below = the supplier's "A-frame": the
 *   keys predate the supplier's naming correction of 2026-12-11 and are kept for saved plans.)
 *   - A-frame (plan.roof.style 'studio', spec.studio, ASSUMED AF-1..3): gable roof, ridge square to
 *     the house wall and centred on the room width; height = eave + pitch/12 * (half width -
 *     distance from the ridge), so the side walls are level and the front rises to the ridge. Each
 *     wall stays one straight rake: a wall crossing the ridge is an error until a peak joint (a
 *     180° straight joint) is put on the ridge.
 */
import { effectivePanelSpec, overrideError } from './panelLimits.js'
import { interiorAngle, outwardNormal, signedArea, wallEndpoints, wallLength } from '../floorplan/geometry.js'

const EPS = 1e-9
const ANGLE_TOL_DEG = 1e-4
// Studio roof: a corner within this distance (inches, along the house wall) of the ridge is on it
const RIDGE_TOL = 1e-6

/**
 * Corner kinds by interior angle. 90°: corner post, allowance C from PanelCalcs (documented).
 * 135° ("45 degree corner", AS35877 skin): allowance measured from the supplier's assembly
 * drawing (spec.corner45). By spec.corner45.status:
 *   'confirmed'  supplier value, nothing flagged
 *   'assumed'    built and exportable, flagged (layout.assumed; cut list rows carry A45-n ids)
 *   otherwise    PROVISIONAL: laid out but not for production (layout.provisional; the cut list
 *                is blocked)
 * 180° (two walls in line): a straight panel joint (spec.straightJoint), when its status is
 *   'assumed' (built, flagged: layout.straightJoints, cut list rows carry S180-n ids) or
 *   'confirmed'; with any other status it is unsupported, as before that decision. No post; the
 *   `assumed` flag below stays the 45° corner's, the straight joint has its own (`straight`).
 * Any other angle: unsupported (null).
 */
export function cornerKind(angleDeg, spec) {
  if (Math.abs(angleDeg - 90) <= ANGLE_TOL_DEG) return { kind: '90', allowance: spec.cornerAllowance, provisional: false }
  const sj = spec.straightJoint
  if (sj && (sj.status === 'assumed' || sj.status === 'confirmed') && Math.abs(angleDeg - sj.interiorAngle) <= ANGLE_TOL_DEG) {
    return { kind: '180', allowance: sj.allowance, provisional: false, assumed: false, straightAssumed: sj.status === 'assumed' }
  }
  const c45 = spec.corner45
  if (c45 && Math.abs(angleDeg - c45.interiorAngle) <= ANGLE_TOL_DEG) {
    const assumed = c45.status === 'assumed'
    return { kind: '45', allowance: c45.allowance, provisional: c45.status !== 'confirmed' && !assumed, assumed }
  }
  return null
}

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y })
const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y })
const mul = (a, k) => ({ x: a.x * k, y: a.y * k })
const dot = (a, b) => a.x * b.x + a.y * b.y
const unit = (a) => {
  const l = Math.hypot(a.x, a.y)
  return { x: a.x / l, y: a.y / l }
}

/** Valid panel-count range for a clear run `run` (L - allowances). */
export function panelCountRange(run, limits, joint) {
  // X <= max  <=>  N >= (run + P) / (max + P);   X >= min  <=>  N <= (run + P) / (min + P)
  const nMin = Math.max(1, Math.ceil((run + joint) / (limits.max + joint) - EPS))
  const nMax = Math.floor((run + joint) / (limits.min + joint) + EPS)
  return { nMin, nMax }
}

export function panelSize(run, count, joint) {
  return (run - (count - 1) * joint) / count
}

/**
 * Variable panel size with doors (PanelCalcs-4Season.dxf "WITH DOOR"):
 *   X = (run - D - N*P) / N,  N = variable panels, total panels = N + 1.
 * With doors = 0 this is panelSize(run, total, joint).
 */
export function panelSizeWithDoors(run, total, doors, doorWidth, joint) {
  return (run - doors * doorWidth - (total - 1) * joint) / (total - doors)
}

/** Stored option of panel k (0-based, left -> right seen from outside), defaults applied. */
export function panelOption(planWall, k, spec) {
  const e = planWall?.windows?.[k]
  const type = e?.type ?? spec.defaultPanelType
  return { type, transom: !!e?.transom && supportsTransom(type), kneeSolid: !!e?.kneeSolid && supportsTransom(type), stored: !!e }
}

/** Transom (3V) applies to window panels; doors get their header from the door rule; solid none. */
export function supportsTransom(type) {
  return type === 'fixed' || type === 'slider' || type === 'casement'
}

/** Intersection of the width limits of the given (non-door) panel types. */
export function combinedLimits(types, spec) {
  const uniq = [...new Set(types)]
  const ls = uniq.map((t) => spec.panelLimits[t])
  if (ls.some((l) => !l)) return null
  const label = uniq.map((t) => spec.panelLimits[t].label.replace(/ section$/, '').replace(/ full vertical panel$/, '')).join(' + ')
  return {
    min: Math.max(...ls.map((l) => l.min)),
    max: Math.min(...ls.map((l) => l.max)),
    label: uniq.length === 1 ? ls[0].label : `${label} width`,
    types: uniq,
  }
}

/** Stored size overrides of panel k (plan.walls[i].sizes[k]); null fields = supplier value. */
export function panelSizeOverride(planWall, k) {
  const e = planWall?.sizes?.[k]
  return { width: e?.width ?? null, kneeTop: e?.kneeTop ?? null, transomClear: e?.transomClear ?? null }
}

/**
 * Size a wall run for `total` panels with the given per-panel options.
 * `locks[k]` = locked opening width of panel k or null (doors are never locked: fixed size).
 * Without locks this is exactly the supplier formula (panelSizeWithDoors). With locks, the
 * unlocked panels share what the doors and locked panels leave:
 *   X = (run - D*doors - sum(locked) - (N-1)*P) / (N - doors - locked)
 * EXTENSION (user-requested, not in PanelCalcs, flagged on the wall): unequal panel widths.
 * @returns {{ ok: boolean, error?: string, X?: number|null, limits?: object, doors?: number }}
 */
function sizeRun(run, total, options, spec, locks = []) {
  const doors = options.filter((o) => o.type === 'door').length
  if (doors > 1) return { ok: false, doors, error: 'Only one door per wall: the supplier panel formula (PanelCalcs "WITH DOOR") has a single fixed door size.' }
  if (total - doors < 1) {
    return { ok: false, doors, error: `A door wall needs at least one other panel: the supplier formula sizes the other panels around the fixed ${spec.doorWidth}" door.` }
  }
  const lockedIdx = options.map((o, k) => (o.type !== 'door' && locks[k] != null ? k : -1)).filter((k) => k >= 0)
  if (!lockedIdx.length) {
    const limits = combinedLimits(options.filter((o) => o.type !== 'door').map((o) => o.type), spec)
    if (!limits) return { ok: false, doors, error: 'Unknown panel type.' }
    if (limits.min > limits.max + EPS) return { ok: false, doors, limits, error: `${limits.label}: the chosen panel types have no common width.` }
    const X = panelSizeWithDoors(run, total, doors, spec.doorWidth, spec.panelJoint)
    const fits = X >= limits.min - EPS && X <= limits.max + EPS
    return { ok: fits, doors, limits, X }
  }

  // locked panels: each within its own type's limits
  for (const k of lockedIdx) {
    const lim = spec.panelLimits[options[k].type]
    if (!lim) return { ok: false, doors, error: 'Unknown panel type.' }
    const v = locks[k]
    if (v < lim.min - EPS || v > lim.max + EPS) {
      return { ok: false, doors, error: `Panel ${k + 1} is locked at ${fmt(v)}; a ${lim.label.toLowerCase()} must be ${lim.min}"–${lim.max}".` }
    }
  }
  const free = options.filter((o, k) => o.type !== 'door' && !lockedIdx.includes(k))
  const left = run - doors * spec.doorWidth - lockedIdx.reduce((s, k) => s + locks[k], 0) - (total - 1) * spec.panelJoint
  if (!free.length) {
    if (Math.abs(left) > 1e-6) {
      return {
        ok: false, doors, X: null, limits: null,
        error: `Every panel is locked and the widths ${left > 0 ? `leave ${fmt(left)} unfilled` : `are ${fmt(-left)} too wide`}: unlock a panel or change a width so the wall closes.`,
      }
    }
    return { ok: true, doors, X: null, limits: null }
  }
  const limits = combinedLimits(free.map((o) => o.type), spec)
  if (!limits) return { ok: false, doors, error: 'Unknown panel type.' }
  if (limits.min > limits.max + EPS) return { ok: false, doors, limits, error: `${limits.label}: the unlocked panel types have no common width.` }
  const X = left / free.length
  const fits = X >= limits.min - EPS && X <= limits.max + EPS
  if (!fits) {
    return {
      ok: false, doors, limits, X,
      error: `With the locked widths, the ${free.length} unlocked panel${free.length > 1 ? 's get' : ' gets'} ${fmt(X)}; ${limits.label.toLowerCase()} must be ${limits.min}"–${limits.max}". Change a locked width or unlock a panel.`,
    }
  }
  return { ok: true, doors, limits, X }
}

/**
 * @returns {{ ok: boolean, errors: object[], warnings: object[], walls: object[], corners: object[], house: object|null, spec: object }}
 */
export function computeLayout(plan, baseSpec) {
  // per-plan wall panel width limit overrides (plan.panelLimits); the same spec object when none
  const spec = effectivePanelSpec(plan, baseSpec)
  const errors = []
  const warnings = []
  const limitErr = overrideError(plan, baseSpec)
  if (limitErr) errors.push({ message: `The stored panel width limits are not valid: ${limitErr}` })
  const n = plan.vertices.length
  const area = signedArea(plan)

  // ---- house wall & lean-to frame ---------------------------------------------------------
  const houseIdx = plan.walls.map((w, i) => (w.house ? i : -1)).filter((i) => i >= 0)
  if (houseIdx.length !== 1) {
    errors.push({ message: houseIdx.length ? 'Only one wall can be the house wall.' : 'Mark one wall as the house wall.' })
    return { ok: false, errors, warnings, walls: [], corners: [], house: null, spec }
  }
  const hi = houseIdx[0]
  const [h0, h1] = wallEndpoints(plan, hi)
  const ea = unit(sub(h1, h0))
  const nOut = outwardNormal(plan, hi)
  const eout = { x: -nOut.x, y: -nOut.y } // from the house into the room
  const distFromHouse = (p) => dot(sub(p, h0), eout)
  const along = (p) => dot(sub(p, h0), ea)
  let D = 0
  let amin = Infinity
  let amax = -Infinity
  for (const v of plan.vertices) {
    const d = distFromHouse(v)
    if (d < -1e-6) {
      errors.push({ message: 'Every corner must be on the room side of the house wall.' })
      return { ok: false, errors, warnings, walls: [], corners: [], house: null, spec }
    }
    D = Math.max(D, d)
    amin = Math.min(amin, along(v))
    amax = Math.max(amax, along(v))
  }
  // Roof style (plan.roof): absent = lean-to, the frame below, exactly as before the Studio roof.
  // 'studio' = A-frame: gable roof, ridge square to the house wall (spec.studio, assumptions AF-n).
  const roofStyle = plan.roof?.style ?? 'leanto'
  if (roofStyle !== 'leanto' && roofStyle !== 'studio') {
    errors.push({ message: `Unknown roof style "${roofStyle}".` })
    return { ok: false, errors, warnings, walls: [], corners: [], house: null, spec }
  }
  let heightAt
  let house
  let studio = null // Studio roof frame, or null for a lean-to
  if (roofStyle === 'studio') {
    const st = spec.studio
    if (!st || (st.status !== 'assumed' && st.status !== 'confirmed')) {
      errors.push({ message: 'A-frame roof: not available for this system (no supplier data for an A-frame room).' })
      return { ok: false, errors, warnings, walls: [], corners: [], house: null, spec }
    }
    // Heights (AF-1): side walls level at the eave; the ridge is centred on the room width
    // (amin..amax along the house wall, outside lines); heights rise toward it at the pitch.
    const eave = plan.roof.eave ?? st.eaveHeight // AF-2 when not stored
    const pitch = plan.roof.pitch ?? st.pitchPerFoot // AF-2 when not stored
    if (!(eave > 0) || !(pitch > 0)) {
      errors.push({ message: 'A-frame roof: the eave height and pitch must be greater than 0.' })
      return { ok: false, errors, warnings, walls: [], corners: [], house: null, spec }
    }
    const k = pitch / 12
    const half = (amax - amin) / 2
    const ridgeAlong = (amin + amax) / 2
    heightAt = (p) => eave + k * (half - Math.abs(along(p) - ridgeAlong))
    const defaults = { eave: plan.roof.eave == null, pitch: plan.roof.pitch == null }
    studio = {
      eave, pitch, slope: k, ridgeAlong, ridgeHeight: eave + k * half, defaults,
      assumed: st.status === 'assumed',
      // AF ids every row of this room depends on (AF-3 is added per peak joint)
      ids: st.status === 'assumed' ? ['AF-1', ...(defaults.eave || defaults.pitch ? ['AF-2'] : [])] : [],
      onRidge: (p) => Math.abs(along(p) - ridgeAlong) <= RIDGE_TOL,
    }
    house = {
      index: hi, origin: h0, ea, eout, depth: D, amin, amax,
      style: 'studio',
      frontHeight: null, // no low front wall: see eaveHeight / ridgeHeight
      eaveHeight: eave,
      pitchPerFoot: pitch,
      slope: k, // roof slope square to the ridge (rise per inch)
      ridgeAlong,
      ridgeHeight: studio.ridgeHeight,
      heightAtHouse: studio.ridgeHeight, // highest point on the house wall: the ridge
      customHeights: !defaults.eave || !defaults.pitch,
    }
    if (studio.assumed) {
      const ids = studio.ids.join(', ')
      warnings.push({
        message: `A-frame roof: built with the 4-Season profiles on ASSUMED values (${ids}, decided ${st.decided}); the supplier's A-frame drawings are 225 / 3125-series rooms. Eave ${fmt(eave)}, pitch ${fmtNum(pitch)}" per foot, ridge ${fmt(studio.ridgeHeight)}. Review with the supplier.`,
      })
    }
  } else {
    // Heights. Default (plan.heights null): spec lowWallHeight at the front and spec roofSlope,
    // so the back height follows the depth. Explicit heights: both stored, the slope follows.
    const hs = plan.heights ?? {}
    const custom = hs.front != null || hs.back != null
    const frontHeight = hs.front ?? spec.lowWallHeight
    let slope = spec.roofSlope
    if (hs.back != null) {
      if (!(D > 0)) {
        errors.push({ message: 'Room depth is zero: the back height cannot be applied.' })
        return { ok: false, errors, warnings, walls: [], corners: [], house: null, spec }
      }
      slope = (hs.back - frontHeight) / D
    }
    if (!(slope > 0)) {
      errors.push({ message: 'Back height must be greater than the front height (the roof drains to the front gutter).' })
      return { ok: false, errors, warnings, walls: [], corners: [], house: null, spec }
    }
    if (custom && Math.abs(slope - spec.roofSlope) > 1e-9) {
      warnings.push({
        message: `Roof slope ${fmtNum(slope * 12)}" per foot differs from the supplier room model (${fmtNum(spec.roofSlope * 12)}" per foot). No slope or height limits are documented yet; confirm with the supplier.`,
      })
    }
    heightAt = (p) => frontHeight + slope * (D - distFromHouse(p))
    house = {
      index: hi, origin: h0, ea, eout, depth: D, amin, amax,
      style: 'leanto',
      frontHeight,
      slope,
      heightAtHouse: frontHeight + slope * D,
      customHeights: custom,
    }
  }
  /** Studio: where wall a -> b crosses the ridge strictly between its ends, or null. */
  const ridgeCrossing = (a, b, L) => {
    if (!studio) return null
    const aa = along(a) - studio.ridgeAlong
    const ab = along(b) - studio.ridgeAlong
    if (!((aa < -RIDGE_TOL && ab > RIDGE_TOL) || (aa > RIDGE_TOL && ab < -RIDGE_TOL))) return null
    const f = aa / (aa - ab)
    return { s: f * L, point: { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f } }
  }

  // ---- walls ------------------------------------------------------------------------------
  const walls = []
  for (let i = 0; i < n; i++) {
    if (i === hi) continue
    const [a, b] = wallEndpoints(plan, i)
    const nrm = outwardNormal(plan, i)
    const inward = { x: -nrm.x, y: -nrm.y }
    const right = { x: nrm.y, y: -nrm.x } // left->right seen from outside (forward x up)
    const u = unit(sub(b, a))
    const forward = dot(u, right) > 0 // traversal a->b runs left->right
    const leftPt = forward ? a : b
    const rightPt = forward ? b : a
    const leftVertex = forward ? i : (i + 1) % n
    const rightVertex = forward ? (i + 1) % n : i
    const L = wallLength(plan, i)

    const endKind = (vertex) => {
      // the other wall meeting at this vertex
      const other = vertex === i ? (i - 1 + n) % n : (i + 1) % n
      if (other === hi) return { kind: 'house', vertex, otherWall: other }
      // corner: allowance by corner kind; an unsupported angle keeps the 90° allowance (the wall
      // is not buildable then: the corner is reported as an error below)
      const ck = cornerKind(interiorAngle(plan, vertex), spec)
      const e = { kind: 'corner', vertex, otherWall: other, cornerKind: ck?.kind ?? null, allowance: ck?.allowance ?? spec.cornerAllowance, provisional: !!ck?.provisional, assumed: !!ck?.assumed, straightAssumed: !!ck?.straightAssumed }
      // A-frame: a straight joint on the ridge is the peak joint (AF-3). Lean-to ends get no key.
      if (studio) e.peakJoint = ck?.kind === '180' && studio.onRidge(plan.vertices[vertex])
      return e
    }
    const leftEnd = endKind(leftVertex)
    const rightEnd = endKind(rightVertex)
    const allowance = (e) => (e.kind === 'house' ? spec.wallAllowance : e.allowance)
    const run = L - allowance(leftEnd) - allowance(rightEnd)

    const hLeft = heightAt(leftPt)
    const hRight = heightAt(rightPt)
    const slope = (hRight - hLeft) / L

    const wall = {
      index: i,
      length: L,
      origin: leftPt,
      end: rightPt,
      right,
      inward,
      leftEnd,
      rightEnd,
      topLeft: hLeft,
      topRight: hRight,
      slope,
      panelType: spec.defaultPanelType,
      limits: null,
      run,
      requested: plan.walls[i].panels ?? null,
      count: null,
      countRange: null,
      panelSize: null,
      doors: 0,
      openings: [],
      panels: [], // per opening: type, members (rails, receivers) — see below
      bottomChannelGaps: [], // [s0, s1] spans with no bottom channel (door openings)
      error: null,
      notes: [], // per-wall warnings, prefixed with the wall name once names are known
    }

    // Studio: a wall's top is one straight rake, so a wall may only rise to the ridge at its end.
    // A wall crossing the ridge is not built until it is split there (sunroom/studio.js).
    const crossing = ridgeCrossing(a, b, L)
    if (crossing) {
      const s = forward ? crossing.s : L - crossing.s // from the outside-left end
      wall.ridgeCrossing = { s, point: crossing.point }
      wall.error = `This wall crosses the A-frame roof ridge ${fmt(s)} from its left end (seen from outside). A wall's top can only rise to the ridge at a corner: put a peak joint on the ridge (split the wall there).`
      errors.push({ wall: i, message: wall.error })
      walls.push(wall)
      continue
    }

    // Per-panel options (plan.walls[i].windows[k]); panels with nothing stored use the default type.
    const optsFor = (N) => Array.from({ length: N }, (_, k) => panelOption(plan.walls[i], k, spec))
    // Per-panel size overrides (plan.walls[i].sizes); locked widths take part in sizing.
    const sizesFor = (N) => Array.from({ length: N }, (_, k) => panelSizeOverride(plan.walls[i], k))
    const locksFor = (N) => sizesFor(N).map((z) => z.width)
    // Valid panel counts. With per-panel types and a fixed door the valid set depends on N, so
    // scan every count that could fit the smallest documented panel minimum.
    const minAll = Math.min(...Object.values(spec.panelLimits).map((l) => l.min))
    const nScanMax = run > 0 ? Math.floor((run + spec.panelJoint) / (minAll + spec.panelJoint) + EPS) + 1 : 0
    const valid = []
    for (let N = 1; N <= nScanMax; N++) if (sizeRun(run, N, optsFor(N), spec, locksFor(N)).ok) valid.push(N)
    wall.countRange = valid.length ? { nMin: valid[0], nMax: valid[valid.length - 1], counts: valid } : null
    const countsText = () =>
      !valid.length ? 'No panel count fits' : `Use ${valid.length === 1 ? valid[0] : valid.length === valid[valid.length - 1] - valid[0] + 1 ? `${valid[0]}–${valid[valid.length - 1]}` : valid.join(', ')} panels`

    const N = wall.requested ?? valid[0] ?? null
    if (N == null) {
      // auto and nothing fits: report the limits of the stored (or default) types
      const lim = combinedLimits(optsFor(1).map((o) => (o.type === 'door' ? spec.defaultPanelType : o.type)), spec)
      wall.limits = lim
      wall.error = `Wall is ${fmt(L)}: no panel count gives a ${lim.label.toLowerCase()} between ${lim.min}" and ${lim.max}".`
    } else {
      const opts = optsFor(N)
      const sizes = sizesFor(N)
      const r = sizeRun(run, N, opts, spec, sizes.map((z) => z.width))
      wall.count = N
      wall.doors = r.doors
      wall.limits = r.limits ?? combinedLimits([spec.defaultPanelType], spec)
      if (r.error) wall.error = r.error
      else {
        wall.panelSize = r.X
        if (!r.ok) {
          const lim = r.limits
          wall.error = `${N} panel${N > 1 ? 's' : ''} gives ${fmt(r.X)}; ${lim.label.toLowerCase()} must be ${lim.min}"–${lim.max}". ${countsText()}.`
        } else {
          let s = allowance(leftEnd)
          for (let k = 0; k < N; k++) {
            const w = opts[k].type === 'door' ? spec.doorWidth : sizes[k].width ?? r.X
            wall.openings.push([s, s + w])
            s += w + spec.panelJoint
          }
          wall.panels = wall.openings.map(([o0, o1], k) => panelMembers(wall, o0, o1, k, opts[k], N, spec, errors, sizes[k]))
          // unequal widths are a user extension of the supplier formula: flag them
          const lockedK = sizes.map((z, k) => (z.width != null && opts[k].type !== 'door' ? k + 1 : null)).filter((k) => k != null)
          if (lockedK.length) {
            wall.notes.push(
              `panel${lockedK.length > 1 ? 's' : ''} ${lockedK.join(', ')} ${lockedK.length > 1 ? 'have' : 'has'} a locked width; the supplier panel formula (PanelCalcs) gives equal panels. Unequal panel widths are not a supplier standard; confirm with the supplier.`,
            )
          }
          const doorLocked = sizes.map((z, k) => (z.width != null && opts[k].type === 'door' ? k + 1 : null)).filter((k) => k != null)
          if (doorLocked.length) wall.notes.push(`panel ${doorLocked.join(', ')}: the stored width is not used; a door is the fixed ${spec.doorWidth}" size.`)
          wall.bottomChannelGaps = wall.panels.filter((p) => p.door).map((p) => [p.s0, p.s1])
        }
      }
    }
    // stored options that the current count does not reach are kept but reported
    const unused = (plan.walls[i].windows ?? []).map((e, k) => (e && k >= (wall.count ?? 0) ? k + 1 : null)).filter((k) => k != null)
    if (unused.length) wall.notes.push(`options stored for panel ${unused.join(', ')} are not used (the wall has ${wall.count ?? 0} panels).`)
    const unusedSizes = (plan.walls[i].sizes ?? []).map((e, k) => (e && k >= (wall.count ?? 0) ? k + 1 : null)).filter((k) => k != null)
    if (unusedSizes.length) wall.notes.push(`sizes stored for panel ${unusedSizes.join(', ')} are not used (the wall has ${wall.count ?? 0} panels).`)
    if (wall.error) errors.push({ wall: i, message: wall.error })
    walls.push(wall)
  }

  // ---- corners (two sunroom walls meet) -----------------------------------------------------
  const corners = []
  for (let v = 0; v < n; v++) {
    const wIn = (v - 1 + n) % n
    const wOut = v
    if (wIn === hi || wOut === hi) {
      // house end: the house wall must meet the sunroom wall square (wall channel sits flat on it)
      const ang = interiorAngle(plan, v)
      if (Math.abs(ang - 90) > ANGLE_TOL_DEG) {
        errors.push({ vertex: v, message: `House connection at ${fmtAngle(ang)}: only 90° is supported (wall channel data is for square connections).` })
      }
      continue
    }
    const ang = interiorAngle(plan, v)
    // wall whose outside-left end is this vertex
    const wb = walls.find((w) => w.leftEnd.vertex === v)
    const wa = walls.find((w) => w.rightEnd.vertex === v)
    const ck = cornerKind(ang, spec)
    const corner = { vertex: v, point: plan.vertices[v], angle: ang, wallLeft: wa?.index, wallRight: wb?.index, supported: !!ck, kind: ck?.kind ?? null, provisional: !!ck?.provisional, assumed: !!ck?.assumed, straightAssumed: !!ck?.straightAssumed }
    if (studio) corner.peakJoint = ck?.kind === '180' && studio.onRidge(plan.vertices[v]) // AF-3
    if (!ck) {
      const message =
        Math.abs(ang - 270) <= ANGLE_TOL_DEG
          ? 'Inside corner (270°): the 4-Season profile set has no inside corner post or panel allowance for it yet (supplier drawings mark it "? INSIDE OUTSIDE CORNER POST"). The two walls meeting here are not built.'
          : `Corner at ${fmtAngle(ang)}: only 90° corners, 45° corners (135°)${spec.straightJoint && ['assumed', 'confirmed'].includes(spec.straightJoint.status) ? ' and straight joints (180°)' : ''} are available for this system. The two walls meeting here are not built.`
      errors.push({ vertex: v, message })
    }
    corners.push(corner)
  }

  // Names as seen by someone standing outside, facing the house.
  const viewerRight = { x: eout.y, y: -eout.x }
  const used = {}
  // number duplicates left -> right as seen from the front
  const midAlong = (w) => dot({ x: (w.origin.x + w.end.x) / 2, y: (w.origin.y + w.end.y) / 2 }, viewerRight)
  for (const w of [...walls].sort((p, q) => midAlong(p) - midAlong(q))) {
    const nrm = { x: -w.inward.x, y: -w.inward.y }
    const f = dot(nrm, eout)
    const r = dot(nrm, viewerRight)
    // a wall at exactly 45° (a 45° corner's chamfer) is a diagonal, not front/side: cos 45° is
    // 0.70711, so the limit is just above it
    const LIM = Math.SQRT1_2 + 1e-9
    let name
    if (f > LIM) name = 'Front'
    else if (r > LIM) name = 'Right'
    else if (r < -LIM) name = 'Left'
    else if (f < -LIM) name = 'Back'
    else name = `${f >= 0 ? 'Front' : 'Back'} ${r > 0 ? 'right' : 'left'}`
    used[name] = (used[name] ?? 0) + 1
    w.name = name
    w.nameIndex = used[name]
  }
  for (const w of walls) if (used[w.name] > 1) w.name = `${w.name} ${w.nameIndex}`
  for (const w of walls) for (const m of w.notes) warnings.push({ wall: w.index, message: `${w.name} wall: ${m}` })

  // Provisional corners: laid out and drawn, never for production (the cut list is blocked).
  const provisional = []
  for (const c of corners) {
    if (!c.provisional) continue
    const names = [c.wallLeft, c.wallRight].map((k) => walls.find((w) => w.index === k)?.name).filter(Boolean)
    const message = `45° corner between the ${names.join(' and ')} walls: the corner allowance ${fmtNum(spec.corner45.allowance)}" is measured from the supplier's assembly drawing (2026-11-28), not given by the supplier. Panel widths on these walls are NOT FOR PRODUCTION until the supplier confirms it.`
    provisional.push({ vertex: c.vertex, walls: [c.wallLeft, c.wallRight], message })
    warnings.push({ vertex: c.vertex, message })
  }
  // Assumed corners (spec.corner45.status 'assumed'): built and exportable, flagged for review.
  const assumed = []
  for (const c of corners) {
    if (!c.assumed) continue
    const names = [c.wallLeft, c.wallRight].map((k) => walls.find((w) => w.index === k)?.name).filter(Boolean)
    const ids = spec.corner45.assumptions.map((a) => a.id).join(', ')
    const message = `45° corner between the ${names.join(' and ')} walls: built on ASSUMED values (${ids}, decided ${spec.corner45.decided}); the corner allowance ${fmtNum(spec.corner45.allowance)}" is measured from the supplier's assembly drawing, not given by the supplier. Review with the supplier.`
    // Recorded in layout.assumed only; deliberately not shown as a banner warning (user, 2026-12-07).
    assumed.push({ vertex: c.vertex, walls: [c.wallLeft, c.wallRight], message })
  }

  // Straight joints (180°, spec.straightJoint): built as a panel joint; flagged while assumed.
  const straightJoints = []
  for (const c of corners) {
    if (c.kind !== '180') continue
    const names = [c.wallLeft, c.wallRight].map((k) => walls.find((w) => w.index === k)?.name).filter(Boolean)
    const sj = spec.straightJoint
    const message = c.straightAssumed
      ? `Straight joint between the ${names.join(' and ')} walls: built as a panel joint on ASSUMED values (${sj.assumptions.map((a) => a.id).join(', ')}, decided ${sj.decided}); the supplier files have no part or allowance for a 180° joint. Review with the supplier.`
      : `Straight joint between the ${names.join(' and ')} walls: built as a panel joint.`
    straightJoints.push({ vertex: c.vertex, walls: [c.wallLeft, c.wallRight], message })
    if (c.straightAssumed) warnings.push({ vertex: c.vertex, message })
  }

  // A-frame peak joints (AF-3): the straight joint on the ridge stands in for the drawings' peak member.
  const peakJoints = []
  if (studio) {
    for (const c of corners) {
      if (!c.peakJoint) continue
      const names = [c.wallLeft, c.wallRight].map((k) => walls.find((w) => w.index === k)?.name).filter(Boolean)
      const message = studio.assumed
        ? `A-frame peak between the ${names.join(' and ')} walls: built as a straight panel joint on the ASSUMED value AF-3 (decided ${spec.studio.decided}); the supplier drawings show a narrow peak member (4 1/2" / 3 1/2") with no part number. Review with the supplier.`
        : `A-frame peak between the ${names.join(' and ')} walls: straight panel joint.`
      peakJoints.push({ vertex: c.vertex, walls: [c.wallLeft, c.wallRight], message })
      if (studio.assumed) warnings.push({ vertex: c.vertex, message })
    }
  }

  // A wall can only be built if both of its ends are buildable.
  const badVertex = new Set(errors.filter((e) => e.vertex != null).map((e) => e.vertex))
  for (const w of walls) {
    w.buildable = !w.error && !badVertex.has(w.leftEnd.vertex) && !badVertex.has(w.rightEnd.vertex)
  }

  const out = { ok: errors.length === 0, errors, warnings, provisional, assumed, straightJoints, walls, corners, house, spec, area, planRef: plan }
  // Studio summary (absent on a lean-to, so lean-to layouts keep their shape)
  if (studio) {
    out.studio = {
      eave: studio.eave, pitch: studio.pitch, slope: studio.slope, ridgeAlong: studio.ridgeAlong, ridgeHeight: studio.ridgeHeight,
      defaults: studio.defaults, assumed: studio.assumed, ids: studio.ids, peakJoints,
      crossings: walls.filter((w) => w.ridgeCrossing).map((w) => ({ wall: w.index, ...w.ridgeCrossing })),
    }
  }
  return out
}

function fmt(inches) {
  return `${Math.round(inches * 1000) / 1000}"`
}
function fmtNum(v) {
  return String(Math.round(v * 1000) / 1000)
}
function fmtAngle(deg) {
  return `${Math.round(deg * 100) / 100}°`
}

/**
 * Frame members of one panel (numeric, wall-local; z absolute above the channel underside).
 * Sources: panel_builder.py + build_mf*.py (2V knee rail, 3V transom, door / raked door header).
 *   rails[].bodyTop  top of the T04 body (rails are level), fits = false when it collides.
 */
function panelMembers(wall, o0, o1, k, opt, N, spec, errors, size = { width: null, kneeTop: null, transomClear: null }) {
  const fin = spec.finHeight
  const Z0 = spec.seatBottom
  const door = opt.type === 'door'
  const raked = Math.abs(wall.slope) > 1e-9
  const stretch = Math.sqrt(1 + wall.slope * wall.slope)
  // top receiver (T02) fin tip: leg tips on the seat line, body + fin below it, measured vertically
  const topFinAt = (s) => panelTopAt(wall, s, spec) - (spec.maleBody + fin) * stretch
  // reference fin for transom / header clearance: the opening's fin on the panel's low side
  const fallsRight = wall.slope < -1e-9
  const sRef = fallsRight ? o1 - fin : o0 + fin
  const refTopFin = topFinAt(sRef)

  // Rail heights: supplier values unless the panel stores an override (plan.walls[i].sizes[k]).
  // EXTENSION (user-requested): overrides are not supplier standard heights and are flagged below;
  // only the fit check further down limits them (no supplier min/max exists yet).
  const kneeTop = size.kneeTop ?? spec.kneeRailTopAbovePanelBottom
  const transomClear = size.transomClear ?? spec.transomClearFin
  const hasKnee = !door && opt.type !== 'solid'
  const rails = []
  if (hasKnee) rails.push({ name: 'knee', bodyTop: Z0 + kneeTop, custom: size.kneeTop != null })
  if (opt.transom) rails.push({ name: 'transom', bodyTop: refTopFin - transomClear - fin, custom: size.transomClear != null })
  if (door && raked) rails.push({ name: 'door-header', bodyTop: refTopFin - spec.doorHeaderClearFin - fin })

  const panel = {
    index: k,
    number: k + 1,
    s0: o0,
    s1: o1,
    width: o1 - o0,
    type: opt.type,
    transom: opt.transom,
    kneeSolid: hasKnee && !!opt.kneeSolid, // the knee opening is filled solid, not glass (stored option kneeSolid)
    door,
    left: 'T02',
    // last panel of a run is M-M; at a straight joint the run carries on into the next wall, so
    // that panel stays M-F and its female takes the next wall's first male (S180-2)
    right: k === N - 1 && wall.rightEnd.cornerKind !== '180' ? 'T02' : 'T03',
    bottomReceiver: !door, // M-F-1Door / M-F-2DoorTrap: include_bottom=False
    rails,
    locked: size.width != null && !door,
    kneeTop: hasKnee ? kneeTop : null, // top of knee rail body above the panel bottom
    transomClear: opt.transom ? transomClear : null, // transom fin-to-fin clearance below the top
    errors: [],
  }
  if (size.kneeTop != null) {
    wall.notes.push(
      hasKnee
        ? `panel ${k + 1}: knee rail at ${fmt(kneeTop)} above the panel bottom (supplier standard ${fmt(spec.kneeRailTopAbovePanelBottom)}); not a supplier standard height, confirm with the supplier.`
        : `panel ${k + 1}: the stored knee rail height is not used (a ${door ? 'door' : 'solid panel'} has no knee rail).`,
    )
  }
  if (hasKnee && opt.kneeSolid) {
    wall.notes.push(`panel ${k + 1}: knee opening filled solid (assumption SK-1: solid infill as for a Solid panel, no glass stops in that opening; confirm with the supplier).`)
  }
  if (size.transomClear != null) {
    wall.notes.push(
      opt.transom
        ? `panel ${k + 1}: transom ${fmt(transomClear)} below the top (supplier standard ${fmt(spec.transomClearFin)} fin to fin); not a supplier standard height, confirm with the supplier.`
        : `panel ${k + 1}: the stored transom clearance is not used (the panel has no transom).`,
    )
  }

  // Fit check bottom -> top: each rail's bottom fin must clear what is below it, and the last
  // member's top fin must stay under the top receiver's fin across the whole opening.
  const railName = { knee: 'knee rail', transom: 'transom rail', 'door-header': 'door header' }
  let below = door ? Z0 : Z0 + spec.maleBody + fin // bottom receiver fin tip
  let belowName = door ? 'the floor' : 'the bottom receiver'
  const topMin = Math.min(topFinAt(o0 + fin), topFinAt(o1 - fin))
  for (const r of rails) {
    const bottomFin = r.bodyTop - spec.railBodyTop
    const topFin = r.bodyTop + fin
    r.fits = bottomFin > below + EPS && topFin < topMin - EPS
    if (!r.fits) {
      const msg = `Panel ${k + 1}: the ${railName[r.name]} does not fit between ${belowName} and the top receiver (panel too short).`
      panel.errors.push(msg)
      errors.push({ wall: wall.index, panel: k + 1, message: msg })
    } else {
      below = topFin
      belowName = `the ${railName[r.name]}`
    }
  }

  if (door && !raked) {
    const h = panelTopAt(wall, o0, spec) - Z0
    if (Math.abs(h - spec.doorFrameHeight) > 1e-6) {
      wall.notes.push(
        `panel ${k + 1} (door): the supplier door frame (M-F-1Door) is ${spec.doorFrameHeight}" tall with no header; this panel is ${fmt(h)} tall. The door height and header for other heights are not documented; confirm with the supplier.`,
      )
    }
  }
  if (fallsRight && (opt.transom || (door && raked))) {
    wall.notes.push(
      `panel ${k + 1}: ${door ? 'door header' : 'transom'} clearance is measured at the low (right) side. The supplier builders only show panels rising to the right; confirm for this hand.`,
    )
  }
  return panel
}

/** Seat line under the top channel (where the top receiver's leg tips sit) at wall-local s. */
export function panelTopAt(wall, s, spec) {
  return wallTopAt(wall, s) - spec.seatTop * Math.sqrt(1 + wall.slope * wall.slope)
}

/** Plan point at wall-local (s, d). */
export function wallPoint(wall, s, d = 0) {
  return add(add(wall.origin, mul(wall.right, s)), mul(wall.inward, d))
}

/** Top-of-top-channel height at wall-local s (exterior line). */
export function wallTopAt(wall, s) {
  return wall.topLeft + wall.slope * s
}
