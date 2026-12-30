import { computed, ref, shallowRef, watch } from 'vue'
import { useFloorPlan } from '../floorplan/useFloorPlan.js'
import {
  alignTransoms,
  choosePanelOption,
  choosePanelOptions,
  choosePanelProduct,
  choosePanelProducts,
  choosePanelSize,
  choosePanelSizes,
  chooseAcrossWalls,
  typeAvailability,
  typeAvailabilityAcrossWalls,
  typeAvailabilityMany,
} from './panelOptions.js'
import { formatMm } from '../floorplan/units.js'
import { panelOption, supportsTransom } from './layout.js'
import { MAIN_ROLES, ROW_LABELS, mainRoleOf, mergeRows, panelRows, setRowType, splitRow } from './rows.js'
import { isCellSelected, isMultiWall, level, makeSelection, rolesOf, selectedPanels, wallParts } from './drill.js'

/**
 * Editing the selected panel(s) / rows (sunroom/drill.js selection): what is selected, what can be
 * chosen for it, and the edits (type, knee fill, transom, merge / split, sizes, width lock), each
 * through sunroom/panelOptions.js as one undo step. Shared by the wall drawing (WallElevation.vue)
 * and the canvas bar (components/canvas/OpeningsLayer.vue). Each caller has its own error / notice.
 *
 * Several walls (selection.others): the panel type and the width / rail fields apply to every
 * selected wall through chooseAcrossWalls (all or nothing, no wall's panel count may change);
 * wall-specific actions (merge / split, lock at the current width) need a selection on one wall.
 *
 * @param selection ref of the drill selection
 * @param layout    ref of the current layout
 * @param unit      ref of the display unit
 * @param select    (selection) => void: apply the selection an edit leads to
 */
export function usePanelEdits({ selection, layout, unit, select }) {
  const { plan, commit } = useFloorPlan()
  const spec = computed(() => layout.value.spec)
  const wall = computed(() => layout.value.walls.find((w) => w.index === selection.value.wall) ?? null)
  const planWall = computed(() => plan.value.walls[selection.value.wall] ?? null)
  const lvl = computed(() => level(selection.value))
  /** The primary wall's panels with their rows (layout values only). */
  const panels = computed(() => (wall.value?.panels ?? []).map((p, k) => ({ k, p, rows: panelRows(wall.value, p, spec.value).rows })))

  const exact = (v) => (unit.value === 'mm' ? formatMm(v) : `${parseFloat(v.toFixed(4))}"`)
  const typeLabel = (id) => spec.value.panelTypes.find((t) => t.id === id)?.label ?? id

  const selKs = computed(() => selectedPanels(selection.value))

  // ---- several walls (selection.others) ---------------------------------------------------------
  const multiWall = computed(() => isMultiWall(selection.value))
  const others = computed(() => selection.value.others ?? [])
  const layoutWall = (i) => layout.value.walls.find((w) => w.index === i) ?? null
  const wallName = (i) => layoutWall(i)?.name ?? `${i + 1}`
  /** "+ 3 panels on Left, Right walls" (what is selected besides the drawn wall). */
  const othersSummary = computed(() => {
    const os = others.value
    if (!os.length) return ''
    const names = os.map((o) => wallName(o.wall))
    const walls = `${names.join(', ')} wall${names.length > 1 ? 's' : ''}`
    if (lvl.value === 'wall') return `+ ${walls}`
    const rows = lvl.value === 'row'
    const n = os.reduce((a, o) => a + (rows ? o.cells.length : o.panels.length), 0)
    return `+ ${n} ${rows ? 'row' : 'panel'}${n === 1 ? '' : 's'} on ${walls}`
  })
  /** Keep only the drawn wall's part of the selection. */
  const dropOthers = () => select(makeSelection(selection.value.wall, selection.value.panels, selection.value.cells))
  const ONE_WALL = (what) => `Select ${what} on one wall to use this (several walls are selected).`

  // ---- the selected panel(s) / rows ---------------------------------------------------------------
  const selPanels = computed(() => selKs.value.map((k) => panels.value[k]).filter(Boolean))
  const multi = computed(() => selPanels.value.length > 1 || multiWall.value)
  /** The one selected panel; null when none or several (also on several walls) are selected. */
  const selPanel = computed(() => (!multiWall.value && selPanels.value.length === 1 ? selPanels.value[0] : null))
  const option = computed(() => (selPanel.value ? panelOption(planWall.value, selPanel.value.k, spec.value) : null))
  const selRoles = computed(() => (selPanel.value ? rolesOf(selection.value, selPanel.value.k) : []))
  const selRows = computed(() => (selPanel.value ? selPanel.value.rows.filter((r) => selRoles.value.includes(r.role)) : []))
  const singleRow = computed(() => (selRows.value.length === 1 ? selRows.value[0] : null))
  const mergeCheck = computed(() => (selRows.value.length >= 2 ? mergeRows(option.value, selPanel.value.rows, selRoles.value) : null))
  const splitCheck = computed(() => (singleRow.value ? splitRow(option.value, singleRow.value.role) : null))

  const actionError = ref('')
  watch(() => [selection.value, plan.value], () => (actionError.value = ''))
  // notice from the last edit (e.g. panel count changed); shown only while that plan is current
  const notice = shallowRef(null) // { text, plan } — shallow, so .plan stays the raw plan object for the identity check
  const noticeText = computed(() =>
    notice.value && notice.value.plan === plan.value && notice.value.wall === selection.value.wall ? notice.value.text : '',
  )
  /** Show the type picker: at panel level, or on a main row (the panel type is the main lite's fill). */
  const typePicker = computed(() => lvl.value === 'panel' || (!!singleRow.value && MAIN_ROLES.includes(singleRow.value.role)))
  // types that cannot be chosen for the selected panel (no buildable count, second door)
  const availability = computed(() =>
    selPanel.value && typePicker.value
      ? typeAvailability(plan.value, selection.value.wall, selPanel.value.k, spec.value)
      : {},
  )

  const rowSel = (k, roles) => makeSelection(selection.value.wall, [], roles.map((role) => ({ panel: k, role })))
  /**
   * @param nextRows rows of the panel to select afterwards; null = keep the panel selected (panel level)
   * @param choose choosePanelOption (merge / split) or choosePanelProduct (a type is chosen: the width locks)
   */
  function apply(res, nextRows, choose = choosePanelOption, align = false) {
    if (!res.ok) {
      actionError.value = res.error
      return
    }
    const out = choose(plan.value, selection.value.wall, selPanel.value.k, res.option, spec.value)
    if (!out.ok) {
      actionError.value = out.error
      return
    }
    actionError.value = ''
    // a split lines the new transom up with the other transoms of the wall
    const al = align ? alignTransoms(out.plan, selection.value.wall, [selPanel.value.k], spec.value) : { plan: out.plan, skipped: null }
    commit(al.plan)
    const text = [out.notice, al.skipped].filter(Boolean).join(' ')
    notice.value = text ? { text, plan: al.plan, wall: selection.value.wall } : null
    const k = selPanel.value.k
    select(nextRows ? rowSel(k, nextRows) : makeSelection(selection.value.wall, [k]))
  }
  const doMerge = () => apply(mergeCheck.value, ['main'])
  const doSplit = () => apply(splitCheck.value, ['main'], choosePanelOption, true)
  /**
   * Same edit as on the main row (setRowType: transom kept where the new type supports it). At panel
   * level the panel stays selected. Choosing a product locks the panel's width (choosePanelProduct).
   */
  function doType(type) {
    if (lvl.value === 'panel') apply(setRowType(option.value, mainRoleOf(option.value.type), type), null, choosePanelProduct)
    else apply(setRowType(option.value, singleRow.value.role, type), [mainRoleOf(type)], choosePanelProduct)
  }

  /** Knee row fill (glass / solid, stored kneeSolid; no width lock: the panel type is unchanged). */
  const KNEE_CHOICES = [
    { id: 'glass', label: 'Glass' },
    { id: 'solid', label: 'Solid' },
  ]
  const kneeFill = computed(() => (option.value?.kneeSolid ? 'solid' : 'glass'))
  function doKneeFill(fill) {
    apply(setRowType(option.value, 'knee', fill), ['knee'], choosePanelOption)
  }

  // ---- several panels: rows grouped by panel, all-or-nothing edits ------------------------------
  /**
   * [{ wall, pp, option, rows }] per selected panel (rows = its selected rows, bottom -> top), on every
   * selected wall in wall order. pp is the drawn panel on the drawn wall; on another wall it is
   * { k, p, rows } from that wall's layout (layout values only, nothing measured).
   */
  const groups = computed(() => {
    const out = []
    for (const part of wallParts(selection.value)) {
      const mine = part.wall === selection.value.wall
      const lw = layoutWall(part.wall)
      const pw = plan.value.walls[part.wall]
      if (!lw || !pw) continue
      for (const k of selectedPanels(part)) {
        const pp = mine ? panels.value[k] : lw.panels[k] ? { k, p: lw.panels[k], rows: panelRows(lw, lw.panels[k], spec.value).rows } : null
        if (!pp) continue
        out.push({ wall: part.wall, pp, option: panelOption(pw, k, spec.value), rows: pp.rows.filter((r) => isCellSelected(part, k, r.role)) })
      }
    }
    return out
  })
  const pList = (ks) => ks.map((k) => `P${k + 1}`).join(', ')
  /** Selected panels per wall: "Front: P1, P2 · Left: P3" (several walls) or "P1, P2". */
  const panelsList = computed(() =>
    multiWall.value ? wallParts(selection.value).map((p) => `${wallName(p.wall)}: ${pList(selectedPanels(p))}`).join(' · ') : pList(selKs.value),
  )
  const rowsByRole = (cells) => {
    const byRole = new Map()
    for (const c of cells) byRole.set(c.role, [...(byRole.get(c.role) ?? []), c.panel])
    return [...byRole].map(([role, ks]) => `${ROW_LABELS[role] ?? role}: ${pList(ks)}`).join(' · ')
  }
  /** "Main: P1, P2 · Knee: P3" (several walls: "Front: Main: P1 · Left: Main: P2") */
  const cellSummary = computed(() =>
    multiWall.value
      ? wallParts(selection.value).map((p) => `${wallName(p.wall)}: ${rowsByRole(p.cells)}`).join(' · ')
      : rowsByRole(selection.value.cells),
  )
  const cellCount = computed(() => wallParts(selection.value).reduce((a, p) => a + p.cells.length, 0))
  /** "Fixed ×2 · Slider ×1" */
  const typeSummary = computed(() => {
    const n = new Map()
    for (const g of groups.value) {
      const key = typeLabel(g.option.type) + (g.option.transom ? ' + transom' : '')
      n.set(key, (n.get(key) ?? 0) + 1)
    }
    return [...n].map(([t, c]) => `${t} ×${c}`).join(' · ')
  })
  /** Every selected row is a main lite (one per panel): the panel type can be set for all of them. */
  const multiMain = computed(() => multi.value && lvl.value === 'row' && groups.value.every((g) => g.rows.length === 1 && MAIN_ROLES.includes(g.rows[0].role)))
  /** Every selected row is a knee row (one per panel): their fill (glass / solid) can be set for all of them. */
  const multiKnee = computed(() => multi.value && lvl.value === 'row' && groups.value.every((g) => g.rows.length === 1 && g.rows[0].role === 'knee'))
  const multiKneeFill = computed(() => {
    const s = new Set(groups.value.map((g) => (g.option.kneeSolid ? 'solid' : 'glass')))
    return s.size === 1 ? [...s][0] : null
  })
  /** Several panels with a type picker: panel level, or their main rows. */
  const multiTypes = computed(() => multiMain.value || (multi.value && lvl.value === 'panel'))
  const multiAvailability = computed(() => {
    if (!multiTypes.value) return {}
    if (multiWall.value) return typeAvailabilityAcrossWalls(plan.value, wallParts(selection.value).map((p) => ({ wall: p.wall, ks: selectedPanels(p) })), spec.value)
    return typeAvailabilityMany(plan.value, selection.value.wall, selKs.value, spec.value)
  })
  const multiType = computed(() => {
    const ts = new Set(groups.value.map((g) => g.option.type))
    return ts.size === 1 ? [...ts][0] : null
  })
  /** Merge on several panels: two or more rows on every one of them, each a documented merge. */
  const multiMerge = computed(() => {
    if (multiWall.value) return null // one wall only (see multiWallRowTools)
    if (!multi.value || lvl.value !== 'row' || !groups.value.some((g) => g.rows.length >= 2)) return null
    if (groups.value.some((g) => g.rows.length < 2)) return { ok: false, error: 'To merge rows on several panels, select two or more rows on each of them.' }
    const edits = []
    for (const g of groups.value) {
      const r = mergeRows(g.option, g.pp.rows, g.rows.map((x) => x.role))
      if (!r.ok) return { ok: false, error: `Panel ${g.pp.k + 1}: ${r.error}` }
      edits.push({ k: g.pp.k, option: r.option })
    }
    return { ok: true, edits }
  })
  /** Split (add transom) on several main rows; panels that already have a transom are left as they are. */
  const multiSplit = computed(() => {
    if (multiWall.value) return null // one wall only: a split also lines the transoms up across the wall (see multiWallRowTools)
    if (!multi.value || lvl.value !== 'row' || !groups.value.every((g) => g.rows.length === 1 && g.rows[0].role === 'main')) return null
    const edits = []
    const skipped = []
    for (const g of groups.value) {
      if (g.option.transom) {
        skipped.push(g.pp.k)
        continue
      }
      const r = splitRow(g.option, 'main')
      if (!r.ok) return { ok: false, error: `Panel ${g.pp.k + 1}: ${r.error}` }
      edits.push({ k: g.pp.k, option: r.option })
    }
    return edits.length ? { ok: true, edits, skipped } : null
  })
  /** Several walls at row level: merge / split are per wall, so they are shown disabled with the reason. */
  const multiWallRowTools = computed(() => {
    if (!multiWall.value || lvl.value !== 'row') return null
    return {
      merge: groups.value.some((g) => g.rows.length >= 2),
      split: groups.value.every((g) => g.rows.length === 1 && g.rows[0].role === 'main'),
    }
  })

  /**
   * @param nextCells rows to select afterwards; null = keep the panels selected (panel level)
   * @param choose choosePanelOptions (merge / split) or choosePanelProducts (types chosen: widths lock)
   */
  function applyMany(res, nextCells, choose = choosePanelOptions, align = false) {
    if (multiWall.value) {
      actionError.value = ONE_WALL('panels') // safeguard: the per-wall edits below would only touch the drawn wall
      return
    }
    if (!res.ok) {
      actionError.value = res.error
      return
    }
    const out = choose(plan.value, selection.value.wall, res.edits, spec.value)
    if (!out.ok) {
      actionError.value = out.error
      return
    }
    actionError.value = ''
    const al = align && out.plan !== plan.value ? alignTransoms(out.plan, selection.value.wall, res.edits.map((e) => e.k), spec.value) : { plan: out.plan, skipped: null }
    const text = [out.notice, al.skipped].filter(Boolean).join(' ')
    notice.value = text && al.plan !== plan.value ? { text, plan: al.plan, wall: selection.value.wall } : null
    if (al.plan !== plan.value) commit(al.plan)
    select(nextCells ? makeSelection(selection.value.wall, [], nextCells) : makeSelection(selection.value.wall, selKs.value))
  }
  /**
   * Several walls: one chooseAcrossWalls change (every wall through its own per-wall function, all or
   * nothing, counts kept), then the same parts selected again.
   * @param steps one per selected wall, in wall order (see chooseAcrossWalls)
   * @param next selection afterwards; null = keep it
   */
  function applyAcross(steps, next = null) {
    const out = chooseAcrossWalls(plan.value, steps, spec.value)
    if (!out.ok) {
      actionError.value = out.error
      return
    }
    actionError.value = ''
    notice.value = out.notice && out.plan !== plan.value ? { text: out.notice, plan: out.plan, wall: selection.value.wall } : null
    if (out.plan !== plan.value) commit(out.plan)
    if (next) select(next)
  }
  /** groups of one wall, in wall order: [[wall, groups]] */
  const groupsByWall = () => {
    const m = new Map()
    for (const g of groups.value) m.set(g.wall, [...(m.get(g.wall) ?? []), g])
    return [...m]
  }
  /** Each panel gets the same edit as on its main row (setRowType); their widths lock (choosePanelProducts). */
  function doTypeMany(type) {
    if (multiWall.value) {
      const steps = groupsByWall().map(([wall, gs]) => ({
        wall,
        kind: 'products',
        edits: gs.map((g) => ({ k: g.pp.k, option: setRowType(g.option, mainRoleOf(g.option.type), type).option })),
      }))
      let next = null
      if (lvl.value === 'row') {
        const cellsOf = (w) => groups.value.filter((g) => g.wall === w).map((g) => ({ panel: g.pp.k, role: mainRoleOf(type) }))
        next = makeSelection(selection.value.wall, [], cellsOf(selection.value.wall), others.value.map((o) => ({ wall: o.wall, cells: cellsOf(o.wall) })))
      }
      applyAcross(steps, next)
      return
    }
    const edits = groups.value.map((g) => ({ k: g.pp.k, option: setRowType(g.option, mainRoleOf(g.option.type), type).option }))
    const next = lvl.value === 'panel' ? null : groups.value.map((g) => ({ panel: g.pp.k, role: mainRoleOf(type) }))
    applyMany({ ok: true, edits }, next, choosePanelProducts)
  }
  function doKneeFillMany(fill) {
    const rs = groups.value.map((g) => ({ g, r: setRowType(g.option, 'knee', fill) }))
    const bad = rs.find((x) => !x.r.ok)
    if (bad) {
      actionError.value = `Panel ${bad.g.pp.k + 1}: ${bad.r.error}`
      return
    }
    if (multiWall.value) {
      const steps = groupsByWall().map(([wall, gs]) => ({ wall, kind: 'options', edits: rs.filter((x) => gs.includes(x.g)).map((x) => ({ k: x.g.pp.k, option: x.r.option })) }))
      applyAcross(steps)
      return
    }
    applyMany({ ok: true, edits: rs.map((x) => ({ k: x.g.pp.k, option: x.r.option })) }, groups.value.map((g) => ({ panel: g.pp.k, role: 'knee' })), choosePanelOptions)
  }
  const doMergeMany = () => applyMany(multiMerge.value, groups.value.map((g) => ({ panel: g.pp.k, role: 'main' })))
  const doSplitMany = () => applyMany(multiSplit.value, groups.value.map((g) => ({ panel: g.pp.k, role: 'main' })), choosePanelOptions, true)

  // ---- panel sizes (width lock, rail heights) ---------------------------------------------------
  // Stored as per-panel overrides (plan.walls[i].sizes) through choosePanelSize(s), which refuse a
  // change that would break the wall. Not supplier standards: the layout flags every override.
  function setSize(patch) {
    if (multiWall.value) {
      // every selected wall, all or nothing (choosePanelSizes per wall)
      return applyAcross(wallParts(selection.value).map((p) => ({ wall: p.wall, kind: 'sizes', ks: selectedPanels(p), patch })))
    }
    const out = choosePanelSizes(plan.value, selection.value.wall, selKs.value, patch, spec.value)
    if (!out.ok) {
      actionError.value = out.error
      return
    }
    actionError.value = ''
    notice.value = null
    if (out.plan !== plan.value) commit(out.plan)
  }
  const sp = computed(() => selPanel.value?.p ?? null)
  /** Layout panels of the selection (one or several, on every selected wall). */
  const sps = computed(() => groups.value.map((g) => g.pp.p))
  /** Lock at the current width: for an unlocked panel that is the shared size X itself. */
  const lockNow = () => setSize({ width: wall.value.panelSize ?? sp.value.width })
  /** The value every selected panel shares, or null when they differ (shown as an empty field). */
  function common(field) {
    const vs = sps.value.map((p) => p[field])
    return vs.length && vs.every((v) => v != null && Math.abs(v - vs[0]) < 1e-9) ? vs[0] : null
  }
  const anyDoor = computed(() => sps.value.some((p) => p.door))
  const anyLocked = computed(() => sps.value.some((p) => p.locked))
  const railCustom = (name) => sps.value.some((p) => !!p.rails.find((r) => r.name === name)?.custom)
  const RAILS_OF_ROLE = { knee: ['knee'], main: ['knee', 'transom'], transom: ['transom'] }
  /**
   * Rails editable here: all rails at panel level; at row level the ones bounding the selected row
   * (one row per panel; several rows of one panel is merge mode, no sizes). Only rails every
   * selected panel has.
   */
  const editRails = computed(() => {
    const ps = sps.value
    if (!ps.length) return []
    let names = ['knee', 'transom']
    if (lvl.value === 'row') {
      if (groups.value.some((g) => g.rows.length !== 1)) return []
      for (const g of groups.value) names = names.filter((n) => (RAILS_OF_ROLE[g.rows[0].role] ?? []).includes(n))
    }
    const has = { knee: (p) => p.kneeTop != null, transom: (p) => p.transomClear != null }
    return names.filter((n) => ps.every(has[n]))
  })

  /** Lock panel k at its current width, or unlock it (choosePanelSize: refused if it would break the wall). */
  function toggleWidthLock(pp) {
    if (pp.p.door) return
    const out = choosePanelSize(plan.value, selection.value.wall, pp.k, { width: pp.p.locked ? null : pp.p.width }, spec.value)
    if (!out.ok) {
      actionError.value = out.error
      return
    }
    actionError.value = ''
    notice.value = null
    commit(out.plan)
  }

  // ---- transom / solid knee as on / off, for every selected panel ---------------------------------
  /** @returns '' or why the extra ('transom' | 'knee') cannot be set on the selection */
  function extraReason(extra) {
    if (groups.value.some((g) => !supportsTransom(g.option.type))) return 'Only window panels (fixed, slider, casement) have a transom or a knee row.'
    if (extra === 'transom' && multiWall.value) return ONE_WALL('panels')
    return ''
  }
  const extraOn = (extra) => groups.value.length > 0 && groups.value.every((g) => (extra === 'knee' ? g.option.kneeSolid : g.option.transom))
  function setExtra(extra, on) {
    const why = extraReason(extra)
    if (why) {
      actionError.value = why
      return
    }
    const next = (o) => (extra === 'knee' ? { type: o.type, transom: !!o.transom, kneeSolid: on } : { type: o.type, transom: on })
    if (multiWall.value) {
      return applyAcross(
        groupsByWall().map(([wall, gs]) => ({ wall, kind: 'options', edits: gs.map((g) => ({ k: g.pp.k, option: next(g.option) })) })),
        makeSelection(selection.value.wall, selKs.value, [], others.value.map((o) => ({ wall: o.wall, panels: selectedPanels(o) }))),
      )
    }
    applyMany({ ok: true, edits: groups.value.map((g) => ({ k: g.pp.k, option: next(g.option) })) }, null, choosePanelOptions, extra === 'transom' && on)
  }

  return {
    spec,
    exact,
    typeLabel,
    wall,
    planWall,
    lvl,
    selKs,
    multiWall,
    others,
    layoutWall,
    wallName,
    othersSummary,
    dropOthers,
    ONE_WALL,
    selPanels,
    multi,
    selPanel,
    option,
    selRoles,
    selRows,
    singleRow,
    mergeCheck,
    splitCheck,
    actionError,
    notice,
    noticeText,
    typePicker,
    availability,
    doMerge,
    doSplit,
    doType,
    KNEE_CHOICES,
    kneeFill,
    doKneeFill,
    groups,
    pList,
    panelsList,
    cellSummary,
    cellCount,
    typeSummary,
    multiMain,
    multiKnee,
    multiKneeFill,
    multiTypes,
    multiAvailability,
    multiType,
    multiMerge,
    multiSplit,
    multiWallRowTools,
    doTypeMany,
    doKneeFillMany,
    doMergeMany,
    doSplitMany,
    setSize,
    sp,
    sps,
    lockNow,
    common,
    anyDoor,
    anyLocked,
    railCustom,
    editRails,
    toggleWidthLock,
    extraReason,
    extraOn,
    setExtra,
  }
}
