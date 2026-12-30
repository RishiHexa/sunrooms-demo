/**
 * Choosing a panel option (type / transom) with the panel count kept buildable.
 *
 * Wraps floorplan setPanelOption (which stores the option and pins an automatic count) with two
 * rules, both based only on the supplier panel formula and width limits already in layout.js:
 *
 *   1. AUTOMATIC count (plan.walls[i].panels == null before the choice): if the new option makes
 *      the current count unbuildable but another count is valid, the nearest valid count is
 *      stored instead (never one that would drop a stored option), and a notice says so. The
 *      candidate counts are layout's own valid set (countRange), the same rule auto mode uses.
 *   2. NO valid count at all for the wall with the new option: the choice is refused with the
 *      panel sizes either side of the limits, instead of storing an unbuildable wall.
 *
 * A count the plan already stores (set by the user or pinned by an earlier option) is left alone:
 * if the option does not fit it, the option is still stored and the layout reports
 * "Use N panels" exactly as before.
 */
import { computeLayout, combinedLimits, panelOption, panelSizeWithDoors, supportsTransom } from './layout.js'
import { setPanelCount, setPanelOption, setPanelSize } from '../floorplan/geometry.js'
import { transomAlignEdits, transomHoldEdits } from './resize.js'
import { effectivePanelSpec } from './panelLimits.js'

const wallOf = (layout, i) => layout.walls.find((w) => w.index === i) ?? null
const inch = (v) => `${Math.round(v * 1000) / 1000}"`

/**
 * @returns {{ ok: true, plan, notice: string|null } | { ok: false, error: string }}
 */
export function choosePanelOption(plan, i, k, option, spec) {
  const lay = computeLayout(plan, spec)
  const lw = wallOf(lay, i)
  if (!lw) return { ok: false, error: 'The house wall has no panels.' }
  const res = setPanelOption(plan, i, k, option, lw.count)
  if (!res.ok) return res
  if (option === null) return { ok: true, plan: res.plan, notice: null }

  const lay2 = computeLayout(res.plan, spec)
  const w2 = wallOf(lay2, i)
  const N = res.plan.walls[i].panels
  const counts = w2.countRange?.counts ?? []
  if (counts.includes(N)) return { ok: true, plan: res.plan, notice: null }
  if (!counts.length) return { ok: false, error: lockConflict(res.plan, i, k, option, spec) ?? noFitMessage(res.plan, w2, spec) }

  if (plan.walls[i].panels == null) {
    // automatic count: move to the nearest valid count that keeps every stored option
    const stored = res.plan.walls[i].windows?.length ?? 0
    const candidates = counts.filter((c) => c >= stored)
    if (candidates.length) {
      const best = candidates.reduce((a, c) => {
        const da = Math.abs(a - N)
        const dc = Math.abs(c - N)
        return dc < da || (dc === da && c > a) ? c : a
      })
      const out = setPanelCount(res.plan, i, best)
      if (out.ok) {
        const lw3 = wallOf(computeLayout(out.plan, spec), i)
        const lim = lw3?.limits
        const size = lw3?.panelSize != null ? ` × ${inch(lw3.panelSize)}` : ''
        return {
          ok: true,
          plan: out.plan,
          notice: `Panel count changed from ${N} to ${best}${size} so the panels fit the ${lim ? `${lim.label.toLowerCase()} limits (${lim.min}"–${lim.max}")` : 'width limits'}.`,
        }
      }
    }
  }
  return { ok: true, plan: res.plan, notice: null } // stored count kept: layout reports "Use N panels"
}

/**
 * Message only (the refusal itself is unchanged): panel k has a locked width outside the chosen
 * type's documented limits, which is why no count fits. null when that is not the cause.
 */
function lockConflict(plan, i, k, option, baseSpec) {
  const spec = effectivePanelSpec(plan, baseSpec)
  const v = plan.walls[i]?.sizes?.[k]?.width
  const lim = spec.panelLimits[option?.type]
  if (v == null || !lim || option.type === 'door') return null
  if (v >= lim.min - 1e-9 && v <= lim.max + 1e-9) return null
  return `Panel ${k + 1} is locked at ${inch(v)}; a ${lim.label.toLowerCase()} must be ${lim.min}"–${lim.max}". Unlock the panel's width first, or set a width in that range.`
}

/** "Casement section doesn't fit the Left wall:1 panel = 47.986" (max 36"), 2 panels = 23.243" (min 24")." */
function noFitMessage(plan, w, baseSpec) {
  const spec = effectivePanelSpec(plan, baseSpec)
  const N = plan.walls[w.index].panels ?? 1
  const opts = Array.from({ length: Math.max(N, plan.walls[w.index].windows?.length ?? 0) }, (_, k) => panelOption(plan.walls[w.index], k, spec))
  const lim = w.limits ?? combinedLimits(opts.filter((o) => o.type !== 'door').map((o) => o.type), spec)
  const doors = opts.filter((o) => o.type === 'door').length
  const name = `${w.name} wall (${inch(w.length)})`
  if (!lim) return `No panel count fits the ${name}.`
  if (lim.min > lim.max) return `${lim.label}: the chosen panel types have no common width, so no panel count fits the ${name}.`
  const size = (n) => panelSizeWithDoors(w.run, n, doors, spec.doorWidth, spec.panelJoint)
  let wide = null
  let narrow = null
  for (let n = doors + 1; n <= doors + 200; n++) {
    const x = size(n)
    if (x > lim.max) wide = n
    else if (x < lim.min) {
      narrow = n
      break
    }
  }
  if (doors && wide == null) {
    // even door + one panel leaves the panel under its minimum (or the door alone is too wide)
    return `The fixed ${spec.doorWidth}" door doesn't fit the ${name}: the door plus one panel of at least ${lim.min}" and a ${spec.panelJoint}" joint needs ${inch(spec.doorWidth + lim.min + spec.panelJoint)} of clear run; this wall has ${inch(w.run)}.`
  }
  const parts = []
  if (wide != null) parts.push(`${wide} panel${wide > 1 ? 's' : ''} = ${inch(size(wide))} (max ${lim.max}")`)
  if (narrow != null) parts.push(`${narrow} panel${narrow > 1 ? 's' : ''} = ${inch(size(narrow))} (min ${lim.min}")`)
  const why = parts.length ? `: ${parts.join(', ')}` : ''
  return `${lim.label} doesn't fit the ${name}${why}.`
}

/**
 * Change size overrides of panel k (setPanelSize: width lock, knee height, transom clearance)
 * without leaving the wall broken: if the change gives the wall an error it did not have before
 * (a locked width outside its limit, the run not closing, a rail that no longer fits), it is
 * refused with that error and nothing is stored.
 * @returns {{ ok: true, plan } | { ok: false, error: string }}
 */
export function choosePanelSize(plan, i, k, patch, spec) {
  return choosePanelSizeEdits(plan, i, [{ k, patch }], spec)
}

/**
 * Several size changes on different panels of wall i, checked together: the wall may only get a new
 * error if the finished result has it (a step on its own may pass through a state that would be
 * refused, e.g. widening one panel before its neighbour is narrowed). Used by the drag handles
 * that move a joint between two panels.
 * A width change keeps every transom of the wall at its height (holdTransoms): under a sloped top
 * the clearance changes instead. A panel whose patch sets its own transomClear is left to that.
 * @param edits [{ k, patch }]  patch as in setPanelSize
 * @returns {{ ok: true, plan } | { ok: false, error: string }}  plan is the input object when edits is empty
 */
export function choosePanelSizeEdits(plan, i, edits, spec) {
  if (!edits.length) return { ok: true, plan }
  const lay = computeLayout(plan, spec)
  const lw = wallOf(lay, i)
  if (!lw) return { ok: false, error: 'The house wall has no panels.' }
  let cur = plan
  for (const { k, patch } of edits) {
    const res = setPanelSize(cur, i, k, patch, lw.count)
    if (!res.ok) return res
    cur = res.plan
  }
  if (edits.some((e) => e.patch.width !== undefined)) {
    const held = holdTransoms(lw, cur, i, spec, edits.filter((e) => e.patch.transomClear !== undefined).map((e) => e.k))
    if (!held.ok) return held
    cur = held.plan
  }
  const mine = (l) => l.errors.filter((e) => e.wall === i).map((e) => e.message)
  const before = new Set(mine(lay))
  const added = mine(computeLayout(cur, spec)).filter((m) => !before.has(m))
  if (added.length) return { ok: false, error: added[0] }
  return { ok: true, plan: cur }
}

/**
 * Put the transoms of wall i back at the heights they have in `before` (its laid-out wall before a
 * width change), see transomHoldEdits. Same plan object when none moved.
 * @returns {{ ok: true, plan } | { ok: false, error: string }}
 */
export function holdTransoms(before, plan, i, spec, skip = []) {
  let cur = plan
  for (const { k, patch } of transomHoldEdits(before, wallOf(computeLayout(plan, spec), i), spec, skip)) {
    const res = setPanelSize(cur, i, k, patch, before.count)
    if (!res.ok) return { ok: false, error: `Panel ${k + 1}: the transom no longer fits under the sloped top at its height. Lower the transom first.` }
    cur = res.plan
  }
  return { ok: true, plan: cur }
}

// ---- several panels at once (multi-selection in the wall elevation) ---------------------------
// Additive wrappers: every panel still goes through choosePanelOption / choosePanelSize, one after
// the other on the plan the previous one produced, and nothing is returned for storing unless all
// of them succeed. A list of one panel is exactly the single-panel function.

// kneeSolid left out (undefined) on either side = "no opinion": the stored knee fill is kept (setPanelOption)
const sameOption = (a, b) => a.type === b.type && !!a.transom === !!b.transom && (a.kneeSolid === undefined || b.kneeSolid === undefined || !!a.kneeSolid === !!b.kneeSolid)

/**
 * Set the options of several panels of wall i in one change.
 * Panels that already have the option are skipped (nothing is re-stored for them). The panel
 * count must stay as it is: an automatic count change would add or remove panels that are not
 * in the selection, so such a change is refused (set the count first, or edit one panel).
 * @param edits [{ k, option }]
 * @returns {{ ok: true, plan, notice: string|null } | { ok: false, error: string }}
 *   plan is the same object as the input when nothing needed to change.
 */
export function choosePanelOptions(plan, i, edits, spec) {
  if (edits.length === 1) return choosePanelOption(plan, i, edits[0].k, edits[0].option, spec)
  const lw = wallOf(computeLayout(plan, spec), i)
  if (!lw) return { ok: false, error: 'The house wall has no panels.' }
  const before = plan.walls[i].panels ?? lw.count
  let cur = plan
  for (const { k, option } of edits) {
    if (option && sameOption(panelOption(cur.walls[i], k, spec), option)) continue
    const r = choosePanelOption(cur, i, k, option, spec)
    if (!r.ok) return { ok: false, error: `Panel ${k + 1}: ${r.error}` }
    cur = r.plan
  }
  if (cur === plan) return { ok: true, plan, notice: null }
  const after = cur.walls[i].panels ?? wallOf(computeLayout(cur, spec), i)?.count
  if (after !== before) {
    return {
      ok: false,
      error:
        `This would change the wall's panel count from ${before} to ${after}, adding or removing panels that are not selected. ` +
        'A change to several panels keeps the count: set the panel count first, or change one panel at a time.',
    }
  }
  return { ok: true, plan: cur, notice: null }
}

/**
 * Apply one size patch (setPanelSize fields) to several panels of wall i in one change. Each step
 * goes through choosePanelSize, so a step that gives the wall a new error refuses the whole
 * change. Panels whose stored values already equal the patch are skipped.
 * @returns {{ ok: true, plan } | { ok: false, error: string }}  plan unchanged (same object) when nothing changed
 */
export function choosePanelSizes(plan, i, ks, patch, spec) {
  if (ks.length === 1) return choosePanelSize(plan, i, ks[0], patch, spec)
  let cur = plan
  for (const k of ks) {
    const stored = cur.walls[i]?.sizes?.[k] ?? {}
    if (Object.entries(patch).every(([f, v]) => (stored[f] ?? null) === v)) continue
    const r = choosePanelSize(cur, i, k, patch, spec)
    if (!r.ok) return { ok: false, error: `Panel ${k + 1}: ${r.error}` }
    cur = r.plan
  }
  return { ok: true, plan: cur }
}

/**
 * After a split: put the new transoms of panels ks of wall i at one height (resize.js
 * transomAlignEdits). Same size overrides and same validation as dragging a rail; panels that are
 * already aligned (flat walls, equal tops) store nothing. If the aligned heights are refused the
 * split is kept at the supplier heights and `skipped` says why.
 * @returns {{ plan, skipped: string|null }}
 */
export function alignTransoms(plan, i, ks, spec) {
  const lw = wallOf(computeLayout(plan, spec), i)
  if (!lw) return { plan, skipped: null }
  const edits = transomAlignEdits(lw, ks, spec)
  if (!edits.length) return { plan, skipped: null }
  const r = choosePanelSizeEdits(plan, i, edits, spec)
  return r.ok ? { plan: r.plan, skipped: null } : { plan, skipped: `Transoms not aligned: ${r.error}` }
}

// ---- choosing a product locks its width ------------------------------------------------------
// When the user picks a product (window type) for a panel, that panel keeps its width from then
// on: later changes (wall length, other panels' widths or types, a door) resize the other
// panels, not this one. Additive wrappers over choosePanelOption(s) + choosePanelSize; the type
// change itself, its refusals and its count rule are exactly those functions'.
//   - The lock is the shared panel size the layout uses AFTER the type change (wall.panelSize,
//     the exact sizing value, unrounded; the same value "Lock at this width" stores), so choosing
//     a product never changes any width by itself.
//   - Doors are not locked: a door is always the fixed supplier width (spec.doorWidth).
//   - A panel that already has a stored width keeps it (never overwritten).
//   - If the lock cannot be stored (the wall has no valid layout after the change, or locking
//     would add an error), the type change is kept without the lock and a notice says why.

/**
 * Lock the widths of panels ks of wall i in `plan` at their current layout widths.
 * @returns {{ plan, locked: number[], skipped: string[] }}
 */
function lockChosen(plan, i, ks, spec) {
  const lw = wallOf(computeLayout(plan, spec), i)
  let cur = plan
  const locked = []
  const skipped = []
  for (const k of ks) {
    if (panelOption(cur.walls[i], k, spec).type === 'door') continue
    if (cur.walls[i]?.sizes?.[k]?.width != null) continue
    // an unlocked, non-door panel of a valid layout is exactly the shared size X (layout.js sizeRun)
    if (!lw?.panels?.[k] || lw.panelSize == null) {
      skipped.push(`panel ${k + 1}: width not locked, the wall has no valid layout${lw?.error ? ` (${lw.error})` : ''}`)
      continue
    }
    const r = choosePanelSize(cur, i, k, { width: lw.panelSize }, spec)
    if (!r.ok) {
      skipped.push(`panel ${k + 1}: width not locked (${r.error})`)
      continue
    }
    cur = r.plan
    locked.push(k)
  }
  return { plan: cur, locked, skipped }
}

const joinNotices = (...xs) => xs.filter(Boolean).join(' ') || null
const skippedNotice = (s) => (s.length ? `${s.join('; ')}.` : null)

/**
 * choosePanelOption, then lock panel k's width at its new layout width (see above).
 * @returns {{ ok: true, plan, notice: string|null } | { ok: false, error: string }}
 */
export function choosePanelProduct(plan, i, k, option, spec) {
  const res = choosePanelOption(plan, i, k, option, spec)
  if (!res.ok || option === null) return res
  const out = lockChosen(res.plan, i, [k], spec)
  return { ok: true, plan: out.plan, notice: joinNotices(res.notice, skippedNotice(out.skipped)) }
}

/**
 * choosePanelOptions (all-or-nothing, count kept), then lock the width of every edited panel.
 * @param edits [{ k, option }]
 * @returns {{ ok: true, plan, notice: string|null } | { ok: false, error: string }}
 */
export function choosePanelProducts(plan, i, edits, spec) {
  if (edits.length === 1) return choosePanelProduct(plan, i, edits[0].k, edits[0].option, spec)
  const res = choosePanelOptions(plan, i, edits, spec)
  if (!res.ok) return res
  const out = lockChosen(res.plan, i, edits.filter((e) => e.option !== null).map((e) => e.k), spec)
  return { ok: true, plan: out.plan, notice: joinNotices(res.notice, skippedNotice(out.skipped)) }
}

/**
 * typeAvailability for several panels: can every panel in ks take the type (transom kept where
 * the type supports it), as one choosePanelOptions change? { [typeId]: { ok, reason } }
 */
export function typeAvailabilityMany(plan, i, ks, spec) {
  if (ks.length === 1) return typeAvailability(plan, i, ks[0], spec)
  const out = {}
  for (const t of spec.panelTypes) {
    const edits = ks.map((k) => {
      const cur = panelOption(plan.walls[i], k, spec)
      return { k, option: { type: t.id, transom: supportsTransom(t.id) ? cur.transom : false } }
    })
    const r = choosePanelOptions(plan, i, edits, spec)
    out[t.id] = { ok: r.ok, reason: r.ok ? '' : r.error }
  }
  return out
}

/**
 * Which panel types can be chosen for panel k of wall i: { [typeId]: { ok, reason } }.
 * A type is unavailable when choosePanelOption would refuse it (no buildable count, second door).
 */
export function typeAvailability(plan, i, k, spec) {
  const cur = panelOption(plan.walls[i], k, spec)
  const out = {}
  for (const t of spec.panelTypes) {
    if (t.id === cur.type) {
      out[t.id] = { ok: true, reason: '' }
      continue
    }
    const r = choosePanelOption(plan, i, k, { type: t.id, transom: supportsTransom(t.id) ? cur.transom : false }, spec)
    out[t.id] = { ok: r.ok, reason: r.ok ? '' : r.error }
  }
  return out
}

// ---- several walls at once (multi-wall selection in the 3D view / elevation) -------------------
// Additive wrapper over the per-wall functions above: each wall's edit goes through exactly the
// function a selection on that one wall uses (choosePanelOptions / choosePanelProducts /
// choosePanelSizes), wall by wall, each on the plan the previous wall produced. It stops at the
// first refusal and returns nothing to store, so a change applies to every selected wall or to
// none. Nothing is recomputed here: sizes, counts and options are whatever those functions store.

/** One wall's step through its per-wall function. */
function chooseOnWall(plan, step, spec) {
  if (step.kind === 'options') return choosePanelOptions(plan, step.wall, step.edits, spec)
  if (step.kind === 'products') return choosePanelProducts(plan, step.wall, step.edits, spec)
  if (step.kind === 'sizes') return choosePanelSizes(plan, step.wall, step.ks, step.patch, spec)
  return { ok: false, error: `Unknown edit "${step.kind}".` }
}

/**
 * Apply one edit to the selected panels of several walls, all or nothing.
 * A change across several walls must not change any wall's panel count (that would add or remove
 * panels that are not selected, as for several panels of one wall): such a change is refused,
 * naming the wall. A single step is exactly its per-wall function.
 * @param steps in wall order, one per wall:
 *   { wall, kind: 'options' | 'products', edits: [{ k, option }] }   (choosePanelOptions / choosePanelProducts)
 *   { wall, kind: 'sizes', ks: number[], patch }                     (choosePanelSizes)
 * @returns {{ ok: true, plan, notice: string|null } | { ok: false, error: string, wall: number }}
 *   plan is the input object when nothing needed to change; notices of the walls are joined.
 */
export function chooseAcrossWalls(plan, steps, spec) {
  if (steps.length === 1) return chooseOnWall(plan, steps[0], spec)
  const lay = computeLayout(plan, spec)
  const name = (i) => {
    const w = wallOf(lay, i)
    return w ? `${w.name} wall` : `Wall ${i + 1}`
  }
  // a wall's panel count: the stored count, else the automatic one the layout chose
  const countOf = (p, l, i) => p.walls[i]?.panels ?? wallOf(l, i)?.count ?? null
  const before = plan.walls.map((_, i) => countOf(plan, lay, i))
  const countError = (i, after) =>
    `${name(i)}: this would change the wall's panel count from ${before[i]} to ${after}, adding or removing panels that are not selected. ` +
    'A change to several walls keeps every panel count: set the panel count first, or change one wall at a time.'
  let cur = plan
  const notices = []
  for (const step of steps) {
    const r = chooseOnWall(cur, step, spec)
    if (!r.ok) return { ok: false, wall: step.wall, error: `${name(step.wall)}: ${r.error}` }
    if (r.plan !== cur) {
      const after = countOf(r.plan, computeLayout(r.plan, spec), step.wall)
      if (after !== before[step.wall]) return { ok: false, wall: step.wall, error: countError(step.wall, after) }
    }
    if (r.notice) notices.push(`${name(step.wall)}: ${r.notice}`)
    cur = r.plan
  }
  if (cur === plan) return { ok: true, plan, notice: null }
  // no wall's count may change, the walls that were not edited included
  const layAfter = computeLayout(cur, spec)
  for (let i = 0; i < plan.walls.length; i++) {
    const after = countOf(cur, layAfter, i)
    if (after !== before[i]) return { ok: false, wall: i, error: countError(i, after) }
  }
  return { ok: true, plan: cur, notice: notices.join(' ') || null }
}

/**
 * typeAvailabilityMany across several walls: can every selected panel of every wall take the type
 * (transom kept where the type supports it), as one chooseAcrossWalls change?
 * @param parts [{ wall, ks }] in wall order
 * @returns {{ [typeId]: { ok, reason } }}
 */
export function typeAvailabilityAcrossWalls(plan, parts, spec) {
  if (parts.length === 1) return typeAvailabilityMany(plan, parts[0].wall, parts[0].ks, spec)
  const out = {}
  for (const t of spec.panelTypes) {
    const steps = parts.map(({ wall, ks }) => ({
      wall,
      kind: 'options',
      edits: ks.map((k) => {
        const cur = panelOption(plan.walls[wall], k, spec)
        return { k, option: { type: t.id, transom: supportsTransom(t.id) ? cur.transom : false } }
      }),
    }))
    const r = chooseAcrossWalls(plan, steps, spec)
    out[t.id] = { ok: r.ok, reason: r.ok ? '' : r.error }
  }
  return out
}
