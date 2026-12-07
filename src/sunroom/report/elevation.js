/**
 * Wall sheet: exterior elevation of one wall (seen from outside, left -> right), dimensioned from
 * the layout, with a key plan, the wall facts, the panel size formula and the panel schedule.
 *
 * Drawn from layout numbers only (openings, rails, heights): nothing is measured from the drawing
 * or from the 3D model. Lites (glass, door leaf, solid fill) are drawn to the rails' fin tips as in
 * the 2D elevation; they show the layout, they are not glass or cut sizes.
 */
import { textWidth } from '../../export/pdf.js'
import { MAIN_ROLES, panelRows } from '../rows.js'
import { AREA, C, chainDim, chooseScale, fmtLen, fmtLenU, hDim, heading, keyValues, paragraph, table, TITLE_TOP, vDim } from './kit.js'
import { endText, keyPlan } from './overview.js'

const RIGHT_W = 236
const RIGHT_X = AREA.x + AREA.w - RIGHT_W

const typeLabel = (spec, id) => spec.panelTypes.find((t) => t.id === id)?.label ?? id

/** Allowance symbol and caption for a wall end. */
function allowanceOf(e, spec) {
  if (e.kind === 'house') return { sym: 'W', caption: 'House', value: spec.wallAllowance }
  if (e.cornerKind === '180') return { sym: 'P/2', caption: e.peakJoint ? 'Peak joint' : 'Joint', value: e.allowance }
  if (e.cornerKind === '45') return { sym: 'C45', caption: '45° corner', value: e.allowance }
  return { sym: 'C', caption: 'Corner', value: e.allowance }
}

/**
 * Panel size formula with this wall's numbers (only when every non-door panel shares one size).
 * Mirrors layout.js sizeRun: X = (L - A_left - A_right - doors*D - (N-1)*P) / (N - doors).
 */
export function sizeFormula(wall, spec, unit) {
  if (!wall.panels.length || wall.panelSize == null) return null
  if (wall.panels.some((p) => p.locked)) return null
  const f = (v) => fmtLen(v, unit)
  const N = wall.count
  const al = allowanceOf(wall.leftEnd, spec)
  const ar = allowanceOf(wall.rightEnd, spec)
  const d = wall.doors
  const terms = [f(wall.length), f(al.value), f(ar.value)]
  const syms = ['L', al.sym, ar.sym]
  if (d) {
    terms.push(d > 1 ? `${d} × ${f(spec.doorWidth)}` : f(spec.doorWidth))
    syms.push('D')
  }
  if (N > 1) {
    terms.push(`${N - 1} × ${f(spec.panelJoint)}`)
    syms.push('(N − 1)·P')
  }
  const den = N - d
  const head = `X = (${syms.join(' − ')}) / ${d ? '(N − doors)' : 'N'}`
  const body = `X = (${terms.join(' − ')}) / ${den} = ${f(wall.panelSize)}`
  return { head, body }
}

export function wallSheet(page, ctx, wall) {
  const { layout, unit, numbers } = ctx
  const spec = layout.spec
  const n = numbers.get(wall.index)
  const L = wall.length
  const H = Math.max(wall.topLeft, wall.topRight)
  const stretch = Math.sqrt(1 + wall.slope * wall.slope)

  // ---- rails dimensioned on the left: the leftmost panel that has each rail ----
  const railDims = []
  for (const name of ['knee', 'transom', 'door-header']) {
    const p = wall.panels.find((q) => q.rails.some((r) => r.name === name && r.fits))
    if (!p) continue
    const r = p.rails.find((x) => x.name === name)
    railDims.push({ name, z: r.bodyTop, s: p.s0, panel: p.number })
  }
  const nLeft = 1 + railDims.length

  // ---- drawing box and scale ----
  const box = { x: AREA.x, y: AREA.y, w: RIGHT_X - AREA.x - 22, h: AREA.h }
  const padL = 30 + nLeft * 40
  const padR = 64
  const padT = 34
  const padB = 96
  const sc = chooseScale(L, H, box.w - padL - padR, box.h - padT - padB)
  const k = sc.k
  ctx.scaleLabel = sc.label
  const x0 = box.x + padL + (box.w - padL - padR - L * k) / 2
  const yBase = box.y + padT + (box.h - padT - padB + H * k) / 2
  const X = (s) => x0 + s * k
  const Y = (z) => yBase - z * k

  if (!wall.buildable || !wall.panels.length) {
    page.text(`Wall ${n} (${wall.name}) is not built: ${wall.error ?? 'see the notes.'}`, box.x, box.y + 20, { size: 9, color: C.accent })
  }

  // ground
  page.line(X(0) - 18, Y(0), X(L) + 18, Y(0), { stroke: C.ink, width: 1.2 })
  for (let s = X(0) - 16; s < X(L) + 16; s += 6) page.line(s, Y(0) + 1, s - 4, Y(0) + 5, { stroke: C.faint, width: 0.4 })

  // frame (everything that is not a lite is aluminium)
  page.polygon([[X(0), Y(0)], [X(L), Y(0)], [X(L), Y(wall.topRight)], [X(0), Y(wall.topLeft)]], { fill: C.frame, stroke: C.ink2, width: 0.6 })
  // channel edges (visual): bottom channel top, top channel underside
  const chH = ctx.sections.channelBottom.bounds.maxV
  {
    const gaps = wall.bottomChannelGaps
    let s = 0
    for (const [g0, g1] of [...gaps, [L, L]]) {
      if (g0 > s) page.line(X(s), Y(chH), X(g0), Y(chH), { stroke: C.frameEdge, width: 0.4 })
      s = g1
    }
    page.line(X(0), Y(wall.topLeft - chH * stretch), X(L), Y(wall.topRight - chH * stretch), { stroke: C.frameEdge, width: 0.4 })
  }

  // lites
  for (const p of wall.panels) {
    const { rows } = panelRows(wall, p, spec)
    for (const r of rows) {
      const fill = r.role === 'solid' ? C.solid : r.role === 'door' ? C.door : C.glass
      const poly = [[X(p.s0), Y(r.z0)], [X(p.s1), Y(r.z0)], [X(p.s1), Y(r.top1)], [X(p.s0), Y(r.top0)]]
      page.polygon(poly, { fill, stroke: r.role === 'door' || r.role === 'solid' ? C.frameEdge : C.glassEdge, width: 0.4 })
      const cx = (X(p.s0) + X(p.s1)) / 2
      const yb = Y(r.z0)
      const yt = Math.max(Y(r.top0), Y(r.top1))
      const cy = (yb + Math.min(Y(r.top0), Y(r.top1))) / 2
      const wPx = X(p.s1) - X(p.s0)
      const hPx = yb - yt
      // operation marks (visual)
      if (MAIN_ROLES.includes(r.role) && p.type === 'slider') page.line(cx, yb - 2, cx, yt + 2, { stroke: C.ink2, width: 0.5, dash: [3, 2] })
      if (MAIN_ROLES.includes(r.role) && p.type === 'casement') page.polyline([[X(p.s1) - 2, yb - 2], [X(p.s0) + 2, cy], [X(p.s1) - 2, yt + 2]], { stroke: C.ink2, width: 0.5, dash: [3, 2] })
      if (r.role === 'door') page.circle(X(p.s1) - Math.min(8, wPx * 0.12), Y(36), 1.6, { fill: C.white })
      const text = MAIN_ROLES.includes(r.role) ? typeLabel(spec, p.type) : r.label
      if (hPx > 12 && textWidth(text, 6.5) + 4 < wPx) {
        page.text(text, cx, cy, { size: 6.5, color: r.role === 'door' ? C.white : C.ink2, align: 'center', baseline: 'middle' })
      }
    }
    // panel tag above the wall
    const tagY = Y(H) - 12
    page.text(`P${p.number}`, (X(p.s0) + X(p.s1)) / 2, tagY, { size: 7, font: 'bold', color: C.highlight, align: 'center', baseline: 'middle' })
  }
  // end conditions above each end
  page.text(`← ${endText(wall.leftEnd, layout)}`, X(0), Y(H) - 24, { size: 6.5, color: C.muted })
  page.text(`${endText(wall.rightEnd, layout)} →`, X(L), Y(H) - 24, { size: 6.5, color: C.muted, align: 'right' })

  // ---- dimensions ----
  if (wall.panels.length) {
    const al = allowanceOf(wall.leftEnd, spec)
    const ar = allowanceOf(wall.rightEnd, spec)
    const ps = [0]
    const segs = [{ value: fmtLen(wall.panels[0].s0, unit), caption: al.caption }]
    wall.panels.forEach((p, i) => {
      ps.push(p.s0, p.s1)
      segs.push({ value: fmtLen(p.s1 - p.s0, unit), caption: `P${p.number}${p.door ? ' door' : ''}` })
      if (i < wall.panels.length - 1) segs.push(null) // panel joint: in the note below
    })
    ps.push(L)
    segs.push({ value: fmtLen(L - wall.panels[wall.panels.length - 1].s1, unit), caption: ar.caption })
    chainDim(page, ps.map((s) => [X(s), Y(0)]), segs, [0, 1], 22)
  }
  hDim(page, { y: Y(0) + 66, x1: X(0), x2: X(L), from1: Y(0), from2: Y(0), value: fmtLen(L, unit), caption: 'Wall length (outside)' })
  if (wall.panels.length > 1) {
    page.text(`Openings are ${fmtLenU(spec.panelJoint, unit)} apart (panel joint P). Openings are body face to body face.`, X(0), Y(0) + 96, { size: 6.5, color: C.muted })
  }

  // heights: rails (inner) then the wall top at the left (outer)
  railDims.forEach((r, i) => {
    vDim(page, {
      x: X(0) - 22 - i * 40,
      y1: Y(0),
      y2: Y(r.z),
      from2: X(r.s),
      value: fmtLen(r.z, unit),
      caption: { knee: 'Knee rail', transom: 'Transom rail', 'door-header': 'Door header' }[r.name] + `\ntop of body (P${r.panel})`,
    })
  })
  vDim(page, { x: X(0) - 22 - railDims.length * 40, y1: Y(0), y2: Y(wall.topLeft), from2: X(0), value: fmtLen(wall.topLeft, unit), caption: 'Height\nat left' })
  vDim(page, { x: X(L) + 30, y1: Y(0), y2: Y(wall.topRight), from2: X(L), value: fmtLen(wall.topRight, unit), caption: 'Height\nat right' })

  // ---- right column ----
  keyPlan(page, ctx, wall, { x: RIGHT_X, y: AREA.y, w: RIGHT_W, h: 112 })
  let y = AREA.y + 120
  const slope = wall.slope
  const facts = [
    ['Wall', `Wall ${n} · ${wall.name}`],
    ['Length (outside)', fmtLenU(L, unit)],
    ['Left end', endText(wall.leftEnd, layout)],
    ['Right end', endText(wall.rightEnd, layout)],
    ['Height left / right', `${fmtLenU(wall.topLeft, unit)} / ${fmtLenU(wall.topRight, unit)}`],
    ['Top', Math.abs(slope) < 1e-9 ? 'Level' : `Raked, ${parseFloat((Math.abs(slope) * 12).toFixed(3))}" per foot, rising to the ${slope > 0 ? 'right' : 'left'}`],
    ['Panels', wall.count != null ? `${wall.count}${wall.doors ? ` (incl. ${wall.doors} door, ${fmtLenU(spec.doorWidth, unit)})` : ''}` : '–'],
  ]
  if (wall.panelSize != null) facts.push(['Panel size X', `${fmtLenU(wall.panelSize, unit)}${wall.panels.some((p) => p.locked) ? ' (unlocked panels)' : ''}`])
  y = keyValues(page, RIGHT_X, y, RIGHT_W, facts)
  const f = sizeFormula(wall, spec, unit)
  if (f) {
    y += 3
    page.text(f.head, RIGHT_X, y + 7, { size: 6.5, color: C.muted })
    y = paragraph(page, f.body, RIGHT_X, y + 9, RIGHT_W, { size: 7, font: 'bold', color: C.ink2 }).y + 2
  } else if (wall.panels.some((p) => p.locked)) {
    y = paragraph(page, 'Locked panel widths: the unlocked panels share what the locked panels and any door leave (user extension of the supplier formula).', RIGHT_X, y + 3, RIGHT_W, { size: 6.5, color: C.muted }).y
  }

  // panel schedule
  if (wall.panels.length) {
    y += 6
    const cols = [
      { header: 'P', w: 16, align: 'center', font: 'bold' },
      { header: 'Type', w: 50 },
      { header: 'Hand', w: 28, align: 'center' },
      { header: `Opening`, w: 40, align: 'right' },
      { header: 'Knee top', w: 34, align: 'right' },
      { header: 'Transom', w: 34, align: 'right' },
      { header: 'Note', w: 34 },
    ]
    const hand = (p) => `${p.left === 'T02' ? 'M' : 'F'}-${p.right === 'T02' ? 'M' : 'F'}`
    const rows = wall.panels.map((p) => {
      const notes = []
      if (p.locked) notes.push('locked')
      if (p.rails.some((r) => r.custom)) notes.push('custom')
      if (p.errors.length) notes.push('error')
      return [
        String(p.number),
        typeLabel(spec, p.type) + (p.transom ? ' 3V' : ''),
        hand(p),
        fmtLen(p.s1 - p.s0, unit),
        p.kneeTop != null ? fmtLen(p.kneeTop, unit) : '–',
        p.transomClear != null ? fmtLen(p.transomClear, unit) : '–',
        notes.join(', '),
      ]
    })
    y = table(page, RIGHT_X, y, cols, rows, { size: 6.5 }).y
    y = paragraph(page, 'Knee top: top of the knee rail body above the panel bottom. Transom: fin to fin below the top receiver. Hand: male (M) / female (F) vertical, left-right.', RIGHT_X, y + 3, RIGHT_W, {
      size: 6,
      color: C.muted,
    }).y
  }

  // notes for this wall (layout warnings / errors), as space allows
  const msgs = [
    ...layout.errors.filter((e) => e.wall === wall.index).map((e) => `Error: ${e.message}`),
    ...layout.warnings.filter((w) => w.wall === wall.index).map((w) => w.message),
  ]
  const atCorner = new Set([wall.leftEnd.vertex, wall.rightEnd.vertex])
  for (const list of [layout.straightJoints ?? [], layout.assumed ?? [], layout.studio?.peakJoints ?? []]) {
    for (const a of list) if (atCorner.has(a.vertex) && a.walls.includes(wall.index)) msgs.push(a.message)
  }
  if (msgs.length) {
    y += 6
    page.text('Notes', RIGHT_X, y + 8, { size: 7.5, font: 'bold', color: C.title })
    y += 11
    for (const m of [...new Set(msgs)]) {
      const r = paragraph(page, `• ${m}`, RIGHT_X, y, RIGHT_W, { size: 6.3, color: C.ink2, maxY: TITLE_TOP - 6 })
      y = r.y + 2
      if (r.rest) {
        page.text('(continued on the Notes sheet)', RIGHT_X, TITLE_TOP - 4, { size: 6, color: C.muted })
        break
      }
    }
  }
}
