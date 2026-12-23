/**
 * Drawing set (PDF) of a sunroom configuration — pure: layout + roof + cut list (+ optional
 * rendered 3D views as JPEG bytes) in, PDF bytes out. No DOM, so it runs in tests and under Node.
 *
 * Sheets, in order:
 *   1  Overview            3D views, room figures, contents
 *   2  Floor plan          dimensioned plan, wall schedule, roof panels
 *   3  Roof plan           every roof panel (marks, widths, overhangs), panel schedule
 *   4  Roof section        heights, slope / pitch, panel length along the slope
 *   (+) Floor framing plan / Floor section & materials   only when the plan has a framed floor
 *   5+ Wall n              exterior elevation of each wall, panel schedule, wall notes
 *   .. Parts & profiles    every die used, to scale, with how it connects
 *   .. Connection details  assembled sections through real places in this room
 *   .. Cut list            pieces grouped for cutting
 *   .. Notes               conventions, assumptions, warnings
 */
import { createPdf } from '../../export/pdf.js'
import { computeCutList } from '../cutlist.js'
import { SECTIONS_4SEASON } from '../spec4season.js'
import { orderedWalls, wallNumbers } from '../wallNumbers.js'
import { fmtDate, titleBlock, unitWord } from './kit.js'
import { wallSheet } from './elevation.js'
import { drawContents, overviewSheet, planSheet } from './overview.js'
import { catalogueFor, catalogueSheet, detailSheet, detailsFor, planMembers } from './parts.js'
import { cutListSheets, notesSheets } from './schedule.js'
import { computeGlassStops } from '../glassStops.js'
import { C } from './kit.js'
import { computeRoof } from '../roofPanels.js'
import { roofPlanSheet, roofSectionSheet } from './roof.js'
import { computeFloor } from '../floor.js'
import { floorBomSheets, floorPlanSheet, floorSectionSheet } from './floor.js'

/**
 * @param {object} o
 * @param o.layout  computeLayout result (must be ok)
 * @param o.roof    computeRoof result; null / omitted = computeRoof(layout, sections), as the app does
 * @param o.unit    'in' | 'mm' (display unit; values are stored in inches)
 * @param o.images  [{ bytes: Uint8Array (JPEG), label }] 3D views, first = the large one; optional
 * @param o.buildNotes notes from the 3D build, optional
 * @returns {{ bytes: Uint8Array, pages: number, sheets: { title, page }[] }}
 */
export function buildReport(opts) {
  const { doc, sheets } = composeReport(opts)
  return { bytes: doc.save(), pages: sheets.length, sheets }
}

/** The drawing set as an unsaved document (doc.pages can be inspected / trimmed before doc.save()). */
export function composeReport({ layout, roof: roofIn = null, unit = 'in', images = [], generatedAt = new Date(), sections = SECTIONS_4SEASON, buildNotes = [] }) {
  if (!layout?.house) throw new Error('The layout has no house wall.')
  if (!layout.ok) throw new Error(`The layout has errors: ${layout.errors[0]?.message ?? 'fix them first.'}`)
  const doc = createPdf({ title: `Sunroom drawings ${fmtDate(generatedAt)}`, subject: `${layout.spec.name} sunroom configuration`, date: generatedAt })
  const cutList = computeCutList(layout, sections)
  const roof = roofIn ?? computeRoof(layout, sections)
  const ctx = {
    layout,
    roof,
    unit,
    sections,
    cutList,
    buildNotes,
    numbers: wallNumbers(layout.walls),
    ordered: orderedWalls(layout.walls),
    images: images.map((im) => ({ ...im, handle: doc.addJpeg(im.bytes), width: im.width, height: im.height })),
    scaleLabel: null,
  }
  ctx.images.forEach((im) => {
    im.width = im.handle.width
    im.height = im.handle.height
  })
  ctx.planMembers = planMembers(layout, sections, computeGlassStops(layout, sections).members)

  const sheets = [] // { page, title, scale, legend }
  const contents = [] // { title, index }
  const add = (title, draw, { legend = null, toc = title } = {}) => {
    const page = doc.addPage()
    ctx.scaleLabel = null
    draw(page)
    sheets.push({ page, title, scale: ctx.scaleLabel, legend })
    if (toc) contents.push({ title: toc, index: sheets.length })
    return page
  }

  const overview = add('Sunroom overview', (p) => overviewSheet(p, ctx), { toc: 'Overview' })
  add('Floor plan', (p) => planSheet(p, ctx), { legend: { swatch: C.glass, text: 'Glazed opening', sub: 'Wall band = channel depth' } })
  if (roof?.panel) {
    add('Roof plan', (p) => roofPlanSheet(p, ctx), { legend: { swatch: '#e4e9ee', text: 'Roof panels in plan', sub: 'Walls under the roof dashed' } })
    add('Roof section', (p) => roofSectionSheet(p, ctx), { legend: { swatch: '#cfd8df', text: 'Roof panel, cut', sub: 'Indicative: edge members not drawn' } })
  } else if (roof) {
    add('Roof', (p) => roofErrorSheet(p, roof))
  }
  if (layout.planRef) {
    // every room has the framed floor
    const floor = computeFloor(layout.planRef)
    if (floor.ok) {
      ctx.floor = floor
      add('Floor framing plan', (p) => floorPlanSheet(p, ctx), { legend: { swatch: '#ead9b4', text: 'Framing lumber, 2x10', sub: 'Helical piles in red' } })
      add('Floor section & materials', (p) => floorSectionSheet(p, ctx), { legend: { swatch: '#f6d9c4', text: 'Floor build-up', sub: 'Supplier S2 section' }, toc: null })
      // the materials list runs on from the section sheet onto as many pages as it needs
      floorBomSheets(() => {
        const page = doc.addPage()
        sheets.push({ page, title: 'Floor materials', scale: null, legend: null })
        return page
      }, ctx)
    } else ctx.floorError = floor.error
  }
  for (const w of ctx.ordered) {
    const n = ctx.numbers.get(w.index)
    add(`Wall ${n} — ${w.name} · Exterior elevation`, (p) => wallSheet(p, ctx, w), {
      legend: { swatch: C.glass, text: 'Lites drawn to the rail fins', sub: 'Glass / door leaf indicative only' },
      toc: `Wall ${n} — ${w.name} elevation`,
    })
  }
  const cat = catalogueFor(ctx)
  for (let i = 0; i < cat.length; i += 4) {
    add('Parts & profiles', (p) => catalogueSheet(p, ctx, cat.slice(i, i + 4)), {
      legend: { swatch: C.profile, text: 'Die section (supplier data)', sub: 'Overall sizes from the die outline' },
      toc: i === 0 ? 'Parts & profiles' : null,
    })
  }
  const details = detailsFor(ctx)
  details.forEach((d, i) => {
    const letter = String.fromCharCode(65 + i)
    add(`Connection detail ${letter} — ${d.title.replace(/ — .*/, '')}`, (p) => detailSheet(p, ctx, d, letter), {
      legend: { swatch: C.profile, text: 'Die sections as placed in this room', sub: 'Glass indicative only' },
      toc: i === 0 ? 'Connection details' : null,
    })
  })

  // paginated sheets: pages are made by the sheet functions
  const paged = (title, fn, toc) => {
    let first = true
    const newPage = () => {
      const page = doc.addPage()
      sheets.push({ page, title, scale: null, legend: null })
      if (first && toc) contents.push({ title: toc, index: sheets.length })
      first = false
      return page
    }
    fn(newPage, ctx)
  }
  paged('Cut list (wall frame)', cutListSheets, 'Cut list (wall frame)')
  paged('Notes & assumptions', notesSheets, 'Notes & assumptions')

  // title blocks, now that the page count is known
  const N = sheets.length
  const date = fmtDate(generatedAt)
  const stamp = cutList.blocked ? 'NOT FOR PRODUCTION' : null
  sheets.forEach((s, i) => {
    const pageN = i + 1
    const cont = sheets.filter((x) => x.title === s.title).length > 1 ? ` (${sheets.slice(0, i + 1).filter((x) => x.title === s.title).length}/${sheets.filter((x) => x.title === s.title).length})` : ''
    titleBlock(s.page, {
      title: s.title + cont,
      line2: `${layout.spec.name} sunroom · Page ${pageN} of ${N}`,
      date,
      right2: `Dimensions in ${unitWord(unit)}. ${s.scale && s.scale !== 'Not to scale' ? `Scale ${s.scale} on Letter.` : s.scale ? 'Not to scale.' : ''}`.trim(),
      legend: s.legend ? { swatch: s.legend.swatch, text: s.legend.text } : null,
      legend2: s.legend?.sub ?? null,
      stamp,
    })
  })
  drawContents(overview, ctx.contentsAt, contents.map((c) => ({ title: c.title, page: c.index })))
  return { doc, sheets: sheets.map((s, i) => ({ title: s.title, page: i + 1 })) }
}

/** Roof sheet when the roof settings give no panels (e.g. a panel width of 0): says why. */
function roofErrorSheet(page, roof) {
  page.text('The roof cannot be drawn with the current roof settings.', 40, 60, { size: 11, font: 'bold', color: C.accent })
  page.text(roof.error ?? 'No roof panels.', 40, 78, { size: 9, color: C.ink })
}

/** File name for the drawing set: sunroom-drawings-YYYY-MM-DD-HHMM.pdf */
export function reportFileName(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `sunroom-drawings-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.pdf`
}
