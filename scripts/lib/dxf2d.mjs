/**
 * Minimal read-only 2D DXF reader for supplier section drawings (no dependency).
 * Reads LINE, ARC and LWPOLYLINE (with bulges) from the ENTITIES section, keeps them exact as
 * ['line', a, b] / ['arc', a, mid, b] segments (the format of sections4.json), and chains them
 * into loops. Plus a rigid fit (rotation in 45 degree steps, optional mirror, translation) of a
 * known section onto drawn loops, used to locate dies in the supplier's assembly drawings.
 */
import { readFileSync } from 'node:fs'

export function readSegments(file) {
  const lines = readFileSync(file, 'latin1').split(/\r?\n/)
  const pairs = []
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([Number(lines[i].trim()), lines[i + 1].trim()])
  const ents = []
  let section = null
  let cur = null
  for (const [c, v] of pairs) {
    if (c === 0) {
      if (cur) ents.push(cur)
      cur = null
      if (v === 'SECTION') section = '?'
      else if (v === 'ENDSEC') section = null
      else if (section === 'ENTITIES') cur = { type: v, g: [] }
      continue
    }
    if (section === '?' && c === 2) section = v
    else if (cur) cur.g.push([c, v])
  }
  if (cur) ents.push(cur)

  const segs = []
  for (const e of ents) {
    const first = (code) => Number(e.g.find(([c]) => c === code)?.[1])
    if (e.type === 'LINE') segs.push(['line', [first(10), first(20)], [first(11), first(21)]])
    else if (e.type === 'ARC') {
      const [cx, cy, r] = [first(10), first(20), first(40)]
      const a0 = (first(50) * Math.PI) / 180
      let a1 = (first(51) * Math.PI) / 180
      if (a1 < a0) a1 += 2 * Math.PI
      const P = (a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)]
      segs.push(['arc', P(a0), P((a0 + a1) / 2), P(a1)])
    } else if (e.type === 'LWPOLYLINE') {
      const vs = []
      let closed = false
      for (const [c, v] of e.g) {
        if (c === 10) vs.push([Number(v), 0, 0])
        else if (c === 20) vs[vs.length - 1][1] = Number(v)
        else if (c === 42 && vs.length) vs[vs.length - 1][2] = Number(v)
        else if (c === 70) closed = (Number(v) & 1) === 1
      }
      const n = vs.length
      for (let i = 0; i < (closed ? n : n - 1); i++) {
        const a = vs[i]
        const b = vs[(i + 1) % n]
        if (Math.abs(a[2]) < 1e-12) segs.push(['line', [a[0], a[1]], [b[0], b[1]]])
        else segs.push(bulgeArc([a[0], a[1]], [b[0], b[1]], a[2]))
      }
    }
  }
  return segs
}

function bulgeArc(p0, p1, b) {
  const th = 4 * Math.atan(b)
  const [dx, dy] = [p1[0] - p0[0], p1[1] - p0[1]]
  const c = Math.hypot(dx, dy)
  const [mx, my] = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2]
  const k = ((c / 2) * (1 - b * b)) / (2 * b)
  const [cx, cy] = [mx - (dy / c) * k, my + (dx / c) * k]
  const R = Math.hypot(p0[0] - cx, p0[1] - cy)
  const a0 = Math.atan2(p0[1] - cy, p0[0] - cx)
  return ['arc', p0, [cx + R * Math.cos(a0 + th / 2), cy + R * Math.sin(a0 + th / 2)], p1]
}

const ends = (s) => [s[1], s[s.length - 1]]
const rev = (s) => (s[0] === 'line' ? ['line', s[2], s[1]] : ['arc', s[3], s[2], s[1]])
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** Chain segments end to end into loops: [{ segs, closed }]. */
export function chainLoops(segs, tol = 2e-4) {
  const used = new Array(segs.length).fill(false)
  const out = []
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue
    used[i] = true
    const chain = [segs[i]]
    for (;;) {
      const p = ends(chain[chain.length - 1])[1]
      let found = -1
      let flip = false
      for (let j = 0; j < segs.length && found < 0; j++) {
        if (used[j]) continue
        const [a, b] = ends(segs[j])
        if (dist(p, a) < tol) found = j
        else if (dist(p, b) < tol) { found = j; flip = true }
      }
      if (found < 0) break
      used[found] = true
      chain.push(flip ? rev(segs[found]) : segs[found])
    }
    out.push({ segs: chain, closed: dist(ends(chain[0])[0], ends(chain[chain.length - 1])[1]) < tol })
  }
  return out
}

/** Arc through 3 points as a polyline (for measuring only). */
export function arcPoints(a, m, b, n = 16) {
  const [x1, y1] = a, [x2, y2] = m, [x3, y3] = b
  const d = 2 * (x1 * (y2 - y3) + x2 * (y3 - y1) + x3 * (y1 - y2))
  if (Math.abs(d) < 1e-12) return [a, b]
  const ux = ((x1 * x1 + y1 * y1) * (y2 - y3) + (x2 * x2 + y2 * y2) * (y3 - y1) + (x3 * x3 + y3 * y3) * (y1 - y2)) / d
  const uy = ((x1 * x1 + y1 * y1) * (x3 - x2) + (x2 * x2 + y2 * y2) * (x1 - x3) + (x3 * x3 + y3 * y3) * (x2 - x1)) / d
  const r = Math.hypot(x1 - ux, y1 - uy)
  const t1 = Math.atan2(y1 - uy, x1 - ux)
  const t2 = Math.atan2(y2 - uy, x2 - ux)
  const t3 = Math.atan2(y3 - uy, x3 - ux)
  const f = (x) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  const ccw = f(t2 - t1) <= f(t3 - t1)
  const sweep = ccw ? f(t3 - t1) : -f(t1 - t3)
  return Array.from({ length: n + 1 }, (_, i) => [ux + r * Math.cos(t1 + (sweep * i) / n), uy + r * Math.sin(t1 + (sweep * i) / n)])
}

/** A loop (list of segments) as a dense polyline. */
export function loopPolyline(segs) {
  const pts = []
  for (const s of segs) {
    const p = s[0] === 'line' ? [s[1], s[2]] : arcPoints(s[1], s[2], s[3])
    pts.push(...(pts.length ? p.slice(1) : p))
  }
  return pts
}

/** Area (absolute) and area centroid of a closed polyline. */
export function areaCentroid(pts) {
  let A = 0, cx = 0, cy = 0
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1]
    const c = x0 * y1 - x1 * y0
    A += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c
  }
  return { area: Math.abs(A / 2), c: [cx / (3 * A), cy / (3 * A)] }
}

// rigid transform T = { th, mir, tx, ty }: p -> R(th) * (mir ? (-x, y) : (x, y)) + t
export function applyT(T, [x, y]) {
  const xm = T.mir ? -x : x
  const c = Math.cos(T.th), s = Math.sin(T.th)
  return [c * xm - s * y + T.tx, s * xm + c * y + T.ty]
}
export function invertT(T, [x, y]) {
  const dx = x - T.tx, dy = y - T.ty
  const c = Math.cos(-T.th), s = Math.sin(-T.th)
  const xr = c * dx - s * dy, yr = s * dx + c * dy
  return [T.mir ? -xr : xr, yr]
}

function nearestOn(polys, q) {
  let bd = Infinity, bq = null
  for (const P of polys) {
    for (let i = 0; i < P.length - 1; i++) {
      const a = P[i], b = P[i + 1]
      const dx = b[0] - a[0], dy = b[1] - a[1]
      const L2 = dx * dx + dy * dy
      const t = L2 === 0 ? 0 : Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L2))
      const c = [a[0] + t * dx, a[1] + t * dy]
      const d = dist(q, c)
      if (d < bd) { bd = d; bq = c }
    }
  }
  return { d: bd, q: bq }
}

/** Largest distance from the transformed source points to the target polylines. */
export function fitError(T, src, dst) {
  let e = 0
  for (const p of src) e = Math.max(e, nearestOn(dst, applyT(T, p)).d)
  return e
}

/** Translation-only ICP from a starting transform. */
export function refineTranslation(T0, src, dst, iters = 200) {
  const T = { ...T0 }
  for (let k = 0; k < iters; k++) {
    let mx = 0, my = 0
    for (const p of src) {
      const q = applyT(T, p)
      const n = nearestOn(dst, q).q
      mx += n[0] - q[0]; my += n[1] - q[1]
    }
    mx /= src.length; my /= src.length
    T.tx += mx; T.ty += my
    if (Math.hypot(mx, my) < 1e-12) break
  }
  return T
}

/**
 * Best rigid placement of `src` points onto `dst` polylines: rotations in 45 degree steps,
 * with and without mirror; translation starts at matching `anchor` centroids (src anchor
 * centroid -> dst anchor centroid) and is refined on `refineSrc` / `refineDst`.
 */
export function fitRigid({ src, dst, srcAnchor, dstAnchor, refineSrc = src, refineDst = dst }) {
  let best = null
  for (let k = 0; k < 8; k++) {
    for (const mir of [false, true]) {
      const th = (k * Math.PI) / 4
      const c0 = applyT({ th, mir, tx: 0, ty: 0 }, srcAnchor)
      let T = { th, mir, tx: dstAnchor[0] - c0[0], ty: dstAnchor[1] - c0[1] }
      const coarse = fitError(T, src, dst)
      if (best && coarse > best.coarse + 0.25) continue
      T = refineTranslation(T, refineSrc, refineDst)
      const err = fitError(T, src, dst)
      if (!best || err < best.err) best = { T, err, coarse, refineErr: fitError(T, refineSrc, refineDst) }
    }
  }
  return best
}
