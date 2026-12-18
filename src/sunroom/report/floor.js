/**
 * Floor sheets of the drawing set (only when the plan has a framed floor):
 *   Floor framing plan     ledger, beams, joists, end joists, blocking and piles in plan, overall
 *                          dimensions, the framing notes (as the supplier's S1) and the figures.
 *   Floor section & list   the build-up through two joists (as the supplier's S2 detail) and the
 *                          floor bill of materials.
 * Every number comes from computeFloor (sunroom/floor.js); nothing here changes or recomputes it.
 * The floor's assumptions go to the Notes sheet (schedule.js notesFor).
 */
import { AREA, C, chooseScale, fmtLen, heading, hDim, keyValues, paragraph, table, TITLE_TOP, vDim } from './kit.js'
import { planAxes, planToPage, toView, viewBounds } from './planView.js'
import { fmtFtIn } from '../floor.js'

const RIGHT_W = 236
const RIGHT_X = AREA.x + AREA.w - RIGHT_W
const DRAW_W = RIGHT_X - AREA.x - 24

const LUMBER = '#ead9b4'
const LUMBER_EDGE = '#6b5a3a'

const lenTxt = (v, unit) => (unit === 'mm' ? `${fmtLen(v, 'mm')} mm` : fmtFtIn(v))
const planN = (f, n) => ({ x: n.u * f.frame.U.x + n.v * f.frame.V.x, y: n.u * f.frame.U.y + n.v * f.frame.V.y })
const off = (p, d, s) => ({ x: p.x + d.x * s, y: p.y + d.y * s })

/** Plan quad from a line a -> b, offset o0..o1 along the plan direction n. */
const quad = (a, b, n, o0, o1) => [off(a, n, o0), off(b, n, o0), off(b, n, o1), off(a, n, o1)]

export function floorPlanSheet(page, ctx) {
  const { layout, floor: f, unit } = ctx
  const S = f.spec
  const axes = planAxes(layout)
  const outV = f.outline.map((p) => toView(axes, p))
  const b = viewBounds(outV)
  const box = { x: AREA.x + 60, y: AREA.y + 40, w: DRAW_W - 80, h: AREA.h - 40 - 60 }
  const sc = chooseScale(b.maxX - b.minX, b.maxY - b.minY, box.w, box.h)
  const P = planToPage(axes, b, sc.k, box)
  ctx.scaleLabel = sc.label
  const U = f.frame.U
  const V = f.frame.V
  const poly = (pts, o) => page.polygon(pts.map(P), o)

  page.text('FRAMING PLAN', AREA.x, AREA.y + 10, { size: 10, font: 'bold', color: C.title })
  page.text('Wall / ledger at the top of the sheet', AREA.x, AREA.y + 22, { size: 7, color: C.muted })

  poly(f.outline, { fill: '#f4f6f8', stroke: C.ink, width: 0.9 })
  const memberStyle = { fill: LUMBER, stroke: LUMBER_EDGE, width: 0.35 }
  for (const l of f.ledgers) poly(quad(l.a, l.b, planN(f, l.n), 0, S.ledgerW), memberStyle)
  for (const bm of f.beams) {
    const n = planN(f, bm.n)
    for (let k = 0; k < S.beamPlies; k++) poly(quad(bm.a, bm.b, n, k * S.beamPlyW, (k + 1) * S.beamPlyW), memberStyle)
  }
  for (const j of f.joists) {
    for (let k = 0; k < j.plies; k++) {
      const o0 = j.uMin - j.c + k * S.joistW
      poly(quad(j.a, j.b, U, o0, o0 + S.joistW), memberStyle)
    }
  }
  for (const bl of f.blocking) poly(quad(bl.a, bl.b, V, -S.joistW / 2, S.joistW / 2), memberStyle)
  for (const p of f.piles) {
    const [x, y] = P(p)
    const r = Math.max(2.2, (S.helixDia / 2) * sc.k)
    page.circle(x, y, r, { stroke: C.accent, width: 0.6, dash: [1.5, 1.2] })
    page.circle(x, y, Math.max(1.2, (S.shaftOD / 2) * sc.k), { fill: C.accent })
  }
  // house wall label
  for (const l of f.ledgers) {
    const [x1, y1] = P(l.a)
    const [x2, y2] = P(l.b)
    page.line(x1, y1, x2, y2, { stroke: C.ink, width: 1.4 })
    page.text('HOUSE WALL — LEDGER', (x1 + x2) / 2, Math.min(y1, y2) - 6, { size: 6.5, font: 'bold', color: C.ink2, align: 'center' })
  }

  // overall dimensions (view bounds)
  const [x0, yTop] = P.view(b.minX, b.minY)
  const [x1, yBot] = P.view(b.maxX, b.maxY)
  hDim(page, { y: yBot + 22, x1: x0, x2: x1, from1: yBot, from2: yBot, value: lenTxt(b.maxX - b.minX, unit) })
  vDim(page, { x: x0 - 26, y1: yTop, y2: yBot, from1: x0, from2: x0, value: lenTxt(b.maxY - b.minY, unit) })

  // right column: notes (as supplier S1) and figures
  const q = f.quantities
  let y = AREA.y
  y = heading(page, 'Framing notes', RIGHT_X, y, { size: 9.5 })
  const rows = q.blockRows.map((v) => lenTxt(v, unit)).join(' and ')
  const hangers = Object.entries(q.hangers).map(([k, n]) => `${k} x ${n}`).join(', ')
  const oc = unit === 'mm' ? `${fmtLen(S.joistOC, 'mm')} mm` : `${S.joistOC}"`
  const notes = [
    `1. Joists ${S.lumber} @ ${oc} O.C., longest clear span ${lenTxt(q.maxClearSpan, unit)}.`,
    `2. End joists doubled (${S.endPlies}-ply) to the inside.`,
    rows ? `3. Blocking rows centred ${rows} from the wall face.` : '3. No blocking rows.',
    `4. Hangers at both joist ends: ${hangers}.`,
    `5. Beam ${S.beamPlies}-ply ${S.lumber} on ${q.piles} helical piles${q.interiorBeams ? ` (${q.interiorBeams} interior beam line${q.interiorBeams > 1 ? 's' : ''})` : ''}.`,
    `6. Ledger: ${q.anchors} anchors ${fmtFtIn(S.anchorDia)} dia @ ${S.anchorOC}" O.C., ${S.anchorEnd}" from the ends.`,
  ]
  for (const n of notes) y = paragraph(page, n, RIGHT_X, y, RIGHT_W, { size: 7.2 }).y + 2
  y += 8
  y = heading(page, 'Figures', RIGHT_X, y, { size: 9.5 })
  y = keyValues(page, RIGHT_X, y, RIGHT_W, [
    ['Floor area', unit === 'mm' ? `${(q.deckArea * 0.00064516).toFixed(2)} m²` : `${(q.deckArea / 144).toFixed(1)} sq ft`],
    ['Joist pieces', `${q.joistPieces} (${q.fieldJoists} field + ${q.endJoistPlies} end plies)`],
    ['Blocks', q.blocks],
    ['Piles', `${q.piles} × ${lenTxt(f.levels.pileLength, unit)}`],
    ['Subfloor sheets', `${q.sheets} (4' x 8')`],
  ])
  y += 10
  page.circle(RIGHT_X + 4, y + 4, 3.5, { stroke: C.accent, width: 0.6, dash: [1.5, 1.2] })
  page.circle(RIGHT_X + 4, y + 4, 1.4, { fill: C.accent })
  page.text('Helical pile (helix dashed)', RIGHT_X + 12, y + 6.5, { size: 7, color: C.ink })
  for (const w of f.warnings) {
    y += 14
    y = paragraph(page, `! ${w}`, RIGHT_X, y, RIGHT_W, { size: 7, color: C.warnInk, maxY: TITLE_TOP - 8 }).y
  }
}

/** Build-up through two joists (supplier S2 detail) + the bill of materials. */
export function floorSectionSheet(page, ctx) {
  const { floor: f, unit } = ctx
  const S = f.spec
  const L = f.levels
  page.text('FLOOR SECTION', AREA.x, AREA.y + 10, { size: 10, font: 'bold', color: C.title })
  page.text('Across the joists, 1:6', AREA.x, AREA.y + 22, { size: 7, color: C.muted })
  ctx.scaleLabel = '1:6'

  // section: 20" wide (two joists at 16" O.C.), 1:6; labels to its right
  const k = 72 / 6
  const W = 20
  const ox = AREA.x + 48
  const top = AREA.y + 48
  const Y = (y) => top - y * k // y = 0 at the finished floor, down = negative
  const X = (x) => ox + x * k
  const labels = [] // { at: y of the band middle, label, sub }, drawn after, spread apart
  const band = (y0, y1, fill, label, sub) => {
    if (y1 - y0 <= 0) return
    page.rect(X(0), Y(y1), W * k, (y1 - y0) * k, { fill, stroke: C.ink2, width: 0.4 })
    if (label) labels.push({ at: (Y(y1) + Y(y0)) / 2, label, sub })
  }
  band(L.subTop, 0, '#c9965f', L.finishT > 0 ? '1/4" oak click finish' : null)
  band(L.joistTop, L.subTop, '#e2c48e', `${fmtFtIn(S.subfloorT)} T&G plywood subfloor`)
  band(L.joistBot, L.joistTop, '#f6d9c4', `${fmtFtIn(S.joistD)} bay insulation between joists`, `${S.lumber} joists @ ${S.joistOC}" O.C.`)
  for (const cx of [2, 2 + S.joistOC]) {
    page.rect(X(cx - S.joistW / 2), Y(L.joistTop), S.joistW * k, S.joistD * k, { fill: LUMBER, stroke: LUMBER_EDGE, width: 0.5 })
    page.line(X(cx - S.joistW / 2), Y(L.joistTop), X(cx + S.joistW / 2), Y(L.joistBot), { stroke: LUMBER_EDGE, width: 0.3 })
    page.line(X(cx + S.joistW / 2), Y(L.joistTop), X(cx - S.joistW / 2), Y(L.joistBot), { stroke: LUMBER_EDGE, width: 0.3 })
  }
  band(L.rigidBot, L.joistBot, '#b9cfe6', `${fmtFtIn(S.rigidT)} continuous rigid insulation`)
  band(L.soffitBot, L.rigidBot, '#eeeeea', `${fmtFtIn(S.soffitT)} soffit board`)
  // labels: thin layers are a few points apart, so spread the text (top layers upward, the rest
  // downward from the middle) and run an elbow leader to each band
  {
    const gap = 11
    const ys = labels.map((l) => l.at)
    const mid = Math.floor(labels.length / 2)
    for (let i = mid - 1; i >= 0; i--) ys[i] = Math.min(ys[i], ys[i + 1] - gap)
    for (let i = mid + 1; i < labels.length; i++) ys[i] = Math.max(ys[i], ys[i - 1] + gap + (labels[i - 1].sub ? 8 : 0))
    labels.forEach((l, i) => {
      const x0 = X(W)
      page.line(x0, l.at, x0 + 10, l.at, { stroke: C.ink2, width: 0.4 })
      page.line(x0 + 10, l.at, x0 + 20, ys[i], { stroke: C.ink2, width: 0.4 })
      page.text(l.label, x0 + 23, ys[i] + 2.5, { size: 7, font: 'bold', color: C.ink })
      if (l.sub) page.text(l.sub, x0 + 23, ys[i] + 10.5, { size: 6.5, color: C.muted })
    })
  }
  page.text('FFE', X(0) - 4, Y(0) - 4, { size: 6.5, font: 'bold', color: C.dim, align: 'right' })
  // overall depth
  vDim(page, { x: X(0) - 18, y1: Y(0), y2: Y(L.soffitBot), from1: X(0), from2: X(0), value: lenTxt(L.assembly, unit), caption: 'assembly' })
  hDim(page, { y: Y(L.soffitBot) + 18, x1: X(2), x2: X(2 + S.joistOC), from1: Y(L.joistBot), from2: Y(L.joistBot), value: unit === 'mm' ? `${fmtLen(S.joistOC, 'mm')} mm` : `${S.joistOC}"`, caption: 'O.C.' })

  // levels, right of the section
  const lx = AREA.x + AREA.w * 0.62
  let y = heading(page, 'Levels', lx, AREA.y, { size: 9.5, sub: 'Below the finished floor (FFE, where the walls stand).', w: AREA.w * 0.38 })
  y = keyValues(page, lx, y, AREA.w * 0.38, [
    ['Top of joist', lenTxt(L.joistTop, unit)],
    ['Underside of joist / beam', lenTxt(L.joistBot, unit)],
    ['Grade', `${lenTxt(L.grade, unit)} (${lenTxt(-L.grade, unit)} below the finished floor)`],
    ['Soffit to grade', lenTxt(L.clearance, unit)],
    ['Pile stick-up / embedment', `${lenTxt(L.stickup, unit)} / ${lenTxt(S.pileEmbed, unit)}`],
  ])

  // the bill of materials starts under the section and continues on further pages
  ctx.floorBomStart = { page, y: Math.max(Y(L.soffitBot) + 44, y + 10) }
}

/** Floor bill of materials: under the section on its sheet, then on as many pages as it needs. */
export function floorBomSheets(newPage, ctx) {
  const { floor: f, unit } = ctx
  const bx = AREA.x
  const bw = AREA.w
  let { page, y } = ctx.floorBomStart
  const cols = [
    { header: 'Group', w: bw * 0.1 },
    { header: 'Item', w: bw * 0.24 },
    { header: 'Size / code', w: bw * 0.22 },
    { header: 'Qty', w: bw * 0.08, align: 'right' },
    { header: 'Cut length', w: bw * 0.1, align: 'right' },
    { header: 'Stock', w: bw * 0.06, align: 'right' },
    { header: 'Note', w: bw * 0.2 },
  ]
  const rows = f.bom.map((r) => [r.group, r.item, r.size, `${r.qty} ${r.unit}`, r.length != null ? fmtLen(r.length, unit) : '', r.length != null ? (r.stock ? `${r.stock / 12}'` : 'splice') : '', r.note])
  let start = 0
  let first = true
  while (start < rows.length) {
    const top = first
      ? heading(page, 'Floor materials', bx, y, { size: 9.5, sub: `Floor rules v${f.version}. Cut lengths in ${unit === 'mm' ? 'mm' : 'inches'}; stock length in feet.`, w: bw })
      : heading(page, 'Floor materials (continued)', bx, AREA.y, { size: 9.5 })
    const r = table(page, bx, top, cols, rows, { size: 6.4, pad: 2.5, start })
    if (r.next === start) {
      if (!first) break // a row taller than a page: give up rather than loop
    }
    start = r.next
    first = false
    if (start < rows.length) page = newPage()
  }
}
