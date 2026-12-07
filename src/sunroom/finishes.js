/**
 * Finish colour choices for the 3D preview, kept apart from look.js so that pure modules (the
 * save / load file format) can use them without pulling in three.js.
 */
export const FRAME_FINISHES = Object.freeze([
  { key: 'white', label: 'White', color: 0xe6e7e3 },
  { key: 'sandstone', label: 'Sandstone', color: 0xd3c5a7 },
  { key: 'bronze', label: 'Bronze', color: 0x5a4535 },
  { key: 'black', label: 'Black', color: 0x2a2c2e },
])
export const ROOF_FINISHES = Object.freeze([
  { key: 'white', label: 'White', color: 0xebebe7 },
  { key: 'sandstone', label: 'Sandstone', color: 0xd8ccb2 },
  { key: 'bronze', label: 'Bronze', color: 0x6a5240 },
  { key: 'slate', label: 'Slate', color: 0x7b8387 },
])
export const DEFAULT_LOOK = Object.freeze({ frame: 'white', roof: 'white', ao: true })

export const finishOf = (list, key) => list.find((f) => f.key === key) ?? list[0]

/** A stored look, sanitised: unknown keys fall back to the defaults. */
export function normalizeLook(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  return {
    frame: finishOf(FRAME_FINISHES, r.frame).key,
    roof: finishOf(ROOF_FINISHES, r.roof).key,
    ao: typeof r.ao === 'boolean' ? r.ao : DEFAULT_LOOK.ao,
  }
}
