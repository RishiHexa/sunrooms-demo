import { describe, expect, it } from 'vitest'
import { ASSEMBLE, partAt, settleTime, staggerDelays } from './assemble.js'

describe('staggerDelays', () => {
  const items = [
    { y: 100, s: 0 }, // roof
    { y: 0, s: 5 }, // track, far end
    { y: 0, s: 1 }, // track, near end
    { y: 40, s: 0 }, // wall
  ]
  it('builds up lowest first, sweeping along a course', () => {
    const d = staggerDelays(items, 'in')
    expect(d[2]).toBe(0)
    expect(d[2]).toBeLessThan(d[1])
    expect(d[1]).toBeLessThan(d[3])
    expect(d[3]).toBeLessThan(d[0])
  })
  it('takes down highest first', () => {
    const d = staggerDelays(items, 'out')
    expect(d[0]).toBe(0)
    expect(d[3]).toBeLessThan(d[1])
  })
  it('layer rank comes before height', () => {
    const d = staggerDelays([{ rank: 1, y: 0, s: 0 }, { rank: 0, y: 50, s: 0 }], 'in')
    expect(d[1]).toBeLessThan(d[0])
  })
  it('caps the spread', () => {
    const many = Array.from({ length: 500 }, (_, i) => ({ y: i, s: 0 }))
    expect(Math.max(...staggerDelays(many, 'in'))).toBeCloseTo(ASSEMBLE.spreadMax, 12)
    expect(staggerDelays([], 'in')).toEqual([])
    expect(staggerDelays([{ y: 0, s: 0 }], 'in')).toEqual([0])
  })
})

describe('partAt', () => {
  it('drops in: hidden while waiting, lands at rest', () => {
    const a = { dir: 'in', delay: 0.5, from: ASSEMBLE.lift }
    expect(partAt(a, 0.2)).toEqual({ lift: ASSEMBLE.lift, amount: 0, visible: false, done: false })
    const mid = partAt(a, 0.5 + ASSEMBLE.seconds / 2)
    expect(mid.visible).toBe(true)
    expect(mid.lift).toBeGreaterThan(0)
    expect(mid.lift).toBeLessThan(ASSEMBLE.lift)
    expect(partAt(a, 5)).toEqual({ lift: 0, amount: 1, visible: true, done: true })
  })
  it('lifts off and vanishes', () => {
    const a = { dir: 'out', delay: 0, from: 0 }
    expect(partAt(a, 0)).toMatchObject({ lift: 0, visible: true, done: false })
    expect(partAt(a, 5)).toEqual({ lift: ASSEMBLE.lift, amount: 0, visible: false, done: true })
  })
  it('a reversed part continues from where it was', () => {
    expect(partAt({ dir: 'in', delay: 0, from: 30 }, 0)).toMatchObject({ lift: 30, visible: true })
    expect(partAt({ dir: 'out', delay: 0, from: 30 }, 0)).toMatchObject({ lift: 30, visible: true })
  })
  it('furniture (no travel) fades where it stands', () => {
    const out = { dir: 'out', delay: 0, from: 0, travel: 0, seconds: ASSEMBLE.fadeSeconds }
    const mid = partAt(out, ASSEMBLE.fadeSeconds / 2)
    expect(mid.lift).toBe(0)
    expect(mid.amount).toBeCloseTo(0.5, 12)
    expect(partAt(out, 5)).toEqual({ lift: 0, amount: 0, visible: false, done: true })
    const inn = { dir: 'in', delay: 1, from: 0, travel: 0, seconds: ASSEMBLE.fadeSeconds }
    expect(partAt(inn, 0.5)).toMatchObject({ lift: 0, amount: 0, visible: false })
    expect(partAt(inn, 5)).toEqual({ lift: 0, amount: 1, visible: true, done: true })
    expect(partAt({ ...inn, delay: 0, fromAmount: 0.4 }, 0)).toMatchObject({ amount: 0.4, visible: true })
  })
  it('settleTime', () => {
    expect(settleTime([0, 1.2])).toBeCloseTo(1.2 + ASSEMBLE.seconds, 12)
  })
})
