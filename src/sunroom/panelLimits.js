/**
 * Per-plan overrides of the wall panel width limits (spec.panelLimits, supplier email).
 *
 * plan.panelLimits is OPTIONAL: absent = the supplier limits, exactly as before this feature.
 * When present it holds, per panel type, an optional min and/or max (inches, null = supplier):
 *   { fixed: { min: 8, max: 60 }, casement: { min: null, max: 40 } }
 * Nothing here edits the supplier data (spec.panelLimits stays frozen); effectivePanelSpec()
 * returns a spec whose panelLimits are the supplier values with the plan's overrides on top, and
 * returns the SAME spec object when the plan has no override, so un-overridden plans lay out
 * and cut exactly as before.
 *
 * The door (spec.doorWidth) is a fixed size, not a limit, and is not overridable.
 */

const FIELDS = ['min', 'max']
const isNum = (v) => typeof v === 'number' && Number.isFinite(v)

/** The panel types that have limits (door has none). */
export const limitTypes = (spec) => Object.keys(spec.basePanelLimits ?? spec.panelLimits)

/** The supplier limits, whether or not `spec` already carries overrides. */
export const supplierLimits = (spec) => spec.basePanelLimits ?? spec.panelLimits

/** Only the numeric overrides of a plan, as { type: { min?, max? } }; {} when there are none. */
export function storedOverrides(plan) {
  const out = {}
  const src = plan?.panelLimits
  if (!src || typeof src !== 'object') return out
  for (const [type, o] of Object.entries(src)) {
    if (!o || typeof o !== 'object') continue
    const e = {}
    for (const f of FIELDS) if (isNum(o[f])) e[f] = o[f]
    if (Object.keys(e).length) out[type] = e
  }
  return out
}

/**
 * Check overrides against the supplier limits: known type, positive numbers, min <= max after the
 * override is applied. Returns an error text, or null when valid.
 */
export function validateOverrides(overrides, spec) {
  const base = supplierLimits(spec)
  for (const [type, o] of Object.entries(overrides ?? {})) {
    if (!base[type]) return `"${type}" is not a panel type with width limits.`
    for (const f of FIELDS) {
      if (o[f] == null) continue
      if (!isNum(o[f]) || o[f] <= 0) return `${base[type].label}: the ${f === 'min' ? 'minimum' : 'maximum'} must be a number greater than 0.`
    }
    const min = o.min ?? base[type].min
    const max = o.max ?? base[type].max
    if (min > max) return `${base[type].label}: the minimum (${min}") is above the maximum (${max}").`
  }
  return null
}

/**
 * The spec to lay a plan out with. Same object as `spec` when the plan has no (valid) override.
 * Invalid overrides are NOT applied silently: computeLayout reports them (see overrideError).
 */
export function effectivePanelSpec(plan, spec) {
  const ov = storedOverrides(plan)
  if (!Object.keys(ov).length || validateOverrides(ov, spec)) return supplierSpec(spec)
  const base = supplierLimits(spec)
  const panelLimits = {}
  for (const [type, l] of Object.entries(base)) panelLimits[type] = { ...l, ...ov[type] }
  return Object.freeze({ ...spec, basePanelLimits: base, panelLimits: Object.freeze(panelLimits), panelLimitOverrides: Object.freeze(ov) })
}

/** `spec` with any overrides taken back off (the supplier spec). */
function supplierSpec(spec) {
  if (!spec.basePanelLimits) return spec
  const { basePanelLimits, panelLimitOverrides, ...rest } = spec
  return Object.freeze({ ...rest, panelLimits: basePanelLimits })
}

/** Error text when the plan's stored overrides are invalid (hand-edited file), else null. */
export function overrideError(plan, spec) {
  return validateOverrides(storedOverrides(plan), spec)
}

/** One line per overridden limit, for notes and the cut list: "Fixed section: min 10" (supplier 8"), ..." */
export function overrideNotes(spec) {
  const ov = spec.panelLimitOverrides
  if (!ov) return []
  const base = supplierLimits(spec)
  const notes = []
  for (const [type, o] of Object.entries(ov)) {
    const parts = FIELDS.filter((f) => o[f] != null && o[f] !== base[type][f]).map((f) => `${f} ${o[f]}" (supplier ${base[type][f]}")`)
    if (parts.length) notes.push(`${base[type].label}: ${parts.join(', ')}`)
  }
  return notes
}

/**
 * Set (or clear with null) one limit on a plan. Returns { ok: true, plan } or { ok: false, error }.
 * A value equal to the supplier value is stored as "no override"; an emptied type is removed,
 * and when nothing is left plan.panelLimits is removed (the old plan shape).
 */
export function setPanelLimit(plan, type, field, value, spec) {
  const base = supplierLimits(spec)
  if (!base[type]) return { ok: false, error: `"${type}" is not a panel type with width limits.` }
  if (!FIELDS.includes(field)) return { ok: false, error: 'Set the minimum or the maximum.' }
  if (value != null && (!isNum(value) || value <= 0)) return { ok: false, error: `${base[type].label}: enter a number greater than 0.` }
  const ov = storedOverrides(plan)
  const cur = { ...(ov[type] ?? {}) }
  if (value == null || Math.abs(value - base[type][field]) < 1e-9) delete cur[field]
  else cur[field] = value
  const next = { ...ov }
  if (Object.keys(cur).length) next[type] = cur
  else delete next[type]
  const err = validateOverrides(next, spec)
  if (err) return { ok: false, error: err }
  return { ok: true, plan: withOverrides(plan, next) }
}

/** Remove every override (type = null) or those of one panel type. */
export function resetPanelLimits(plan, type = null) {
  const ov = storedOverrides(plan)
  if (type) delete ov[type]
  return { ok: true, plan: withOverrides(plan, type ? ov : {}) }
}

function withOverrides(plan, ov) {
  const { panelLimits, ...rest } = plan
  return Object.keys(ov).length ? { ...rest, panelLimits: ov } : rest
}
