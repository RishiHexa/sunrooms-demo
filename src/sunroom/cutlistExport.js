/**
 * Parts list workbook (Excel) from the cut list. Lengths are exported in inches (the stored unit)
 * with millimetre columns alongside; numbers keep full precision (cell formats only set the
 * displayed decimals). Nothing is recomputed here: every value comes from computeCutList.
 */
import { buildXlsx } from '../export/xlsx.js'
import { MM_PER_INCH } from '../floorplan/units.js'
import { summarizeCutList } from './cutlist.js'

const mm = (v) => (v == null ? null : v * MM_PER_INCH)

export const CONVENTIONS = [
  'Units: lengths in inches (mm columns = inches x 25.4); angles in degrees.',
  'Running length = long point to long point: the longest edge of the piece along its axis. Short point = the shortest edge.',
  'Angles are saw style: 90 = square cut, 45 = 45-degree mitre.',
  'Orientation = the face the cut angle shows on. Depth: across the wall depth (plan mitre, e.g. channels at a corner). Height: in the wall plane (rake bevel, e.g. vertical tops, raked receivers). Compound: both (Angle = depth face, Bevel = height face). Square: 90 both ends. "A / B" = End 1 / End 2 differ.',
  'End 1 = bottom of a vertical piece, left end (seen from outside) of a horizontal or raked piece. End 2 = top / right end.',
  'Long point: the face where that end is longest (exterior / interior across the depth; top / bottom, or left / right seen from outside, in the wall plane).',
]

/**
 * @param cutList computeCutList result
 * @param ctx { layout, spec } for header info and warnings
 * @returns Uint8Array (.xlsx)
 */
export function buildCutListWorkbook(cutList, { layout, generatedAt = new Date() } = {}) {
  if (cutList.blocked) throw new Error(cutList.blocked)
  const rows = cutList.rows
  const cut = {
    name: 'Cut list',
    columns: [
      { header: 'Item', width: 6, format: 'int' },
      { header: 'Mark', width: 24 },
      { header: 'Wall', width: 16 },
      { header: 'Panel', width: 7, format: 'int' },
      { header: 'Part', width: 13 },
      { header: 'Part name', width: 30 },
      { header: 'Profile', width: 20 },
      { header: 'Position', width: 11 },
      { header: 'Qty', width: 6, format: 'int' },
      { header: 'Running length (in)', width: 19, format: 'dec4' },
      { header: 'Short point (in)', width: 16, format: 'dec4' },
      { header: 'Angle 1 (°)', width: 11, format: 'dec2' },
      { header: 'Angle 2 (°)', width: 11, format: 'dec2' },
      { header: 'Orientation', width: 19 },
      { header: 'Bevel 1 (°)', width: 11, format: 'dec2' },
      { header: 'Bevel 2 (°)', width: 11, format: 'dec2' },
      { header: 'Long point end 1', width: 20 },
      { header: 'Long point end 2', width: 20 },
      { header: 'Coped', width: 8 },
      { header: 'Running length (mm)', width: 19, format: 'dec1' },
      { header: 'Short point (mm)', width: 16, format: 'dec1' },
      // added in cut list rules v2 (appended so the earlier columns keep their places)
      { header: 'Detail', width: 28 },
      { header: 'Assumption', width: 60, format: 'wrap' },
    ],
    rows: rows.map((r) => [
      r.item, r.mark, r.wallName, r.panel, r.part, r.partName, r.profile, r.position, r.qty,
      r.runningLength, r.shortPoint, r.angle1, r.angle2, r.orientation, r.bevel1, r.bevel2,
      r.end1.longPoint, r.end2.longPoint, r.coped ? 'Yes' : '', mm(r.runningLength), mm(r.shortPoint),
      r.detail ?? '', r.assumption ?? '',
    ]),
  }
  const groups = summarizeCutList(rows)
  const summary = {
    name: 'Summary',
    columns: [
      { header: 'Part', width: 13 },
      { header: 'Part name', width: 26 },
      { header: 'Profile', width: 20 },
      { header: 'Position', width: 11 },
      { header: 'Qty', width: 6, format: 'int' },
      { header: 'Running length (in)', width: 19, format: 'dec4' },
      { header: 'Short point (in)', width: 16, format: 'dec4' },
      { header: 'Angle 1 (°)', width: 11, format: 'dec2' },
      { header: 'Angle 2 (°)', width: 11, format: 'dec2' },
      { header: 'Orientation', width: 19 },
      { header: 'Bevel 1 (°)', width: 11, format: 'dec2' },
      { header: 'Bevel 2 (°)', width: 11, format: 'dec2' },
      { header: 'Long point end 1', width: 20 },
      { header: 'Long point end 2', width: 20 },
      { header: 'Coped', width: 8 },
      { header: 'Running length (mm)', width: 19, format: 'dec1' },
      { header: 'Marks', width: 60, format: 'wrap' },
      { header: 'Assumption', width: 60, format: 'wrap' },
    ],
    rows: groups.map((g) => [
      g.part, g.partName, g.profile, g.position, g.qty, g.runningLength, g.shortPoint, g.angle1, g.angle2,
      g.orientation, g.bevel1, g.bevel2, g.end1.longPoint, g.end2.longPoint, g.coped ? 'Yes' : '', mm(g.runningLength), g.marks.join(', '),
      g.assumption ?? '',
    ]),
  }
  const info = [
    ['System', layout?.spec?.name ?? ''],
    ['Generated', generatedAt.toISOString()],
    ['Cut list rules', cutList.rulesVersion != null ? `v${cutList.rulesVersion}` : ''],
    ['Pieces', rows.reduce((s, r) => s + r.qty, 0)],
    ...CONVENTIONS.map((c) => ['Convention', c]),
    ...cutList.notes.map((n) => ['Note', n]),
    ...(layout?.warnings ?? []).map((w) => ['Layout warning', w.message]),
  ]
  const notes = {
    name: 'Notes',
    columns: [{ header: 'Item', width: 16 }, { header: 'Detail', width: 120, format: 'wrap' }],
    rows: info,
    autoFilter: false,
  }
  return buildXlsx([cut, summary, notes])
}
