/**
 * Build-up / take-down animation for the layer peel slider (visual only; nothing here touches the
 * layout, cut list or any stored value).
 *
 * When layers are shown, their parts drop in from above one after another, lowest first, the way
 * the room goes up on site (floor, then floor track, walls, roof). When layers are hidden, parts
 * lift off and vanish, highest first. Every distance and time here is a presentation choice.
 */
export const ASSEMBLE = Object.freeze({
  lift: 96, // inches a part travels (drops from / lifts to)
  seconds: 0.55, // travel time of one part
  spreadMax: 1.6, // seconds between the first and the last part starting
  spreadPerPart: 0.035, // ... but fewer parts start closer together
  band: 6, // inches: parts whose bottoms lie within one band move as one course
})

const easeOut = (p) => 1 - (1 - p) ** 3
const easeIn = (p) => p ** 3

/**
 * Start delays (seconds) for parts that change together.
 * @param items [{ y, s }] y = bottom of the part (inches), s = its position along the sweep
 * @param dir 'in' (lowest first) or 'out' (highest first)
 */
export function staggerDelays(items, dir) {
  const n = items.length
  if (n === 0) return []
  const band = (y) => Math.round(y / ASSEMBLE.band)
  const order = items.map((_, i) => i)
  order.sort((a, b) => band(items[a].y) - band(items[b].y) || items[a].s - items[b].s)
  if (dir === 'out') order.reverse()
  const spread = Math.min(ASSEMBLE.spreadMax, ASSEMBLE.spreadPerPart * (n - 1))
  const delays = new Array(n)
  order.forEach((idx, rank) => {
    delays[idx] = n > 1 ? (rank / (n - 1)) * spread : 0
  })
  return delays
}

/**
 * State of one part `t` seconds after its animation was started.
 * @param a { dir: 'in' | 'out', delay, from } from = lift (inches) the part had when it started
 * @returns { lift, visible, done }
 */
export function partAt(a, t) {
  const p = Math.max(0, Math.min(1, (t - a.delay) / ASSEMBLE.seconds))
  if (a.dir === 'in') {
    const lift = a.from * (1 - easeOut(p))
    // a part that was fully off waits out of sight until its turn
    return { lift, visible: p > 0 || a.from < ASSEMBLE.lift, done: p >= 1 }
  }
  const lift = a.from + (ASSEMBLE.lift - a.from) * easeIn(p)
  return { lift, visible: p < 1, done: p >= 1 }
}

/** Total time until every part of a set has settled. */
export function settleTime(delays) {
  return (delays.length ? Math.max(...delays) : 0) + ASSEMBLE.seconds
}
