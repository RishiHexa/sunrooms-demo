import { describe, expect, it } from 'vitest'
import { axisParam } from './overlay.js'

describe('axisParam', () => {
  const at = { x: 10, y: 0, z: 0 }
  it('gives the distance along the axis under the pointer ray', () => {
    // straight down onto the x axis at x = 17
    expect(axisParam({ o: { x: 17, y: 50, z: 0 }, d: { x: 0, y: -1, z: 0 } }, at, { x: 1, y: 0, z: 0 })).toBeCloseTo(7)
    // the same axis pointing the other way
    expect(axisParam({ o: { x: 17, y: 50, z: 0 }, d: { x: 0, y: -1, z: 0 } }, at, { x: -1, y: 0, z: 0 })).toBeCloseTo(-7)
  })
  it('uses the closest point when the ray misses the axis, whatever the ray length', () => {
    expect(axisParam({ o: { x: 4, y: 50, z: 9 }, d: { x: 0, y: -3, z: 0 } }, at, { x: 1, y: 0, z: 0 })).toBeCloseTo(-6)
    const s = Math.SQRT1_2
    expect(axisParam({ o: { x: 10, y: 5, z: -20 }, d: { x: 0, y: 0, z: 1 } }, at, { x: 0, y: s, z: s })).toBeCloseTo(5 / s)
  })
  it('is null when looking along the axis', () => {
    expect(axisParam({ o: { x: 0, y: 0, z: 0 }, d: { x: 1, y: 0, z: 0 } }, at, { x: 1, y: 0, z: 0 })).toBeNull()
  })
})
