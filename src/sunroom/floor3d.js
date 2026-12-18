/**
 * 3D of the framed floor (visual only): turns a computeFloor result (floor.js) into a THREE.Group
 * named 'floor'. Nothing here sizes anything; every position comes from the floor result.
 *
 * World: X = plan x, Z = plan y, Y = up, 1 unit = 1 inch, y = 0 = finished floor (where the walls
 * stand). The viewer shows the ground at the underside of the floor (soffit), so the piles and
 * their saddle brackets are underground: they carry userData.context, like the house wall (left
 * out of framing, picking and AR) and show only with the Ground layer hidden.
 *
 * Mesh names (layers.js puts the whole group in the 'deck' layer; explode.js reads floorLayer):
 *   floor-ledger, floor-beam, floor-joist, floor-end-joist, floor-blocking, floor-hanger,
 *   floor-anchor, floor-pile, floor-pile-below, floor-helix, floor-saddle, floor-subfloor,
 *   floor-finish, floor-batt, floor-rigid, floor-soffit
 */
import * as THREE from 'three'

function makeMaterials() {
  return {
    lumber: new THREE.MeshStandardMaterial({ name: 'lumber', color: 0xd9bf8c, roughness: 0.85 }),
    plywood: new THREE.MeshStandardMaterial({ name: 'plywood', color: 0xd2b27a, roughness: 0.9 }),
    oak: new THREE.MeshStandardMaterial({ name: 'oak', color: 0xa4703f, roughness: 0.55 }),
    steel: new THREE.MeshStandardMaterial({ name: 'floorSteel', color: 0xa9adb1, metalness: 0.6, roughness: 0.4 }),
    batt: new THREE.MeshStandardMaterial({ name: 'batt', color: 0xf2c6a8, roughness: 1 }),
    rigid: new THREE.MeshStandardMaterial({ name: 'rigidFoam', color: 0x8fb3d9, roughness: 0.9 }),
    soffit: new THREE.MeshStandardMaterial({ name: 'soffit', color: 0xeeeeea, roughness: 0.9 }),
  }
}

/**
 * Box along a plan direction.
 * @param a plan start {x, y}; @param dir plan unit direction; @param len length along dir
 * @param nrm plan unit normal (across); @param off0 / off1 across range from the a-line
 * @param y0 / y1 vertical range
 */
function box(a, dir, len, nrm, off0, off1, y0, y1) {
  const w = off1 - off0
  const geo = new THREE.BoxGeometry(len, y1 - y0, w)
  const m = new THREE.Mesh(geo)
  const mid = (off0 + off1) / 2
  m.position.set(a.x + dir.x * (len / 2) + nrm.x * mid, (y0 + y1) / 2, a.y + dir.y * (len / 2) + nrm.y * mid)
  m.rotation.y = -Math.atan2(dir.y, dir.x)
  return m
}

/** Horizontal slab from a plan polygon, between y0 and y1. */
function slab(pts, y0, y1) {
  const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p.x, p.y)))
  const geo = new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false })
  geo.rotateX(Math.PI / 2) // shape (x, y) -> world (x, z); extrusion -> y in [-(y1 - y0), 0]
  geo.translate(0, y1, 0)
  return new THREE.Mesh(geo)
}

function cylinder(r, y0, y1, at, segments = 20) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, y1 - y0, segments))
  m.position.set(at.x, (y0 + y1) / 2, at.y)
  return m
}

const unit = (a, b) => {
  const l = Math.hypot(b.x - a.x, b.y - a.y) || 1
  return { x: (b.x - a.x) / l, y: (b.y - a.y) / l }
}

/** Shrink a plan polygon toward its centroid (visual seam between subfloor sheets). */
function inset(pts, d) {
  const c = pts.reduce((s, p) => ({ x: s.x + p.x / pts.length, y: s.y + p.y / pts.length }), { x: 0, y: 0 })
  return pts.map((p) => {
    const l = Math.hypot(p.x - c.x, p.y - c.y) || 1
    return { x: p.x - ((p.x - c.x) / l) * d, y: p.y - ((p.y - c.y) / l) * d }
  })
}

/**
 * @param floor computeFloor result (ok)
 * @returns THREE.Group named 'floor'
 */
export function buildFloor3d(floor) {
  const S = floor.spec
  const L = floor.levels
  const M = makeMaterials()
  const g = new THREE.Group()
  g.name = 'floor'
  const U = floor.frame.U
  const V = floor.frame.V
  const add = (m, mat, name, userData = {}) => {
    m.material = mat
    m.name = name
    m.castShadow = true
    m.receiveShadow = true
    m.userData = userData
    g.add(m)
    return m
  }
  const jb = L.joistBot
  const jt = L.joistTop
  const beamW = S.beamPlies * S.beamPlyW

  // ledger(s): on the house wall face, inward
  floor.ledgers.forEach((l, k) => {
    const dir = unit(l.a, l.b)
    const n = { x: l.n.u * U.x + l.n.v * V.x, y: l.n.u * U.y + l.n.v * V.y }
    add(box(l.a, dir, l.length, n, 0, S.ledgerW, jb, jt), M.lumber, 'floor-ledger', { part: '2x10', component: `ledger-${k + 1}`, floorLayer: 'framing' })
    l.anchorsXY.forEach((p, i) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(S.anchorDia / 2, S.anchorDia / 2, S.ledgerW + S.anchorEmb + 0.75, 10))
      // horizontal, through the ledger into the house
      const c = { x: p.x - n.x * (S.anchorEmb / 2), y: p.y - n.y * (S.anchorEmb / 2) }
      m.position.set(c.x, (jb + jt) / 2, c.y)
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(n.x, 0, n.y))
      add(m, M.steel, 'floor-anchor', { part: 'anchor', component: `anchor-${k + 1}-${i + 1}`, floorLayer: 'framing' })
    })
  })

  // beams: 3 plies to the inside of the edge (perimeter) or centred on the line (interior)
  floor.beams.forEach((b, k) => {
    const dir = unit(b.a, b.b)
    const n = { x: b.n.u * U.x + b.n.v * V.x, y: b.n.u * U.y + b.n.v * V.y }
    for (let p = 0; p < S.beamPlies; p++) {
      add(box(b.a, dir, b.length, n, p * S.beamPlyW, (p + 1) * S.beamPlyW, jb, jt), M.lumber, 'floor-beam', {
        part: '2x10', component: `beam-${k + 1}`, floorLayer: 'framing', interior: b.interior,
      })
    }
  })

  // joists (end joists: one box per ply)
  for (const j of floor.joists) {
    const a = j.a
    const len = j.length
    const name = j.kind === 'end' ? 'floor-end-joist' : 'floor-joist'
    for (let p = 0; p < j.plies; p++) {
      const off0 = j.uMin - j.c + p * S.joistW
      add(box(a, V, len, U, off0, off0 + S.joistW, jb, jt), M.lumber, name, { part: '2x10', component: `joist-${j.id}`, floorLayer: 'framing', joist: j.id })
    }
  }

  // blocking
  floor.blocking.forEach((b, k) => {
    add(box(b.a, U, b.length, V, -S.joistW / 2, S.joistW / 2, jb, jt), M.lumber, 'floor-blocking', { part: '2x10', component: `block-${k + 1}`, floorLayer: 'framing' })
  })

  // hangers: a steel sleeve round the joist end (seat + sides), hangerH tall
  floor.hangers.forEach((h, k) => {
    const w = h.plies * S.joistW + 2 * S.hangerT
    const len = 1.5
    const a = { x: h.at.x + V.x * (h.dirV < 0 ? 0 : -len), y: h.at.y + V.y * (h.dirV < 0 ? 0 : -len) }
    const j = floor.joists.find((x) => x.id === h.joist)
    const mid = j ? (j.uMin + j.uMax) / 2 - j.c : 0
    add(box(a, V, len, U, mid - w / 2, mid + w / 2, jb - S.hangerT, jb - S.hangerT + S.hangerH), M.steel, 'floor-hanger', { part: h.code, component: `hanger-${k + 1}`, floorLayer: 'framing' })
  })

  // piles: shaft (above / below grade), helix, saddle bracket under the beam
  floor.piles.forEach((p, k) => {
    // the viewer shows the ground at the underside of the floor, so the whole pile is underground:
    // context (left out of framing, picking and AR), seen only with the Ground layer hidden
    const ud = { part: 'helical-pile', component: `pile-${k + 1}`, floorLayer: 'pile', context: true }
    const r = S.shaftOD / 2
    add(cylinder(r, L.grade, L.pileTop, p), M.steel, 'floor-pile', ud)
    add(cylinder(r, L.pileBottom, L.grade, p), M.steel, 'floor-pile-below', ud)
    add(cylinder(S.helixDia / 2, L.pileBottom, L.pileBottom + S.helixT, p, 32), M.steel, 'floor-helix', ud)
    // the beam this pile sits under (nearest beam direction)
    const bm = floor.beams.find((b) => b.pilesXY.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 13)) ?? floor.beams[0]
    const dir = bm ? unit(bm.a, bm.b) : U
    const nrm = { x: -dir.y, y: dir.x }
    const a = { x: p.x - dir.x * (S.bracketW / 2), y: p.y - dir.y * (S.bracketW / 2) }
    const half = beamW / 2 + S.bracketT
    // saddle base plate only: its side plates would show on the outer face of an edge beam (the
    // finished rim is clad), so they are not drawn; the bracket is in the parts list
    add(box(a, dir, S.bracketW, nrm, -half, half, L.pileTop, jb), M.steel, 'floor-saddle', ud)
  })

  // bay insulation
  floor.batts.forEach((b, k) => {
    add(slab(b.polyXY, jb + 0.05, jt - 0.05), M.batt, 'floor-batt', { part: 'batt', component: `batt-${k + 1}`, floorLayer: 'batt' })
  })

  // subfloor sheets (a 1/16" seam each side), finish, rigid insulation, soffit
  floor.sheets.forEach((s, k) => {
    add(slab(inset(s.polyXY, 1 / 16), jt, L.subTop), M.plywood, 'floor-subfloor', { part: 'plywood', component: `sheet-${k + 1}`, floorLayer: 'subfloor', full: s.full })
  })
  if (L.finishT > 0) add(slab(floor.outline, L.subTop, 0), M.oak, 'floor-finish', { part: 'oak', component: 'finish', floorLayer: 'finish' })
  add(slab(floor.outline, L.rigidBot, jb), M.rigid, 'floor-rigid', { part: 'rigid', component: 'rigid', floorLayer: 'rigid' })
  add(slab(floor.outline, L.soffitBot, L.rigidBot), M.soffit, 'floor-soffit', { part: 'soffit', component: 'soffit', floorLayer: 'soffit' })

  return g
}
