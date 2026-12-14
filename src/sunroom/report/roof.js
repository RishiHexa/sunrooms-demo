/**
 * Roof sheets of the drawing set:
 *   Roof plan     every roof panel in plan with its mark and width, overhangs, the panel run, the
 *                 room's walls under the roof, and the panel schedule.
 *   Roof section  heights, slope / pitch, overhangs and the panel length along the slope.
 *
 * Every number comes from computeRoof (roofPanels.js) and the layout: nothing here changes or
 * recomputes a stored value, and nothing reads the 3D model. The section follows build3d.js's
 * panel placement (underside on the wall line + roofLip, ends square to the slope) and is
 * indicative: the wall frame and the roof edge members are not drawn to their sections.
 * The roof is not in the cut list yet; the panel schedule says so.
 */
import { wallEndpoints } from '../../floorplan/geometry.js'
import { AREA, C, chainDim, chooseScale, dim, fmtLen, fmtLenU, heading, keyValues, paragraph, table, TITLE_TOP } from './kit.js'
import { planAxes, planToPage, roofOutline, roofPanelQuads, toView, viewBounds } from './planView.js'

const RIGHT_W = 236
const RIGHT_X = AREA.x + AREA.w - RIGHT_W
const DRAW_W = RIGHT_X - AREA.x - 24

const FULL = '#e4e9ee' // full roof panel (plan)
const PARTIAL = '#f6e7c8' // partial roof panel (plan)
const PANEL_SECTION = '#cfd8df'

const perFoot = (slope) => `${parseFloat((slope * 12).toFixed(3))}" per foot`

/** Arrow from page point a to b (filled head at b). */
function arrow(page, a, b, { color = C.ink2, width = 0.6 } = {}) {
  page.line(...a, ...b, { stroke: color, width })
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const L = Math.hypot(dx, dy) || 1
  const u = [dx / L, dy / L]
  page.polygon([b, [b[0] - u[0] * 5 - u[1] * 2, b[1] - u[1] * 5 + u[0] * 2], [b[0] - u[0] * 5 + u[1] * 2, b[1] - u[1] * 5 - u[0] * 2]], { fill: color })
}

/** Hatched band (house wall) on page polygon q. */
function hatch(page, q, label = null, angle = 0) {
  page.save()
  page.polygon(q, { fill: C.house })
  page.clip(q.map((p, i) => [i ? 'L' : 'M', ...p]).concat([['Z']]))
  const xs = q.map((p) => p[0])
  const ys = q.map((p) => p[1])
  const x0 = Math.min(...xs)
  const y0 = Math.min(...ys)
  const span = Math.max(...xs) - x0 + Math.max(...ys) - y0
  for (let s = -span; s < span * 2; s += 6) page.line(x0 + s, y0 + span, x0 + s + span, y0, { stroke: '#b5ab96', width: 0.4 })
  page.restore()
  if (label) {
    const cx = xs.reduce((s, v) => s + v, 0) / xs.length
    const cy = ys.reduce((s, v) => s + v, 0) / ys.length
    page.text(label, cx, cy, { size: 6.5, font: 'bold', color: '#6b5f45', align: 'center', baseline: 'middle', angle })
  }
}

/** Roof facts shared by the two sheets. */
function roofFacts(ctx) {
  const { roof, unit, layout } = ctx
  const L = (v) => fmtLenU(v, unit)
  const h = layout.house
  const ov = roof.overhang
  const rows = [
    ['Roof', roof.style === 'studio' ? 'A-frame (gable, ridge square to the house)' : 'Studio (single slope from the house)'],
    ['Panel type', roof.panel.typeLabel],
    ['Standard panel width', `${L(roof.panel.width)}${roof.custom?.width ? ` (supplier ${L(roof.panel.standardWidth)})` : ''}`],
    ['Panel depth', L(roof.panel.thickness)],
    ['Panel length (along slope)', L(roof.panel.length)],
    [roof.style === 'studio' ? 'Pitch' : 'Slope', perFoot(h.slope)],
    roof.style === 'studio'
      ? ['Overhangs eave / gable', `${L(ov.left)} / ${L(ov.front)}`]
      : ['Overhangs L / R / front', `${L(ov.left)} / ${L(ov.right)} / ${L(ov.front)}`],
  ]
  return rows
}

// ---- roof plan -----------------------------------------------------------------------------------

export function roofPlanSheet(page, ctx) {
  const { layout, roof, unit, sections } = ctx
  const plan = layout.planRef
  const h = layout.house
  const studio = roof.style === 'studio'
  const axes = planAxes(layout)
  const roofO = roofOutline(layout, roof)
  const quads = roofPanelQuads(layout, roof, sections)
  const outlineV = roofO.outline.map((p) => toView(axes, p))
  const b = viewBounds([...plan.vertices.map((p) => toView(axes, p)), ...outlineV])
  const rb = viewBounds(outlineV) // roof edges, view inches

  // drawing box: room for the house band above, dimension tiers below / beside
  const pad = studio ? { l: 96, r: 70, t: 34, b: 76 } : { l: 24, r: 70, t: 34, b: 104 }
  const box = { x: AREA.x + pad.l, y: AREA.y + pad.t, w: DRAW_W - pad.l - pad.r, h: AREA.h - pad.t - pad.b }
  const sc = chooseScale(b.maxX - b.minX, b.maxY - b.minY, box.w, box.h)
  const P = planToPage(axes, b, sc.k, box)
  ctx.scaleLabel = sc.label

  // house wall: hatched band above the house line
  {
    const [a, c] = wallEndpoints(plan, h.index)
    const t = 14 / sc.k
    const out = { x: -h.eout.x, y: -h.eout.y }
    const q = [a, c, { x: c.x + out.x * t, y: c.y + out.y * t }, { x: a.x + out.x * t, y: a.y + out.y * t }].map(P)
    hatch(page, q, 'HOUSE WALL')
    page.line(...P(a), ...P(c), { stroke: C.ink, width: 1 })
  }

  // panels
  const fs = 7
  for (const { panel, mark, quad } of quads) {
    const q = quad.map(P)
    page.polygon(q, { fill: panel.partial ? PARTIAL : FULL, stroke: C.ink2, width: 0.6 })
    const xs = q.map((p) => p[0])
    const ys = q.map((p) => p[1])
    const w = Math.max(...xs) - Math.min(...xs)
    const hh = Math.max(...ys) - Math.min(...ys)
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2
    const cy = (Math.max(...ys) + Math.min(...ys)) / 2
    // text runs along the panel's long side when the short side is too narrow for it
    const vertical = w < 34 && hh > w
    if (Math.min(w, hh) < 9) continue
    const angle = vertical ? 90 : 0
    const off = vertical ? [5, 0] : [0, 5]
    page.text(mark, cx - off[0], cy - off[1], { size: fs, font: 'bold', color: C.ink, align: 'center', baseline: 'middle', angle })
    page.text(panel.partial ? `${fmtLen(panel.width, unit)} partial` : fmtLen(panel.width, unit), cx + off[0], cy + off[1] + (vertical ? 0 : 1), { size: 6, color: C.ink2, align: 'center', baseline: 'middle', angle })
  }

  // the room's walls under the roof (hidden lines)
  page.polygon(plan.vertices.map(P), { stroke: C.ink, width: 0.7, dash: [4, 2.5] })
  // roof edge
  page.polygon(roofO.outline.map(P), { stroke: C.ink, width: 1.1 })
  if (roofO.ridge) {
    page.line(...P(roofO.ridge[0]), ...P(roofO.ridge[1]), { stroke: C.ink, width: 0.8, dash: [8, 2, 1.5, 2] })
    const top = P.view(toView(axes, roofO.ridge[0]).x, rb.minY)
    page.text('RIDGE', top[0] + 3, top[1] + 9, { size: 6, font: 'bold', color: C.ink2 })
  }

  // slope arrows (down the slope), on the middle panel of each run
  {
    const mids = studio ? ['left', 'right'].map((s) => quads.filter((q) => q.half === s)).map((qs) => qs[Math.floor(qs.length / 2)]) : [quads[Math.floor(quads.length / 2)]]
    for (const m of mids) {
      if (!m) continue
      const v = m.quad.map((p) => toView(axes, p))
      const vb = viewBounds(v)
      const cx = (vb.minX + vb.maxX) / 2
      const cy = (vb.minY + vb.maxY) / 2
      let a
      let z
      if (studio) {
        // toward the eave: away from the ridge
        const ridgeX = toView(axes, roofO.ridge[0]).x
        const dir = Math.sign(cx - ridgeX) || 1
        a = P.view(cx - dir * (vb.maxX - vb.minX) * 0.05, cy + (vb.maxY - vb.minY) * 0.3)
        z = P.view(cx + dir * (vb.maxX - vb.minX) * 0.3, cy + (vb.maxY - vb.minY) * 0.3)
      } else {
        a = P.view(cx, cy + (vb.maxY - vb.minY) * 0.12)
        z = P.view(cx, cy + (vb.maxY - vb.minY) * 0.36)
      }
      if (Math.hypot(z[0] - a[0], z[1] - a[1]) < 12) continue
      arrow(page, a, z)
      page.text(perFoot(h.slope), (a[0] + z[0]) / 2 + (studio ? 0 : 4), (a[1] + z[1]) / 2 + (studio ? 5 : 0), { size: 5.5, color: C.ink2, align: studio ? 'center' : 'left', baseline: 'middle' })
    }
  }

  // ---- dimensions ----
  const L = (v) => fmtLen(v, unit)
  const houseY = toView(axes, h.origin).y
  const frontY = houseY + h.depth
  const ax = [toView(axes, wallPointA(h, h.amin)).x, toView(axes, wallPointA(h, h.amax)).x].sort((p, q) => p - q)
  const ov = roof.overhang
  // panel joints along the run, sorted on the page
  const runOf = (qs, key) => {
    const segs = qs
      .map((q) => {
        const v = viewBounds(q.quad.map((p) => toView(axes, p)))
        return { lo: key === 'x' ? v.minX : v.minY, hi: key === 'x' ? v.maxX : v.maxY, panel: q.panel }
      })
      .sort((p, q) => p.lo - q.lo)
    return { at: [segs[0].lo, ...segs.map((s) => s.hi)], segs: segs.map((s) => ({ value: L(s.panel.width), caption: s.panel.partial ? 'partial' : null })) }
  }

  if (!studio) {
    // panel widths, then overhang / room / overhang, then the whole span (front, below)
    const run = runOf(quads, 'x')
    chainDim(page, run.at.map((x) => P.view(x, rb.maxY)), run.segs, [0, 1], 14)
    chainDim(
      page,
      [rb.minX, ax[0], ax[1], rb.maxX].map((x) => P.view(x, rb.maxY)),
      [{ value: L(ov.left), caption: 'overhang' }, { value: L(roof.footprint.room), caption: 'room width' }, { value: L(ov.right), caption: 'overhang' }],
      [0, 1],
      46,
    )
    dim(page, P.view(rb.minX, rb.maxY), P.view(rb.maxX, rb.maxY), [0, 1], 80, { value: L(roof.footprint.span), caption: 'Roof span (panel run)' })
    // depth: house to front wall, front overhang (right)
    chainDim(
      page,
      [houseY, frontY, rb.maxY].map((y) => P.view(rb.maxX, y)),
      [{ value: L(h.depth), caption: 'house to front wall' }, { value: L(ov.front), caption: 'front overhang' }],
      [1, 0],
      16,
    )
  } else {
    const left = quads.filter((q) => q.half === 'left')
    const run = runOf(left, 'y')
    chainDim(page, run.at.map((y) => P.view(rb.minX, y)), run.segs, [-1, 0], 14)
    dim(page, P.view(rb.minX, rb.minY), P.view(rb.minX, rb.maxY), [-1, 0], 62, { value: L(roof.footprint.span), caption: 'Roof span (panel run)' })
    const ridgeX = toView(axes, roofO.ridge[0]).x
    const half = roof.footprint.room / 2
    chainDim(
      page,
      [rb.minX, ax[0], ridgeX, ax[1], rb.maxX].map((x) => P.view(x, rb.maxY)),
      [{ value: L(ov.left), caption: 'eave' }, { value: L(half), caption: 'to ridge' }, { value: L(half), caption: 'to ridge' }, { value: L(ov.right), caption: 'eave' }],
      [0, 1],
      14,
    )
    dim(page, P.view(ax[0], rb.maxY), P.view(ax[1], rb.maxY), [0, 1], 46, { value: L(roof.footprint.room), caption: 'room width' })
    chainDim(
      page,
      [houseY, frontY, rb.maxY].map((y) => P.view(rb.maxX, y)),
      [{ value: L(h.depth), caption: 'house to front wall' }, { value: L(ov.front), caption: 'gable overhang' }],
      [1, 0],
      16,
    )
  }

  // ---- right column: facts, schedule, legend ----
  const U = (v) => fmtLenU(v, unit)
  let y = heading(page, 'Roof panels', RIGHT_X, AREA.y)
  const rows = roofFacts(ctx)
  rows.push(['Panels', `${roof.count}${roof.runs > 1 ? ` (${roof.runs} runs of ${roof.panels.length})` : ''}: ${roof.full * roof.runs} whole${roof.remainder > 1e-6 ? `, ${(roof.count - roof.full * roof.runs)} partial` : ''}`])
  if (roof.remainder > 1e-6) {
    const where = { start: studio ? 'at the house end' : `at the ${roof.startSide} end`, end: studio ? 'at the gable end' : `at the ${roof.startSide === 'left' ? 'right' : 'left'} end`, split: 'split, half at each end' }
    rows.push(['Leftover', `${U(roof.remainder)}, ${where[roof.fillUsed] ?? 'one panel'}`])
    rows.push(['For whole panels only', `span ${U(roof.wholeDown)} shorter or ${U(roof.wholeUp)} longer`])
  }
  y = keyValues(page, RIGHT_X, y, RIGHT_W, rows) + 10

  y = heading(page, 'Panel schedule', RIGHT_X, y, { sub: 'From the roof settings. Roof panels are not in the cut list yet.', w: RIGHT_W })
  const cols = [
    { header: 'Mark', w: 52 },
    { header: `Width (${unit})`, w: 50, align: 'right' },
    { header: `Length (${unit})`, w: 52, align: 'right' },
    { header: `Depth (${unit})`, w: 46, align: 'right' },
    { header: 'Qty', w: 36, align: 'center' },
  ]
  const sched = roof.panels.map((p) => [
    studio ? `RP${p.index}L / R${p.partial ? ' *' : ''}` : `RP${p.index}${p.partial ? ' *' : ''}`,
    L(p.width),
    L(roof.panel.length),
    L(roof.panel.thickness),
    String(roof.runs),
  ])
  const t = table(page, RIGHT_X, y, cols, sched, { maxY: TITLE_TOP - 70 })
  y = t.y + 3
  if (t.next < sched.length) {
    page.text(`… ${sched.length - t.next} more row${sched.length - t.next > 1 ? 's' : ''} (see the roof panel settings).`, RIGHT_X, y + 7, { size: 6.5, color: C.accent })
    y += 10
  }
  page.text(`Total ${roof.count} panels.${roof.panels.some((p) => p.partial) ? ' * partial panel.' : ''} Length runs ${studio ? 'eave to ridge' : 'eave to house'}.`, RIGHT_X, y + 7, { size: 6.5, color: C.muted })
  y += 16

  y = heading(page, 'Legend', RIGHT_X, y)
  const sw = (draw, text) => {
    draw(y)
    page.text(text, RIGHT_X + 22, y + 8, { size: 7, color: C.ink })
    y += 12
  }
  sw((yy) => page.rect(RIGHT_X, yy + 1, 16, 8, { fill: FULL, stroke: C.ink2, width: 0.4 }), 'Roof panel (standard width)')
  if (roof.panels.some((p) => p.partial)) sw((yy) => page.rect(RIGHT_X, yy + 1, 16, 8, { fill: PARTIAL, stroke: C.ink2, width: 0.4 }), 'Partial roof panel')
  sw((yy) => page.line(RIGHT_X, yy + 5, RIGHT_X + 16, yy + 5, { stroke: C.ink, width: 0.7, dash: [4, 2.5] }), 'Room walls under the roof (outside lines)')
  if (studio) sw((yy) => page.line(RIGHT_X, yy + 5, RIGHT_X + 16, yy + 5, { stroke: C.ink, width: 0.8, dash: [8, 2, 1.5, 2] }), 'Ridge')
  sw((yy) => arrow(page, [RIGHT_X, yy + 5], [RIGHT_X + 16, yy + 5]), 'Down the slope')
}

/** Plan point on the house line at a-coordinate a. */
function wallPointA(h, a) {
  return { x: h.origin.x + h.ea.x * a, y: h.origin.y + h.ea.y * a }
}

// ---- roof section ----------------------------------------------------------------------------------

/**
 * Section geometry in (u, z) inches: u across the drawing (lean-to: from the house wall outward;
 * Studio: across the gable, a-min at the left), z up from the floor. Pure: exported for tests.
 */
export function roofSectionGeometry(layout, roof, sections) {
  const h = layout.house
  const spec = layout.spec
  const TAN = h.slope
  const COS = 1 / Math.sqrt(1 + TAN * TAN)
  const SIN = TAN * COS
  const T = roof.panel.thickness
  const lip = spec.roofLip
  const cd = sections.channelBottom?.bounds?.maxU ?? 4.4
  const Lp = roof.panel.length
  if (roof.style !== 'studio') {
    const D = h.depth
    const ovF = roof.overhang.front
    const zU = (u) => h.frontHeight + TAN * (D - u + lip) // panel underside over u (build3d zUnder)
    const lo = [D + ovF, zU(D + ovF)] // low end, underside corner
    const t = [-COS, SIN] // up the slope
    const n = [SIN, COS] // panel normal (up)
    const hi = [lo[0] + t[0] * Lp, lo[1] + t[1] * Lp]
    const off = (p, d) => [p[0] + n[0] * d, p[1] + n[1] * d]
    return {
      style: 'leanto',
      panels: [[lo, hi, off(hi, T), off(lo, T)]],
      walls: [{ u0: D - cd, u1: D, z1: h.frontHeight }],
      rake: [[0, h.heightAtHouse], [D, h.frontHeight]],
      house: { u: 0 },
      extent: { u0: -4, u1: D + ovF + 4, z1: Math.max(h.heightAtHouse, off(hi, T)[1], off(lo, T)[1]) + 10 },
      lo,
      hi,
      t,
      n,
    }
  }
  const half = (h.amax - h.amin) / 2
  const ovE = roof.overhang.left
  const zU = (y) => h.eaveHeight + TAN * (y + lip) // y from the side wall line toward the ridge
  const halfQuad = (sgn) => {
    // sgn +1: left half (a-min side), -1: right half; u measured from a-min's wall line
    const U = (y) => (sgn > 0 ? y : 2 * half - y)
    const Pyz = (y, d) => [U(y - d * SIN), zU(y) + d * COS]
    const atRidge = (p) => {
      const y = sgn > 0 ? p[0] : 2 * half - p[0]
      return [half, p[1] + (half - y) * TAN]
    }
    const a = Pyz(-ovE, 0)
    const b = Pyz(-ovE, T)
    return [a, atRidge(a), atRidge(b), b]
  }
  const L = halfQuad(1)
  return {
    style: 'studio',
    panels: [L, halfQuad(-1)],
    walls: [{ u0: 0, u1: cd, z1: h.eaveHeight }, { u0: 2 * half - cd, u1: 2 * half, z1: h.eaveHeight }],
    rake: [[0, h.eaveHeight], [half, h.ridgeHeight], [2 * half, h.eaveHeight]],
    ridgeU: half,
    extent: { u0: -ovE - 4, u1: 2 * half + ovE + 4, z1: Math.max(L[1][1], L[2][1]) + 10 },
    lo: L[0],
    hi: L[1],
    t: [COS, SIN],
    n: [-SIN, COS],
  }
}

export function roofSectionSheet(page, ctx) {
  const { layout, roof, unit, sections } = ctx
  const h = layout.house
  const studio = roof.style === 'studio'
  const g = roofSectionGeometry(layout, roof, sections)
  const L = (v) => fmtLen(v, unit)
  const U = (v) => fmtLenU(v, unit)

  const pad = { l: 70, r: 76, t: 30, b: 80 }
  const box = { x: AREA.x + pad.l, y: AREA.y + pad.t, w: DRAW_W - pad.l - pad.r, h: AREA.h - pad.t - pad.b }
  const W = g.extent.u1 - g.extent.u0
  const H = g.extent.z1
  const sc = chooseScale(W, H, box.w, box.h)
  ctx.scaleLabel = sc.label
  const k = sc.k
  const ox = box.x + (box.w - W * k) / 2 - g.extent.u0 * k
  const oy = box.y + box.h - (box.h - H * k) / 2 // floor line
  const M = (u, z) => [ox + u * k, oy - z * k]
  const MP = (p) => M(p[0], p[1])

  // floor
  page.line(...M(g.extent.u0 - 6, 0), ...M(g.extent.u1 + 6, 0), { stroke: C.ink, width: 0.9 })
  page.text('FLOOR', ...M(g.extent.u1 + 6, 0).map((v, i) => (i ? v + 9 : v)), { size: 6, color: C.muted, align: 'right' })

  // house wall (lean-to)
  if (g.house) {
    const bw = 14 / k // 14 points deep, as on the plans
    const q = [M(-bw, 0), M(0, 0), M(0, g.extent.z1), M(-bw, g.extent.z1)]
    hatch(page, q, 'HOUSE WALL', 90)
    page.line(...M(0, 0), ...M(0, g.extent.z1), { stroke: C.ink, width: 1 })
  }
  // wall frame, indicative: a band of channel depth
  for (const w of g.walls) page.polygon([M(w.u0, 0), M(w.u1, 0), M(w.u1, w.z1), M(w.u0, w.z1)], { fill: C.frame, stroke: C.ink, width: 0.5 })
  // the walls' top line seen beyond the cut (side walls' rake / front gable)
  page.polyline(g.rake.map(MP), { stroke: C.ext, width: 0.6, dash: [4, 2.5] })
  // panels
  for (const q of g.panels) page.polygon(q.map(MP), { fill: PANEL_SECTION, stroke: C.ink, width: 0.8 })
  if (studio) page.line(...M(g.ridgeU, 0), ...M(g.ridgeU, g.extent.z1 - 4), { stroke: C.ext, width: 0.5, dash: [8, 2, 1.5, 2] })

  // ---- dimensions ----
  if (!studio) {
    const D = h.depth
    const ovF = roof.overhang.front
    chainDim(page, [M(0, 0), M(D, 0), M(D + ovF, 0)], [{ value: L(D), caption: 'house to front wall' }, { value: L(ovF), caption: 'front overhang' }], [0, 1], 18)
    // heights
    dim(page, M(0, 0), M(0, h.heightAtHouse), [-1, 0], 36, { value: L(h.heightAtHouse), caption: 'height at house', horizontalText: true })
    dim(page, M(D, 0), M(D, h.frontHeight), [1, 0], 30 + ovF * k, { value: L(h.frontHeight), caption: 'front height', horizontalText: true })
  } else {
    const half = g.ridgeU
    const ovE = roof.overhang.left
    chainDim(
      page,
      [M(-ovE, 0), M(0, 0), M(half, 0), M(2 * half, 0), M(2 * half + ovE, 0)],
      [{ value: L(ovE), caption: 'eave' }, { value: L(half), caption: 'to ridge' }, { value: L(half), caption: 'to ridge' }, { value: L(ovE), caption: 'eave' }],
      [0, 1],
      18,
    )
    dim(page, M(0, 0), M(2 * half, 0), [0, 1], 50, { value: L(roof.footprint.room), caption: 'room width' })
    dim(page, M(0, 0), M(0, h.eaveHeight), [-1, 0], 48 + ovE * k, { value: L(h.eaveHeight), caption: 'eave height', horizontalText: true })
    dim(page, M(2 * half, 0), M(2 * half, h.ridgeHeight), [1, 0], 30 + ovE * k, { value: L(h.ridgeHeight), caption: 'ridge height\n(wall line)', horizontalText: true })
    page.line(...M(half, h.ridgeHeight), ...M(2 * half + 2, h.ridgeHeight), { stroke: C.ext, width: 0.35 })
  }
  // panel length along the slope, above the panel
  {
    const top0 = [g.lo[0] + g.n[0] * roof.panel.thickness, g.lo[1] + g.n[1] * roof.panel.thickness]
    const top1 = [top0[0] + g.t[0] * roof.panel.length, top0[1] + g.t[1] * roof.panel.length]
    const nPage = [g.n[0], -g.n[1]]
    dim(page, MP(top0), MP(top1), nPage, 14, { value: L(roof.panel.length), caption: 'panel length (along slope)' })
    // panel depth, at the low end
    const a = MP(g.lo)
    const b = MP(top0)
    const tPage = [-g.t[0], g.t[1]]
    dim(page, a, b, tPage, 12, { value: L(roof.panel.thickness), caption: 'depth', horizontalText: true, textSide: 'out' })
  }
  // slope triangle under the panel: 12" run, slope*12 rise
  {
    const run = 12
    // under the panel, a third of the way up from the low end, clear of the length dimension
    const at = [g.lo[0] + (g.hi[0] - g.lo[0]) * 0.35, g.lo[1] + (g.hi[1] - g.lo[1]) * 0.35]
    const top = [at[0], at[1] - 3 - h.slope * run]
    const dir = Math.sign(g.t[0]) // u direction of "up the slope"
    const p0 = top
    const p1 = [top[0] + dir * run, top[1]]
    const p2 = [p1[0], p1[1] + h.slope * run]
    page.polyline([MP(p0), MP(p1), MP(p2)], { stroke: C.ink2, width: 0.5 })
    page.line(...MP(p0), ...MP(p2), { stroke: C.ink2, width: 0.5 })
    page.text('12', (MP(p0)[0] + MP(p1)[0]) / 2, MP(p1)[1] + 7, { size: 6, color: C.ink2, align: 'center' })
    page.text(String(parseFloat((h.slope * 12).toFixed(3))), MP(p1)[0] + dir * 3, (MP(p1)[1] + MP(p2)[1]) / 2, { size: 6, color: C.ink2, align: dir > 0 ? 'left' : 'right', baseline: 'middle' })
  }

  // ---- right column ----
  let y = heading(page, studio ? 'Roof section — across the gable' : 'Roof section — through the slope', RIGHT_X, AREA.y, {
    sub: studio ? 'Seen from the front, looking at the house.' : 'Seen from the side, house on the left.',
    w: RIGHT_W,
  })
  const rows = roofFacts(ctx)
  if (studio) rows.push(['Eave height', U(h.eaveHeight)], ['Ridge height (wall line)', U(h.ridgeHeight)])
  else rows.push(['Front height (low)', U(h.frontHeight)], ['Height at house', U(h.heightAtHouse)])
  y = keyValues(page, RIGHT_X, y, RIGHT_W, rows) + 10

  y = heading(page, 'Panel length', RIGHT_X, y)
  const f = (v) => fmtLen(v, unit)
  const formula = studio
    ? [`length = (half room width + eave overhang) ÷ cos(pitch)`, `= (${f(roof.footprint.room / 2)} + ${f(roof.overhang.left)}) ÷ ${(1 / Math.sqrt(1 + h.slope * h.slope)).toFixed(5)} = ${f(roof.panel.length)}`]
    : [
        `length = (depth − back channel set-back + front overhang) ÷ cos(slope)`,
        `= (${f(h.depth)} − ${f(sections.roofPanelTopFromHouse)} + ${f(roof.overhang.front)}) ÷ ${(1 / Math.sqrt(1 + h.slope * h.slope)).toFixed(5)} = ${f(roof.panel.length)}`,
      ]
  for (const ln of formula) y = paragraph(page, ln, RIGHT_X, y, RIGHT_W, { size: 7, font: ln.startsWith('=') ? 'bold' : 'regular' }).y + 2
  y += 8

  const notes = [
    ...(roof.warnings ?? []).map((t) => ({ t, warn: true })),
    ...(roof.notes ?? []).map((t) => ({ t, warn: false })),
    { t: 'Indicative section: the wall frame is shown as a band of channel depth; the back channel, gutter, fascia and seams are not drawn (see Parts & profiles).', warn: false },
    { t: 'The roof (panels and edge members) is not in the cut list yet.', warn: false },
  ]
  if (studio) notes.push({ t: 'A-frame roof on ASSUMED values (AF-n): no supplier A-frame roof sections, sizes or overhangs. Review with the supplier.', warn: true })
  y = heading(page, 'Notes', RIGHT_X, y)
  for (const n of notes) {
    if (y > TITLE_TOP - 20) break
    const r = paragraph(page, `• ${n.t}`, RIGHT_X, y, RIGHT_W, { size: 6.8, color: n.warn ? C.warnInk : C.ink, maxY: TITLE_TOP - 8 })
    y = r.y + 3
  }
}
