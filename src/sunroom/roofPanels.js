/**
 * Roof panels (pure: plan + layout in, numbers out; nothing here touches three.js).
 *
 * The flow the client asked for (2026-12-07), one step feeding the next:
 *
 *   1. 2D plan dimensions  -> the roof's footprint: the room's width along the house wall and its
 *                             depth from the house (layout.house: amin / amax / depth).
 *   2. Overhangs           -> added past the walls: one common value, or one per roof edge
 *                             (left / right / front). Each roof edge belongs to the walls facing it
 *                             (roofEdgeOfWall), so a wall's overhang is edited from that wall.
 *   3. Panel dimensions    -> generated from 1 + 2:
 *                               span   = the footprint across which panels are laid side by side
 *                               width  = fixed standard panel width (supplier: 46 5/16")
 *                               length = eave -> house (lean-to) or eave -> ridge (Studio), along
 *                                        the slope, from the front overhang and the slope
 *                               depth  = panel thickness (supplier: 4")
 *   4. Panel count         = floor(span / width) whole panels, plus one partial panel for what is
 *                            left over. The partial panel goes to one end, or the leftover is split
 *                            in two halves, one at each end (`fill`).
 *
 * Stored on the plan as `plan.roofPanels` (optional; absent = every default, so a plan that never
 * touched the roof lays out exactly as before this module existed):
 *   { overhang: { common, left, right, front }, fill, width, thickness, type }
 *     overhang   inches or null. A per-edge value wins over `common`, which wins over the spec default.
 *     fill       null | 'start' | 'end' | 'split'; null = 'end' (the leftover is the last panel)
 *     width      standard panel width, or null = supplier width
 *     thickness  panel depth, or null = the panel type's depth
 *     type       spec.roofPanelTypes id, or null = default type
 *
 * Edge names are the plan's, seen from outside facing the house: 'left', 'right', 'front'. On a
 * Studio roof the left and right edges are the two eaves (always equal) and the front is the gable.
 * 'start' / 'end' are the ends of the panel run: lean-to = the a-min / a-max end of the house wall
 * (roof.startSide says which side that is); Studio = the house end / the front gable end.
 */
import { clonePlan } from '../floorplan/geometry.js'

export const FILL_MODES = Object.freeze(['start', 'end', 'split'])
export const OVERHANG_EDGES = Object.freeze(['left', 'right', 'front'])

const EPS = 1e-6
const dot = (a, b) => a.x * b.x + a.y * b.y

/** Default overhangs per roof style (the lean-to ones are the model values; Studio swaps them as built so far). */
export function defaultOverhangs(style, spec) {
  return style === 'studio'
    ? { left: spec.roofOverhangFront, right: spec.roofOverhangFront, front: spec.roofOverhangSide }
    : { left: spec.roofOverhangSide, right: spec.roofOverhangSide, front: spec.roofOverhangFront }
}

/**
 * The overhang of each edge: { left, right, front, source: { edge: 'edge' | 'common' | 'default' } }.
 * Studio: the eaves are one value (left), mirrored to the right.
 */
export function resolveOverhangs(roofPanels, style, spec) {
  const o = roofPanels?.overhang ?? {}
  const def = defaultOverhangs(style, spec)
  const pick = (edge) => (o[edge] != null ? [o[edge], 'edge'] : o.common != null ? [o.common, 'common'] : [def[edge], 'default'])
  const out = { source: {} }
  for (const e of OVERHANG_EDGES) [out[e], out.source[e]] = pick(e)
  if (style === 'studio') {
    out.right = out.left
    out.source.right = out.source.left
  }
  return out
}

/**
 * Lay `span` out as whole panels of `width` plus the leftover.
 * @param fill 'start' | 'end' | 'split' (where the leftover goes)
 * @returns {{ panels: {index:number, start:number, width:number, partial:boolean}[], full:number,
 *            remainder:number, fill:string, wholeDown:number, wholeUp:number }}
 *   start is the offset from the beginning of the span; index is 1-based, in run order.
 *   wholeDown / wholeUp: how much the span would have to shrink / grow for whole panels only.
 */
export function fitPanels(span, width, fill = 'end') {
  const full = Math.max(0, Math.floor((span + EPS) / width))
  let rem = span - full * width
  if (rem < EPS) rem = 0
  let widths
  let eff = fill
  if (rem === 0) {
    widths = Array(full).fill(width)
    eff = null
  } else if (full === 0) {
    widths = [rem] // narrower than one panel: a single partial panel, nothing to place
    eff = null
  } else if (fill === 'start') widths = [rem, ...Array(full).fill(width)]
  else if (fill === 'split') widths = [rem / 2, ...Array(full).fill(width), rem / 2]
  else {
    widths = [...Array(full).fill(width), rem]
    eff = 'end'
  }
  let at = 0
  const panels = widths.map((w, k) => {
    const p = { index: k + 1, start: at, width: w, partial: Math.abs(w - width) > EPS }
    at += w
    return p
  })
  return { panels, full, remainder: rem, fill: eff, wholeDown: rem, wholeUp: rem === 0 ? 0 : width - rem }
}

/**
 * Which roof edge a layout wall faces, and whether the wall is the outermost one on it.
 * edge: 'left' | 'right' | 'front', or null for a wall that faces no edge squarely (a 45° chamfer).
 * Overhangs are measured from the outermost wall line on each edge, so for a wall set back from it
 * (an L-shaped room) the field is shown with that note.
 */
export function roofEdgeOfWall(wall, house) {
  if (!house || !wall?.inward) return { edge: null, outermost: false }
  const nrm = { x: -wall.inward.x, y: -wall.inward.y }
  const viewerRight = { x: house.eout.y, y: -house.eout.x }
  const f = dot(nrm, house.eout)
  const r = dot(nrm, viewerRight)
  const rel = { x: wall.origin.x - house.origin.x, y: wall.origin.y - house.origin.y }
  const TOL = 0.5
  if (f > 0.999) return { edge: 'front', outermost: Math.abs(dot(rel, house.eout) - house.depth) < TOL }
  const along = dot(rel, house.ea)
  const startIsLeft = dot(house.ea, viewerRight) > 0 // a grows to the right, so a-min is the left end
  if (r > 0.999) return { edge: 'right', outermost: Math.abs(along - (startIsLeft ? house.amax : house.amin)) < TOL }
  if (r < -0.999) return { edge: 'left', outermost: Math.abs(along - (startIsLeft ? house.amin : house.amax)) < TOL }
  return { edge: null, outermost: false }
}

/**
 * The roof of a layout: overhangs, panel dimensions, the panel run and every number the UI shows.
 * Returns null when the layout has no house wall. Never throws on odd stored values: it reports them.
 * @param layout computeLayout result
 * @param sections SECTIONS_4SEASON (roofPanelTopFromHouse)
 */
export function computeRoof(layout, sections) {
  const h = layout?.house
  if (!h) return null
  const spec = layout.spec
  const rp = layout.planRef?.roofPanels ?? null
  const style = h.style === 'studio' ? 'studio' : 'leanto'
  const warnings = []

  // ---- panel type, width, depth ---------------------------------------------------------
  const types = spec.roofPanelTypes
  let type = types.find((t) => t.id === (rp?.type ?? spec.defaultRoofPanelType))
  if (!type) {
    type = types.find((t) => t.id === spec.defaultRoofPanelType)
    warnings.push(`Roof panel type "${rp.type}" is not known: using ${type.label}.`)
  }
  const width = rp?.width ?? spec.roofPanelWidth
  const thickness = rp?.thickness ?? type.thickness
  const custom = {
    width: Math.abs(width - spec.roofPanelWidth) > EPS,
    thickness: Math.abs(thickness - type.thickness) > EPS,
    type: type.id !== spec.defaultRoofPanelType,
    overhang: !!rp && Object.values(rp.overhang ?? {}).some((v) => v != null),
    fill: !!rp?.fill && rp.fill !== 'end',
  }
  if (!(width > 0)) return { ...emptyRoof(style, warnings), error: 'The roof panel width must be greater than 0.' }

  // ---- overhangs ------------------------------------------------------------------------
  const ov = resolveOverhangs(rp, style, spec)

  // ---- footprint (1 + 2) -> span, length -------------------------------------------------
  const startIsLeft = dot(h.ea, { x: h.eout.y, y: -h.eout.x }) > 0 // a grows to the right, so a-min is the left end
  const TAN = h.slope
  const COS = 1 / Math.sqrt(1 + TAN * TAN)
  const room = h.amax - h.amin
  let span
  let x0 // a-coordinate of the run's start (lean-to); 0 = the house wall (Studio)
  let lengthBase // length = (lengthBase + front-or-eave overhang) / COS
  let lengthEdge // the overhang that sets the panel length
  if (style === 'studio') {
    span = h.depth + ov.front
    x0 = 0
    lengthBase = room / 2
    lengthEdge = 'eave'
  } else {
    span = room + ov.left + ov.right
    x0 = h.amin - (startIsLeft ? ov.left : ov.right) // the overhang past the a-min end
    lengthBase = h.depth - sections.roofPanelTopFromHouse
    lengthEdge = 'front'
  }
  const lengthOverhang = style === 'studio' ? ov.left : ov.front
  const length = (lengthBase + lengthOverhang) / COS

  // ---- panel count (3 + 4) -----------------------------------------------------------------
  const wantFill = FILL_MODES.includes(rp?.fill) ? rp.fill : 'end'
  const fit = fitPanels(span, width, wantFill)
  const panels = fit.panels.map((p) => ({ ...p, x: x0 + p.start }))

  if (length > spec.roofPanelMaxLength) warnings.push(`Roof panel length ${length.toFixed(2)}" exceeds the ${spec.roofPanelMaxLength}" maximum.`)
  for (const p of panels) {
    if (p.partial && p.width < spec.roofPanelMinWidth - EPS) {
      warnings.push(
        `Roof panel ${p.index} is ${p.width.toFixed(3)}" wide (minimum ${spec.roofPanelMinWidth}").` +
          (wantFill === 'split' && fit.remainder >= spec.roofPanelMinWidth ? ' Put the leftover at one end instead of splitting it.' : ''),
      )
    }
  }
  if (!(thickness > 0)) warnings.push('The roof panel depth must be greater than 0.')

  const notes = []
  if (custom.width) notes.push(`Panel width ${fmtIn(width)} is not the supplier standard ${fmtIn(spec.roofPanelWidth)}; confirm with the supplier.`)
  if (custom.thickness) notes.push(`Panel depth ${fmtIn(thickness)} is not the supplier ${fmtIn(type.thickness)}; the gutter, back channel and fascia sections are drawn for ${fmtIn(spec.roofPanelThickness)} and are not re-fitted (visual only).`)

  return {
    style,
    overhang: ov,
    panel: { type: type.id, typeLabel: type.label, width, standardWidth: spec.roofPanelWidth, thickness, length, minWidth: spec.roofPanelMinWidth, maxLength: spec.roofPanelMaxLength },
    custom,
    // roomStart / roomLength: where the room itself sits inside the span (the rest is overhang)
    footprint: { room, depth: h.depth, span, x0, roomStart: style === 'studio' ? 0 : startIsLeft ? ov.left : ov.right, roomLength: style === 'studio' ? h.depth : room },
    fill: wantFill, // what is stored (default 'end')
    fillUsed: fit.fill, // what happened: null when there is no leftover to place
    startSide: style === 'studio' ? 'house' : startIsLeft ? 'left' : 'right',
    panels, // per run (Studio: per half, the halves are mirror images)
    runs: style === 'studio' ? 2 : 1,
    full: fit.full,
    remainder: fit.remainder,
    count: panels.length * (style === 'studio' ? 2 : 1),
    wholeDown: fit.wholeDown,
    wholeUp: fit.wholeUp,
    lengthEdge,
    /** The edge overhang that gives a panel length (inches), from the stored slope. */
    overhangForLength: (L) => L * COS - lengthBase,
    warnings,
    notes,
  }
}

function emptyRoof(style, warnings) {
  return { style, overhang: null, panel: null, panels: [], runs: 0, full: 0, remainder: 0, count: 0, warnings, notes: [] }
}

function fmtIn(v) {
  return `${parseFloat(v.toFixed(4))}"`
}

// ---------------------------------------------------------------------------------------------
// Plan steps (plans in, plans out; every rejected step leaves the stored plan untouched)
// ---------------------------------------------------------------------------------------------

const blank = () => ({ overhang: { common: null, left: null, right: null, front: null }, fill: null, width: null, thickness: null, type: null })

/** Copy the plan with a roofPanels entry to edit; drop the entry again when nothing is set. */
function edit(plan, apply) {
  const next = clonePlan(plan)
  next.roofPanels = next.roofPanels ?? blank()
  apply(next.roofPanels)
  const r = next.roofPanels
  const empty = Object.values(r.overhang).every((v) => v == null) && r.fill == null && r.width == null && r.thickness == null && r.type == null
  if (empty) delete next.roofPanels
  return next
}

const okOverhang = (v, max) => v === null || (Number.isFinite(v) && v >= 0 && v <= max)

/**
 * Set an overhang. edge: 'all' (the common value: clears every per-edge value so it applies to the
 * whole roof), 'left' | 'right' | 'front', or 'eave' (both side edges: a Studio's eaves).
 * value: inches (0 allowed) or null = back to the default.
 */
export function setRoofOverhang(plan, edge, value, spec) {
  if (!['all', 'eave', ...OVERHANG_EDGES].includes(edge)) return { ok: false, error: 'Unknown roof edge.' }
  if (!okOverhang(value, spec.roofOverhangMax)) return { ok: false, error: `Enter an overhang from 0 to ${spec.roofOverhangMax}".` }
  return {
    ok: true,
    plan: edit(plan, (r) => {
      if (edge === 'all') {
        r.overhang.common = value
        if (value != null) r.overhang.left = r.overhang.right = r.overhang.front = null
      } else if (edge === 'eave') r.overhang.left = r.overhang.right = value
      else r.overhang[edge] = value
    }),
  }
}

/** Where the leftover goes: null (default, the end) | 'start' | 'end' | 'split'. */
export function setRoofFill(plan, fill) {
  if (fill !== null && !FILL_MODES.includes(fill)) return { ok: false, error: 'Unknown placement for the partial panel.' }
  return { ok: true, plan: edit(plan, (r) => (r.fill = fill)) }
}

/** Standard panel type / width / depth. Each key given is applied; null = the supplier value. */
export function setRoofPanel(plan, patch, spec) {
  if ('type' in patch && patch.type !== null && !spec.roofPanelTypes.some((t) => t.id === patch.type)) return { ok: false, error: 'Unknown roof panel type.' }
  if ('width' in patch && patch.width !== null) {
    if (!Number.isFinite(patch.width) || patch.width < spec.roofPanelMinWidth) return { ok: false, error: `A roof panel is at least ${spec.roofPanelMinWidth}" wide (supplier).` }
    if (patch.width > spec.roofPanelMaxLength) return { ok: false, error: `A roof panel is at most ${spec.roofPanelMaxLength}" (supplier maximum length).` }
  }
  if ('thickness' in patch && patch.thickness !== null && !(Number.isFinite(patch.thickness) && patch.thickness > 0 && patch.thickness <= 24)) {
    return { ok: false, error: 'Enter a panel depth greater than 0 (and at most 24").' }
  }
  return {
    ok: true,
    plan: edit(plan, (r) => {
      for (const k of ['type', 'width', 'thickness']) if (k in patch) r[k] = patch[k]
    }),
  }
}

/** Set the panel length by moving the overhang that determines it (front, or a Studio's eaves). */
export function setRoofLength(plan, roof, length, spec) {
  if (!roof) return { ok: false, error: 'The roof is not available.' }
  if (!(Number.isFinite(length) && length > 0)) return { ok: false, error: 'Enter a panel length greater than 0.' }
  if (length > spec.roofPanelMaxLength) return { ok: false, error: `A roof panel is at most ${spec.roofPanelMaxLength}" long (supplier).` }
  const ov = roof.overhangForLength(length)
  if (ov < -1e-9) return { ok: false, error: 'That length is shorter than the roof needs to reach the wall: the overhang would be negative.' }
  return setRoofOverhang(plan, roof.lengthEdge, Math.max(0, parseFloat(ov.toFixed(6))), spec)
}

/** Every roof panel setting back to the defaults. */
export function resetRoofPanels(plan) {
  const next = clonePlan(plan)
  delete next.roofPanels
  return { ok: true, plan: next }
}
