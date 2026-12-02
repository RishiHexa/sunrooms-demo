/**
 * Minimal .xlsx (Office Open XML) writer — no dependencies.
 *
 * Numbers are written at full double precision; the cell format only controls how many decimals
 * Excel displays, so no value is rounded by the export. Text is written as inline strings.
 * The package is a ZIP with stored (uncompressed) entries.
 *
 * buildXlsx([{ name, columns: [{ header, width?, format? }], rows: [[...]] }]) -> Uint8Array
 *   format: 'text' (default) | 'int' | 'dec4' (0.0000) | 'dec2' (0.00) | 'dec1' (0.0)
 *   cell value null / undefined / '' -> empty cell
 */

const STYLE = { text: 0, header: 1, int: 2, dec4: 3, dec2: 4, dec1: 5, wrap: 6 }

const esc = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // characters not allowed in XML 1.0
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')

function colName(i) {
  let s = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

function sheetXml(sheet) {
  const cols = sheet.columns
  const out = []
  out.push('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>')
  out.push('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">')
  if (sheet.freezeHeader !== false) {
    out.push('<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>')
  }
  out.push('<cols>')
  cols.forEach((c, i) => out.push(`<col min="${i + 1}" max="${i + 1}" width="${c.width ?? 12}" customWidth="1"/>`))
  out.push('</cols><sheetData>')
  const cell = (ref, v, style) => {
    if (v == null || v === '') return ''
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) throw new Error(`Cell ${ref}: not a finite number.`)
      return `<c r="${ref}" s="${style}"><v>${v}</v></c>`
    }
    return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${esc(v)}</t></is></c>`
  }
  out.push(`<row r="1">${cols.map((c, i) => cell(`${colName(i)}1`, c.header, STYLE.header)).join('')}</row>`)
  sheet.rows.forEach((row, r) => {
    const rn = r + 2
    out.push(`<row r="${rn}">${cols.map((c, i) => cell(`${colName(i)}${rn}`, row[i], typeof row[i] === 'number' ? STYLE[c.format] ?? STYLE.text : c.format === 'wrap' ? STYLE.wrap : STYLE.text)).join('')}</row>`)
  })
  out.push('</sheetData>')
  if (sheet.autoFilter !== false && cols.length) out.push(`<autoFilter ref="A1:${colName(cols.length - 1)}${sheet.rows.length + 1}"/>`)
  out.push('</worksheet>')
  return out.join('')
}

const STYLES_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="3"><numFmt numFmtId="164" formatCode="0.0000"/><numFmt numFmtId="165" formatCode="0.00"/><numFmt numFmtId="166" formatCode="0.0"/></numFmts>' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFDCE3EC"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="7">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
  '<xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>' +
  '</cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>'

function sheetName(name, used) {
  let n = String(name).replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Sheet'
  let k = 2
  while (used.has(n.toLowerCase())) n = `${String(name).slice(0, 28)} ${k++}`
  used.add(n.toLowerCase())
  return n
}

export function buildXlsx(sheets) {
  if (!sheets.length) throw new Error('A workbook needs at least one sheet.')
  const used = new Set()
  const names = sheets.map((s) => sheetName(s.name, used))
  const files = []
  files.push([
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
      '</Types>',
  ])
  files.push([
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>',
  ])
  files.push([
    'xl/workbook.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets>' + names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets>' +
      (sheets.some((s) => s.autoFilter !== false)
        ? '<definedNames>' + sheets.map((s, i) => (s.autoFilter === false || !s.columns.length ? '' : `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${esc(names[i].replace(/'/g, "''"))}'!$A$1:$${colName(s.columns.length - 1)}$${s.rows.length + 1}</definedName>`)).join('') + '</definedNames>'
        : '') +
      '</workbook>',
  ])
  files.push([
    'xl/_rels/workbook.xml.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
      `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      '</Relationships>',
  ])
  files.push(['xl/styles.xml', STYLES_XML])
  sheets.forEach((s, i) => files.push([`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)]))
  return zipStore(files)
}

// ---- ZIP (stored entries) ---------------------------------------------------------------------
let CRC_TABLE = null
function crc32(bytes) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      CRC_TABLE[n] = c >>> 0
    }
  }
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function zipStore(files) {
  const enc = new TextEncoder()
  const entries = files.map(([name, text]) => ({ name: enc.encode(name), data: enc.encode(text) }))
  // fixed DOS timestamp (1980-01-01 00:00): identical input -> byte-identical file
  const DOS_TIME = 0
  const DOS_DATE = (0 << 9) | (1 << 5) | 1
  let size = 22
  for (const e of entries) size += 30 + e.name.length + e.data.length + 46 + e.name.length
  const buf = new Uint8Array(size)
  const dv = new DataView(buf.buffer)
  let off = 0
  const central = []
  for (const e of entries) {
    e.crc = crc32(e.data)
    e.offset = off
    dv.setUint32(off, 0x04034b50, true)
    dv.setUint16(off + 4, 20, true) // version needed
    dv.setUint16(off + 6, 0x0800, true) // UTF-8 names
    dv.setUint16(off + 8, 0, true) // stored
    dv.setUint16(off + 10, DOS_TIME, true)
    dv.setUint16(off + 12, DOS_DATE, true)
    dv.setUint32(off + 14, e.crc, true)
    dv.setUint32(off + 18, e.data.length, true)
    dv.setUint32(off + 22, e.data.length, true)
    dv.setUint16(off + 26, e.name.length, true)
    dv.setUint16(off + 28, 0, true)
    buf.set(e.name, off + 30)
    buf.set(e.data, off + 30 + e.name.length)
    off += 30 + e.name.length + e.data.length
    central.push(e)
  }
  const cdStart = off
  for (const e of central) {
    dv.setUint32(off, 0x02014b50, true)
    dv.setUint16(off + 4, 20, true)
    dv.setUint16(off + 6, 20, true)
    dv.setUint16(off + 8, 0x0800, true)
    dv.setUint16(off + 10, 0, true)
    dv.setUint16(off + 12, DOS_TIME, true)
    dv.setUint16(off + 14, DOS_DATE, true)
    dv.setUint32(off + 16, e.crc, true)
    dv.setUint32(off + 20, e.data.length, true)
    dv.setUint32(off + 24, e.data.length, true)
    dv.setUint16(off + 28, e.name.length, true)
    dv.setUint16(off + 30, 0, true)
    dv.setUint16(off + 32, 0, true)
    dv.setUint16(off + 34, 0, true)
    dv.setUint16(off + 36, 0, true)
    dv.setUint32(off + 38, 0, true)
    dv.setUint32(off + 42, e.offset, true)
    buf.set(e.name, off + 46)
    off += 46 + e.name.length
  }
  dv.setUint32(off, 0x06054b50, true)
  dv.setUint16(off + 8, central.length, true)
  dv.setUint16(off + 10, central.length, true)
  dv.setUint32(off + 12, off - cdStart, true)
  dv.setUint32(off + 16, cdStart, true)
  return buf
}
