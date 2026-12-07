/**
 * Parts list vs 3D model: every cut-list row has exactly one structural mesh in the 3D model, and
 * every structural mesh (wall frame, corner, glass stop) has exactly one row. READ-ONLY audit:
 * nothing here feeds the layout or the cut list (the 3D is only inspected).
 *
 * Mesh identity follows the viewer (SunroomViewer3D.vue componentKey):
 *   `${top group name}/${userData.component ?? mesh.name}`   (what "View in 3D" isolates).
 * Visual-only meshes (userData.visual: glass, sash, door leaf, handle, solid infill), the house
 * context and the roof group are NOT parts of the wall-frame cut list (the roof is documented as
 * not listed yet); they are reported, not asserted as rows.
 */
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { computeLayout } from './layout.js'
import { SPEC_4SEASON as S, SECTIONS_4SEASON } from './spec4season.js'
import { computeCutList } from './cutlist.js'
import { buildSunroom } from './build3d.js'
import { createDefaultPlan } from '../floorplan/defaults.js'
import { chamferCorner, splitWall, setRoofStyle } from '../floorplan/geometry.js'
import { applyStudioRoof } from './studio.js'

const ok = (r) => {
  if (!r.ok) throw new Error(r.error)
  return r.plan
}
const plan = (v, o = {}) => ({
  vertices: v.map(([x, y]) => ({ x, y })),
  walls: v.map((_, i) => ({
    orientation: null, locked: false, house: i === 0,
    panels: o.panels?.[i] ?? null, windows: o.windows?.[i] ?? null, sizes: o.sizes?.[i] ?? null,
  })),
  heights: o.heights ?? { front: null, back: null },
})
const rectPlan = (w, d, o) => plan([[0, 0], [w, 0], [w, d], [0, d]], o)
const rect = (w, d) => {
  const p = createDefaultPlan()
  p.vertices = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: d }, { x: 0, y: d }]
  return p
}

/** The scenarios: each must lay out WITHOUT errors, otherwise the audit would say nothing. */
const SCENARIOS = {
  'supplier room 216x144, default panels': () => rectPlan(216, 144, { panels: { 1: 2, 2: 4, 3: 2 } }),
  'all 3V (knee + transom rails)': () =>
    rectPlan(216, 144, {
      panels: { 1: 2, 2: 4, 3: 2 },
      windows: { 1: Array(2).fill({ type: 'fixed', transom: true }), 2: Array(4).fill({ type: 'fixed', transom: true }), 3: Array(2).fill({ type: 'fixed', transom: true }) },
    }),
  'slider + casement + solid + fixed mix': () =>
    rectPlan(216, 144, {
      panels: { 1: 3, 2: 6, 3: 4 },
      windows: {
        1: [{ type: 'slider', transom: false }, { type: 'solid', transom: false }, { type: 'fixed' }],
        2: [{ type: 'slider' }, { type: 'casement' }, { type: 'fixed', transom: true }, { type: 'solid' }, { type: 'fixed' }, { type: 'slider', transom: true }],
        3: [{ type: 'casement' }, { type: 'slider', transom: true }, { type: 'fixed' }, { type: 'fixed' }],
      },
    }),
  'door on the front wall (split bottom channel)': () =>
    rectPlan(216, 144, { panels: { 1: 2, 2: 3, 3: 2 }, windows: { 2: [{ type: 'fixed' }, { type: 'door' }, { type: 'fixed' }] } }),
  'door at the left end of the front wall': () =>
    rectPlan(216, 144, { panels: { 1: 2, 2: 3, 3: 2 }, windows: { 2: [{ type: 'door' }, { type: 'fixed' }, { type: 'fixed' }] } }),
  'custom heights (raked front/back)': () => rectPlan(216, 144, { panels: { 1: 2, 2: 4, 3: 2 }, heights: { front: 96, back: 120 } }),
  'small default plan 81x55': () => createDefaultPlan(),
  '45° corners both sides (studio floor 168x136)': () => plan([[0, 0], [168, 0], [168, 118], [150, 136], [18, 136], [0, 118]]),
  '45° corner one side': () => plan([[0, 0], [168, 0], [168, 118], [150, 136], [0, 136]]),
  'straight 180° joint (split left wall)': () => ok({ ok: true, plan: splitWall(createDefaultPlan(), 3).plan }),
  'Studio roof M40294 192x144 (peak joint)': () => ok(applyStudioRoof(rect(192, 144), S)),
  'Studio roof M40467 136x168 (45° + peak)': () => {
    let p = rect(136, 168)
    p = ok(chamferCorner(p, 2, 18))
    p = ok(chamferCorner(p, 4, 18))
    return ok(applyStudioRoof(p, S))
  },
}

/** key of a mesh as the viewer isolates it */
function keyOf(model, mesh) {
  let q = mesh
  while (q.parent && q.parent !== model) q = q.parent
  const top = q === mesh ? '' : q.name
  return `${top}/${mesh.userData.component ?? mesh.name}`
}

function audit(p, tamper = null) {
  const lay = computeLayout(p, S)
  const cl = computeCutList(lay, SECTIONS_4SEASON)
  const { group } = buildSunroom(lay, SECTIONS_4SEASON)
  if (tamper) tamper(group)
  group.updateMatrixWorld(true)
  const structural = [] // wall / corner meshes that are real parts
  const visual = []
  const roof = []
  const other = []
  group.traverse((o) => {
    if (!o.isMesh) return
    let top = o
    while (top.parent && top.parent !== group) top = top.parent
    const tn = top === o ? '' : top.name
    if (o.userData.context) other.push(o)
    else if (tn === 'roof') roof.push(o)
    else if (o.userData.visual) visual.push(o)
    else if (/^(wall|corner)-\d+$/.test(tn)) structural.push(o)
    else other.push(o)
  })
  const byKey = new Map()
  for (const m of structural) {
    const k = keyOf(group, m)
    byKey.set(k, [...(byKey.get(k) ?? []), m])
  }
  const rowKeys = new Map()
  for (const r of cl.rows) rowKeys.set(r.meshKey, [...(rowKeys.get(r.meshKey) ?? []), r])

  const missingIn3D = cl.rows.filter((r) => !byKey.has(r.meshKey)).map((r) => `${r.mark} (${r.meshKey})`)
  const extraIn3D = [...byKey.keys()].filter((k) => !rowKeys.has(k))
  const duplicated3D = [...byKey].filter(([, v]) => v.length > 1).map(([k, v]) => `${k} x${v.length}`)
  const duplicatedRows = [...rowKeys].filter(([, v]) => v.length > 1).map(([k, v]) => `${k} x${v.length}`)
  const partMismatch = []
  const notWhereListed = []
  const degenerate = []
  const tol = 1e-3
  for (const r of cl.rows) {
    const ms = byKey.get(r.meshKey)
    if (!ms) continue
    const m = ms[0]
    const u = m.userData.part
    // glass stops: row part 'ACE-339', mesh userData.part 'ACE-339'
    if (u !== r.part) partMismatch.push(`${r.mark}: list ${r.part} / 3D ${u}`)
    const box = new THREE.Box3().setFromObject(m)
    if (box.isEmpty() || ![box.min, box.max].every((v) => Number.isFinite(v.x + v.y + v.z))) degenerate.push(r.mark)
    // the row's cut line (long-point fibre, plan x,y + z up -> world x, z, y) lies inside this mesh
    const inflated = box.clone().expandByScalar(tol)
    for (const e of [r.line.from, r.line.to]) {
      if (!inflated.containsPoint(new THREE.Vector3(e.x, e.z, e.y))) {
        notWhereListed.push(`${r.mark}: line end (${e.x.toFixed(3)}, ${e.y.toFixed(3)}, ${e.z.toFixed(3)}) outside its 3D mesh`)
        break
      }
    }
  }
  const pieces = cl.rows.reduce((s, r) => s + r.qty, 0)
  return { lay, cl, structural, visual, roof, other, missingIn3D, extraIn3D, duplicated3D, duplicatedRows, partMismatch, notWhereListed, degenerate, pieces }
}

describe('parts list vs 3D model', () => {
  for (const [name, make] of Object.entries(SCENARIOS)) {
    it(name, () => {
      const a = audit(make())
      // the audit only means something for a room that lays out cleanly
      expect(a.lay.errors, 'layout errors').toEqual([])
      expect(a.cl.rows.length).toBeGreaterThan(0)
      console.log(
        `[audit] ${name}: ${a.cl.rows.length} rows / ${a.pieces} pcs | 3D structural meshes ${a.structural.length} | ` +
          `visual-only ${a.visual.length} | roof meshes ${a.roof.length} | blocked: ${a.cl.blocked ?? 'no'}`,
      )
      expect(a.missingIn3D, 'listed but not in 3D').toEqual([])
      expect(a.extraIn3D, 'in 3D but not listed').toEqual([])
      expect(a.duplicatedRows, 'row keys used twice').toEqual([])
      expect(a.duplicated3D, 'a part drawn twice').toEqual([])
      expect(a.structural.length, 'structural mesh count = pieces').toBe(a.pieces)
      expect(a.partMismatch, 'part code differs').toEqual([])
      expect(a.degenerate, 'empty / non-finite mesh').toEqual([])
      expect(a.notWhereListed, 'row line not on its mesh').toEqual([])
    })
  }
})

describe('what the 3D draws that the parts list does not (informational)', () => {
  it('lists the non-wall-frame meshes of the supplier room', () => {
    const a = audit(SCENARIOS['slider + casement + solid + fixed mix']())
    const kinds = (arr) => {
      const c = {}
      for (const m of arr) c[m.userData.part ?? m.name] = (c[m.userData.part ?? m.name] ?? 0) + 1
      return c
    }
    console.log('[audit] visual-only meshes (not parts):', JSON.stringify(kinds(a.visual)))
    console.log('[audit] roof meshes (roof not in the list yet):', JSON.stringify(kinds(a.roof)))
    console.log('[audit] other (house context):', JSON.stringify(kinds(a.other)))
    expect(true).toBe(true)
  })
})

describe('negative control: the audit does catch a missing or an extra part', () => {
  it('a mesh removed from the 3D is reported as listed-but-missing; a stray mesh as extra', () => {
    const a = audit(SCENARIOS['supplier room 216x144, default panels'](), (group) => {
      const wall = group.children.find((g) => g.name === 'wall-2')
      const victim = wall.children.find((o) => o.name === 'p2-knee-rail')
      wall.remove(victim)
      const stray = victim.clone()
      stray.name = 'p9-stray-bar'
      group.children.find((g) => g.name === 'wall-1').add(stray)
    })
    expect(a.missingIn3D.some((m) => m.includes('wall-2/p2-knee-rail'))).toBe(true)
    expect(a.extraIn3D).toContain('wall-1/p9-stray-bar')
  })
})
