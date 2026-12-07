/**
 * Minimal PDF writer — no dependencies (same approach as xlsx.js).
 *
 * Vector paths (lines, cubic Béziers, even-odd fills), clipping, text in the standard Helvetica
 * fonts (WinAnsi encoding, so no font is embedded) and JPEG images. Enough for drawing sheets.
 *
 * Page coordinates are POINTS (1/72 in) with the origin at the TOP-LEFT and y growing DOWN, like
 * the screen; the writer flips them to PDF's bottom-left origin. Angles are degrees,
 * counter-clockwise as seen on the page. Colours are '#rrggbb'.
 *
 *   const doc = createPdf({ title })
 *   const page = doc.addPage()                 // US Letter landscape by default
 *   page.polygon([[x, y], ...], { fill: '#eee', stroke: '#333', width: 0.5 })
 *   page.text('31.75', x, y, { size: 8, font: 'bold', align: 'center', baseline: 'middle' })
 *   page.image(doc.addJpeg(bytes), x, y, w, h)
 *   const bytes = doc.save()                    // Uint8Array
 *
 * Content streams are ASCII only (text is written as hex strings), so byte offsets equal string
 * lengths; only JPEG data is binary.
 */

export const LETTER_LANDSCAPE = Object.freeze({ width: 792, height: 612 })

// ---- fonts -----------------------------------------------------------------------------------
// Advance widths (1/1000 em) of the standard 14 fonts, from the Adobe AFM files, for ASCII 32..126.
// Helvetica-Oblique uses the Helvetica widths.
const HELV = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667,
  611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833,
  556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
]
const HELV_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667,
  611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889,
  611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
]
// WinAnsi code -> [regular width, bold width] for the non-ASCII characters we map
const HIGH_WIDTHS = {
  0x85: [1000, 1000], // ellipsis
  0x91: [222, 278], // quoteleft
  0x92: [222, 278], // quoteright
  0x93: [333, 500], // quotedblleft
  0x94: [333, 500], // quotedblright
  0x95: [350, 350], // bullet
  0x96: [556, 556], // endash
  0x97: [1000, 1000], // emdash
  0xb0: [400, 400], // degree
  0xb1: [584, 584], // plusminus
  0xb2: [333, 333], // twosuperior
  0xb7: [278, 278], // periodcentered
  0xbc: [834, 834], // onequarter
  0xbd: [834, 834], // onehalf
  0xbe: [834, 834], // threequarters
  0xd7: [584, 584], // multiply
}
// Unicode -> WinAnsi byte (or a plain ASCII stand-in) for characters outside ASCII
const UNI = {
  '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97,
  '°': 0xb0, '±': 0xb1, '²': 0xb2, '·': 0xb7, '¼': 0xbc, '½': 0xbd, '¾': 0xbe, '×': 0xd7,
}
const ASCII_STANDIN = { '→': '->', '←': '<-', '≤': '<=', '≥': '>=', '≈': '~', '′': "'", '″': '"', '−': '-', ' ': ' ' }

const FONTS = {
  regular: { key: 'F1', base: 'Helvetica', widths: HELV, col: 0 },
  bold: { key: 'F2', base: 'Helvetica-Bold', widths: HELV_BOLD, col: 1 },
  italic: { key: 'F3', base: 'Helvetica-Oblique', widths: HELV, col: 0 },
}

/** Text -> WinAnsi byte codes. Characters with no WinAnsi code become an ASCII stand-in or '?'. */
export function winAnsiCodes(str) {
  const out = []
  for (const ch of String(str)) {
    const c = ch.codePointAt(0)
    if (c >= 32 && c <= 126) out.push(c)
    else if (UNI[ch] != null) out.push(UNI[ch])
    else if (ASCII_STANDIN[ch]) for (const a of ASCII_STANDIN[ch]) out.push(a.charCodeAt(0))
    else if (ch === '\t') out.push(32)
    else if (c >= 0xa0 && c <= 0xff) out.push(c) // Latin-1 range: same codes in WinAnsi
    else out.push(63) // '?'
  }
  return out
}

/** Width of `str` in points at font size `size`. */
export function textWidth(str, size, font = 'regular') {
  const f = FONTS[font] ?? FONTS.regular
  let w = 0
  for (const c of winAnsiCodes(str)) {
    if (c >= 32 && c <= 126) w += f.widths[c - 32]
    else w += HIGH_WIDTHS[c]?.[f.col] ?? 556
  }
  return (w * size) / 1000
}

/** Split text into lines no wider than maxWidth (words are never broken unless one alone is too wide). */
export function wrapText(str, maxWidth, size, font = 'regular') {
  const lines = []
  for (const para of String(str).split('\n')) {
    const words = para.split(/\s+/).filter(Boolean)
    let line = ''
    for (const w of words) {
      const next = line ? `${line} ${w}` : w
      if (!line || textWidth(next, size, font) <= maxWidth) {
        line = next
        continue
      }
      lines.push(line)
      line = w
    }
    // a single word wider than the box: cut it by characters
    while (line && textWidth(line, size, font) > maxWidth && line.length > 1) {
      let k = line.length - 1
      while (k > 1 && textWidth(line.slice(0, k), size, font) > maxWidth) k--
      lines.push(line.slice(0, k))
      line = line.slice(k)
    }
    lines.push(line)
  }
  return lines
}

// ---- number / colour formatting ----------------------------------------------------------------
const num = (v) => {
  if (!Number.isFinite(v)) throw new Error(`PDF: not a finite number (${v}).`)
  const r = Math.round(v * 100) / 100 // 1/7200 inch is far below print resolution
  return Object.is(r, -0) ? '0' : String(r)
}
function rgb(color) {
  const m = /^#?([0-9a-f]{6})$/i.exec(color ?? '')
  if (!m) throw new Error(`PDF: colour must be #rrggbb (got ${color}).`)
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => num(c / 255)).join(' ')
}
const hex = (codes) => '<' + codes.map((c) => c.toString(16).padStart(2, '0')).join('') + '>'
const pdfString = (s) =>
  '(' + String(s).replace(/[^\x20-\x7e]/g, '?').replace(/([\\()])/g, '\\$1') + ')'

// ---- JPEG ------------------------------------------------------------------------------------
/** Pixel size and colour components from a JPEG's SOF marker. */
export function jpegInfo(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('Not a JPEG image.')
  let i = 2
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i++
      continue
    }
    const marker = bytes[i + 1]
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2
      continue
    }
    const len = (bytes[i + 2] << 8) | bytes[i + 3]
    // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (bytes[i + 5] << 8) | bytes[i + 6], width: (bytes[i + 7] << 8) | bytes[i + 8], components: bytes[i + 9] }
    }
    i += 2 + len
  }
  throw new Error('JPEG has no frame header.')
}

// ---- page -------------------------------------------------------------------------------------
class Page {
  constructor(doc, width, height) {
    this.doc = doc
    this.width = width
    this.height = height
    this.ops = []
    this.images = new Set()
  }
  X(x) {
    return num(x)
  }
  Y(y) {
    return num(this.height - y)
  }
  raw(op) {
    this.ops.push(op)
    return this
  }
  save() {
    return this.raw('q')
  }
  restore() {
    return this.raw('Q')
  }

  /** Graphic state for one draw: stroke / fill colour, width, dash, caps, joins, opacity. */
  _style({ stroke, fill, width, dash, cap, join }) {
    if (stroke) this.raw(`${rgb(stroke)} RG`)
    if (fill) this.raw(`${rgb(fill)} rg`)
    if (width != null) this.raw(`${num(width)} w`)
    if (dash) this.raw(`[${dash.map(num).join(' ')}] 0 d`)
    if (cap != null) this.raw(`${cap} J`)
    if (join != null) this.raw(`${join} j`)
  }
  _paintOp({ stroke, fill, evenOdd }) {
    if (fill && stroke) return evenOdd ? 'B*' : 'B'
    if (fill) return evenOdd ? 'f*' : 'f'
    if (stroke) return 'S'
    return 'n'
  }

  /**
   * Path from commands: ['M', x, y] | ['L', x, y] | ['C', x1, y1, x2, y2, x, y] | ['Z'].
   * opts: { stroke, fill, width, dash, cap, join, evenOdd }
   */
  path(cmds, opts = {}) {
    if (!cmds.length) return this
    this.save()
    this._style(opts)
    this._emit(cmds)
    this.raw(this._paintOp(opts))
    return this.restore()
  }
  _emit(cmds) {
    for (const c of cmds) {
      if (c[0] === 'M') this.raw(`${this.X(c[1])} ${this.Y(c[2])} m`)
      else if (c[0] === 'L') this.raw(`${this.X(c[1])} ${this.Y(c[2])} l`)
      else if (c[0] === 'C') this.raw(`${this.X(c[1])} ${this.Y(c[2])} ${this.X(c[3])} ${this.Y(c[4])} ${this.X(c[5])} ${this.Y(c[6])} c`)
      else if (c[0] === 'Z') this.raw('h')
      else throw new Error(`PDF: unknown path command ${c[0]}.`)
    }
  }
  line(x1, y1, x2, y2, opts = {}) {
    return this.path([['M', x1, y1], ['L', x2, y2]], { stroke: '#000000', width: 0.5, ...opts, fill: null })
  }
  polyline(pts, opts = {}) {
    if (pts.length < 2) return this
    return this.path(pts.map(([x, y], i) => [i ? 'L' : 'M', x, y]), { stroke: '#000000', width: 0.5, ...opts, fill: null })
  }
  polygon(pts, opts = {}) {
    if (pts.length < 3) return this
    return this.path([...pts.map(([x, y], i) => [i ? 'L' : 'M', x, y]), ['Z']], opts)
  }
  rect(x, y, w, h, opts = {}) {
    return this.polygon([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], opts)
  }
  circle(cx, cy, r, opts = {}) {
    const k = 0.5522847498 * r
    return this.path(
      [
        ['M', cx + r, cy],
        ['C', cx + r, cy + k, cx + k, cy + r, cx, cy + r],
        ['C', cx - k, cy + r, cx - r, cy + k, cx - r, cy],
        ['C', cx - r, cy - k, cx - k, cy - r, cx, cy - r],
        ['C', cx + k, cy - r, cx + r, cy - k, cx + r, cy],
        ['Z'],
      ],
      opts,
    )
  }

  /** Clip what follows (until restore()) to a path / rectangle. Call save() first. */
  clip(cmds, evenOdd = false) {
    this._emit(cmds)
    return this.raw(evenOdd ? 'W* n' : 'W n')
  }
  clipRect(x, y, w, h) {
    return this.clip([['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']])
  }

  /**
   * Text at (x, y).
   * opts: { size = 9, font = 'regular' | 'bold' | 'italic', color, align = 'left' | 'center' | 'right',
   *         baseline = 'alphabetic' | 'middle' | 'top' | 'bottom', angle = 0 (degrees, counter-clockwise) }
   */
  text(str, x, y, opts = {}) {
    const s = String(str ?? '')
    if (!s) return this
    const size = opts.size ?? 9
    const font = FONTS[opts.font] ?? FONTS.regular
    const w = textWidth(s, size, opts.font)
    const dx = opts.align === 'center' ? -w / 2 : opts.align === 'right' ? -w : 0
    // Helvetica cap height 718, descender 207 (per 1000)
    const bl = opts.baseline ?? 'alphabetic'
    const dy = bl === 'middle' ? 0.359 * size : bl === 'top' ? 0.718 * size : bl === 'bottom' ? -0.207 * size : 0
    const a = ((opts.angle ?? 0) * Math.PI) / 180
    const cos = Math.cos(a)
    const sin = Math.sin(a)
    // local offset (dx right along the text, dy DOWN the page) rotated into page space (y down)
    const px = x + dx * cos + dy * sin
    const py = y - dx * sin + dy * cos
    this.doc._useFont(font)
    this.save()
    this.raw(`${rgb(opts.color ?? '#000000')} rg`)
    this.raw(`BT /${font.key} ${num(size)} Tf ${num(cos)} ${num(sin)} ${num(-sin)} ${num(cos)} ${this.X(px)} ${this.Y(py)} Tm ${hex(winAnsiCodes(s))} Tj ET`)
    return this.restore()
  }

  /** Draw an image from doc.addJpeg() into the box (x, y, w, h). */
  image(img, x, y, w, h) {
    this.images.add(img)
    return this.raw(`q ${num(w)} 0 0 ${num(h)} ${this.X(x)} ${this.Y(y + h)} cm /${img.key} Do Q`)
  }
}

// ---- document ---------------------------------------------------------------------------------
export function createPdf(info = {}) {
  const pages = []
  const images = []
  const usedFonts = new Set()
  const doc = {
    pages,
    textWidth,
    wrapText,
    addPage(width = LETTER_LANDSCAPE.width, height = LETTER_LANDSCAPE.height) {
      const p = new Page(doc, width, height)
      pages.push(p)
      return p
    },
    /** Register a baseline JPEG (Uint8Array). Returns a handle for page.image(). */
    addJpeg(bytes) {
      const meta = jpegInfo(bytes)
      if (meta.components !== 3 && meta.components !== 1) throw new Error('Only RGB or greyscale JPEG images are supported.')
      const img = { key: `Im${images.length + 1}`, bytes, ...meta }
      images.push(img)
      return img
    },
    _useFont(f) {
      usedFonts.add(f)
    },
    save() {
      return serialize(pages, images, usedFonts, info)
    },
  }
  return doc
}

function serialize(pages, images, usedFonts, info) {
  const enc = (s) => {
    const b = new Uint8Array(s.length)
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff
    return b
  }
  const chunks = []
  let offset = 0
  const offsets = []
  const write = (part) => {
    const b = typeof part === 'string' ? enc(part) : part
    chunks.push(b)
    offset += b.length
  }
  // object ids: 1 catalog, 2 pages, 3.. fonts, images, then per page (page, content)
  let next = 3
  const fontIds = new Map()
  for (const f of Object.values(FONTS)) if (usedFonts.has(f)) fontIds.set(f, next++)
  const imageIds = new Map(images.map((im) => [im, next++]))
  const pageIds = pages.map(() => {
    const id = next
    next += 2
    return id
  })
  const infoId = next++
  const obj = (id, body) => {
    offsets[id] = offset
    write(`${id} 0 obj\n`)
    if (typeof body === 'string') write(body)
    else body()
    write('\nendobj\n')
  }

  write('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>')
  obj(2, `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`)
  for (const [f, id] of fontIds) obj(id, `<< /Type /Font /Subtype /Type1 /BaseFont /${f.base} /Encoding /WinAnsiEncoding >>`)
  for (const [im, id] of imageIds) {
    obj(id, () => {
      write(`<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace /${im.components === 1 ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`)
      write(im.bytes)
      write('\nendstream')
    })
  }
  const fontRes = [...fontIds].map(([f, id]) => `/${f.key} ${id} 0 R`).join(' ')
  pages.forEach((p, i) => {
    const id = pageIds[i]
    const xo = [...p.images].map((im) => `/${im.key} ${imageIds.get(im)} 0 R`).join(' ')
    const res = `<< /ProcSet [/PDF /Text /ImageC]${fontRes ? ` /Font << ${fontRes} >>` : ''}${xo ? ` /XObject << ${xo} >>` : ''} >>`
    obj(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(p.width)} ${num(p.height)}] /Resources ${res} /Contents ${id + 1} 0 R >>`)
    const content = p.ops.join('\n')
    obj(id + 1, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
  })
  const d = info.date ?? new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const pdfDate = `D:${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  obj(
    infoId,
    `<< ${info.title ? `/Title ${pdfString(info.title)} ` : ''}${info.subject ? `/Subject ${pdfString(info.subject)} ` : ''}/Producer ${pdfString(info.producer ?? 'Sunroom Configurator')} /CreationDate ${pdfString(pdfDate)} >>`,
  )
  const xref = offset
  write(`xref\n0 ${next}\n0000000000 65535 f \n`)
  for (let id = 1; id < next; id++) write(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`)
  write(`trailer\n<< /Size ${next} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`)

  const out = new Uint8Array(offset)
  let o = 0
  for (const c of chunks) {
    out.set(c, o)
    o += c.length
  }
  return out
}
