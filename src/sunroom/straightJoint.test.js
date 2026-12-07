/**
 * Straight joints (interior angle 180°: two walls in line, e.g. a split wall). Decision
 * 2026-12-07 (user): built as a straight panel joint, no post, the panel joint P between the
 * openings either side. spec straightJoint.status 'assumed' (cut list rules v5): built and
 * exportable, every dependent row names S180-n. Any other status: refused, as before v5.
 */
import { describe, expect, it } from 'vitest'
import { computeLayout, cornerKind } from './layout.js'
import { SPEC_4SEASON as S, SECTIONS_4SEASON } from './spec4season.js'
import { computeCutList } from './cutlist.js'
import { buildSunroom } from './build3d.js'
import { createDefaultPlan } from '../floorplan/defaults.js'
import { interiorAngle, snapCornerAngles, splitWall } from '../floorplan/geometry.js'

// the rules before v5: no straight joint
const OLD = { ...S, straightJoint: undefined }
const OFF = { ...S, straightJoint: { ...S.straightJoint, status: 'off' } }
const plan = (v) => ({
  vertices: v.map(([x, y]) => ({ x, y })),
  walls: v.map((_, i) => ({ orientation: null, locked: false, house: i === 0, panels: null, windows: null, sizes: null })),
  heights: { front: null, back: null },
})
const split = () => splitWall(createDefaultPlan(), 3).plan // 81 x 55, left wall split at its midpoint
const joint = (lay) => ({
  before: lay.walls.find((w) => w.rightEnd.cornerKind === '180'),
  after: lay.walls.find((w) => w.leftEnd.cornerKind === '180'),
})

describe('straight joint spec', () => {
  it('is assumed (decision 2026-12-07), half the panel joint each side', () => {
    expect(S.straightJoint.status).toBe('assumed')
    expect(S.straightJoint.decided).toBe('2026-12-07')
    expect(S.straightJoint.allowance).toBe(S.panelJoint / 2)
    expect(S.straightJoint.assumptions.map((a) => a.id)).toEqual(['S180-1', 'S180-2', 'S180-3'])
  })

  it('cornerKind: 180° is a straight joint only while the status is assumed or confirmed', () => {
    expect(cornerKind(180, S)).toMatchObject({ kind: '180', allowance: 0.75, provisional: false, assumed: false, straightAssumed: true })
    expect(cornerKind(180, { ...S, straightJoint: { ...S.straightJoint, status: 'confirmed' } })).toMatchObject({ kind: '180', straightAssumed: false })
    expect(cornerKind(180, OFF)).toBeNull()
    expect(cornerKind(180, OLD)).toBeNull()
    expect(cornerKind(179.9, S)).toBeNull()
  })
})

describe('layout of a split wall', () => {
  const lay = computeLayout(split(), S)
  const { before, after } = joint(lay)

  it('builds every wall, one straight joint, flagged', () => {
    expect(lay.ok).toBe(true)
    expect(lay.walls.every((w) => w.buildable)).toBe(true)
    expect(lay.straightJoints).toHaveLength(1)
    expect(lay.warnings.filter((w) => /Straight joint .* ASSUMED values \(S180-1, S180-2, S180-3, decided 2026-12-07\)/.test(w.message))).toHaveLength(1)
    // the 45° corner's flag is not reused
    expect(lay.assumed).toHaveLength(0)
  })

  it('openings either side of the joint are P apart, centred on the plan corner', () => {
    const gap = before.length - before.openings.at(-1)[1] + after.openings[0][0]
    expect(gap).toBeCloseTo(S.panelJoint, 12)
    expect(before.length - before.openings.at(-1)[1]).toBeCloseTo(S.panelJoint / 2, 12)
    expect(after.openings[0][0]).toBeCloseTo(S.panelJoint / 2, 12)
  })

  it('panel widths: the PanelCalcs formula with P/2 at the joint end', () => {
    // before: house (W) -> joint; after: joint -> 90° corner (C); one panel each
    expect(before.panelSize).toBeCloseTo(27.5 - S.wallAllowance - S.panelJoint / 2, 12)
    expect(after.panelSize).toBeCloseTo(27.5 - S.panelJoint / 2 - S.cornerAllowance, 12)
  })

  it('hand: the run carries on through the joint (M-F before it, male first after it)', () => {
    expect(before.panels.at(-1).right).toBe('T03')
    expect(after.panels[0].left).toBe('T02')
    // the far ends still close on a male
    expect(after.panels.at(-1).right).toBe('T02')
  })
})

describe('3D and cut list', () => {
  const lay = computeLayout(split(), S)
  const cl = computeCutList(lay, SECTIONS_4SEASON)

  it('3D: every wall and the roof, no post at the joint, no NaN geometry', () => {
    const { group } = buildSunroom(lay, SECTIONS_4SEASON)
    const names = group.children.map((c) => c.name)
    for (const w of lay.walls) expect(names).toContain(`wall-${w.index}`)
    expect(names).toContain('roof')
    expect(names).not.toContain(`corner-${lay.straightJoints[0].vertex}`)
    let bad = 0
    group.traverse((o) => {
      if (o.isMesh && [...o.geometry.attributes.position.array].some((v) => !Number.isFinite(v))) bad++
    })
    expect(bad).toBe(0)
  })

  it('exportable, rules v6, assumption register in the notes, no corner post rows for the joint', () => {
    expect(cl.ok).toBe(true)
    expect(cl.rulesVersion).toBe(6)
    expect(cl.notes.filter((n) => /^ASSUMED S180-/.test(n))).toHaveLength(3)
    expect(cl.rows.filter((r) => r.corner === lay.straightJoints[0].vertex)).toHaveLength(0)
  })

  it('rows on the joined walls carry S180 ids; channels are cut square at the joint', () => {
    const { before, after } = joint(lay)
    for (const r of cl.rows.filter((r) => r.wall === before.index || r.wall === after.index)) expect(r.assumption).toMatch(/S180-1/)
    for (const r of cl.rows.filter((r) => r.wall !== before.index && r.wall !== after.index)) expect(r.assumption ?? '').not.toMatch(/S180/)
    const bc = (w) => cl.rows.find((r) => r.wall === w.index && r.part === 'T05' && r.partName === 'Bottom channel')
    expect(bc(before).assumption).toMatch(/S180-3/)
    expect(bc(before).angle2).toBeCloseTo(90, 9) // square at the joint (end 2 = right end)
    expect(bc(after).angle1).toBeCloseTo(90, 9)
    expect(cl.rows.find((r) => r.wall === before.index && r.part === 'T03').assumption).toMatch(/S180-2/)
  })
})

describe('backward compatibility: rooms without a 180° joint are unchanged', () => {
  const plans = {
    rect: createDefaultPlan(),
    big: plan([[0, 0], [216, 0], [216, 144], [0, 144]]),
    chamfer: plan([[0, 0], [216, 0], [216, 100], [172, 144], [0, 144]]),
    L: plan([[0, 0], [200, 0], [200, 144], [100, 144], [100, 100], [0, 100]]),
  }
  const walls = (lay) => JSON.stringify(lay.walls.map((w) => [w.openings, w.panels.map((p) => [p.left, p.right, p.rails]), w.buildable]))
  const rows = (cl) => JSON.stringify(cl.rows.map(({ line, ...r }) => r))
  for (const [name, p] of Object.entries(plans)) {
    it(name, () => {
      const a = computeLayout(p, S)
      const b = computeLayout(p, OLD)
      expect(walls(a)).toBe(walls(b))
      expect(rows(computeCutList(a, SECTIONS_4SEASON))).toBe(rows(computeCutList(b, SECTIONS_4SEASON)))
    })
  }

  it('status other than assumed / confirmed: the split wall is refused, as before v5', () => {
    const lay = computeLayout(split(), OFF)
    expect(lay.ok).toBe(false)
    expect(lay.walls.filter((w) => !w.buildable)).toHaveLength(2)
  })
})

describe('plan editor snaps to straight', () => {
  it('a split point dragged slightly off the line snaps back onto it', () => {
    const p = split()
    const v = p.vertices[4]
    const s = snapCornerAngles(p, 4, { x: v.x + 0.4, y: v.y + 3 })
    const moved = { ...p, vertices: p.vertices.map((q, i) => (i === 4 ? s : q)) }
    expect(interiorAngle(moved, 4)).toBeCloseTo(180, 9)
  })
})
