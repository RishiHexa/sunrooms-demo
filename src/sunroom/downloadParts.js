import { buildCutListWorkbook } from './cutlistExport.js'

/**
 * Download the parts list (cut list) as an Excel workbook. Shared by the parts list panel in the
 * 3D view and the header button, so both produce the same file from the same cut list. Throws
 * with a readable message when the workbook cannot be made (the caller shows it).
 */
export function downloadPartsList(cutList, layout) {
  if (cutList.blocked) throw new Error(cutList.blocked)
  if (!cutList.rows.length) throw new Error('There are no parts yet.')
  const now = new Date()
  const bytes = buildCutListWorkbook(cutList, { layout, generatedAt: now })
  const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const url = URL.createObjectURL(blob)
  const p = (n) => String(n).padStart(2, '0')
  const name = `sunroom-parts-list-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.xlsx`
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return name
}
