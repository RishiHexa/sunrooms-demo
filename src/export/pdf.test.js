import { describe, expect, it } from 'vitest'
import { createPdf, jpegInfo, textWidth, winAnsiCodes, wrapText } from './pdf.js'

const ascii = (bytes) => new TextDecoder('latin1').decode(bytes)

/** Smallest JPEG header the parser needs: SOI, an APP0 segment, SOF0 with height / width. */
function fakeJpeg(w, h) {
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1,
    0xff, 0xd9,
  ])
}

describe('pdf writer', () => {
  it('writes a valid file: header, pages, xref offsets pointing at their objects', () => {
    const doc = createPdf({ title: 'Test' })
    const p1 = doc.addPage()
    p1.text('Hello “world” — 45°', 40, 40, { size: 12 })
    p1.rect(10, 10, 100, 50, { stroke: '#000000', fill: '#d5eae6' })
    const p2 = doc.addPage()
    p2.path([['M', 0, 0], ['C', 10, 0, 20, 10, 20, 20], ['Z']], { stroke: '#ff0000', dash: [2, 1] })
    const s = ascii(doc.save())
    expect(s.startsWith('%PDF-1.')).toBe(true)
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true)
    expect(s).toMatch(/\/Type \/Pages[^>]*\/Count 2/)
    const xrefAt = Number(/startxref\s+(\d+)/.exec(s)[1])
    expect(s.slice(xrefAt, xrefAt + 4)).toBe('xref')
    const [, first, count] = /xref\s+(\d+) (\d+)/.exec(s.slice(xrefAt)).map(Number)
    expect(first).toBe(0)
    const entries = s.slice(xrefAt).split(/\r?\n/).slice(2, 2 + count)
    entries.slice(1).forEach((e, i) => {
      const off = Number(e.slice(0, 10))
      expect(s.slice(off).startsWith(`${i + 1} 0 obj`)).toBe(true)
    })
  })

  it('encodes text as WinAnsi and gives widths from the font metrics', () => {
    expect(winAnsiCodes('°')).toEqual([0xb0])
    expect(winAnsiCodes('—')).toEqual([0x97])
    expect(textWidth('', 10)).toBe(0)
    expect(textWidth('MMMM', 10)).toBeCloseTo(4 * 8.33, 1) // Helvetica M = 833/1000
    expect(textWidth('MMMM', 10, 'bold')).toBeGreaterThanOrEqual(textWidth('MMMM', 10))
    const lines = wrapText('one two three four five six seven', 40, 10)
    expect(lines.length).toBeGreaterThan(1)
    for (const l of lines) expect(textWidth(l, 10)).toBeLessThanOrEqual(40 + 1e-9)
  })

  it('reads JPEG sizes and embeds the image', () => {
    const jpg = fakeJpeg(640, 480)
    expect(jpegInfo(jpg)).toMatchObject({ width: 640, height: 480 })
    const doc = createPdf()
    const img = doc.addJpeg(jpg)
    expect(img).toMatchObject({ width: 640, height: 480 })
    doc.addPage().image(img, 0, 0, 100, 75)
    const s = ascii(doc.save())
    expect(s).toContain('/DCTDecode')
    expect(s).toMatch(/\/Width 640/)
  })

  it('refuses numbers that are not finite', () => {
    const doc = createPdf()
    expect(() => doc.addPage().line(0, 0, NaN, 1)).toThrow(/finite/)
  })
})
