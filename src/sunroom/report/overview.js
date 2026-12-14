/**
 * Overview sheets of the drawing set: the room in 3D with its key figures, and the dimensioned
 * floor plan with the wall schedule. Every number comes from the layout / roof result.
 */
import { textWidth } from '../../export/pdf.js'
import { wallEndpoints, wallLength } from '../../floorplan/geometry.js'
import { wallPoint } from '../layout.js'
import { AREA, C, chooseScale, dim, fmtDeg, fmtLen, fmtLenU, heading, keyValues, table, TITLE_TOP } from './kit.js'
import { bandInner, planAxes, planToPage, roofOutline, toView, viewBounds, wallQuad } from './planView.js'

const RIGHT_W = 236 // right-hand column width
const RIGHT_X = AREA.x + AREA.w - RIGHT_W

/** "Corner 90°", "House", ... for a wall end. */
export function endText(e, layout) {
  if (e.kind === 'house') return 'House (wall channel)'
  if (e.cornerKind === '180') return e.peakJoint ? 'A-frame peak joint (straight)' : 'Straight joint (180°)'
  if (e.cornerKind === '45') return '45° corner (AS35877)'
  if (e.cornerKind === '90') return 'Corner post (90°)'
  const c = layout.corners.find((x) => x.vertex === e.vertex)
  return c ? `Corner ${fmtDeg(c.angle)} (not supported)` : 'Corner'
}

export function roomFacts(ctx) {
  const { layout, roof, unit } = ctx
  const h = layout.house
  const L = (v) => fmtLenU(v, unit)
  const walls = layout.walls
  const panels = walls.reduce((s, w) => s + w.panels.length, 0)
  const doors = walls.reduce((s, w) => s + w.panels.filter((p) => p.door).length, 0)
  const rows = [
    ['System', layout.spec.name],
    ['Roof', h.style === 'studio' ? 'A-frame (gable, ridge square to the house)' : 'Studio (single slope from the house)'],
    ['Width along house', L(h.amax - h.amin)],
    ['Depth from house', L(h.depth)],
    ['Floor area (outside lines)', unit === 'mm' ? `${(Math.abs(layout.area) * 0.00064516).toFixed(2)} m²` : `${(Math.abs(layout.area) / 144).toFixed(2)} sq ft`],
  ]
  if (h.style === 'studio') {
    rows.push(['Eave height', L(h.eaveHeight)], ['Ridge height', L(h.ridgeHeight)], ['Pitch', `${parseFloat(h.pitchPerFoot.toFixed(3))}" per foot`])
  } else {
    rows.push(['Front height (low)', L(h.frontHeight)], ['Height at house', L(h.heightAtHouse)], ['Roof slope', `${parseFloat((h.slope * 12).toFixed(3))}" per foot`])
  }
  rows.push(['Walls (sunroom)', String(walls.length)], ['Panels', `${panels}${doors ? ` (${doors} door${doors > 1 ? 's' : ''})` : ''}`])
  if (roof?.panel) {
    rows.push(['Roof panels', `${roof.count} × ${L(roof.panel.width)} wide, ${L(roof.panel.length)} long, ${L(roof.panel.thickness)} deep`])
  }
  if (ctx.cutList) rows.push(['Wall frame pieces', `${ctx.cutList.rows.reduce((s, r) => s + r.qty, 0)} (cut list rules v${ctx.cutList.rulesVersion})`])
  return rows
}

/** Sheet 1: 3D views, room figures, contents (drawn later by drawContents). */
export function overviewSheet(page, ctx) {
  const { images } = ctx
  const leftW = RIGHT_X - AREA.x - 18
  const heroH = 318
  const hero = images?.[0]
  if (hero) {
    fitImage(page, hero, AREA.x, AREA.y, leftW, heroH)
    caption(page, hero.label, AREA.x, AREA.y + heroH + 2)
  } else {
    page.rect(AREA.x, AREA.y, leftW, heroH, { fill: '#f3f5f8', stroke: C.tableRule, width: 0.5 })
    page.text('3D view not available (WebGL could not render in this browser).', AREA.x + leftW / 2, AREA.y + heroH / 2, { size: 9, color: C.muted, align: 'center' })
  }
  const smallY = AREA.y + heroH + 16
  const smallH = TITLE_TOP - 14 - smallY
  const smallW = (leftW - 12) / 2
  ;(images ?? []).slice(1, 3).forEach((img, i) => {
    const x = AREA.x + i * (smallW + 12)
    fitImage(page, img, x, smallY, smallW, smallH - 10)
    caption(page, img.label, x, smallY + smallH - 9)
  })

  let y = heading(page, 'Room', RIGHT_X, AREA.y)
  y = keyValues(page, RIGHT_X, y, RIGHT_W, roomFacts(ctx))
  ctx.contentsAt = { x: RIGHT_X, y: y + 14 }
}

/** Contents list on sheet 1, once every sheet exists. entries: [{ title, page }] */
export function drawContents(page, at, entries) {
  let y = heading(page, 'Contents', at.x, at.y)
  for (const e of entries) {
    if (y > TITLE_TOP - 16) break
    page.text(e.title, at.x, y + 8, { size: 7.5, color: C.ink })
    const pn = String(e.page)
    page.text(pn, at.x + RIGHT_W, y + 8, { size: 7.5, color: C.ink, align: 'right' })
    const tw = textWidth(e.title, 7.5)
    const dotsFrom = at.x + tw + 4
    const dotsTo = at.x + RIGHT_W - textWidth(pn, 7.5) - 4
    if (dotsTo > dotsFrom) page.line(dotsFrom, y + 8, dotsTo, y + 8, { stroke: C.faint, width: 0.4, dash: [0.6, 2], cap: 1 })
    y += 11.5
  }
}

function fitImage(page, img, x, y, w, h) {
  const s = Math.min(w / img.width, h / img.height)
  const iw = img.width * s
  const ih = img.height * s
  page.image(img.handle, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih)
}
function caption(page, text, x, y) {
  if (text) page.text(text, x, y + 7, { size: 6.5, color: C.muted })
}

// ---- floor plan -------------------------------------------------------------------------------

/** Sheet 2: dimensioned floor plan + wall schedule. */
export function planSheet(page, ctx) {
  const { layout, roof, unit, numbers } = ctx
  const plan = layout.planRef
  const spec = layout.spec
  const axes = planAxes(layout)
  const roofO = roofOutline(layout, roof)
  const pts = [...plan.vertices, ...(roofO?.outline ?? [])].map((p) => toView(axes, p))
  const b = viewBounds(pts)
  const box = { x: AREA.x, y: AREA.y + 6, w: RIGHT_X - AREA.x - 24, h: AREA.h - 6 }
  // room for the dimensions all round (two tiers)
  const pad = 78
  const sc = chooseScale(b.maxX - b.minX, b.maxY - b.minY, box.w - 2 * pad, box.h - 2 * pad)
  const P = planToPage(axes, b, sc.k, box)
  ctx.scaleLabel = sc.label

  // house: hatched band outside the house wall
  const hi = layout.house.index
  {
    const [a, c] = wallEndpoints(plan, hi)
    const out = { x: -layout.house.eout.x, y: -layout.house.eout.y }
    const t = 14 / sc.k // 14 points deep
    const q = [a, c, { x: c.x + out.x * t, y: c.y + out.y * t }, { x: a.x + out.x * t, y: a.y + out.y * t }].map(P)
    page.save()
    page.polygon(q, { fill: C.house })
    page.clip(q.map((p, i) => [i ? 'L' : 'M', ...p]).concat([['Z']]))
    const [x0, y0] = q[0]
    for (let i = -40; i < 80; i++) page.line(x0 + i * 6 - 80, y0 + 80, x0 + i * 6 + 80, y0 - 80, { stroke: '#b5ab96', width: 0.4 })
    page.restore()
    page.line(...P(a), ...P(c), { stroke: C.ink, width: 1 })
    const m = P({ x: (a.x + c.x) / 2 + out.x * t * 0.5, y: (a.y + c.y) / 2 + out.y * t * 0.5 })
    const ang = (Math.atan2(-(P(c)[1] - P(a)[1]), P(c)[0] - P(a)[0]) * 180) / Math.PI
    const angR = ang > 90 ? ang - 180 : ang < -90 ? ang + 180 : ang
    page.text('HOUSE WALL', m[0], m[1], { size: 6.5, font: 'bold', color: '#6b5f45', align: 'center', baseline: 'middle', angle: angR })
  }

  // roof outline (overhangs) and ridge
  if (roofO) {
    page.polygon(roofO.outline.map(P), { stroke: C.ext, width: 0.6, dash: [5, 3] })
    if (roofO.ridge) page.line(...P(roofO.ridge[0]), ...P(roofO.ridge[1]), { stroke: C.ext, width: 0.6, dash: [8, 2, 1.5, 2] })
  }

  // wall band: frame, openings by type
  const depth = layout.spec && ctx.sections ? ctx.sections.channelBottom.bounds.maxU : 4.4
  const inner = bandInner(plan, layout, depth)
  const outer = plan.vertices
  page.path(
    [...outer.map((p, i) => [i ? 'L' : 'M', ...P(p)]), ['Z'], ...inner.map((p, i) => [i ? 'L' : 'M', ...P(p)]), ['Z']],
    { fill: C.frame, evenOdd: true },
  )
  for (const w of layout.walls) {
    if (!w.buildable) {
      const q = wallQuad(w, 0, w.length, 0, depth).map(P)
      page.polygon(q, { fill: '#f6d5d5', stroke: C.accent, width: 0.6, dash: [2, 2] })
      continue
    }
    for (const p of w.panels) {
      const fill = p.door ? C.white : p.type === 'solid' ? C.solid : C.glass
      page.polygon(wallQuad(w, p.s0, p.s1, 0.6, depth - 0.6).map(P), { fill, stroke: p.door ? C.ext : null, width: 0.3 })
      // panel number inside the room, if it fits
      if ((p.s1 - p.s0) * sc.k > 16) {
        const at = P(wallPoint(w, (p.s0 + p.s1) / 2, depth + 7 / sc.k))
        page.text(p.door ? `P${p.number} door` : `P${p.number}`, at[0], at[1], { size: 6, color: C.ink2, align: 'center', baseline: 'middle' })
      }
    }
  }
  page.polygon(outer.map(P), { stroke: C.ink, width: 1 })

  // wall dimensions (outside), wall names (inside)
  const centre = (() => {
    const vs = outer.map(P)
    return [vs.reduce((s, p) => s + p[0], 0) / vs.length, vs.reduce((s, p) => s + p[1], 0) / vs.length]
  })()
  plan.walls.forEach((pw, i) => {
    const [a, c] = wallEndpoints(plan, i)
    const pa = P(a)
    const pc = P(c)
    const mid = [(pa[0] + pc[0]) / 2, (pa[1] + pc[1]) / 2]
    let outDir = [mid[0] - centre[0], mid[1] - centre[1]]
    const lw = layout.walls.find((x) => x.index === i)
    if (lw) {
      const o = toView(axes, { x: -lw.inward.x, y: -lw.inward.y })
      outDir = [o.x, o.y]
    } else if (pw.house) {
      const o = toView(axes, { x: -layout.house.eout.x, y: -layout.house.eout.y })
      outDir = [-o.x, -o.y] // house wall: dimension inside the room
    }
    const caption = pw.house ? 'House wall' : lw ? `Wall ${numbers.get(i)} · ${lw.name}` : 'Wall'
    dim(page, pa, pc, outDir, pw.house ? 30 : 26, { value: fmtLen(wallLength(plan, i), unit), caption })
  })

  // overall width / depth when no wall already gives them
  {
    const h = layout.house
    const lens = plan.walls.map((_, i) => wallLength(plan, i))
    const has = (v) => lens.some((l) => Math.abs(l - v) < 1e-6)
    const vb = viewBounds(outer.map((p) => toView(axes, p)))
    if (!has(h.amax - h.amin)) {
      dim(page, P.view(vb.minX, vb.maxY), P.view(vb.maxX, vb.maxY), [0, 1], 84, { value: fmtLen(h.amax - h.amin, unit), caption: 'Overall width' })
    }
    if (!has(h.depth)) {
      dim(page, P.view(vb.maxX, vb.minY), P.view(vb.maxX, vb.maxY), [1, 0], 84, { value: fmtLen(h.depth, unit), caption: 'Overall depth', horizontalText: true })
    }
  }

  // corner angles other than 90°
  for (const c of layout.corners) {
    if (Math.abs(c.angle - 90) < 1e-4) continue
    const p = P(c.point)
    const d = [centre[0] - p[0], centre[1] - p[1]]
    const L = Math.hypot(...d) || 1
    const at = [p[0] + (d[0] / L) * 26, p[1] + (d[1] / L) * 26]
    page.text(fmtDeg(c.angle), at[0], at[1], { size: 7, font: 'bold', color: c.supported ? C.ink2 : C.accent, align: 'center', baseline: 'middle' })
  }

  // legend + schedule (right column)
  let y = heading(page, 'Walls', RIGHT_X, AREA.y)
  const cols = [
    { header: '#', w: 16, align: 'center' },
    { header: 'Wall', w: 58 },
    { header: `Length (${unit})`, w: 46, align: 'right' },
    { header: 'Panels', w: 30, align: 'center' },
    { header: `Height L / R`, w: 86, align: 'right' },
  ]
  const rows = ctx.ordered.map((w) => [
    String(numbers.get(w.index)),
    w.name,
    fmtLen(w.length, unit),
    w.count != null ? String(w.count) : '–',
    `${fmtLen(w.topLeft, unit)} / ${fmtLen(w.topRight, unit)}`,
  ])
  y = table(page, RIGHT_X, y, cols, rows).y + 12

  if (roof?.panel) {
    y = heading(page, 'Roof panels', RIGHT_X, y)
    const L = (v) => fmtLenU(v, unit)
    const ov = roof.overhang
    y = keyValues(page, RIGHT_X, y, RIGHT_W, [
      ['Type', roof.panel.typeLabel],
      ['Panels', `${roof.count}${roof.runs > 1 ? ` (${roof.runs} runs of ${roof.panels.length})` : ''}`],
      ['Width / length / depth', `${L(roof.panel.width)} / ${L(roof.panel.length)} / ${L(roof.panel.thickness)}`],
      ['Overhangs L / R / front', `${L(ov.left)} / ${L(ov.right)} / ${L(ov.front)}`],
      ...(roof.remainder > 1e-6 ? [['Partial panel', `${L(roof.remainder)} (${roof.fillUsed ?? roof.fill})`]] : []),
    ]) + 12
  }

  y = heading(page, 'Legend', RIGHT_X, y)
  const sw = (fill, text, opts = {}) => {
    page.rect(RIGHT_X, y + 1, 16, 8, { fill, stroke: C.ext, width: 0.3, ...opts })
    page.text(text, RIGHT_X + 22, y + 8, { size: 7, color: C.ink })
    y += 12
  }
  sw(C.frame, 'Wall frame (channel depth)')
  sw(C.glass, 'Glazed panel opening')
  sw(C.solid, 'Solid panel')
  sw(C.white, 'Door opening (no bottom channel)')
  if (roofO) {
    page.line(RIGHT_X, y + 5, RIGHT_X + 16, y + 5, { stroke: C.ext, width: 0.6, dash: [5, 3] })
    page.text('Roof outline incl. overhangs', RIGHT_X + 22, y + 8, { size: 7, color: C.ink })
    y += 12
  }
  page.text('Wall lengths are outside lines (overall dimensions).', RIGHT_X, y + 10, { size: 6.5, color: C.muted })
  page.text(`Wall n = elevation sheet "Wall n", seen from outside.`, RIGHT_X, y + 19, { size: 6.5, color: C.muted })
}

/**
 * Key plan for an elevation sheet: the room outline, the house wall, and the wall shown,
 * highlighted, with a "view" arrow from outside.
 */
export function keyPlan(page, ctx, wall, box) {
  const { layout } = ctx
  const plan = layout.planRef
  const axes = planAxes(layout)
  const pts = plan.vertices.map((p) => toView(axes, p))
  const b = viewBounds(pts)
  const pad = 22
  const k = Math.min((box.w - 2 * pad) / Math.max(1, b.maxX - b.minX), (box.h - 2 * pad) / Math.max(1, b.maxY - b.minY))
  const P = planToPage(axes, b, k, box)
  page.rect(box.x, box.y, box.w, box.h, { stroke: C.tableRule, width: 0.4 })
  page.polygon(plan.vertices.map(P), { fill: '#eef1f4', stroke: C.ext, width: 0.6 })
  const [ha, hb] = wallEndpoints(plan, layout.house.index)
  page.line(...P(ha), ...P(hb), { stroke: '#8c7f62', width: 3 })
  for (const w of layout.walls) {
    const [a, c] = [w.origin, w.end]
    const pa = P(a)
    const pc = P(c)
    const me = w.index === wall.index
    page.line(...pa, ...pc, { stroke: me ? C.highlight : C.ext, width: me ? 3 : 0.8 })
    const mid = [(pa[0] + pc[0]) / 2, (pa[1] + pc[1]) / 2]
    const o = toView(axes, { x: -w.inward.x, y: -w.inward.y })
    const n = ctx.numbers.get(w.index)
    if (me) {
      // arrow from outside toward the wall
      const tip = [mid[0] + o.x * 5, mid[1] + o.y * 5]
      const tail = [mid[0] + o.x * 19, mid[1] + o.y * 19]
      page.line(...tail, ...tip, { stroke: C.highlight, width: 1 })
      const dx = tip[0] - tail[0]
      const dy = tip[1] - tail[1]
      const L = Math.hypot(dx, dy)
      const u = [dx / L, dy / L]
      page.polygon([tip, [tip[0] - u[0] * 5 - u[1] * 2.5, tip[1] - u[1] * 5 + u[0] * 2.5], [tip[0] - u[0] * 5 + u[1] * 2.5, tip[1] - u[1] * 5 - u[0] * 2.5]], { fill: C.highlight })
    } else {
      const at = [mid[0] + o.x * 9, mid[1] + o.y * 9]
      page.text(String(n), at[0], at[1], { size: 6, color: C.muted, align: 'center', baseline: 'middle' })
    }
  }
  page.text('Key plan', box.x + 4, box.y + 9, { size: 6.5, font: 'bold', color: C.muted })
  page.text('house at top', box.x + box.w - 4, box.y + 9, { size: 6, color: C.faint, align: 'right' })
}
