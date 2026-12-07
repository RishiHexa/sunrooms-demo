/**
 * Drawing kit for the PDF drawing set: page frame and title block, dimension lines, tables,
 * leaders, scales and number formatting. Works on src/export/pdf.js pages (points, top-left
 * origin, y down). Pure: nothing here reads the layout.
 */
import { textWidth, wrapText } from '../../export/pdf.js'
import { MM_PER_INCH } from '../../floorplan/units.js'

export const PAGE = Object.freeze({ width: 792, height: 612, margin: 30 })
/** Top of the title block band; drawings stay above it. */
export const TITLE_TOP = PAGE.height - PAGE.margin - 46
/** Usable drawing area above the title block. */
export const AREA = Object.freeze({ x: PAGE.margin, y: PAGE.margin, w: PAGE.width - 2 * PAGE.margin, h: TITLE_TOP - 10 - PAGE.margin })

export const C = Object.freeze({
  ink: '#1f2328',
  ink2: '#3d4650',
  muted: '#6b7280',
  faint: '#9aa3ad',
  rule: '#34507a', // title block rule and sheet titles (as the sample elevation set)
  title: '#2c4770',
  dim: '#1f2328',
  ext: '#56606b',
  frame: '#5e6f78', // aluminium frame, drawn flat (as the sample's frame)
  frameEdge: '#8d9ca5',
  glass: '#d5eae6',
  glassEdge: '#9fc3bd',
  solid: '#a9b4bb',
  door: '#7d8d95',
  profile: '#c9d1d8',
  profileEdge: '#2b3440',
  house: '#d8d2c4',
  accent: '#c62828',
  highlight: '#2c6fbb',
  tableHead: '#dce3ec',
  tableRule: '#c3ccd6',
  zebra: '#f4f6f9',
  warnBg: '#fff4e0',
  warnInk: '#8a5a00',
  white: '#ffffff',
})

// ---- numbers ---------------------------------------------------------------------------------

/** Plain number for a drawing: inches to 4 decimals (trailing zeros dropped) or mm to 0.1. */
export function fmtLen(inches, unit = 'in') {
  if (unit === 'mm') {
    const mm = Math.round(inches * MM_PER_INCH * 10) / 10
    return Number.isInteger(mm) ? String(mm) : mm.toFixed(1)
  }
  const v = parseFloat(inches.toFixed(4))
  return String(Object.is(v, -0) ? 0 : v)
}
/** Number with its unit, for prose and tables: 42.824" or 1087.7 mm. */
export function fmtLenU(inches, unit = 'in') {
  return unit === 'mm' ? `${fmtLen(inches, unit)} mm` : `${fmtLen(inches, unit)}"`
}
export const unitWord = (unit) => (unit === 'mm' ? 'millimetres' : 'inches')
export const fmtDeg = (d) => `${parseFloat((Math.round(d * 100) / 100).toFixed(2))}°`
export function fmtDate(d) {
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())}-${d.getFullYear()}`
}

// ---- scales ------------------------------------------------------------------------------------

/** Drawing scales 1:n offered for sheets (n = model inches per paper inch). */
export const SCALES = Object.freeze([1, 2, 3, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64, 96, 128, 192, 256])

/**
 * Largest standard scale at which a w x h (inches) extent fits a box of bw x bh points.
 * @returns {{ n: number, k: number, label: string }} k = points per model inch
 */
export function chooseScale(w, h, bw, bh, options = SCALES) {
  for (const n of options) {
    const k = 72 / n
    if (w * k <= bw && h * k <= bh) return { n, k, label: `1:${n}` }
  }
  const n = options[options.length - 1]
  return { n, k: Math.min(bw / w, bh / h), label: 'Not to scale' }
}

// ---- page frame --------------------------------------------------------------------------------

/**
 * Title block along the bottom of a sheet, laid out like the sample elevation set: sheet title
 * and page line on the left, an optional legend in the middle, date and units on the right.
 */
export function titleBlock(page, { title, line2, date, right2, legend = null, legend2 = null, stamp = null }) {
  const y = TITLE_TOP
  const x0 = PAGE.margin
  const x1 = PAGE.width - PAGE.margin
  page.line(x0, y, x1, y, { stroke: C.rule, width: 0.8 })
  page.text(title, x0, y + 20, { size: 12.5, font: 'bold', color: C.title })
  page.text(line2, x0, y + 34, { size: 8, color: C.ink })
  if (legend) {
    const lx = 330
    if (legend.dash) page.line(lx, y + 17, lx + 22, y + 17, { stroke: C.accent, width: 0.8, dash: [2, 1.5] })
    else if (legend.swatch) page.rect(lx + 4, y + 12, 14, 9, { fill: legend.swatch, stroke: C.ext, width: 0.3 })
    page.text(legend.text, lx + 28, y + 20, { size: 8, color: C.ink })
    if (legend2) page.text(legend2, lx + 28, y + 32, { size: 7, color: C.muted })
  }
  page.text(date, x1, y + 20, { size: 8, color: C.ink, align: 'right' })
  page.text(right2, x1, y + 32, { size: 7, color: C.muted, align: 'right' })
  if (stamp) {
    const w = textWidth(stamp, 8, 'bold') + 14
    page.rect(x1 - w, y - 24, w, 16, { fill: C.warnBg, stroke: C.warnInk, width: 0.6 })
    page.text(stamp, x1 - w / 2, y - 16, { size: 8, font: 'bold', color: C.warnInk, align: 'center', baseline: 'middle' })
  }
}

/** Small heading inside a sheet. Returns the y below it. */
export function heading(page, text, x, y, { size = 10, color = C.title, sub = null, w = null } = {}) {
  page.text(text, x, y + size, { size, font: 'bold', color })
  let yy = y + size + 4
  if (sub) {
    for (const ln of wrapText(sub, w ?? 400, 7.5)) {
      page.text(ln, x, yy + 7.5, { size: 7.5, color: C.muted })
      yy += 9.5
    }
  }
  return yy + 2
}

/** Wrapped paragraph; returns the y below it. Stops at maxY (returns { y, rest } with unused lines). */
export function paragraph(page, text, x, y, w, { size = 7.5, color = C.ink, font = 'regular', lead = 1.3, maxY = Infinity } = {}) {
  const lines = wrapText(text, w, size, font)
  let yy = y
  for (let i = 0; i < lines.length; i++) {
    if (yy + size * lead > maxY) return { y: yy, rest: lines.slice(i).join(' ') }
    page.text(lines[i], x, yy + size, { size, color, font })
    yy += size * lead
  }
  return { y: yy, rest: null }
}

// ---- dimensions --------------------------------------------------------------------------------

const ARROW = 5.2 // arrowhead length, points
const ARROW_W = 1.5 // arrowhead half width
const VAL = 7.5 // value text size
const CAP = 6 // caption text size

const sub2 = (a, b) => [a[0] - b[0], a[1] - b[1]]
const add2 = (a, b) => [a[0] + b[0], a[1] + b[1]]
const mul2 = (a, k) => [a[0] * k, a[1] * k]
const len2 = (a) => Math.hypot(a[0], a[1])
const norm2 = (a) => mul2(a, 1 / (len2(a) || 1))

function arrowhead(page, tip, dir) {
  // dir: unit vector pointing from the tail to the tip
  const back = sub2(tip, mul2(dir, ARROW))
  const n = [-dir[1], dir[0]]
  page.polygon([tip, add2(back, mul2(n, ARROW_W)), add2(back, mul2(n, -ARROW_W))], { fill: C.dim })
}

/** Height of a value + caption label block. */
const labelHeight = (caption) => (caption ? VAL + CAP + 2 : VAL)
function labelWidth(value, caption) {
  return Math.max(textWidth(value, VAL, 'bold'), caption ? Math.max(...caption.split('\n').map((c) => textWidth(c, CAP))) : 0)
}

/**
 * Value + caption centred at (x, y) (the block's centre), optionally rotated, optionally on a
 * white knockout box so it reads over lines.
 */
function label(page, x, y, value, caption, { angle = 0, knockout = false } = {}) {
  const caps = caption ? caption.split('\n') : []
  const h = VAL + caps.length * (CAP + 1) + (caps.length ? 1 : 0)
  const w = labelWidth(value, caption)
  const a = (angle * Math.PI) / 180
  // offsets along the text's own "down" axis
  const down = [Math.sin(a), Math.cos(a)]
  const at = (d) => add2([x, y], mul2(down, d))
  if (knockout) {
    const c = [Math.cos(a), -Math.sin(a)]
    const hw = w / 2 + 2
    const hh = h / 2 + 1.5
    const P = (u, v) => add2(add2([x, y], mul2(c, u)), mul2(down, v))
    page.polygon([P(-hw, -hh), P(hw, -hh), P(hw, hh), P(-hw, hh)], { fill: C.white })
  }
  let d = -h / 2 + VAL / 2
  let p = at(d)
  page.text(value, p[0], p[1], { size: VAL, font: 'bold', align: 'center', baseline: 'middle', angle, color: C.dim })
  d += VAL / 2 + 1
  for (const c of caps) {
    d += CAP / 2 + 0.5
    p = at(d)
    page.text(c, p[0], p[1], { size: CAP, align: 'center', baseline: 'middle', angle, color: C.muted })
    d += CAP / 2 + 0.5
  }
}

/** Readable text angle for a line direction (keeps text from reading upside down). */
function readableAngle(dir) {
  let a = (Math.atan2(-dir[1], dir[0]) * 180) / Math.PI // page y is down
  if (a > 90.001) a -= 180
  if (a < -89.999) a += 180
  return a
}

/**
 * Linear dimension between page points a and b, drawn on the side `side` (a page vector; only its
 * direction matters), `dist` points away from the measured points.
 * opts: { value, caption, gap = 2, over = 3, horizontalText = false, textSide: 'out' | 'on',
 *         labelAt: 'mid' | 'before' | 'after' }
 *   horizontalText: text kept level, on a knockout box over the line (for vertical dimensions)
 *   textSide 'out': text beyond the line (away from the object); 'on': centred on the line
 */
export function dim(page, a, b, side, dist, opts = {}) {
  const u = norm2(sub2(b, a))
  // normal pointing to `side`
  let n = [-u[1], u[0]]
  if (n[0] * side[0] + n[1] * side[1] < 0) n = mul2(n, -1)
  const da = add2(a, mul2(n, dist))
  const db = add2(b, mul2(n, dist))
  const gap = opts.gap ?? 2
  const over = opts.over ?? 3
  if (opts.extA !== false) page.line(...add2(a, mul2(n, gap)), ...add2(da, mul2(n, over)), { stroke: C.ext, width: 0.35 })
  if (opts.extB !== false) page.line(...add2(b, mul2(n, gap)), ...add2(db, mul2(n, over)), { stroke: C.ext, width: 0.35 })
  const L = len2(sub2(db, da))
  const inside = L >= 2 * ARROW + 2
  if (inside) {
    page.line(...da, ...db, { stroke: C.dim, width: 0.45 })
    arrowhead(page, da, mul2(u, -1))
    arrowhead(page, db, u)
  } else {
    // arrows outside, pointing in
    page.line(...sub2(da, mul2(u, ARROW + 4)), ...add2(db, mul2(u, ARROW + 4)), { stroke: C.dim, width: 0.45 })
    arrowhead(page, da, u)
    arrowhead(page, db, mul2(u, -1))
  }
  if (opts.value == null) return
  const value = opts.value
  const caption = opts.caption ?? null
  const mid = mul2(add2(da, db), 0.5)
  if (opts.horizontalText) {
    const w = labelWidth(value, caption)
    let at = mid
    if (opts.labelAt === 'before' || opts.labelAt === 'after' || L < labelHeight(caption) + 6) {
      const s = opts.labelAt === 'after' ? 1 : -1
      at = add2(opts.labelAt === 'after' ? db : da, mul2(u, s * (labelHeight(caption) / 2 + ARROW + 6)))
    }
    if (opts.textSide === 'out') at = add2(at, mul2(n, w / 2 + 4))
    label(page, at[0], at[1], value, caption, { knockout: true })
    return
  }
  const angle = readableAngle(u)
  const w = labelWidth(value, caption)
  const h = labelHeight(caption)
  let along = mid
  if (opts.labelAt === 'before') along = sub2(da, mul2(u, w / 2 + (inside ? 4 : ARROW + 8)))
  else if (opts.labelAt === 'after') along = add2(db, mul2(u, w / 2 + (inside ? 4 : ARROW + 8)))
  if (opts.textSide === 'on') {
    label(page, along[0], along[1], value, caption, { angle, knockout: true })
    return
  }
  const at = add2(along, mul2(n, h / 2 + 2.5))
  label(page, at[0], at[1], value, caption, { angle })
}

/**
 * Chain of dimensions along one line: points ps[0..n] (page points on the object), each segment
 * labelled by segs[i] = { value, caption } or null (no text: still dimensioned). A label that does
 * not fit inside its segment goes beyond the chain for the end segments, or one tier further out.
 */
export function chainDim(page, ps, segs, side, dist) {
  if (ps.length < 2) return
  const u = norm2(sub2(ps[ps.length - 1], ps[0]))
  let n = [-u[1], u[0]]
  if (n[0] * side[0] + n[1] * side[1] < 0) n = mul2(n, -1)
  const angle = readableAngle(u)
  const on = (p, d = dist) => add2(p, mul2(n, d))
  // extension lines once per point
  for (const p of ps) page.line(...on(p, 2), ...on(p, dist + 3), { stroke: C.ext, width: 0.35 })
  page.line(...on(ps[0]), ...on(ps[ps.length - 1]), { stroke: C.dim, width: 0.45 })
  // ticks (architectural obliques) at every point: clear even where segments are tiny
  for (const p of ps) {
    const c = on(p)
    const t = norm2(add2(u, n))
    page.line(...sub2(c, mul2(t, 3)), ...add2(c, mul2(t, 3)), { stroke: C.dim, width: 0.9 })
  }
  let tier2 = false
  segs.forEach((s, i) => {
    if (!s) return
    const a = on(ps[i])
    const b = on(ps[i + 1])
    const L = len2(sub2(b, a))
    const w = labelWidth(s.value, s.caption)
    const h = labelHeight(s.caption)
    const mid = mul2(add2(a, b), 0.5)
    if (w + 4 <= L) {
      const at = add2(mid, mul2(n, h / 2 + 2.5))
      label(page, at[0], at[1], s.value, s.caption, { angle })
    } else if (i === 0 || i === segs.length - 1) {
      const end = i === 0 ? a : b
      const at = add2(add2(end, mul2(u, (i === 0 ? -1 : 1) * (w / 2 + 6))), mul2(n, h / 2 + 2.5))
      label(page, at[0], at[1], s.value, s.caption, { angle })
    } else {
      tier2 = true
      const at = add2(mid, mul2(n, 2 * h + 8))
      page.line(...add2(mid, mul2(n, 1.5)), ...add2(mid, mul2(n, 2 * h + 8 - h / 2 - 1)), { stroke: C.ext, width: 0.3 })
      label(page, at[0], at[1], s.value, s.caption, { angle })
    }
  })
  return { tier2 }
}

/**
 * Vertical dimension on the line x = xd between page heights y1 and y2, with extension lines
 * drawn from the object points (from1, y1) and (from2, y2). Text is level, on a knockout box.
 */
export function vDim(page, { x, y1, y2, from1 = null, from2 = null, value, caption = null }) {
  const ext = (fx, y) => {
    if (fx == null) return
    const s = Math.sign(x - fx) || 1
    page.line(fx + s * 2, y, x + s * 3, y, { stroke: C.ext, width: 0.35 })
  }
  ext(from1, y1)
  ext(from2, y2)
  dim(page, [x, y1], [x, y2], [x - (from1 ?? from2 ?? x - 1), 0], 0, { value, caption, horizontalText: true, extA: false, extB: false })
}

/** Horizontal dimension on the line y = yd between x1 and x2, extension lines from (x1, from1), (x2, from2). */
export function hDim(page, { y, x1, x2, from1 = null, from2 = null, value, caption = null, labelAt = 'mid' }) {
  const ext = (fy, x) => {
    if (fy == null) return
    const s = Math.sign(y - fy) || 1
    page.line(x, fy + s * 2, x, y + s * 3, { stroke: C.ext, width: 0.35 })
  }
  ext(from1, x1)
  ext(from2, x2)
  dim(page, [x1, y], [x2, y], [0, y - (from1 ?? from2 ?? y - 1)], 0, { value, caption, extA: false, extB: false, labelAt })
}

/** Level marker: a small triangle on a horizontal line with a label to its right. */
export function levelMark(page, x, y, text, sub = null, { lineFrom = null } = {}) {
  if (lineFrom != null) page.line(lineFrom, y, x - 4, y, { stroke: C.ext, width: 0.3, dash: [1.5, 1.5] })
  page.polygon([[x, y], [x + 4, y - 5], [x - 4, y - 5]], { fill: C.dim })
  page.line(x - 6, y, x + 8, y, { stroke: C.dim, width: 0.5 })
  page.text(text, x + 11, y - 1, { size: 7, font: 'bold', color: C.dim })
  if (sub) page.text(sub, x + 11, y + 7, { size: 6, color: C.muted })
}

/**
 * Leader: line from a label to a point, with a small dot on the point. `to` may also be a list of
 * points: one label, one line to each.
 */
export function leader(page, from, to, text, { align = 'left', size = 7, font = 'bold', sub = null } = {}) {
  for (const t of Array.isArray(to[0]) ? to : [to]) {
    page.line(from[0], from[1], t[0], t[1], { stroke: C.ink2, width: 0.4 })
    page.circle(t[0], t[1], 1.1, { fill: C.ink2 })
  }
  const tx = from[0] + (align === 'right' ? -3 : 3)
  page.text(text, tx, from[1] + 2.5, { size, font, color: C.ink, align })
  if (sub) page.text(sub, tx, from[1] + 2.5 + size + 1, { size: size - 1, color: C.muted, align })
}

/** Break symbol (zigzag) across a horizontal cut line. */
export function breakLine(page, x0, x1, y) {
  const m = (x0 + x1) / 2
  page.polyline([[x0, y], [m - 5, y], [m - 2, y - 4], [m + 2, y + 4], [m + 5, y], [x1, y]], { stroke: C.ext, width: 0.5 })
}

// ---- tables --------------------------------------------------------------------------------------

/**
 * Table with wrapped cells. columns: [{ header, w, align = 'left', font }]; rows: arrays of strings.
 * Draws rows from `start` until the next would cross maxY.
 * @returns {{ y: number, next: number }} y below the table; next = first row index not drawn
 */
export function table(page, x, y, columns, rows, { size = 7, head = true, maxY = TITLE_TOP - 8, start = 0, zebra = true, pad = 3 } = {}) {
  const lead = size * 1.25
  const W = columns.reduce((s, c) => s + c.w, 0)
  let yy = y
  if (head) {
    const hl = columns.map((c) => wrapText(c.header, c.w - 2 * pad, size, 'bold'))
    const hh = Math.max(...hl.map((l) => l.length)) * lead + 2 * pad
    page.rect(x, yy, W, hh, { fill: C.tableHead })
    let cx = x
    columns.forEach((c, i) => {
      hl[i].forEach((ln, j) => {
        const tx = c.align === 'right' ? cx + c.w - pad : c.align === 'center' ? cx + c.w / 2 : cx + pad
        page.text(ln, tx, yy + pad + (j + 1) * lead - size * 0.25, { size, font: 'bold', color: C.ink, align: c.align ?? 'left' })
      })
      cx += c.w
    })
    yy += hh
  }
  let r = start
  for (; r < rows.length; r++) {
    const cells = columns.map((c, i) => wrapText(rows[r][i] == null ? '' : String(rows[r][i]), c.w - 2 * pad, size, c.font ?? 'regular'))
    const rh = Math.max(1, ...cells.map((l) => l.length)) * lead + 2 * pad - 1
    if (yy + rh > maxY) break
    if (zebra && (r - start) % 2 === 1) page.rect(x, yy, W, rh, { fill: C.zebra })
    let cx = x
    columns.forEach((c, i) => {
      cells[i].forEach((ln, j) => {
        const tx = c.align === 'right' ? cx + c.w - pad : c.align === 'center' ? cx + c.w / 2 : cx + pad
        page.text(ln, tx, yy + pad + (j + 1) * lead - size * 0.3, { size, font: c.font ?? 'regular', color: C.ink, align: c.align ?? 'left' })
      })
      cx += c.w
    })
    yy += rh
    page.line(x, yy, x + W, yy, { stroke: C.tableRule, width: 0.3 })
  }
  return { y: yy, next: r }
}

/** Two-column key / value list. Returns the y below it. */
export function keyValues(page, x, y, w, pairs, { size = 7.5, keyW = 0.42, maxY = TITLE_TOP - 8 } = {}) {
  const kw = w * keyW
  let yy = y
  for (const [k, v] of pairs) {
    const lines = wrapText(String(v ?? ''), w - kw - 4, size)
    const h = Math.max(1, lines.length) * size * 1.3 + 2
    if (yy + h > maxY) break
    page.text(k, x, yy + size, { size, color: C.muted })
    lines.forEach((ln, i) => page.text(ln, x + kw, yy + size + i * size * 1.3, { size, color: C.ink, font: 'bold' }))
    yy += h
    page.line(x, yy - 1, x + w, yy - 1, { stroke: C.tableRule, width: 0.25 })
  }
  return yy
}
