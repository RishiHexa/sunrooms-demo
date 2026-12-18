/**
 * Table sheets of the drawing set: the cut list summary (pieces grouped for cutting, from
 * summarizeCutList) and the notes & assumptions. Paginated: each function fills pages from
 * `newPage()` until everything is drawn. Values are the cut list's own (computeCutList).
 */
import { summarizeCutList } from '../cutlist.js'
import { CONVENTIONS } from '../cutlistExport.js'
import { AREA, C, fmtDeg, fmtLen, paragraph, table, TITLE_TOP } from './kit.js'

/** Cut list summary pages. Returns the pages it used. */
export function cutListSheets(newPage, ctx) {
  const { cutList, unit } = ctx
  const groups = summarizeCutList(cutList.rows)
  const ang = (a, b) => (a == null ? '' : Math.abs(a - (b ?? a)) < 1e-9 ? fmtDeg(a) : `${fmtDeg(a)} / ${fmtDeg(b)}`)
  const cols = [
    { header: 'Part', w: 60, font: 'bold' },
    { header: 'Name', w: 104 },
    { header: 'Position', w: 50 },
    { header: 'Qty', w: 24, align: 'right', font: 'bold' },
    { header: `Running length (${unit})`, w: 58, align: 'right', font: 'bold' },
    { header: `Short point (${unit})`, w: 52, align: 'right' },
    { header: 'Angles end 1 / 2', w: 62, align: 'center' },
    { header: 'Orientation', w: 54 },
    { header: 'Bevel', w: 40, align: 'center' },
    { header: 'Coped', w: 30, align: 'center' },
    { header: 'Marks', w: 198 },
  ]
  const rows = groups.map((g) => [
    g.part,
    g.partName,
    g.position,
    String(g.qty),
    fmtLen(g.runningLength, unit),
    fmtLen(g.shortPoint, unit),
    ang(g.angle1, g.angle2),
    g.orientation,
    ang(g.bevel1, g.bevel2),
    g.coped ? 'Yes' : '',
    g.marks.join(', ') + (g.assumption ? `  [${(g.assumption.match(/\b(A45|S180|AF)-\d\b/g) ?? ['assumed']).filter((v, i, a) => a.indexOf(v) === i).join(', ')}]` : ''),
  ])
  const pages = []
  let start = 0
  while (start < rows.length || !pages.length) {
    const page = newPage()
    pages.push(page)
    let y = AREA.y
    if (pages.length === 1) {
      y = paragraph(
        page,
        `${groups.length} cuts, ${cutList.rows.reduce((s, r) => s + r.qty, 0)} pieces (wall frame and glass stops; roof members are not in the cut list yet). Pieces with the same part, cut and coping are grouped; the marks name every piece. Full per-piece list: Parts list > Export (Excel).`,
        AREA.x,
        y,
        AREA.w,
        { size: 7.5, color: C.ink2 },
      ).y + 4
    }
    const r = table(page, AREA.x, y, cols, rows, { size: 6.5, start })
    if (r.next === start) break // a row taller than a page: never happens with these columns
    start = r.next
  }
  return pages
}

/** Every note of the set, grouped, as [{ title, items: string[] }]. */
export function notesFor(ctx) {
  const { layout, cutList, roof, buildNotes } = ctx
  const out = []
  out.push({
    title: 'Drawings',
    items: [
      'Wall lengths and heights are outside lines: wall lengths are measured on the exterior line between plan corners; heights are to the top of the top channel on the exterior line, above the underside of the bottom channel.',
      'Panel openings are body face to body face (the supplier panel formula X). The panel joint P between openings, and the corner, house and joint allowances at the wall ends, come from PanelCalcs-4Season.dxf unless noted as assumed.',
      'Glass, sashes, door leaves and solid infill are drawn for reading only: the supplier files have no GF50 glazing, sash, slider, casement or door-leaf profiles. Lite outlines are not glass sizes.',
      'Elevations are seen from OUTSIDE, left to right. Wall numbers follow the walls round the room from the house; the wall names (Left, Front, ...) are the cut list marks.',
      'Scales are true when the sheet is printed on US Letter at 100% (no "fit to page").',
    ],
  })
  if (cutList) {
    out.push({ title: 'Cut list conventions', items: [...CONVENTIONS] })
    out.push({ title: `Cut list notes (rules v${cutList.rulesVersion})`, items: [...cutList.notes] })
  }
  const warn = layout.warnings.map((w) => w.message)
  const extra = [...(layout.assumed ?? []).map((a) => a.message)]
  if (warn.length || extra.length) out.push({ title: 'Layout warnings', items: [...new Set([...warn, ...extra])] })
  if (roof && (roof.warnings?.length || roof.notes?.length)) out.push({ title: 'Roof', items: [...(roof.warnings ?? []), ...(roof.notes ?? [])] })
  if (ctx.floor) out.push({ title: `Floor (rules v${ctx.floor.version})`, items: [...ctx.floor.warnings, ...ctx.floor.assumptions] })
  else if (ctx.floorError) out.push({ title: 'Floor', items: [`The floor is not drawn: ${ctx.floorError}`] })
  if (buildNotes?.length) out.push({ title: '3D views', items: buildNotes })
  return out
}

/** Notes pages: two columns of wrapped paragraphs. Returns the pages it used. */
export function notesSheets(newPage, ctx) {
  const groups = notesFor(ctx)
  const colW = (AREA.w - 24) / 2
  const pages = []
  let page = null
  let col = 0
  let y = 0
  const maxY = TITLE_TOP - 10
  const startPage = () => {
    page = newPage()
    pages.push(page)
    col = 0
    y = AREA.y
  }
  const nextCol = () => {
    if (col === 0) {
      col = 1
      y = AREA.y
    } else startPage()
  }
  startPage()
  const x = () => AREA.x + col * (colW + 24)
  for (const g of groups) {
    if (y + 40 > maxY) nextCol()
    page.text(g.title, x(), y + 10, { size: 9.5, font: 'bold', color: C.title })
    y += 15
    for (const item of g.items) {
      let text = `• ${item}`
      for (;;) {
        const r = paragraph(page, text, x(), y, colW, { size: 7, color: C.ink, maxY })
        y = r.y + 3
        if (!r.rest) break
        nextCol()
        text = r.rest
      }
    }
    y += 6
  }
  return pages
}
