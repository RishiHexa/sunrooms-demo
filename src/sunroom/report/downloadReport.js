/**
 * Browser glue for the drawing set: render the 3D views, build the PDF, download it.
 * The 3D views are optional: without WebGL the set is made without them (the overview says so).
 */
import { buildReport, reportFileName } from './buildReport.js'
import { renderReportViews } from './renderViews.js'

/**
 * @returns {Promise<{ ok: true, name: string, pages: number, warning?: string } | { ok: false, error: string }>}
 */
export async function downloadReport({ layout, roof = null, unit = 'in', look }) {
  if (!layout?.house) return { ok: false, error: 'Draw the room against a house wall first.' }
  if (!layout.ok) return { ok: false, error: `The layout has errors: ${layout.errors[0]?.message ?? 'fix them first.'}` }
  let images = []
  let buildNotes = []
  let warning
  try {
    const r = await renderReportViews(layout, look)
    images = r.images
    buildNotes = r.notes ?? []
  } catch (e) {
    console.warn('Drawing set: 3D views not rendered', e)
    warning = 'the 3D views could not be rendered here, so the overview has none'
  }
  try {
    const now = new Date()
    const { bytes, pages } = buildReport({ layout, roof, unit, images, buildNotes, generatedAt: now })
    const name = reportFileName(now)
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
    const a = document.createElement('a')
    a.href = url
    a.download = name
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
    return { ok: true, name, pages, warning }
  } catch (e) {
    console.error('Drawing set failed', e)
    return { ok: false, error: e?.message ?? String(e) }
  }
}
