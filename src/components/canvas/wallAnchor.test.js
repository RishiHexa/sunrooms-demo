import { describe, expect, it } from 'vitest'
import { wallLabelPoint, wallMiddle } from './wallAnchor.js'

const plan = {
  vertices: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }, { x: 0, y: 60 }],
  walls: [{ house: true }, {}, {}, {}],
}

describe('wallAnchor', () => {
  it('gives the middle of a wall at a height', () => {
    expect(wallMiddle(plan, 2, 45)).toEqual({ x: 50, y: 45, z: 60 })
  })
  it('puts the label 30" outside a wall, at 0.5 high', () => {
    expect(wallLabelPoint(plan, 2)).toEqual({ x: 50, y: 0.5, z: 90 })
    expect(wallLabelPoint(plan, 1)).toEqual({ x: 130, y: 0.5, z: 30 })
  })
  it('puts the house wall label inside the room, for either winding', () => {
    expect(wallLabelPoint(plan, 0)).toEqual({ x: 50, y: 0.5, z: 30 })
    const reversed = { vertices: [...plan.vertices].reverse(), walls: [{}, {}, { house: true }, {}] }
    expect(wallLabelPoint(reversed, 2)).toEqual({ x: 50, y: 0.5, z: 30 })
  })
})
