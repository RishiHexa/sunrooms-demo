/**
 * Framed floor (deck) under the sunroom — pure numeric logic: no THREE, no DOM.
 *
 * SOURCE (supplier, 2026-08): Extracted/Sunroom-Drawings/Sunroom-Drawings/Sunroom_Floor.FCStd —
 * its `Params` spreadsheet (every value and DERIVED formula below) and its four drawing sheets
 *   S1 Framing plan      2x10 joists @ 16" O.C., doubled end joists, blocking rows at 4'-0" and
 *                        8'-0" from the wall face, LUS210 hangers (LUS210-2 at the doubled ends),
 *                        3-ply 2x10 beam on helical piles, ledger at the house wall
 *   S2 Section A-A       build-up top down: 1/4" oak click, 5/8" T&G plywood, 2x10 joist, 1" rigid
 *                        insulation, 1/2" soffit board = 11-5/8"
 *   S3 Subfloor layout   4x8 sheets, running bond (rows offset 4'-0"), cross seams on blocking
 *   S4 Pile plan         4 helical piles 2-7/8" OD, 10" helix, embedded 7'-0", grade 3'-0" down
 * all drawn for ONE room: an 18'-0" x 12'-0" rectangle against the house. For that room every
 * supplier number is reproduced exactly (floor.test.js).
 *
 * GENERALISED (ASSUMED, reported with every result — see FLOOR_ASSUMED): other sizes and shapes,
 * 45° and other angled edges (skewed hangers, angled beams), spans longer than a 2x10 can take
 * (interior beam lines), pile spacing for other beam lengths, blocking past 8'-0", sheet buying.
 *
 * Frame: u runs along the house wall (the ledger), v from the house wall face into the room. The
 * joists run along v, hung between bearing members: the ledger on the house wall, a 3-ply beam on
 * every other edge they meet, and interior beams when the span is too long. Edges that run along
 * the joists carry a doubled end joist (to the inside, S1 note 2). Levels: y = 0 is the finished
 * floor (top of the oak), where the sunroom's walls stand; everything else is below it.
 *
 * Units: inches.
 */

/** Bump when a rule below changes what is listed (as CUTLIST_RULES_VERSION). */
export const FLOOR_RULES_VERSION = 1

const MM = 1 / 25.4

/** Supplier values (Sunroom_Floor.FCStd Params; cell names in the comments). */
export const FLOOR_SPEC = Object.freeze({
  lumber: '2x10',
  joistW: 1.5, // joist_w
  joistD: 9.25, // joist_d
  joistOC: 16, // joist_oc
  ledgerW: 1.5, // ledger_w
  beamPlies: 3, // beam_plies
  beamPlyW: 1.5, // beam_ply_w
  endPlies: 2, // end_plies (each end)
  subfloorT: 0.625, // subfloor_t
  finishT: 6.35 * MM, // finish_t (1/4" oak click)
  soffitT: 0.5, // soffit_t
  rigidT: 1, // rigid_t
  blockRows: Object.freeze([48, 96]), // block_x1, block_x2 (centred, from the wall face)
  aboveGrade: 36, // ffe - grade_z
  pileFirst: 8.375, // pile_y1 (first pile from the beam end)
  pileOC: 63.875, // pile_oc (18' beam)
  shaftOD: 2.875, // shaft_od
  shaftWall: 0.203, // shaft_wall
  helixDia: 10, // helix_dia
  helixT: 0.375, // helix_t
  pileEmbed: 84, // pile_embed (below grade)
  bracketH: 8, // bracket_h
  bracketT: 0.25, // bracket_t
  bracketW: 6, // saddle base 6" along the beam (Pile1_SaddleBase.Width)
  hangerW: 1.5625, // hanger_w
  hangerH: 6.5, // hanger_h
  hangerFl: 2.5, // hanger_fl
  hangerT: 0.05, // hanger_t
  anchorDia: 0.5, // anchor_dia
  anchorOC: 24, // anchor_oc
  anchorEnd: 12, // anchor_end
  anchorEmb: 3.25, // anchor_emb
  sheetW: 48, // sheet_w (4')
  sheetL: 96, // sheet_l (8')
  rowOffset: 48, // S3 note 2: rows offset 4'-0"
  plankW: 127 * MM, // plank_w (oak)
})

/**
 * ASSUMED values: not in the supplier files, needed for rooms other than the 18' x 12' rectangle.
 * Each is listed in the result's `assumptions` when it was used. Confirm with the supplier.
 */
export const FLOOR_ASSUMED = Object.freeze({
  blockingOC: 48, // rows continue every 4'-0" past 8'-0" (they back the subfloor cross seams, S3 note 4)
  blockingMargin: 3, // a row is left out of a bay closer than this to a joist end (the beam / ledger)
  maxClearSpan: 180, // longest 2x10 @ 16" O.C. clear span before an interior beam line (15'-0")
  maxPileOC: 72, // longest pile spacing along a beam (6'-0"); gives the supplier's 4 piles on 18'-0"
  pileMerge: 12, // piles of beams that meet, closer than this, become one pile
  minBayClear: 1.5, // a field joist closer than this to a doubled end joist is left out
  minJoistLength: 12, // shorter joist pieces (tips of angled edges) are left out
  finishWaste: 0.1, // oak click flooring ordered 10% over the floor area
  stockLengths: Object.freeze([96, 120, 144, 168, 192, 216, 240]), // 2x10 stock lengths 8'-0" .. 20'-0"
})

export { FLOOR_FINISH_KEYS as FLOOR_FINISHES } from '../floorplan/geometry.js'

export const HANGERS = Object.freeze({
  LUS210: 'Joist hanger LUS210 (2x10)',
  'LUS210-2': 'Joist hanger LUS210-2 (2-ply 2x10)',
  SKEW210: 'Skewed joist hanger, 2x10 (e.g. SUR/SUL210) — ASSUMED, angled edge',
  'SKEW210-2': 'Skewed joist hanger, 2-ply 2x10 — ASSUMED, angled edge',
})

const EPS = 1e-6
const r16 = (x) => Math.round(x * 16) / 16

/**
 * Stored options with their defaults. Every room has the framed floor (2026-12-18: no "no floor"
 * choice); plan.floor absent = the defaults. `on` is kept for callers and is always true.
 */
export function floorOptions(plan) {
  const f = plan?.floor
  return {
    on: true,
    aboveGrade: f?.aboveGrade ?? FLOOR_SPEC.aboveGrade,
    finish: f?.finish ?? 'oak',
  }
}

/**
 * Levels (inches, y up, 0 = finished floor) for a finish and a height above grade. Supplier
 * formulas: joist_top = ffe - finish_t - subfloor_t, joist_bot = joist_top - joist_d.
 */
export function floorLevels({ aboveGrade = FLOOR_SPEC.aboveGrade, finish = 'oak' } = {}) {
  const S = FLOOR_SPEC
  const finishT = finish === 'none' ? 0 : S.finishT
  const subTop = -finishT
  const joistTop = subTop - S.subfloorT
  const joistBot = joistTop - S.joistD
  const rigidBot = joistBot - S.rigidT
  const soffitBot = rigidBot - S.soffitT
  const grade = -aboveGrade
  const pileTop = joistBot - S.bracketT // top of the shaft = underside of the saddle base
  return {
    finishT,
    subTop,
    joistTop,
    joistBot,
    rigidBot,
    soffitBot,
    grade,
    assembly: -soffitBot, // S2 "total assembly 11-5/8""
    pileTop,
    stickup: pileTop - grade, // Params stickup
    pileBottom: grade - S.pileEmbed,
    pileLength: pileTop - (grade - S.pileEmbed),
    clearance: soffitBot - grade, // soffit board to grade
  }
}

// ---------------------------------------------------------------------------
// 2D helpers (local u, v)
// ---------------------------------------------------------------------------
function areaUV(poly) {
  let a = 0
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]
    const q = poly[(i + 1) % poly.length]
    a += p.u * q.v - q.u * p.v
  }
  return a / 2
}

/** Sutherland–Hodgman: clip `poly` to the half-plane where f(p) >= 0 (f linear). */
function clipHalf(poly, f) {
  const out = []
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]
    const q = poly[(i + 1) % poly.length]
    const fp = f(p)
    const fq = f(q)
    if (fp >= 0) out.push(p)
    if ((fp >= 0) !== (fq >= 0)) {
      const t = fp / (fp - fq)
      out.push({ u: p.u + t * (q.u - p.u), v: p.v + t * (q.v - p.v) })
    }
  }
  return out
}

/** `poly` clipped to the box u0..u1, v0..v1 (works for concave polygons; may leave seam edges). */
export function clipBox(poly, u0, u1, v0, v1) {
  let p = poly
  p = clipHalf(p, (x) => x.u - u0)
  if (p.length) p = clipHalf(p, (x) => u1 - x.u)
  if (p.length) p = clipHalf(p, (x) => x.v - v0)
  if (p.length) p = clipHalf(p, (x) => v1 - x.v)
  return p.length >= 3 ? p : []
}

/** Crossings of the line u = c with the polygon, paired into inside intervals (half-open rule). */
function scanU(poly, c) {
  const xs = []
  const n = poly.length
  for (let i = 0; i < n; i++) {
    const p = poly[i]
    const q = poly[(i + 1) % n]
    if ((p.u <= c) !== (q.u <= c)) xs.push({ v: p.v + ((c - p.u) * (q.v - p.v)) / (q.u - p.u), edge: i })
  }
  xs.sort((a, b) => a.v - b.v)
  const out = []
  for (let k = 0; k + 1 < xs.length; k += 2) out.push([xs[k], xs[k + 1]])
  return out
}

/** Crossings of the line v = c (intervals along u). */
function scanV(poly, c) {
  const xs = []
  const n = poly.length
  for (let i = 0; i < n; i++) {
    const p = poly[i]
    const q = poly[(i + 1) % n]
    if ((p.v <= c) !== (q.v <= c)) xs.push(p.u + ((c - p.v) * (q.u - p.u)) / (q.v - p.v))
  }
  xs.sort((a, b) => a - b)
  const out = []
  for (let k = 0; k + 1 < xs.length; k += 2) out.push([xs[k], xs[k + 1]])
  return out
}

function insideUV(poly, pt) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]
    const b = poly[j]
    if ((a.v > pt.v) !== (b.v > pt.v) && pt.u < ((b.u - a.u) * (pt.v - a.v)) / (b.v - a.v) + a.u) inside = !inside
  }
  return inside
}

/** First-fit decreasing: how many bins of `size` hold these lengths. */
function binCount(lengths, size) {
  const bins = []
  for (const l of [...lengths].sort((a, b) => b - a)) {
    const i = bins.findIndex((free) => free >= l - EPS)
    if (i >= 0) bins[i] -= l
    else bins.push(size - l)
  }
  return bins.length
}

export function stockLength(len) {
  return FLOOR_ASSUMED.stockLengths.find((s) => s >= len - EPS) ?? null
}

// ---------------------------------------------------------------------------
// The floor
// ---------------------------------------------------------------------------

/**
 * @param plan floor plan (plan.floor = options; absent -> the floor is computed with defaults,
 *   callers decide whether to show it)
 * @returns {object} { ok, error?, ...members, bom, quantities, warnings, assumptions }
 */
export function computeFloor(plan) {
  const S = FLOOR_SPEC
  const A = FLOOR_ASSUMED
  const opts = floorOptions(plan)
  const levels = floorLevels(opts)
  const fail = (error) => ({ ok: false, error, options: opts, levels })
  const V = plan?.vertices ?? []
  const n = V.length
  if (n < 3) return fail('The floor plan needs at least 3 corners.')
  if (!(opts.aboveGrade > levels.assembly)) {
    return fail(`The floor is ${fmt(levels.assembly)} deep: the finished floor must be more than that above grade.`)
  }

  const used = new Set() // assumption keys used
  const warnings = []

  // ---- frame: u along the house wall, v into the room ----------------------------------------
  let hi = plan.walls.findIndex((w) => w.house)
  const hasHouse = hi >= 0
  if (!hasHouse) {
    hi = 0
    warnings.push('There is no house wall: the deck has beams on every side and no ledger.')
  }
  let areaXY = 0
  for (let i = 0; i < n; i++) {
    const p = V[i]
    const q = V[(i + 1) % n]
    areaXY += p.x * q.y - q.x * p.y
  }
  areaXY /= 2
  if (Math.abs(areaXY) < 1) return fail('The floor plan has no area.')
  const O = V[hi]
  const H = V[(hi + 1) % n]
  const hl = Math.hypot(H.x - O.x, H.y - O.y)
  if (hl < EPS) return fail('The house wall has no length.')
  const U = { x: (H.x - O.x) / hl, y: (H.y - O.y) / hl }
  const left = { x: -U.y, y: U.x }
  const Vn = areaXY > 0 ? left : { x: -left.x, y: -left.y } // into the room
  const toUV = (p) => ({ u: (p.x - O.x) * U.x + (p.y - O.y) * U.y, v: (p.x - O.x) * Vn.x + (p.y - O.y) * Vn.y })
  const toXY = (p) => ({ x: O.x + p.u * U.x + p.v * Vn.x, y: O.y + p.u * U.y + p.v * Vn.y })
  const poly = V.map(toUV)
  const sgn = areaUV(poly) > 0 ? 1 : -1

  // ---- edges ----------------------------------------------------------------------------------
  const beamW = S.beamPlies * S.beamPlyW
  const edges = poly.map((p, i) => {
    const q = poly[(i + 1) % n]
    const du = q.u - p.u
    const dv = q.v - p.v
    const len = Math.hypot(du, dv)
    const nl = len > EPS ? { u: (-dv / len) * sgn, v: (du / len) * sgn } : { u: 0, v: 0 } // inward
    const side = Math.abs(du) <= 1e-6 * Math.max(len, 1)
    const house = !!plan.walls[i]?.house
    return { i, p, q, len, du, dv, n: nl, side, house, kind: side ? 'side' : house ? 'ledger' : 'beam', w: side ? 0 : house ? S.ledgerW : beamW }
  })
  if (edges.some((e) => e.kind === 'ledger' && Math.abs(e.n.v) < 0.999)) {
    used.add('angledLedger')
  }
  const innerV = (e, c) => e.p.v + (e.w - (c - e.p.u) * e.n.u) / e.n.v
  const skewOf = (e) => Math.round((Math.acos(Math.min(1, Math.abs(e.n.v))) * 180) / Math.PI * 100) / 100

  let umin = Infinity
  let umax = -Infinity
  let vmin = Infinity
  let vmax = -Infinity
  for (const p of poly) {
    umin = Math.min(umin, p.u)
    umax = Math.max(umax, p.u)
    vmin = Math.min(vmin, p.v)
    vmax = Math.max(vmax, p.v)
  }

  // ---- interior beam lines (spans longer than a 2x10 takes) ----------------------------------
  const lines = []
  {
    let maxClear = 0
    for (let c = umin + S.joistOC / 2; c < umax; c += S.joistOC / 2) {
      for (const [a, b] of scanU(poly, c)) maxClear = Math.max(maxClear, innerV(edges[b.edge], c) - innerV(edges[a.edge], c))
    }
    if (maxClear > A.maxClearSpan + EPS) {
      const D = vmax - vmin
      let m = 1
      while ((D - S.ledgerW - beamW - m * beamW) / (m + 1) > A.maxClearSpan && m < 20) m++
      for (let k = 1; k <= m; k++) lines.push(vmin + (D * k) / (m + 1))
      used.add('maxClearSpan')
    }
  }

  // ---- joist pieces along u = c ----------------------------------------------------------------
  const piecesAt = (c) => {
    const out = []
    for (const [a, b] of scanU(poly, c)) {
      const ea = edges[a.edge]
      const eb = edges[b.edge]
      const stops = [{ v: innerV(ea, c), bearing: ea.kind, skew: skewOf(ea), edge: ea.i }]
      for (const L of lines) {
        if (L > a.v + 6 && L < b.v - 6) {
          stops.push({ v: L - beamW / 2, bearing: 'beam', skew: 0, interior: true, line: L })
          stops.push({ v: L + beamW / 2, bearing: 'beam', skew: 0, interior: true, line: L })
        }
      }
      stops.push({ v: innerV(eb, c), bearing: eb.kind, skew: skewOf(eb), edge: eb.i })
      for (let k = 0; k + 1 < stops.length; k += 2) {
        const s0 = stops[k]
        const s1 = stops[k + 1]
        if (s1.v - s0.v > EPS) out.push({ v0: s0.v, v1: s1.v, raw: [a.v, b.v], ends: [s0, s1] })
      }
    }
    return out
  }

  // doubled end joists along the edges that run with the joists (S1 note 2: "to inside")
  const joists = []
  const endW = S.endPlies * S.joistW
  const seen = new Set()
  for (const e of edges) {
    if (!e.side || e.len < EPS) continue
    const dir = e.n.u > 0 ? 1 : -1
    const c = e.p.u + (dir * endW) / 2
    const lo = Math.min(e.p.v, e.q.v)
    const hiV = Math.max(e.p.v, e.q.v)
    for (const pc of piecesAt(c)) {
      if (Math.min(pc.raw[1], hiV) - Math.max(pc.raw[0], lo) <= 1) continue
      const key = `${r16(c)}|${r16(pc.v0)}`
      if (seen.has(key)) continue
      seen.add(key)
      joists.push({ kind: 'end', c, uMin: c - endW / 2, uMax: c + endW / 2, plies: S.endPlies, ...pc, wall: e.i })
    }
  }
  const ends = joists.slice()

  // field joists, centred at k x 16" from the outside face (Joist_k: y = k*joist_oc - joist_w/2)
  let dropped = 0
  let shortDropped = 0
  for (let k = 1; ; k++) {
    const c = umin + k * S.joistOC
    if (c > umax - S.joistW + EPS) break // joist_field_n = floor((deck_width - joist_w) / joist_oc)
    for (const pc of piecesAt(c)) {
      const clash = ends.some(
        (a) =>
          c + S.joistW / 2 > a.uMin - A.minBayClear + EPS &&
          c - S.joistW / 2 < a.uMax + A.minBayClear - EPS &&
          Math.min(pc.v1, a.v1) - Math.max(pc.v0, a.v0) > 1,
      )
      if (clash) {
        dropped++
        continue
      }
      if (pc.v1 - pc.v0 < A.minJoistLength) {
        shortDropped++
        continue
      }
      joists.push({ kind: 'field', c, uMin: c - S.joistW / 2, uMax: c + S.joistW / 2, plies: 1, ...pc })
    }
  }
  if (dropped) used.add('minBayClear')
  if (shortDropped) used.add('minJoistLength')
  joists.sort((a, b) => a.c - b.c || a.v0 - b.v0)
  joists.forEach((j, i) => {
    j.id = i + 1
    j.length = j.v1 - j.v0
  })
  if (!joists.length) return fail('The floor is too small for any joists.')
  if (edges.some((e) => !e.side && Math.abs(e.n.v) < 0.999) && joists.some((j) => j.ends.some((s) => s.skew > 0.5))) used.add('skew')

  // ---- blocking (rows centred at 4'-0", 8'-0", … from the wall face) ---------------------------
  const blocking = []
  {
    const rows = []
    for (let v = S.blockRows[0]; v < vmax; v += A.blockingOC) rows.push(v)
    if (rows.some((v) => !S.blockRows.includes(v))) used.add('blockingOC')
    for (const v of rows) {
      if (lines.some((L) => Math.abs(v - L) < beamW / 2 + A.blockingMargin)) continue
      const ms = joists.filter((j) => v >= j.v0 + A.blockingMargin && v <= j.v1 - A.blockingMargin).sort((a, b) => a.uMin - b.uMin)
      for (let k = 0; k + 1 < ms.length; k++) {
        const a = ms[k]
        const b = ms[k + 1]
        const gap = b.uMin - a.uMax
        if (gap < 0.25 || gap > 2 * S.joistOC) continue
        if (!insideUV(poly, { u: (a.uMax + b.uMin) / 2, v })) continue
        blocking.push({ u0: a.uMax, u1: b.uMin, v, length: gap })
      }
    }
  }

  // ---- hangers: both ends of every joist (S1 note 4) -------------------------------------------
  const hangers = []
  for (const j of joists) {
    j.ends.forEach((s, k) => {
      const skewed = s.skew > 0.5
      const code = skewed ? (j.plies > 1 ? 'SKEW210-2' : 'SKEW210') : j.plies > 1 ? 'LUS210-2' : 'LUS210'
      hangers.push({ code, joist: j.id, end: k, u: j.c, v: s.v, dirV: k === 0 ? -1 : 1, plies: j.plies, skew: s.skew, bearing: s.bearing })
    })
  }

  // ---- ledgers + anchors ----------------------------------------------------------------------
  const along = (e, s, off) => ({ u: e.p.u + (e.du / e.len) * s + e.n.u * off, v: e.p.v + (e.dv / e.len) * s + e.n.v * off })
  const ledgers = []
  for (const e of edges) {
    if (e.kind !== 'ledger') continue
    const L = e.len
    const count = L >= 2 * S.anchorEnd ? Math.floor((L - 2 * S.anchorEnd) / S.anchorOC) + 1 : 1 // anchor_count
    const anchors = []
    for (let k = 0; k < count; k++) {
      const s = count === 1 ? L / 2 : S.anchorEnd + k * S.anchorOC
      anchors.push(along(e, s, S.ledgerW / 2))
    }
    ledgers.push({ wall: e.i, a: e.p, b: e.q, n: e.n, length: L, anchors })
  }

  // ---- beams + piles ---------------------------------------------------------------------------
  const pileStations = (L) => {
    if (L <= 2 * S.pileFirst + A.pileMerge) return [L / 2]
    const cnt = Math.max(2, Math.ceil((L - 2 * S.pileFirst) / A.maxPileOC - EPS) + 1)
    return Array.from({ length: cnt }, (_, k) => S.pileFirst + (k * (L - 2 * S.pileFirst)) / (cnt - 1))
  }
  const beams = []
  for (const e of edges) {
    if (e.kind !== 'beam') continue
    beams.push({ wall: e.i, interior: false, a: e.p, b: e.q, n: e.n, length: e.len, piles: pileStations(e.len).map((s) => along(e, s, beamW / 2)) })
  }
  for (const L of lines) {
    for (const [u0, u1] of scanV(poly, L)) {
      const len = u1 - u0
      if (len < 1) continue
      const piles = pileStations(len).map((s) => ({ u: u0 + s, v: L }))
      beams.push({ wall: null, interior: true, a: { u: u0, v: L - beamW / 2 }, b: { u: u1, v: L - beamW / 2 }, n: { u: 0, v: 1 }, length: len, line: L, piles })
    }
  }
  used.add('maxPileOC')
  const piles = []
  for (const bm of beams) {
    for (const p of bm.piles) {
      const near = piles.find((q) => Math.hypot(q.u - p.u, q.v - p.v) < A.pileMerge)
      if (near) {
        near.u = (near.u + p.u) / 2
        near.v = (near.v + p.v) / 2
        used.add('pileMerge')
      } else piles.push({ u: p.u, v: p.v })
    }
  }

  // ---- subfloor sheets (S3: 4x8 running bond, rows from the wall face, offset 4'-0") -----------
  const sheetPieces = []
  for (let r = Math.floor(vmin / S.sheetW); r * S.sheetW < vmax - EPS; r++) {
    const v0 = r * S.sheetW
    const band = clipBox(poly, umin - 1, umax + 1, v0, v0 + S.sheetW)
    if (!band.length || Math.abs(areaUV(band)) < 1) continue
    const ua = Math.min(...band.map((p) => p.u))
    const ub = Math.max(...band.map((p) => p.u))
    const start = umin - (Math.abs(r) % 2 === 1 ? S.rowOffset : 0)
    for (let x = start; x < ub - EPS; x += S.sheetL) {
      const x0 = Math.max(x, ua)
      const x1 = Math.min(x + S.sheetL, ub)
      if (x1 - x0 < EPS) continue
      const pc = clipBox(band, x0, x1, v0, v0 + S.sheetW)
      const area = pc.length ? Math.abs(areaUV(pc)) : 0
      if (area < 1) continue
      const pv = pc.map((p) => p.v)
      const pu = pc.map((p) => p.u)
      const length = Math.max(...pu) - Math.min(...pu)
      const depth = Math.max(...pv) - Math.min(...pv)
      sheetPieces.push({ row: r, poly: pc, length, depth, area, full: Math.abs(area - S.sheetL * S.sheetW) < 1 })
    }
  }
  const fullSheets = sheetPieces.filter((p) => p.full).length
  const partials = sheetPieces.filter((p) => !p.full)
  const sheetCount = fullSheets + binCount(partials.map((p) => p.length), S.sheetL)

  // ---- bay insulation (between neighbouring joists) --------------------------------------------
  const batts = []
  for (const a of joists) {
    let best = null
    for (const b of joists) {
      if (b === a || b.uMin < a.uMax - EPS) continue
      if (Math.min(a.v1, b.v1) - Math.max(a.v0, b.v0) <= 1) continue
      if (!best || b.uMin < best.uMin) best = b
    }
    if (!best || best.uMin - a.uMax > 2 * S.joistOC || best.uMin - a.uMax < 0.25) continue
    const pc = clipBox(poly, a.uMax, best.uMin, Math.max(a.v0, best.v0), Math.min(a.v1, best.v1))
    if (pc.length) batts.push({ poly: pc, area: Math.abs(areaUV(pc)) })
  }

  // ---- quantities + bill of materials ----------------------------------------------------------
  const deckArea = Math.abs(areaXY)
  const battArea = Math.max(0, batts.reduce((s, b) => s + b.area, 0) - blocking.reduce((s, b) => s + b.length * S.joistW, 0))
  const hangerCount = {}
  for (const h of hangers) hangerCount[h.code] = (hangerCount[h.code] ?? 0) + 1
  const maxSpan = Math.max(...joists.map((j) => j.length))
  if (maxSpan > A.maxClearSpan + EPS) warnings.push(`The longest joist clear span is ${fmt(maxSpan)}, more than the ${fmt(A.maxClearSpan)} assumed for 2x10 @ 16" O.C.`)
  if (levels.clearance < 6) warnings.push(`Only ${fmt(levels.clearance)} between the soffit board and grade.`)

  const pieces = joists.reduce((s, j) => s + j.plies, 0)
  const quantities = {
    deckArea, // in²
    joistPieces: pieces,
    fieldJoists: joists.filter((j) => j.kind === 'field').length,
    endJoistPlies: joists.filter((j) => j.kind === 'end').reduce((s, j) => s + j.plies, 0),
    maxClearSpan: maxSpan,
    blocks: blocking.length,
    blockRows: [...new Set(blocking.map((b) => b.v))].sort((a, b) => a - b),
    hangers: hangerCount,
    anchors: ledgers.reduce((s, l) => s + l.anchors.length, 0),
    beams: beams.length,
    interiorBeams: beams.filter((b) => b.interior).length,
    piles: piles.length,
    sheets: sheetCount,
    fullSheets,
    sheetPieces: sheetPieces.length,
    battArea,
    droppedJoists: dropped,
  }

  const bom = []
  const row = (group, item, size, qty, unit, length = null, note = '') => bom.push({ group, item, size, qty, unit, length, stock: length != null ? stockLength(length) : null, note })
  for (const l of ledgers) row('Framing', 'Ledger', S.lumber, 1, 'pc', l.length, `Wall ${l.wall + 1}; anchors ${l.anchors.length} @ ${S.anchorOC}" O.C.`)
  for (const b of beams) row('Framing', b.interior ? 'Interior beam ply (ASSUMED)' : 'Beam ply', S.lumber, S.beamPlies, 'pc', b.length, b.interior ? `${S.beamPlies}-ply interior beam, ${b.piles.length} piles` : `${S.beamPlies}-ply beam on wall ${b.wall + 1}, ${b.piles.length} piles`)
  const byLen = (list, key) => {
    const m = new Map()
    for (const x of list) {
      const k = `${key(x)}|${r16(x.length)}`
      const e = m.get(k) ?? { x, qty: 0 }
      e.qty += x.plies ?? 1
      m.set(k, e)
    }
    return [...m.values()].sort((a, b) => b.x.length - a.x.length)
  }
  for (const { x, qty } of byLen(joists.filter((j) => j.kind === 'end'), () => 'end')) row('Framing', 'End joist ply', S.lumber, qty, 'pc', r16(x.length), 'Doubled end joist (2-ply), to the inside')
  for (const { x, qty } of byLen(joists.filter((j) => j.kind === 'field'), () => 'field')) row('Framing', 'Joist', S.lumber, qty, 'pc', r16(x.length), `@ ${S.joistOC}" O.C.`)
  for (const { x, qty } of byLen(blocking, () => 'block')) row('Framing', 'Blocking', S.lumber, qty, 'pc', r16(x.length), 'Between joists')
  for (const code of Object.keys(HANGERS)) if (hangerCount[code]) row('Hardware', HANGERS[code], code, hangerCount[code], 'ea')
  const anchors = quantities.anchors
  if (anchors) row('Hardware', 'Ledger anchor', `${fmt(S.anchorDia)} dia, ${fmt(S.anchorEmb)} embedment`, anchors, 'ea', null, `${S.anchorOC}" O.C., ${S.anchorEnd}" from the ends`)
  row('Foundation', 'Helical pile', `${fmt(S.shaftOD)} OD x ${S.shaftWall}" wall, ${fmt(S.helixDia)} helix`, piles.length, 'ea', r16(levels.pileLength), `Embedded ${fmt(S.pileEmbed)} below grade, ${fmt(levels.stickup)} above`)
  row('Foundation', 'Saddle bracket', `${fmt(S.bracketH)} high, ${fmt(S.bracketT)} plate`, piles.length, 'ea')
  const sq = (in2) => Math.round((in2 / 144) * 10) / 10
  row('Sheathing', 'T&G plywood subfloor 4\' x 8\'', `${fmt(S.subfloorT)}`, sheetCount, 'sheet', null, `${fullSheets} full + ${partials.length} cut pieces, rows offset ${fmt(S.rowOffset)}`)
  if (opts.finish === 'oak') {
    row('Finish', 'Oak click flooring', '1/4"', Math.ceil(sq(deckArea) * (1 + A.finishWaste)), 'sq ft', null, `${sq(deckArea)} sq ft + ${A.finishWaste * 100}% waste (ASSUMED)`)
    used.add('finishWaste')
  }
  row('Insulation', 'Bay insulation (batts)', `${fmt(S.joistD)} deep`, Math.ceil(sq(battArea)), 'sq ft', null, 'Between joists')
  row('Insulation', 'Continuous rigid insulation', `${fmt(S.rigidT)}`, Math.ceil(sq(deckArea)), 'sq ft')
  row('Insulation', 'Soffit board', `${fmt(S.soffitT)}`, Math.ceil(sq(deckArea)), 'sq ft')
  if (bom.some((r) => r.length != null && r.stock == null)) warnings.push('Some framing pieces are longer than 20\'-0" stock: they need splicing over a support.')
  used.add('stockLengths')

  // ---- back to plan coordinates for drawing ---------------------------------------------------
  const xy = (p) => toXY(p)
  return {
    ok: true,
    version: FLOOR_RULES_VERSION,
    options: opts,
    levels,
    spec: S,
    frame: { origin: { x: O.x, y: O.y }, U, V: Vn },
    toXY,
    toUV,
    outline: V.map((p) => ({ x: p.x, y: p.y })),
    joists: joists.map((j) => ({ ...j, a: xy({ u: j.c, v: j.v0 }), b: xy({ u: j.c, v: j.v1 }) })),
    blocking: blocking.map((b) => ({ ...b, a: xy({ u: b.u0, v: b.v }), b: xy({ u: b.u1, v: b.v }) })),
    hangers: hangers.map((h) => ({ ...h, at: xy({ u: h.u, v: h.v }) })),
    ledgers: ledgers.map((l) => ({ ...l, a: xy(l.a), b: xy(l.b), anchorsXY: l.anchors.map(xy) })),
    beams: beams.map((b) => ({ ...b, a: xy(b.a), b: xy(b.b), pilesXY: b.piles.map(xy) })),
    piles: piles.map((p) => ({ ...p, ...xy(p) })),
    sheets: sheetPieces.map((p) => ({ ...p, polyXY: p.poly.map(xy) })),
    batts: batts.map((b) => ({ ...b, polyXY: b.poly.map(xy) })),
    lines,
    quantities,
    bom,
    warnings,
    assumptions: assumptionText(used, { dropped, shortDropped }),
  }
}

function fmt(inches) {
  const neg = inches < 0
  let x = Math.round(Math.abs(inches) * 16) / 16
  const ft = Math.floor(x / 12)
  x -= ft * 12
  const whole = Math.floor(x)
  const frac = Math.round((x - whole) * 16)
  let f = ''
  if (frac) {
    let a = frac
    let b = 16
    while (a % 2 === 0) {
      a /= 2
      b /= 2
    }
    f = `${whole ? ' ' : ''}${a}/${b}`
  }
  const inch = `${whole || !f ? whole : ''}${f}"`
  return `${neg ? '-' : ''}${ft ? `${ft}'-` : ''}${inch}`
}
export { fmt as fmtFtIn }

function assumptionText(used, { dropped, shortDropped }) {
  const A = FLOOR_ASSUMED
  const S = FLOOR_SPEC
  const out = [
    `Supplier floor (Sunroom_Floor.FCStd, S1–S4) is drawn for one 18'-0" x 12'-0" rectangle; this floor applies its rules to the room's plan outline (deck flush with the outside of the walls). Floor rules v${FLOOR_RULES_VERSION}.`,
  ]
  if (used.has('maxPileOC')) out.push(`Piles: ${fmt(S.pileFirst)} from each beam end (supplier), then equally spaced at most ${fmt(A.maxPileOC)} apart (ASSUMED; the supplier's 18' beam has 4 piles at ${fmt(S.pileOC)} O.C. from the first, not symmetric).`)
  if (used.has('pileMerge')) out.push(`Piles of beams that meet within ${fmt(A.pileMerge)} are combined into one (ASSUMED).`)
  if (used.has('maxClearSpan')) out.push(`Interior 3-ply beam lines on piles were added: the clear span is over ${fmt(A.maxClearSpan)} for 2x10 @ 16" O.C. (ASSUMED limit; confirm with a span table / engineer).`)
  if (used.has('blockingOC')) out.push(`Blocking continues every ${fmt(A.blockingOC)} past the supplier's 4'-0" and 8'-0" rows (ASSUMED).`)
  if (used.has('skew')) out.push('Joists meeting an angled edge hang from an angled 3-ply beam on skewed hangers (ASSUMED: the supplier floor has no angled edges).')
  if (used.has('angledLedger')) out.push('The house wall is not square to the joists: the ledger is angled (ASSUMED).')
  if (dropped) out.push(`${dropped} field joist position(s) fall within ${fmt(A.minBayClear)} of a doubled end joist and are left out (ASSUMED; the supplier formula would put them inside the end joist).`)
  if (shortDropped) out.push(`${shortDropped} joist piece(s) shorter than ${fmt(A.minJoistLength)} at angled edges are left out (ASSUMED).`)
  if (used.has('finishWaste')) out.push(`Oak flooring ordered ${A.finishWaste * 100}% over the floor area (ASSUMED waste).`)
  out.push('Subfloor sheets to buy: full sheets plus the cut pieces packed end to end into 8\' sheets (estimate). The supplier S3 note lists "6 full sheets + 1 @ 6\'-0" + 2 @ 2\'-0"" for 18\' x 12\'.')
  if (used.has('stockLengths')) out.push(`Stock lengths: 2x10 in 2' steps from 8' to 20' (ASSUMED).`)
  return out
}
