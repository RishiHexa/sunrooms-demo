import { describe, expect, it } from 'vitest'
import { ALL_LAYERS_ON, LAYERS, PEEL_MAX, layerOf, peel, peelLevel, solo } from './layers.js'
import { computeLayout } from './layout.js'
import { SPEC_4SEASON, SECTIONS_4SEASON } from './spec4season.js'
import { buildSunroom, disposeGroup } from './build3d.js'

describe('layerOf', () => {
  it('classifies by group and mesh name', () => {
    expect(layerOf('roof', 'roof-p1-foam')).toBe('roof')
    expect(layerOf('roof', 'wedge-wall-1')).toBe('roof')
    expect(layerOf('wall-0', 'bottom-channel')).toBe('track')
    expect(layerOf('wall-0', 'top-channel')).toBe('walls')
    expect(layerOf('wall-0', 'p1-receiver-bottom')).toBe('walls')
    expect(layerOf('corner-1', 'corner-post')).toBe('walls')
    expect(layerOf('', 'house-wall')).toBe('walls')
    expect(layerOf('floor', 'floor-joist')).toBe('deck')
  })

  it('a plan with a framed floor puts it in the deck layer', () => {
    const plan = {
      vertices: [{ x: 0, y: 0 }, { x: 144, y: 0 }, { x: 144, y: 120 }, { x: 0, y: 120 }],
      walls: [0, 1, 2, 3].map((i) => ({ orientation: i % 2 ? 'v' : 'h', locked: false, house: i === 0, panels: null, windows: null })),
      heights: { front: null, back: null },
      floor: { aboveGrade: null, finish: null },
    }
    const layout = computeLayout(plan, SPEC_4SEASON)
    const { group } = buildSunroom(layout, SECTIONS_4SEASON)
    const seen = new Set()
    group.traverse((o) => {
      if (!o.isMesh) return
      let q = o
      while (q.parent && q.parent !== group) q = q.parent
      seen.add(layerOf(q === o ? '' : q.name, o.name))
    })
    expect([...seen].sort()).toEqual(['deck', 'roof', 'track', 'walls'])
    disposeGroup(group)
  })

  it('puts every mesh of a built room in a layer, with each layer non-empty', () => {
    const plan = {
      vertices: [{ x: 0, y: 0 }, { x: 144, y: 0 }, { x: 144, y: 120 }, { x: 0, y: 120 }],
      walls: [0, 1, 2, 3].map((i) => ({ orientation: i % 2 ? 'v' : 'h', locked: false, house: i === 0, panels: null, windows: null })),
      heights: { front: null, back: null },
    }
    const layout = computeLayout(plan, SPEC_4SEASON)
    expect(layout.ok).toBe(true)
    const { group } = buildSunroom(layout, SECTIONS_4SEASON)
    const seen = new Set()
    group.traverse((o) => {
      if (!o.isMesh) return
      let q = o
      while (q.parent && q.parent !== group) q = q.parent
      const l = layerOf(q === o ? '' : q.name, o.name)
      expect(LAYERS.map((x) => x.key)).toContain(l)
      seen.add(l)
    })
    // the floor layer is the viewer's ground plane, not part of the built model
    expect([...seen].sort()).toEqual(['deck', 'roof', 'track', 'walls']) // every room has the framed floor
    disposeGroup(group)
  })
})

describe('peel', () => {
  it('hides layers from the top down', () => {
    expect(peel(0)).toEqual({ roof: true, walls: true, furniture: true, track: true, deck: true, floor: true })
    expect(peel(1)).toEqual({ roof: false, walls: true, furniture: true, track: true, deck: true, floor: true })
    expect(peel(2)).toEqual({ roof: false, walls: false, furniture: true, track: true, deck: true, floor: true })
    expect(peel(3)).toEqual({ roof: false, walls: false, furniture: false, track: true, deck: true, floor: true })
    expect(peel(4)).toEqual({ roof: false, walls: false, furniture: false, track: false, deck: true, floor: true })
    expect(peel(5)).toEqual({ roof: false, walls: false, furniture: false, track: false, deck: false, floor: true })
    expect(peel(6)).toEqual({ roof: false, walls: false, furniture: false, track: false, deck: false, floor: false })
  })

  it('clamps and rounds slider values', () => {
    expect(peel(-2)).toEqual(peel(0))
    expect(peel(9)).toEqual(peel(PEEL_MAX))
    expect(peel('2')).toEqual(peel(2))
  })

  it('round-trips through peelLevel; custom mixes have no level', () => {
    for (let k = 0; k <= PEEL_MAX; k++) expect(peelLevel(peel(k))).toBe(k)
    expect(peelLevel({ roof: true, walls: false, track: true, deck: true, floor: true })).toBeNull()
  })
})

describe('solo', () => {
  it('shows one layer, and toggles back to all', () => {
    const r = solo(ALL_LAYERS_ON, 'track')
    expect(r).toEqual({ roof: false, walls: false, furniture: false, track: true, deck: false, floor: false })
    expect(solo(r, 'track')).toEqual(ALL_LAYERS_ON)
    expect(solo(r, 'roof')).toEqual({ roof: true, walls: false, furniture: false, track: false, deck: false, floor: false })
  })
})
