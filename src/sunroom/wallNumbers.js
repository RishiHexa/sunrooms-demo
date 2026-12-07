/**
 * Display numbering for walls: "Wall 1 (Left)", "Wall 2 (Front)", ...
 *
 * DISPLAY ONLY. Wall names (layout wall.name) stay as they are: they build the cut-list part marks
 * and the export, so this module never changes them and nothing in manufacturing should read
 * these numbers.
 *
 * Walls are numbered in the order you walk past them outside the room: start at the wall whose
 * left end meets the house, then follow each wall's right end to the next wall, ending back at
 * the house. Works for any number of walls. When the walls can't be followed that way (no house
 * wall, a broken plan), they fall back to the old order by name.
 */

const NAME_ORDER = ['Left', 'Front left', 'Front', 'Front right', 'Right', 'Back']
const nameOrder = (name) => NAME_ORDER.findIndex((n) => name.startsWith(n))

/** Layout walls in display order (a new array; the layout is not changed). */
export function orderedWalls(walls) {
  const byIndex = new Map(walls.map((w) => [w.index, w]))
  const chain = []
  let w = walls.find((x) => x.leftEnd?.kind === 'house')
  while (w && !chain.includes(w)) {
    chain.push(w)
    w = w.rightEnd?.kind === 'house' ? null : byIndex.get(w.rightEnd?.otherWall)
  }
  if (chain.length === walls.length) return chain
  return [...walls].sort((a, b) => nameOrder(a.name) - nameOrder(b.name) || a.name.localeCompare(b.name))
}

/** Map of wall index -> display number (1-based). */
export function wallNumbers(walls) {
  return new Map(orderedWalls(walls).map((w, i) => [w.index, i + 1]))
}

/** "Wall 2 (Front)"; "Wall 2" when the wall has no name. */
export function wallLabel(number, name) {
  return name ? `Wall ${number} (${name})` : `Wall ${number}`
}
