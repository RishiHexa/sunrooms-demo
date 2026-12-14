/**
 * Parts sheets of the drawing set:
 *   - profile catalogue: every die used in this room, drawn to scale from its section loops, with
 *     its overall size, where it is used, how it connects, and the quantity / length in this room;
 *   - connection details: assembled sections through real places in this room (a panel joint, a
 *     corner, a house end, a straight joint, a vertical wall section), built from the same member
 *     placements as the 3D model and the cut list, with the allowances that join them dimensioned.
 *
 * The glass drawn in the details is indicative (no GF50 glazing data exists); the metal is die data.
 */
import { panelTopAt, wallPoint, wallTopAt } from '../layout.js'
import { panelRows } from '../rows.js'
import { computeGlassStops } from '../glassStops.js'
import { AREA, breakLine, C, chooseScale, dim, fmtLen, fmtLenU, heading, keyValues, leader, levelMark, paragraph } from './kit.js'
import { CATALOGUE, planPoint, profileBounds, profilePath, ROOF_CATALOGUE, wallCut } from './profiles.js'

const RIGHT_W = 236
const RIGHT_X = AREA.x + AREA.w - RIGHT_W

const V3 = (x, y, z = 0) => ({ x, y, z })
const UP = V3(0, 0, 1)

// ==== profile catalogue ==========================================================================

/** Catalogue entries for this room: wall parts used by the cut list, then the roof edge members. */
export function catalogueFor(ctx) {
  const used = new Set((ctx.cutList?.rows ?? []).map((r) => r.part))
  const out = CATALOGUE.filter((c) => ctx.sections[c.section] && (ctx.cutList ? used.has(c.part) : true))
  if (ctx.layout.ok) out.push(...ROOF_CATALOGUE.filter((c) => ctx.sections[c.section]))
  return out
}

/** Quantity and total running length of a part in this room's cut list. */
function partTotals(cutList, part) {
  const rows = (cutList?.rows ?? []).filter((r) => r.part === part)
  return { qty: rows.reduce((s, r) => s + r.qty, 0), length: rows.reduce((s, r) => s + r.qty * r.runningLength, 0) }
}

const CARD_SCALE = { n: 2, k: 36 } // 1:2 on paper

/** One catalogue sheet: up to four cards (2 x 2). */
export function catalogueSheet(page, ctx, entries) {
  const gap = 14
  const w = (AREA.w - gap) / 2
  const h = (AREA.h - gap) / 2
  entries.forEach((e, i) => {
    const x = AREA.x + (i % 2) * (w + gap)
    const y = AREA.y + Math.floor(i / 2) * (h + gap)
    card(page, ctx, e, { x, y, w, h })
  })
  ctx.scaleLabel = `1:${CARD_SCALE.n}`
}

function card(page, ctx, e, box) {
  const { unit } = ctx
  const sec = ctx.sections[e.section]
  page.rect(box.x, box.y, box.w, box.h, { stroke: C.tableRule, width: 0.5 })
  // drawing region (left), text (right)
  const dw = 214
  const region = { x: box.x + 8, y: box.y + 8, w: dw - 8, h: box.h - 16 }
  const b = profileBounds(sec)
  const W = b.maxU - b.minU
  const Hh = b.maxV - b.minV
  let k = CARD_SCALE.k
  if (W * k > region.w - 34 || Hh * k > region.h - 40) k = Math.min((region.w - 34) / W, (region.h - 40) / Hh) // never for the current dies
  const ox = region.x + (region.w - 30 - W * k) / 2
  const oy = region.y + 6 + (region.h - 40 - Hh * k) / 2
  const map = (u, v) => [ox + (u - b.minU) * k, oy + (b.maxV - v) * k]
  page.path(profilePath(sec.loops, map), { fill: C.profile, stroke: C.profileEdge, width: 0.6, evenOdd: true })
  // overall size
  const xL = map(b.minU, 0)[0]
  const xR = map(b.maxU, 0)[0]
  const yT = map(0, b.maxV)[1]
  const yB = map(0, b.minV)[1]
  const hd = (vv) => fmtLen(vv, unit)
  dim(page, [xL, yB], [xR, yB], [0, 1], 12, { value: hd(W), caption: e.view === 'plan' ? 'along the wall' : 'depth' })
  dim(page, [xR, yT], [xR, yB], [1, 0], 12, { value: hd(Hh), caption: e.view === 'plan' ? 'depth' : 'height', horizontalText: true })
  // exterior side marker
  if (e.view === 'plan') page.text('EXTERIOR: bottom of the drawing', region.x, region.y + region.h - 2, { size: 5.5, color: C.faint })
  else if (e.view === 'wall') page.text('EXTERIOR: left of the drawing', region.x, region.y + region.h - 2, { size: 5.5, color: C.faint })
  else page.text('roof section, as captured', region.x, region.y + region.h - 2, { size: 5.5, color: C.faint })

  // text
  const tx = box.x + dw + 6
  const tw = box.w - dw - 14
  let y = box.y + 10
  page.text(e.part, tx, y + 12, { size: 13, font: 'bold', color: C.title })
  y += 17
  page.text(e.name, tx, y + 9, { size: 8.5, font: 'bold', color: C.ink })
  y += 13
  y = paragraph(page, `Overall ${hd(W)} × ${hd(Hh)} ${unit === 'mm' ? 'mm' : 'in'}`, tx, y, tw, { size: 7, color: C.muted }).y + 2
  page.text('Used as', tx, y + 7, { size: 7, font: 'bold', color: C.ink2 })
  y += 9
  for (const u of e.uses) y = paragraph(page, `• ${u}`, tx, y, tw, { size: 6.8, color: C.ink }).y
  y += 3
  page.text('Connects', tx, y + 7, { size: 7, font: 'bold', color: C.ink2 })
  y += 9
  y = paragraph(page, e.connects, tx, y, tw, { size: 6.8, color: C.ink, maxY: box.y + box.h - 34 }).y + 4
  // this room
  const t = partTotals(ctx.cutList, e.part)
  const roomLine = e.view === 'roof' ? 'Not in the cut list yet (roof).' : t.qty ? `${t.qty} piece${t.qty > 1 ? 's' : ''}, ${fmtLenU(t.length, unit)} running length in total` : 'Not used in this room.'
  page.rect(tx - 3, box.y + box.h - 30, tw + 6, 22, { fill: '#f3f5f8' })
  page.text('In this room', tx, box.y + box.h - 21, { size: 6.5, font: 'bold', color: C.muted })
  page.text(roomLine, tx, box.y + box.h - 12, { size: 6.8, color: C.ink })
  page.text(`Die data: ${sec.source ?? e.section}`, box.x + 8, box.y + box.h - 3, { size: 5, color: C.faint })
}

// ==== member placements in plan (vertical members) =============================================

/**
 * Every vertical member of the room as a plan section: walls' panel verticals and wall channels,
 * corner posts / skins, vertical glass stops. Same origins, axes and mirrors as build3d.js.
 */
export function planMembers(layout, sections, stops) {
  const spec = layout.spec
  const out = []
  const add = (part, label, sub, loops, origin, ex, ey, mirrorU, wall) => out.push({ part, label, sub, loops, pl: { origin, ex, ey }, mirrorU, wall })
  for (const w of layout.walls) {
    if (!w.buildable) continue
    for (const p of w.panels) {
      add('T02', 'T02 Male', `P${p.number} left vertical`, sections.maleLeft.loops, wallPoint(w, p.s0 - spec.maleBody, 0), w.right, w.inward, false, w.index)
      if (p.right === 'T02') add('T02', 'T02 Male', `P${p.number} right vertical`, sections.maleLeft.loops, wallPoint(w, p.s1 + spec.maleBody, 0), w.right, w.inward, true, w.index)
      else add('T03', 'T03 Female', `P${p.number} right vertical`, sections.femaleRight.loops, wallPoint(w, p.s1 + spec.femaleBody, 0), w.right, w.inward, false, w.index)
    }
    for (const which of ['left', 'right']) {
      const e = which === 'left' ? w.leftEnd : w.rightEnd
      if (e.kind !== 'house') continue
      add('T01', 'T01 Wall channel', 'on the house wall', sections.wallChannelRight.loops, wallPoint(w, which === 'left' ? 0 : w.length, 0), w.right, w.inward, which === 'left', w.index)
    }
  }
  for (const c of layout.corners) {
    if (!c.supported || c.kind === '180') continue
    const wb = layout.walls.find((x) => x.index === c.wallRight)
    const wa = layout.walls.find((x) => x.index === c.wallLeft)
    if (!wb?.buildable || !wa?.buildable) continue
    if (c.kind === '45') {
      add('AS35877', 'AS35877 45° skin', null, sections.cornerSkin45.loops, c.point, wb.right, wb.inward, false, null)
      add('Clip45', 'Clip45 inside clip', 'no die number (A45-2)', sections.cornerClip45.loops, c.point, wb.right, wb.inward, false, null)
    } else {
      add('CornerPost', 'Corner post', null, sections.cornerPost.loops, c.point, wb.right, wb.inward, false, null)
      add('InsideCorner', 'Inside corner', null, sections.insideCorner.loops, c.point, wb.right, wb.inward, false, null)
    }
  }
  for (const g of stops) {
    const m = g.member
    if (Math.abs(m.t.z) < 0.999) continue
    add('ACE-339', 'ACE-339 Glass stop', null, m.loops, m.origin, m.ex, m.ey, !!m.mirrorU, g.wall)
  }
  return out
}

// ==== connection details =========================================================================

/** The details this room can show, in order. Each: { key, title, kind: 'plan' | 'wall', ... }. */
export function detailsFor(ctx) {
  const { layout } = ctx
  const spec = layout.spec
  const walls = layout.walls.filter((w) => w.buildable && w.panels.length)
  const out = []
  const glassDepth = () => {
    const minU = ctx.sections.glassStop.bounds.minU
    return [minU - 0.75, minU]
  }

  // A: panel joint
  const wj = walls.find((w) => w.panels.length >= 2 && w.panels.some((p, i) => i < w.panels.length - 1 && !p.door && !w.panels[i + 1].door)) ?? walls.find((w) => w.panels.length >= 2)
  if (wj) {
    const i = Math.max(0, wj.panels.findIndex((p, j) => j < wj.panels.length - 1 && !p.door && !wj.panels[j + 1].door))
    const p = wj.panels[i]
    const q = wj.panels[i + 1]
    out.push({
      key: 'joint',
      kind: 'plan',
      title: 'Panel joint — plan section',
      where: `${wj.name} wall (Wall ${ctx.numbers.get(wj.index)}), between P${p.number} and P${q.number}`,
      frame: { origin: wallPoint(wj, p.s1, 0), ex: wj.right, ey: wj.inward },
      window: { u0: -2.6, u1: q.s0 - p.s1 + 2.6, v0: -1.3, v1: 5.4 },
      dims: [{ a: wallPoint(wj, p.s1, 0), b: wallPoint(wj, q.s0, 0), side: { x: -wj.inward.x, y: -wj.inward.y }, dist: 26, value: fmtLen(q.s0 - p.s1, ctx.unit), caption: 'Panel joint P' }],
      text:
        'The right vertical of one panel (female T03) takes the left vertical of the next (male T02). The two openings, measured body face to body face, are the panel joint P apart. Glass stops clip to the vertical faces on each side.',
      values: [
        ['Panel joint P', fmtLenU(spec.panelJoint, ctx.unit)],
        ['Male body (T02)', fmtLenU(spec.maleBody, ctx.unit)],
        ['Female body (T03)', fmtLenU(spec.femaleBody, ctx.unit)],
        ['Fin height', fmtLenU(spec.finHeight, ctx.unit)],
      ],
      glass: [p, q].filter((x) => !x.door && x.type !== 'solid').map((x) => ({ wall: wj, s0: x.s0, s1: x.s1, d: glassDepth() })),
    })
  }

  // B: corners (first 90° and first 45°)
  for (const kind of ['90', '45']) {
    const c = layout.corners.find((x) => x.kind === kind && x.supported)
    if (!c) continue
    const wb = layout.walls.find((x) => x.index === c.wallRight)
    const wa = layout.walls.find((x) => x.index === c.wallLeft)
    if (!wb?.buildable || !wa?.buildable || !wb.panels.length || !wa.panels.length) continue
    const pb = wb.panels[0]
    const pa = wa.panels[wa.panels.length - 1]
    const frame = { origin: c.point, ex: wb.right, ey: wb.inward }
    const pts = [c.point, wallPoint(wb, pb.s0 + 2.4, 0), wallPoint(wb, pb.s0 + 2.4, 5.2), wallPoint(wa, pa.s1 - 2.4, 0), wallPoint(wa, pa.s1 - 2.4, 5.2), wallPoint(wa, wa.length, 5.5), wallPoint(wb, 0, 5.5)]
    const uv = pts.map((p) => toFrame(frame, p))
    const win = { u0: Math.min(...uv.map((p) => p.u)) - 1.2, u1: Math.max(...uv.map((p) => p.u)) + 0.6, v0: Math.min(...uv.map((p) => p.v)) - 1.2, v1: Math.max(...uv.map((p) => p.v)) + 0.6 }
    const names = `${wa.name} / ${wb.name}`
    const is45 = kind === '45'
    out.push({
      key: `corner${kind}`,
      kind: 'plan',
      title: is45 ? '45° corner — plan section' : 'Corner — plan section',
      where: `${names} corner (Walls ${ctx.numbers.get(wa.index)} and ${ctx.numbers.get(wb.index)})`,
      frame,
      window: win,
      dims: [
        { a: c.point, b: wallPoint(wb, pb.s0, 0), side: { x: -wb.inward.x, y: -wb.inward.y }, dist: 30, value: fmtLen(pb.s0, ctx.unit), caption: is45 ? 'Allowance C45' : 'Allowance C' },
        { a: wallPoint(wa, pa.s1, 0), b: c.point, side: { x: -wa.inward.x, y: -wa.inward.y }, dist: 30, value: fmtLen(wa.length - pa.s1, ctx.unit), caption: is45 ? 'Allowance C45' : 'Allowance C' },
      ],
      text: is45
        ? 'At a 45° corner (135° between the walls) the AS35877 skin and the inside clip take the male verticals of both walls. The allowance from the outside corner to the first opening is ASSUMED (A45-1): measured from the supplier assembly drawing, not given by the supplier.'
        : 'The corner post takes the male vertical of the last panel of one wall and of the first panel of the next; the inside corner closes the room side. The corner allowance C runs from the outside corner (the plan corner) to the first opening on each wall.',
      values: is45
        ? [['Allowance C45 (A45-1)', fmtLenU(spec.corner45.allowance, ctx.unit)], ['Corner angle', '135° (45° turn)']]
        : [['Corner allowance C', fmtLenU(spec.cornerAllowance, ctx.unit)], ['Corner post', `${fmtLenU(ctx.sections.cornerPost.bounds.maxU - ctx.sections.cornerPost.bounds.minU, ctx.unit)} square`]],
      glass: [
        ...(pb.door || pb.type === 'solid' ? [] : [{ wall: wb, s0: pb.s0, s1: pb.s1, d: glassDepth() }]),
        ...(pa.door || pa.type === 'solid' ? [] : [{ wall: wa, s0: pa.s0, s1: pa.s1, d: glassDepth() }]),
      ],
    })
  }

  // C: house connection
  const wh = walls.find((w) => w.leftEnd.kind === 'house' || w.rightEnd.kind === 'house')
  if (wh) {
    const left = wh.leftEnd.kind === 'house'
    const p = left ? wh.panels[0] : wh.panels[wh.panels.length - 1]
    const sHouse = left ? 0 : wh.length
    const sOpen = left ? p.s0 : p.s1
    const frame = { origin: wallPoint(wh, sHouse, 0), ex: wh.right, ey: wh.inward }
    const span = Math.abs(sOpen - sHouse) + 2.6
    out.push({
      key: 'house',
      kind: 'plan',
      title: 'House connection — plan section',
      where: `${wh.name} wall (Wall ${ctx.numbers.get(wh.index)}), ${left ? 'left' : 'right'} end at the house`,
      frame,
      window: left ? { u0: -3.2, u1: span, v0: -1.3, v1: 5.4 } : { u0: -span, u1: 3.2, v0: -1.3, v1: 5.4 },
      house: left ? { u0: -10, u1: 0 } : { u0: 0, u1: 10 },
      dims: [{ a: wallPoint(wh, Math.min(sHouse, sOpen), 0), b: wallPoint(wh, Math.max(sHouse, sOpen), 0), side: { x: -wh.inward.x, y: -wh.inward.y }, dist: 26, value: fmtLen(Math.abs(sOpen - sHouse), ctx.unit), caption: 'House allowance W' }],
      text: 'The wall channel (T01) is fixed to the house wall; the male vertical of the panel next to the house enters it. The house allowance W runs from the house line to the first opening. Wall channels are cut at the top seat line like the panel verticals.',
      values: [['House allowance W', fmtLenU(spec.wallAllowance, ctx.unit)]],
      glass: p.door || p.type === 'solid' ? [] : [{ wall: wh, s0: p.s0, s1: p.s1, d: glassDepth() }],
    })
  }

  // D: straight joint (180°)
  const sj = layout.corners.find((x) => x.kind === '180')
  if (sj) {
    const wb = layout.walls.find((x) => x.index === sj.wallRight)
    const wa = layout.walls.find((x) => x.index === sj.wallLeft)
    if (wb?.buildable && wa?.buildable && wb.panels.length && wa.panels.length) {
      const pa = wa.panels[wa.panels.length - 1]
      const pb = wb.panels[0]
      const gapA = wa.length - pa.s1
      out.push({
        key: 'straight',
        kind: 'plan',
        title: `${sj.peakJoint ? 'A-frame peak' : 'Straight'} joint — plan section`,
        where: `${wa.name} / ${wb.name} (Walls ${ctx.numbers.get(wa.index)} and ${ctx.numbers.get(wb.index)})`,
        frame: { origin: sj.point, ex: wb.right, ey: wb.inward },
        window: { u0: -gapA - 2.6, u1: pb.s0 + 2.6, v0: -1.3, v1: 5.4 },
        dims: [{ a: wallPoint(wa, pa.s1, 0), b: wallPoint(wb, pb.s0, 0), side: { x: -wb.inward.x, y: -wb.inward.y }, dist: 26, value: fmtLen(gapA + pb.s0, ctx.unit), caption: 'Panel joint P' }],
        text: `Two walls in line are joined like two panels of one wall (ASSUMED S180-1..3): the first wall ends with a female vertical that takes the next wall's first male; no post. The joint is centred on the plan corner (P/2 each side). Channels are separate pieces, cut square and butted at the joint.${sj.peakJoint ? ' On an A-frame roof this is the peak joint (AF-3).' : ''}`,
        values: [['Panel joint P', fmtLenU(spec.panelJoint, ctx.unit)], ['Each wall (P/2)', fmtLenU(spec.straightJoint.allowance, ctx.unit)]],
        glass: [
          ...(pa.door || pa.type === 'solid' ? [] : [{ wall: wa, s0: pa.s0, s1: pa.s1, d: glassDepth() }]),
          ...(pb.door || pb.type === 'solid' ? [] : [{ wall: wb, s0: pb.s0, s1: pb.s1, d: glassDepth() }]),
        ],
      })
    }
  }

  // E: vertical wall section through a window panel (3V preferred, so the transom shows)
  const cands = walls.flatMap((w) => w.panels.filter((p) => p.bottomReceiver && p.rails.some((r) => r.name === 'knee' && r.fits) && p.type !== 'solid').map((p) => ({ w, p })))
  const pick = cands.find((c) => c.p.transom && c.p.rails.every((r) => r.fits)) ?? cands.find((c) => Math.abs(c.w.slope) < 1e-9) ?? cands[0]
  if (pick) {
    out.push({
      key: 'section',
      kind: 'wall',
      title: 'Wall section — through a panel',
      where: `${pick.w.name} wall (Wall ${ctx.numbers.get(pick.w.index)}), P${pick.p.number} (${pick.p.transom ? '3V' : '2V'}), cut at mid-width`,
      wall: pick.w,
      panel: pick.p,
      s: (pick.p.s0 + pick.p.s1) / 2,
      text:
        'Bottom to top: bottom channel (T05) on the floor; bottom receiver (T02) seated on the channel; knee rail (T04); a transom rail on a 3V panel; top receiver (T02) under the top channel (T05). Glass stops (ACE-339) clip to the receiver and rail faces around each lite. Parts of the height are left out (break lines); the levels give the true heights.',
      values: [
        ['Seat line (receiver leg tips)', fmtLenU(spec.seatBottom, ctx.unit)],
        ['Knee rail, top of body', `${fmtLenU(spec.kneeRailTopAbovePanelBottom, ctx.unit)} above the panel bottom`],
        ['Transom (3V)', `fin ${fmtLenU(spec.transomClearFin, ctx.unit)} below the top receiver fin`],
        ['Levels', 'above the underside of the bottom channel, at the cut'],
      ],
    })
  }
  return out
}

function toFrame(frame, p) {
  const dx = p.x - frame.origin.x
  const dy = p.y - frame.origin.y
  return { u: dx * frame.ex.x + dy * frame.ex.y, v: dx * frame.ey.x + dy * frame.ey.y }
}

/** One connection detail on its own sheet: drawing on the left, description on the right. */
export function detailSheet(page, ctx, d, letter) {
  const box = { x: AREA.x, y: AREA.y + 34, w: RIGHT_X - AREA.x - 22, h: AREA.h - 34 }
  page.text(`${letter}`, AREA.x, AREA.y + 14, { size: 15, font: 'bold', color: C.highlight })
  page.text(d.title, AREA.x + 20, AREA.y + 13, { size: 11, font: 'bold', color: C.title })
  page.text(d.where, AREA.x + 20, AREA.y + 25, { size: 7.5, color: C.muted })
  if (d.kind === 'plan') planDetail(page, ctx, d, box)
  else wallSectionDetail(page, ctx, d, box)

  // right column: what it shows, key values
  let y = heading(page, 'How it connects', RIGHT_X, AREA.y)
  y = paragraph(page, d.text, RIGHT_X, y, RIGHT_W, { size: 7.5, color: C.ink }).y + 8
  y = heading(page, 'Values', RIGHT_X, y)
  y = keyValues(page, RIGHT_X, y, RIGHT_W, d.values) + 8
  page.text(`Scale ${ctx.scaleLabel} on Letter at 100%.`, RIGHT_X, y + 8, { size: 6.5, color: C.muted })
  page.text('Metal: supplier die sections. Glass: indicative only.', RIGHT_X, y + 17, { size: 6.5, color: C.muted })
}

function planDetail(page, ctx, d, box) {
  const W = d.window.u1 - d.window.u0
  const Hh = d.window.v1 - d.window.v0
  // page direction of each dimension's side; a side dimension pushes that side's labels outward
  const sideOf = (dd) => {
    const f = toFrame({ origin: { x: 0, y: 0 }, ex: d.frame.ex, ey: d.frame.ey }, dd.side)
    return [f.u, -f.v]
  }
  const dimLeft = d.dims.some((dd) => sideOf(dd)[0] < -0.5)
  const dimRight = d.dims.some((dd) => sideOf(dd)[0] > 0.5)
  const DIMW = 44
  const leadL = 92 + (dimLeft ? DIMW : 0)
  const leadR = 92 + (dimRight ? DIMW : 0)
  const sc = chooseScale(W, Hh, box.w - leadL - leadR, box.h - 70, [1, 2, 3, 4, 6])
  ctx.scaleLabel = sc.label
  const k = sc.k
  const ox = box.x + leadL + (box.w - leadL - leadR - W * k) / 2
  const oy = box.y + 10 + (box.h - 70 - Hh * k) / 2
  const pageOf = (p) => {
    const f = toFrame(d.frame, p)
    return [ox + (f.u - d.window.u0) * k, oy + (d.window.v1 - f.v) * k]
  }
  const clip = { x: ox, y: oy, w: W * k, h: Hh * k }
  page.save()
  page.clipRect(clip.x, clip.y, clip.w, clip.h)
  // house
  if (d.house) {
    const P = (u, v) => [ox + (u - d.window.u0) * k, oy + (d.window.v1 - v) * k]
    const q = [P(d.house.u0, d.window.v0), P(d.house.u1, d.window.v0), P(d.house.u1, d.window.v1), P(d.house.u0, d.window.v1)]
    page.polygon(q, { fill: C.house })
    page.save()
    page.clip([['M', ...q[0]], ['L', ...q[1]], ['L', ...q[2]], ['L', ...q[3]], ['Z']])
    for (let i = -60; i < 60; i++) page.line(q[0][0] + i * 8, q[0][1], q[0][0] + i * 8 + 300, q[0][1] - 300, { stroke: '#b5ab96', width: 0.4 })
    page.restore()
    const hx = P(0, 0)[0]
    page.line(hx, clip.y, hx, clip.y + clip.h, { stroke: C.ink, width: 0.8 })
  }
  // glass (indicative)
  for (const g of d.glass ?? []) {
    const q = [wallPoint(g.wall, g.s0, g.d[0]), wallPoint(g.wall, g.s1, g.d[0]), wallPoint(g.wall, g.s1, g.d[1]), wallPoint(g.wall, g.s0, g.d[1])].map(pageOf)
    page.polygon(q, { fill: C.glass, stroke: C.glassEdge, width: 0.4 })
  }
  // exterior line(s): the plan's outside line
  const plan = ctx.layout.planRef
  page.polygon(plan.vertices.map(pageOf), { stroke: C.faint, width: 0.4, dash: [4, 2, 1, 2] })
  // metal
  const members = ctx.planMembers
  const inWin = (p) => {
    const f = toFrame(d.frame, p)
    return f.u > d.window.u0 + 0.05 && f.u < d.window.u1 - 0.05 && f.v > d.window.v0 + 0.05 && f.v < d.window.v1 - 0.05
  }
  const shown = []
  for (const m of members) {
    if (!m.box) {
      // plan bounds of the placed section (corners of the section bounds; exact for these affine maps)
      const xs = []
      const ys = []
      for (const L of m.loops) for (const sg of L.segs) for (const pt of sg.slice(1)) {
        const q = planPoint({ origin: m.pl.origin, ex: m.pl.ex, ey: m.pl.ey }, (m.mirrorU ? -1 : 1) * pt[0], pt[1])
        xs.push(q.x)
        ys.push(q.y)
      }
      m.box = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) }
    }
    const corners = [[m.box.minX, m.box.minY], [m.box.maxX, m.box.minY], [m.box.maxX, m.box.maxY], [m.box.minX, m.box.maxY]].map(([x, y]) => toFrame(d.frame, { x, y }))
    const fu = corners.map((c) => c.u)
    const fv = corners.map((c) => c.v)
    if (Math.max(...fu) < d.window.u0 || Math.min(...fu) > d.window.u1 || Math.max(...fv) < d.window.v0 || Math.min(...fv) > d.window.v1) continue
    const map = (u, v) => pageOf(planPoint({ origin: m.pl.origin, ex: m.pl.ex, ey: m.pl.ey }, u, v))
    page.path(profilePath(m.loops, map, m.mirrorU), { fill: C.profile, stroke: C.profileEdge, width: 0.5, evenOdd: true })
    // label anchor: an outer-loop vertex inside the window, nearest the profile's middle
    const outer = m.loops.find((L) => L.depth === 0) ?? m.loops[0]
    const pts = outer.segs.map((s) => s[1])
    const mu = m.mirrorU ? -1 : 1
    const cu = pts.reduce((s, p) => s + mu * p[0], 0) / pts.length
    const cv = pts.reduce((s, p) => s + p[1], 0) / pts.length
    let best = null
    for (const p of pts) {
      const plan2 = planPoint({ origin: m.pl.origin, ex: m.pl.ex, ey: m.pl.ey }, mu * p[0], p[1])
      if (!inWin(plan2)) continue
      const dd = Math.hypot(mu * p[0] - cu, p[1] - cv)
      if (!best || dd < best.dd) best = { dd, at: pageOf(plan2) }
    }
    if (best) shown.push({ m, at: best.at })
  }
  page.restore()
  page.rect(clip.x, clip.y, clip.w, clip.h, { stroke: C.tableRule, width: 0.4 })

  // labels with leaders, left / right of the drawing, sorted by height. Members with the same label
  // (and sub) on one side share one label with a leader to each (e.g. the four glass stops of a joint).
  const midX = clip.x + clip.w / 2
  const sides = { left: [], right: [] }
  for (const s of shown) {
    const list = s.at[0] < midX ? sides.left : sides.right
    const same = list.find((g) => g.m.label === s.m.label && (g.m.sub ?? null) === (s.m.sub ?? null))
    if (same) same.ats.push(s.at)
    else list.push({ m: s.m, ats: [s.at] })
  }
  for (const [side, list] of Object.entries(sides)) {
    for (const g of list) g.y = g.ats.reduce((sum, a) => sum + a[1], 0) / g.ats.length
    list.sort((a, b) => a.y - b.y)
    let yy = clip.y + 6
    const step = Math.max(20, Math.min(30, (clip.h - 12) / Math.max(1, list.length)))
    for (const [i, g] of list.entries()) {
      const ly = Math.max(yy, Math.min(g.y, clip.y + clip.h - 6 - (list.length - i - 1) * step))
      const lx = side === 'left' ? clip.x - 8 - (dimLeft ? DIMW : 0) : clip.x + clip.w + 8 + (dimRight ? DIMW : 0)
      leader(page, [lx, ly], g.ats, g.m.label, { align: side === 'left' ? 'right' : 'left', sub: g.m.sub ?? null, size: 6.8 })
      yy = ly + step
    }
  }
  // glass label
  if (d.glass?.length) {
    const g = d.glass[0]
    const at = pageOf(wallPoint(g.wall, (g.s0 + g.s1) / 2, (g.d[0] + g.d[1]) / 2))
    const ins = at[0] > clip.x && at[0] < clip.x + clip.w && at[1] > clip.y && at[1] < clip.y + clip.h
    if (ins) page.text('glass (indicative)', at[0], at[1] - 5, { size: 5.5, color: C.muted, align: 'center' })
  }
  // EXTERIOR / INTERIOR
  page.text('EXTERIOR', clip.x + clip.w / 2, clip.y + clip.h + 46, { size: 7, font: 'bold', color: C.faint, align: 'center' })
  page.text('INTERIOR', clip.x + clip.w / 2, clip.y - 4, { size: 7, font: 'bold', color: C.faint, align: 'center' })

  // dimensions (outside the clip box, on the exterior side)
  for (const dd of d.dims) {
    const a = pageOf(dd.a)
    const b = pageOf(dd.b)
    const sideP = sideOf(dd)
    // distance from the measured points to just beyond the clip box edge on that side
    const dist =
      sideP[1] > 0.5 ? clip.y + clip.h - a[1] + 14
        : sideP[1] < -0.5 ? a[1] - clip.y + 14
          : sideP[0] > 0.5 ? clip.x + clip.w - a[0] + 14
            : sideP[0] < -0.5 ? a[0] - clip.x + 14
              : dd.dist
    dim(page, a, b, sideP, dist, { value: dd.value, caption: dd.caption, gap: 1 })
  }
}

function wallSectionDetail(page, ctx, d, box) {
  const { layout, sections, unit } = ctx
  const spec = layout.spec
  const w = d.wall
  const p = d.panel
  const s = d.s
  const k3 = Math.sqrt(1 + w.slope * w.slope)
  const r = V3(w.right.x, w.right.y)
  const inw = V3(w.inward.x, w.inward.y)
  const at = (sv, z) => {
    const q = wallPoint(w, sv, 0)
    return V3(q.x, q.y, z)
  }
  const t = (() => {
    const v = V3(r.x, r.y, w.slope)
    const L = Math.hypot(v.x, v.y, v.z)
    return V3(v.x / L, v.y / L, v.z / L)
  })()
  const upPerp = (() => {
    const v = V3(-r.x * w.slope, -r.y * w.slope, 1)
    const L = Math.hypot(v.x, v.y, v.z)
    return V3(v.x / L, v.y / L, v.z / L)
  })()
  const Z0 = spec.seatBottom
  const members = []
  const add = (label, sub, loops, m) => members.push({ label, sub, loops, m })
  add('T05 Bottom channel', null, sections.channelBottom.loops, { origin: at(-8, 0), ex: inw, ey: UP, t: r })
  add('T05 Top channel', null, sections.channelTop.loops, { origin: at(-8, wallTopAt(w, -8)), ex: inw, ey: upPerp, t })
  if (p.bottomReceiver) add('T02 Bottom receiver', null, sections.receiverBottom.loops, { origin: at(p.s0, Z0), ex: inw, ey: UP, t: r })
  add('T02 Top receiver', null, sections.receiverTop.loops, { origin: at(p.s0 - 1, panelTopAt(w, p.s0 - 1, spec)), ex: inw, ey: upPerp, t })
  for (const rl of p.rails) {
    if (!rl.fits) continue
    const lbl = { knee: 'T04 Knee rail', transom: 'T04 Transom rail', 'door-header': 'T04 Door header' }[rl.name]
    add(lbl, null, sections.rail.loops, { origin: at(p.s0, rl.bodyTop - spec.railBodyTop), ex: inw, ey: UP, t: r })
  }
  const stops = computeGlassStops(layout, sections).members.filter((g) => g.wall === w.index && g.panel === p.number && Math.abs(g.member.t.z) < 0.999)
  for (const g of stops) add('ACE-339 Glass stop', null, g.member.loops, g.member)

  // zones of height to show
  const topSeat = panelTopAt(w, s, spec)
  const wallTop = wallTopAt(w, s)
  const zones = [[-0.6, (p.bottomReceiver ? Z0 + 1.625 : sections.channelBottom.bounds.maxV) + 1.9]]
  for (const rl of p.rails) if (rl.fits) zones.push([rl.bodyTop - spec.railBodyTop - 1.7, rl.bodyTop - spec.railBodyTop + sections.rail.bounds.maxV + 1.7])
  zones.push([topSeat - 1.625 * k3 - 1.9, wallTop + 0.6])
  zones.sort((a, b) => a[0] - b[0])
  const merged = []
  for (const z of zones) {
    const last = merged[merged.length - 1]
    if (last && z[0] <= last[1] + 0.5) last[1] = Math.max(last[1], z[1])
    else merged.push([...z])
  }
  const dMin = -1.1
  const dMax = 5.3
  const GAP = 16
  const totalH = merged.reduce((sum, z) => sum + (z[1] - z[0]), 0)
  const lead = 110
  const levelW = 150
  const sc = chooseScale(dMax - dMin, totalH, box.w - lead - levelW, box.h - GAP * (merged.length - 1) - 20, [1, 2, 3, 4, 6])
  ctx.scaleLabel = sc.label
  const k = sc.k
  const ox = box.x + lead
  // zones top -> bottom on the page
  const placed = []
  let yy = box.y + 8
  for (const z of [...merged].reverse()) {
    placed.push({ z0: z[0], z1: z[1], y: yy })
    yy += (z[1] - z[0]) * k + GAP
  }
  const X = (dd) => ox + (dd - dMin) * k
  const zoneOf = (z) => placed.find((q) => z >= q.z0 - 1e-9 && z <= q.z1 + 1e-9)
  const glassD = [sections.glassStop.bounds.minU - 0.75, sections.glassStop.bounds.minU]
  const { rows } = panelRows(w, p, spec)
  const labels = []
  for (const q of placed) {
    const Yq = (z) => q.y + (q.z1 - z) * k
    const clip = { x: X(dMin), y: q.y, w: (dMax - dMin) * k, h: (q.z1 - q.z0) * k }
    page.save()
    page.clipRect(clip.x, clip.y, clip.w, clip.h)
    // glass lites (indicative), each lite between its edges at this s
    for (const row of rows) {
      if (row.role === 'door' || row.role === 'solid') continue
      const top = row.top0 + ((row.top1 - row.top0) * (s - p.s0)) / (p.s1 - p.s0)
      page.rect(X(glassD[0]), Yq(top), (glassD[1] - glassD[0]) * k, (top - row.z0) * k, { fill: C.glass, stroke: C.glassEdge, width: 0.4 })
    }
    // floor line
    if (q.z0 < 0) {
      page.rect(clip.x, Yq(0), clip.w, 30, { fill: '#e9e5dc' })
      page.line(clip.x, Yq(0), clip.x + clip.w, Yq(0), { stroke: C.ink, width: 0.8 })
    }
    // exterior line
    page.line(X(0), clip.y, X(0), clip.y + clip.h, { stroke: C.faint, width: 0.4, dash: [4, 2, 1, 2] })
    for (const mm of members) {
      const cut = mm.cut === undefined ? (mm.cut = wallCut(w, mm.m, s)) : mm.cut
      if (!cut) continue
      if (!mm.zr) {
        const mu0 = mm.m.mirrorU ? -1 : 1
        const zs = mm.loops.flatMap((L) => L.segs.flatMap((sg) => sg.slice(1).map((pt) => cut(mu0 * pt[0], pt[1]).z)))
        mm.zr = [Math.min(...zs), Math.max(...zs)]
      }
      if (mm.zr[1] < q.z0 - 0.1 || mm.zr[0] > q.z1 + 0.1) continue
      const map = (u, v) => {
        const c = cut(u, v)
        return [X(c.d), Yq(c.z)]
      }
      page.path(profilePath(mm.loops, map, !!mm.m.mirrorU), { fill: C.profile, stroke: C.profileEdge, width: 0.5, evenOdd: true })
      // anchor: profile point nearest the middle of its bounds, if in this zone
      const outer = mm.loops.find((L) => L.depth === 0) ?? mm.loops[0]
      const pts = outer.segs.map((sg) => sg[1])
      const mu = mm.m.mirrorU ? -1 : 1
      const cu = pts.reduce((a, b) => a + mu * b[0], 0) / pts.length
      const cv = pts.reduce((a, b) => a + b[1], 0) / pts.length
      let best = null
      for (const pt of pts) {
        const c = cut(mu * pt[0], pt[1])
        if (c.z < q.z0 + 0.05 || c.z > q.z1 - 0.05 || c.d < dMin || c.d > dMax) continue
        const dd = Math.hypot(mu * pt[0] - cu, pt[1] - cv)
        if (!best || dd < best.dd) best = { dd, at: [X(c.d), Yq(c.z)] }
      }
      if (best && !labels.some((l) => l.label === mm.label && Math.abs(l.at[1] - best.at[1]) < 14)) labels.push({ label: mm.label, at: best.at })
    }
    page.restore()
    page.rect(clip.x, clip.y, clip.w, clip.h, { stroke: C.tableRule, width: 0.4 })
  }
  // break lines between zones
  for (let i = 0; i < placed.length - 1; i++) {
    const yb = placed[i].y + (placed[i].z1 - placed[i].z0) * k + GAP / 2
    breakLine(page, X(dMin) - 6, X(dMax) + 6, yb)
  }
  // labels: on the left, each at its own height (pushed apart)
  labels.sort((a, b) => a.at[1] - b.at[1])
  let ly = -Infinity
  for (const l of labels) {
    const y = Math.max(l.at[1], ly + 13)
    leader(page, [X(dMin) - 10, y], l.at, l.label, { align: 'right', size: 6.8 })
    ly = y
  }
  // levels on the right
  const lx = X(dMax) + 16
  const levels = [
    { z: 0, t: '0', sub: 'underside of bottom channel (floor)' },
    ...(p.bottomReceiver ? [{ z: Z0, t: fmtLen(Z0, unit), sub: 'seat line: bottom receiver leg tips' }] : []),
    ...p.rails.filter((x) => x.fits).map((x) => ({ z: x.bodyTop, t: fmtLen(x.bodyTop, unit), sub: `${{ knee: 'knee rail', transom: 'transom rail', 'door-header': 'door header' }[x.name]}, top of body` })),
    { z: topSeat, t: fmtLen(topSeat, unit), sub: 'top seat line: top receiver leg tips' },
    { z: wallTop, t: fmtLen(wallTop, unit), sub: 'top of top channel (exterior line)' },
  ]
  const marks = levels
    .map((L) => {
      const q = zoneOf(L.z)
      return q ? { ...L, y: q.y + (q.z1 - L.z) * k } : null
    })
    .filter(Boolean)
    .sort((a, b) => a.y - b.y)
  // keep each mark on its level where possible; push apart only where two are closer than 16 pt
  for (let i = marks.length - 2; i >= 0; i--) marks[i].ly = Math.min(marks[i].y, (marks[i + 1].ly ?? marks[i + 1].y) - 16)
  if (marks.length) marks[marks.length - 1].ly = marks[marks.length - 1].y
  for (const m of marks) {
    if (Math.abs(m.ly - m.y) > 0.5) page.line(X(dMax) + 2, m.y, lx - 6, m.ly, { stroke: C.ext, width: 0.3, dash: [1.5, 1.5] })
    levelMark(page, lx, m.ly, m.t, m.sub, { lineFrom: Math.abs(m.ly - m.y) > 0.5 ? null : X(dMax) })
  }
  page.text('EXTERIOR', X(dMin) + 2, box.y + box.h - 4, { size: 7, font: 'bold', color: C.faint })
  page.text('INTERIOR', X(dMax) - 2, box.y + box.h - 4, { size: 7, font: 'bold', color: C.faint, align: 'right' })
}
