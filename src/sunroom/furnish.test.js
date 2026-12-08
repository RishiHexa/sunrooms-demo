import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import { computeLayout } from './layout.js'
import { SPEC_4SEASON as S } from './spec4season.js'
import { createDefaultPlan } from '../floorplan/defaults.js'
import { chamferCorner, setPanelOption, wallEndpoints } from '../floorplan/geometry.js'
import { CEILING_PROPS, CLEAR, PROP_IDS, PROP_SIZE, planFurniture, rect, rectInRoom, rectsOverlap } from './furnish.js'

function room(w, d, opts = {}) {
  return {
    vertices: [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: d },
      { x: 0, y: d },
    ],
    walls: [0, 1, 2, 3].map((i) => ({ orientation: i % 2 ? 'v' : 'h', locked: false, house: i === 0, panels: opts.panels?.[i] ?? null })),
    ...(opts.roof ? { roof: opts.roof } : {}),
  }
}

const facing = (it) => ({ x: Math.sin(it.yaw), y: Math.cos(it.yaw) })
const footprint = (it) => {
  const [w, , d] = PROP_SIZE[it.id]
  return rect({ x: it.x, y: it.y }, facing(it), w / 2, d / 2)
}
const segsOf = (plan) =>
  plan.walls.map((w, i) => {
    const [a, b] = wallEndpoints(plan, i)
    return { a, b, clear: w.house ? CLEAR.house : CLEAR.wall }
  })

/** the invariants every arrangement must keep */
function checkInvariants(lay, items) {
  const plan = lay.planRef
  const segs = segsOf(plan)
  const keys = items.map((i) => i.key)
  expect(new Set(keys).size).toBe(keys.length) // each prop once
  const standing = items.filter((i) => i.mount === 'floor' && i.id !== 'int_rug')
  for (const it of items.filter((i) => i.mount !== 'on')) {
    expect(PROP_IDS).toContain(it.id)
    expect(rectInRoom(footprint(it), plan, segs), `${it.key} inside the walls`).toBe(true)
  }
  for (let i = 0; i < standing.length; i++)
    for (let j = i + 1; j < standing.length; j++)
      expect(rectsOverlap(footprint(standing[i]), footprint(standing[j])), `${standing[i].key} / ${standing[j].key}`).toBe(false)
  for (const it of items) {
    expect(Number.isFinite(it.x) && Number.isFinite(it.y) && Number.isFinite(it.z) && Number.isFinite(it.yaw)).toBe(true)
    if (CEILING_PROPS.includes(it.id)) expect(it.mount).toBe('ceiling')
  }
}

describe('prop sizes', () => {
  it('match the delivered manifest (bbox_in, within 0.5")', () => {
    const manifest = JSON.parse(fs.readFileSync(new URL('../../public/props/props-manifest.json', import.meta.url), 'utf8'))
    expect(manifest.map((m) => m.id).sort()).toEqual([...PROP_IDS].sort())
    for (const m of manifest) {
      const [w, h, d] = PROP_SIZE[m.id]
      if (m.id === 'int_ceiling_fan') {
        // the footprint is the 52" blade sweep; the 5-blade bbox is smaller
        expect(w).toBeGreaterThanOrEqual(m.bbox_in[0])
        expect(d).toBeGreaterThanOrEqual(m.bbox_in[2])
        expect(h).toBeCloseTo(m.bbox_in[1], 1)
        continue
      }
      expect(Math.abs(w - m.bbox_in[0])).toBeLessThan(0.5)
      expect(Math.abs(h - m.bbox_in[1])).toBeLessThan(0.5)
      expect(Math.abs(d - m.bbox_in[2])).toBeLessThan(0.5)
    }
  })
  it('every prop file exists in public/props', () => {
    for (const id of PROP_IDS) expect(fs.existsSync(new URL(`../../public/props/${id}.glb`, import.meta.url)), id).toBe(true)
  })
})

describe('planFurniture', () => {
  it('returns nothing for an invalid layout', () => {
    expect(planFurniture(null)).toEqual([])
    expect(planFurniture({ ok: false })).toEqual([])
    const bad = computeLayout({ ...room(216, 144), walls: room(216, 144).walls.map((w) => ({ ...w, house: false })) }, S)
    expect(bad.ok).toBe(false)
    expect(planFurniture(bad)).toEqual([])
  })

  it('furnishes the 216 x 144 supplier room: full living set, fan, plants', () => {
    const lay = computeLayout(room(216, 144, { panels: { 1: 2, 2: 4, 3: 2 } }), S)
    expect(lay.ok).toBe(true)
    const items = planFurniture(lay)
    const keys = items.map((i) => i.key)
    for (const k of ['loveseat', 'coffee-table', 'rug', 'armchair-left', 'armchair-right', 'side-table', 'floor-lamp', 'plant-floor', 'ceiling-fan', 'cushion-left', 'cushion-right', 'throw', 'plant-table'])
      expect(keys, k).toContain(k)
    checkInvariants(lay, items)
    // loveseat faces away from the house (+y here), its back ~10" off the house wall
    const ls = items.find((i) => i.key === 'loveseat')
    expect(facing(ls).y).toBeCloseTo(1, 9)
    expect(ls.y - PROP_SIZE.int_loveseat[2] / 2).toBeCloseTo(CLEAR.backToHouse, 9)
    // fan blades clear the headroom
    const fan = items.find((i) => i.key === 'ceiling-fan')
    expect(fan.ceilingEstimate - PROP_SIZE.int_ceiling_fan[1]).toBeGreaterThanOrEqual(CLEAR.fanHeadroom)
  })

  it('is deterministic', () => {
    const lay = computeLayout(room(240, 156), S)
    expect(planFurniture(lay)).toEqual(planFurniture(lay))
  })

  it('a wide room adds the bistro set beside the living group', () => {
    const lay = computeLayout(room(330, 156), S)
    expect(lay.ok).toBe(true)
    const items = planFurniture(lay)
    const keys = items.map((i) => i.key)
    expect(keys).toContain('loveseat')
    expect(keys).toContain('bistro-table')
    expect(keys).toContain('bistro-chair-left')
    checkInvariants(lay, items)
  })

  it('the small default room gets only what fits, inside the walls', () => {
    const lay = computeLayout(createDefaultPlan(), S)
    expect(lay.ok).toBe(true)
    const items = planFurniture(lay)
    checkInvariants(lay, items)
    expect(items.map((i) => i.key)).not.toContain('armchair-left') // 81" wide: no room for the full set
  })

  it('keeps clear of a door approach', () => {
    const r = setPanelOption(room(216, 144, { panels: { 2: 4 } }), 2, 1, { type: 'door' }, 4)
    expect(r.ok).toBe(true)
    const lay = computeLayout(r.plan, S)
    expect(lay.ok).toBe(true)
    const front = lay.walls.find((w) => w.index === 2)
    const door = front.panels.find((p) => p.type === 'door')
    expect(door).toBeTruthy()
    const items = planFurniture(lay)
    checkInvariants(lay, items)
    // nothing standing within 36" inside the door panel
    const depth = CLEAR.wall + CLEAR.doorApproach
    const p0 = { x: front.origin.x + front.right.x * (door.s0 + door.s1) / 2 + front.inward.x * depth / 2, y: front.origin.y + front.right.y * (door.s0 + door.s1) / 2 + front.inward.y * depth / 2 }
    const zone = rect(p0, front.inward, (door.s1 - door.s0) / 2, depth / 2)
    for (const it of items.filter((i) => i.mount === 'floor' && i.id !== 'int_rug')) expect(rectsOverlap(footprint(it), zone), it.key).toBe(false)
  })

  it('a chamfered room keeps every prop inside the walls', () => {
    const r = chamferCorner(room(216, 144), 2, 36)
    expect(r.ok).toBe(true)
    const lay = computeLayout(r.plan, S)
    expect(lay.ok).toBe(true)
    const items = planFurniture(lay)
    expect(items.length).toBeGreaterThan(5)
    checkInvariants(lay, items)
  })

  it('a rotated room (house wall on the right) faces the seating away from the house', () => {
    const plan = room(144, 216)
    plan.walls = plan.walls.map((w, i) => ({ ...w, house: i === 1 }))
    const lay = computeLayout(plan, S)
    expect(lay.ok).toBe(true)
    const items = planFurniture(lay)
    checkInvariants(lay, items)
    const ls = items.find((i) => i.key === 'loveseat')
    expect(ls).toBeTruthy()
    const f = facing(ls)
    expect(f.x * lay.house.eout.x + f.y * lay.house.eout.y).toBeCloseTo(1, 9)
  })

  it('Studio roof: ceiling props use the gable heights', () => {
    const lay = computeLayout(room(216, 144, { roof: { style: 'studio' } }), S)
    if (!lay.ok) return
    const items = planFurniture(lay)
    checkInvariants(lay, items)
    const fan = items.find((i) => i.key === 'ceiling-fan')
    if (fan) expect(fan.ceilingEstimate).toBeGreaterThan(lay.house.eaveHeight)
  })
})
