/**
 * 4-Season (GF50 profile set) system constants. INCHES.
 *
 * Every value states where it comes from. Values marked MODEL are taken from the supplier's
 * 4-Season room model (Extracted/.../season4/members4.py, roof4.py) — a fixed 216" x 144" room —
 * and still need confirming as general rules. Nothing here is invented; if a value is missing,
 * the layout reports an error instead of guessing.
 */
import sections from './data/sections4.json'

const L = sections.modelLayout
// PanelCalcs-4Season.dxf P (between panels); named so the straight joint below derives from it
const PANEL_JOINT = 1.5

export const SPEC_4SEASON = Object.freeze({
  id: '4season-gf50',
  name: '4 Season',

  // --- Panel size formula -------------------------------------------------------------
  // PanelCalcs-4Season.dxf, "NO DOOR":  X = (L - C - W - (N-1)*P) / N
  //   C = corner side allowance, W = wall (house) side allowance, P = between panels.
  // X matches panel_builder.py's `opening_width_in` (body face to body face): checked against
  // the room model to within 0.005" on the front wall (see layout tests).
  // ASSUMPTION (needs supplier confirmation): a wall with corners at both ends deducts C twice.
  cornerAllowance: 5.514, // C
  wallAllowance: 1.5, // W
  panelJoint: PANEL_JOINT, // P
  // 45 degree corner (interior angle 135°, AS35877 skin; supplier delivery 2026-11-28).
  // The supplier gave no allowance for it. Measured from the two "45 Degree corner" assemblies in
  // 4SeasonParts-All.dxf (scripts/extract-sections4.mjs, sections4.json corner45), corrected by
  // the same drawing's 90° offset from C = 5.514. The measurement record stays 'provisional'.
  //
  // status (what the configurator does with walls ending at a 45° corner):
  //   'provisional'  laid out and drawn, flagged NOT FOR PRODUCTION, cut list export BLOCKED
  //   'assumed'      laid out, drawn and exportable; every affected row carries its assumption
  //                  id (A45-n below) so the sheet can be reviewed against the supplier's answer
  //   'confirmed'    supplier value: record the source here, drop the assumptions it settles
  // Any other value is treated as 'provisional'. Changing status: bump CUTLIST_RULES_VERSION.
  //
  // DECISION 2026-12-07 (project decision, cut list rules v4): proceed on the best-judgement
  // values below and review them with the supplier afterwards. To restore the production block,
  // set status back to 'provisional'.
  corner45: Object.freeze({
    interiorAngle: 135,
    allowance: sections.corner45.allowance, // 2.825886 (A45-1)
    measuredStatus: sections.corner45.status, // 'provisional': the extraction record
    status: 'assumed',
    decided: '2026-12-07',
    source: sections.corner45.source,
    // Open supplier questions (Extracted/john-sunrooms-28-Nov/MANIFEST.md) and the value assumed
    // for each. Ids are stable: they are printed on the cut list rows that depend on them.
    assumptions: Object.freeze([
      Object.freeze({
        id: 'A45-1',
        topic: 'Corner allowance',
        text: 'The 45° corner allowance is 2.825886", measured from the supplier assembly drawing 4SeasonParts-All.dxf (2026-11-28); the same drawing reproduces the documented 90° allowance 5.514" within 0.006". Panel widths on walls ending at a 45° corner depend on it.',
      }),
      Object.freeze({
        id: 'A45-2',
        topic: 'Inside clip part',
        text: 'The 45° inside clip is the piece drawn in 4SeasonParts-All.dxf; it has no die number there, so it is listed as "Clip45", a placeholder, not a die number.',
      }),
      Object.freeze({
        id: 'A45-3',
        topic: 'Channel finish at a 45° corner',
        text: 'Bottom and top channels are mitred through the 45° corner on the bisector (67.5° saw angle), as at 90° corners.',
      }),
      Object.freeze({
        id: 'A45-4',
        topic: 'Skin and clip length',
        text: 'The AS35877 skin and the inside clip run from the bottom seat line to the lower top seat line of the two walls, cut square, the rule used for the 90° corner post.',
      }),
    ]),
  }),

  // Straight joint (interior angle 180°: two walls in line, e.g. after splitting a wall).
  // The supplier files have no part or allowance for it. DECISION 2026-12-07 (user): build it as
  // a straight panel joint, i.e. exactly what joins two panels inside one wall run: no post, the
  // documented panel joint P between the two openings either side of it. Values derived from that
  // decision are listed below with stable ids (printed on the cut list rows that depend on them).
  //   status 'assumed'    built and exportable, rows flagged with their S180-n ids
  //          'confirmed'  supplier confirmed: record the source, drop the assumptions it settles
  //          any other    180° corners are refused as before this decision (walls not built)
  // Changing status or values: bump CUTLIST_RULES_VERSION.
  straightJoint: Object.freeze({
    interiorAngle: 180,
    allowance: PANEL_JOINT / 2, // P / 2 each side (S180-1)
    status: 'assumed',
    decided: '2026-12-07',
    assumptions: Object.freeze([
      Object.freeze({
        id: 'S180-1',
        topic: 'Joint position',
        text: 'The panel joint is centred on the plan corner: each wall deducts half the panel joint P (0.75") at that end, so the two openings either side are P (1.5") apart, as between two panels of one wall. Panel widths on both walls depend on it.',
      }),
      Object.freeze({
        id: 'S180-2',
        topic: 'Panel hand at the joint',
        text: 'The wall before the joint ends with a female (T03) vertical, which takes the male (T02) of the next wall\'s first panel, as inside one wall; that panel is M-F, not the M-M used at a corner post or wall channel. No corner post or other part is added.',
      }),
      Object.freeze({
        id: 'S180-3',
        topic: 'Channels at the joint',
        text: 'Bottom and top channels are separate pieces for each wall, cut square (plumb on a raked top channel) and butted at the plan corner; they are not run through as one piece.',
      }),
    ]),
  }),

  // A-frame roof (stored as plan.roof.style 'studio', spec key `studio`): a gable roof whose ridge
  // runs out from the house wall, so the side walls are level and the front wall peaks in the middle.
  // NAMING (supplier correction 2026-12-11, Lifestyle order forms OF-1 / OF-2): this room is the
  // "A-frame". Lifestyle's "Studio" is the single-slope roof that falls from the house, which this
  // code calls 'leanto' (plan without a roof key). The internal and saved key 'studio' was kept
  // (decision 2026-12-14, labels only) so configuration files saved before the correction keep
  // their meaning: 'studio' in code and in saved files ALWAYS means the A-frame. Never reuse it
  // for the single-slope roof. Assumption ids were ST-1..3 up to cut list rules v6, AF-1..3 from v7
  // (same values). Supplier drawings M40294 (225 series) and M40467 (3125 series), delivery
  // 2026-11-28 (filed then as "Studio"); the supplier has no 4-Season A-frame data (no rules,
  // heights, peak member or roof sections). DECISION 2026-12-07 (user): build it on the 4-Season
  // profiles and panel rules with the assumed values below, exportable, every dependent cut list
  // row naming its AF-n id. The 3D roof stays visual only.
  //   status 'assumed'    built and exportable, rows flagged with their AF-n ids
  //          'confirmed'  supplier confirmed: record the source, drop the assumptions it settles
  //          any other    A-frame rooms are refused (layout error), single-slope rooms are unaffected
  // Changing status or values: bump CUTLIST_RULES_VERSION.
  studio: Object.freeze({
    status: 'assumed',
    decided: '2026-12-07',
    source: 'Lifestyle Sunrooms drawings M40294 (225) and M40467 (3125), supplier delivery 2026-11-28',
    // AF-2: defaults when the plan stores no eave height / pitch (drawing M40294: 96" side walls,
    // 120" at the peak of a 192" front wall, i.e. 24" rise over a 96" half width = 3" per foot)
    eaveHeight: 96.0,
    pitchPerFoot: 3.0,
    assumptions: Object.freeze([
      Object.freeze({
        id: 'AF-1',
        topic: 'A-frame roof shape',
        text: 'A-frame roof = gable roof with the ridge square to the house wall, centred on the room width (between the outside lines of the two side walls). The side walls are level at the eave height; every other wall\'s top of top channel (exterior line) rises toward the ridge at the pitch. Taken from the supplier\'s A-frame drawings M40294 / M40467, which are 225 / 3125-series rooms; built here with the 4-Season (GF50) profiles and panel rules, which the supplier has not confirmed for an A-frame room. Every member of an A-frame room depends on it.',
      }),
      Object.freeze({
        id: 'AF-2',
        topic: 'A-frame default heights',
        text: 'Eave height 96" (top of top channel at the side walls) and pitch 3" per foot, from drawing M40294 (96" side walls, 120" at the peak of a 192" front wall). Used only while the plan stores no eave height or pitch of its own.',
      }),
      Object.freeze({
        id: 'AF-3',
        topic: 'A-frame peak joint',
        text: 'Where a wall run meets the ridge in line (180°), the two halves are joined with the straight panel joint (S180-1..3), no post. Both supplier drawings show a narrow member at the peak (4 1/2" on M40467, 3 1/2" on M40294) with no part number; the 4-Season part and allowance for it are unknown. Panel widths on both halves depend on it.',
      }),
    ]),
  }),

  // --- Panel size limits (supplier email, 4 season) -----------------------------------
  panelLimits: Object.freeze({
    fixed: { min: 8, max: 72, label: 'Fixed section' },
    slider: { min: 30, max: 72, label: 'Slider section' },
    casement: { min: 24, max: 36, label: 'Casement section' },
    solid: { min: 6, max: 48, label: 'Solid full vertical panel' },
  }),
  // Panel type of a panel with no stored choice (plan.walls[i].windows[k] null / missing).
  defaultPanelType: 'fixed',

  // --- Window / door options per panel ---------------------------------------------------
  // Types offered per panel. fixed/slider/casement/solid carry the supplier-email width limits
  // above; 'door' is a fixed-size door frame. Only the frame members come from supplier data;
  // the glass, sashes and door leaf drawn in 3D are visual placeholders (no GF50 sash, slider,
  // casement or door-leaf profiles exist in the supplier files).
  panelTypes: Object.freeze([
    { id: 'fixed', label: 'Fixed' },
    { id: 'slider', label: 'Slider' },
    { id: 'casement', label: 'Casement' },
    { id: 'solid', label: 'Solid' },
    { id: 'door', label: 'Door' },
  ]),
  // PanelCalcs-4Season.dxf "WITH DOOR": X = (L - C - W - D - N*P) / N, D = FIXED DOOR SIZE.
  // D = 72: opening_width_in of M-F-1Door / M-F-2DoorTrap (build_mf1door.py, build_mf2doortrap.py).
  // The formula documents ONE door per wall; more than one is rejected, not extrapolated.
  // NOTE: the older room model (members4.py DOORS) used a door panel the same width as the others.
  doorWidth: 72.0,
  // M-F-1Door (rectangular) is 80" tall with no header; panels of other heights need confirming.
  doorFrameHeight: 80.0,
  // 3V transom rail: top fin tip 10" below the top receiver's fin tip (build_mf3v.py,
  // build_mf3vtrap.py TRANSOM_CLEAR_FIN_IN / TRANSOM_CLEAR_LEFT_IN), measured at the opening's
  // fin on the panel's low side (the supplier builders only show panels rising to the right,
  // where that is the left fin).
  transomClearFin: 10.0,
  // Raked door header (M-F-2DoorTrap): top fin tip 1" below the top receiver's fin tip, same
  // reference point. Rectangular door (M-F-1Door): no header.
  doorHeaderClearFin: 1.0,
  // ASSUMPTION (needs supplier confirmation): supplier email calls solid a "solid full vertical
  // panel", so a solid panel gets no knee rail and no transom.

  // --- Profile body thicknesses (panel_builder.py BODY_THICKNESS) ----------------------
  maleBody: 1.0, // T02
  femaleBody: 1.209, // T03
  railBodyTop: 1.625, // T04: die origin -> top of body (panel_builder T04_TOP_BODY_Y)
  finHeight: 0.625, // T02/T03/T04 fin (panel_builder FIN_HEIGHT)

  // --- Heights --------------------------------------------------------------------------
  // MODEL: low wall top-of-top-channel height and lean-to slope (84" front, 96" at 144").
  lowWallHeight: 84.0,
  roofSlope: L.tan, // rise per inch of run (1" per foot)
  // MODEL: slope the roof edge sections (back channel, gutter, fascia) were captured at
  // (scripts/extract-sections4.mjs). Visual only: build3d.js uses it to keep those members on
  // the panel ends when the entered heights give another slope.
  roofSectionSlope: L.tan,
  // MODEL: vertical members sit this far above the channel underside / below the channel top.
  seatBottom: L.z0,
  seatTop: 84.0 - L.z1_front,
  // Knee rail: top of T04 body 25.125" above the panel bottom (panel_builder.py, all M-F / M-M
  // specs). Supplier email: 25 11/16" bottom of channel to top of horizontal (= 25.6875).
  kneeRailTopAbovePanelBottom: 25.125,
  // MODEL: header rail top of body (RAIL_TOPS[1] in members4.py), absolute. The room model put
  // it on every panel; the newer panel builders (2V / 3V / door) have no such rail, so it is no
  // longer drawn. Kept for reference until the supplier confirms which is current.
  headerRailTop: 80.625,

  // --- Roof (roof4.py) -------------------------------------------------------------------
  roofPanelWidth: 46.3125, // supplier email: standard roof panel 46 5/16"
  roofPanelThickness: 4.0,
  roofSkin: 0.025,
  roofOverhangSide: 16.0, // MODEL
  roofOverhangFront: 24.0, // MODEL
  roofLip: 0.6711811023618459, // front top channel drip lip outboard of the wall line (members4 LIP)
  roofSeam: { height: 1.0, thickness: 0.1, cutLow: 1.0, cutHigh: 3.0 }, // stand-in seams (roof4.py)
  fasciaExtraLength: 10.0, // roof4.py: fascia runs to house + 10 then is cut at the house
  channelInnerDepth: 4.4082, // roof4.py CH_D_IN (wedge depth)
  roofPanelMaxLength: 24 * 12, // supplier email: max roof panel length 24'
  roofPanelMinWidth: 6, // supplier email
  // Roof panel types (client request 2026-12-07: "panel type, width, length, depth"). The supplier
  // files document one roof panel only: skin / 4" foam core / skin. More types are added HERE once
  // the supplier gives them (key, label, default thickness); nothing else reads a type's name.
  roofPanelTypes: Object.freeze([Object.freeze({ id: 'insulated', label: 'Insulated foam core', thickness: 4.0 })]),
  defaultRoofPanelType: 'insulated',
  // UI guard for typed overhangs, NOT a supplier rule (none is documented): keeps a typo sane.
  roofOverhangMax: 60,
})

export const SECTIONS_4SEASON = sections.sections
