# Sunroom Configurator: context for agents

Browser app that turns a floor plan into a sunroom: 2D plan editor, 3D view, wall elevations, cut
list (Excel), PDF drawing set and AR. Vue 3 (`<script setup>`), three.js, Vite, Vitest. Plain
JavaScript, no backend, router, store library or TypeScript.

Only the **4-Season (GF50) system** is implemented. The 225 and 3125 series exist only as supplier
files under `Extracted/`.

Its output is used to cut metal, so a wrong number is worse than a missing one. Last reviewed
against the code on 2026-12-30; if this file and the code disagree, trust the code and fix this file.

## Commands

| Task | Command |
|---|---|
| Dev server | `npm run dev` |
| Dev server for phones / AR (HTTPS on the LAN) | `npm run dev:phone` |
| Build | `npm run build` |
| All tests | `npm test` |
| One test file | `npm test -- src/sunroom/layout.test.js` |
| Regenerate die sections (`sections4.json`) | `npm run assets:sections` |
| Regenerate part GLBs | `npm run assets:split` |

- **Vitest on Windows:** if every file fails with `Cannot read properties of undefined (reading
  'config')`, the shell started in a lowercase `c:\` path. `cd` to the path with a capital `C:` and
  rerun. The code is not broken.
- **`npm run verify:model` does not run:** it calls `vite-node`, which is not in `package.json`.
  This does the same job (compares our 3D with the supplier's reference room):
  `node --input-type=module -e "import { runnerImport } from 'vite'; await runnerImport('./scripts/compare-with-model.mjs')"`
  It prints deviations and has no pass / fail. The header rails (`HHI`) have no match by design, and
  the knee rails (`HLO`) differ by about 1.7": see `headerRailTop` and
  `kneeRailTopAbovePanelBottom` in the spec.
- There is no linter or formatter. Match the surrounding style: no semicolons, single quotes, 2 spaces.

## Data flow

```
plan (stored, inches) -> computeLayout -> layout -> computeRoof    -> roof panels
useFloorPlan.js          layout.js               -> computeCutList -> Excel, PDF
      |                                          -> buildSunroom   -> 3D, AR
      +-> computeFloor (floor.js) -> framed floor: 3D, PDF, Excel sheet
```

It only runs left to right. Nothing in 3D, and no rendered geometry, feeds back into sizes.

- **State** is module-level composables, not a store. `useFloorPlan()` owns the plan, unit and
  undo / redo (100 steps); `useSunroom()` derives `layout` and `roof`.
- **Edits:** a plan operation is pure and returns `{ ok: true, plan }` or `{ ok: false, error }`.
  Pass a good result to `commit(plan)`. Drags use `preview()`, then `commitFrom(before)` for one undo step.
- **2D plan drags:** a corner moves alone and snaps to 90 / 45 / 180 degrees (`moveVertex`, `snapCornerAngles`);
  a wall moves parallel to itself (`moveWall`, `snapWallOffset`). Typed lengths keep the corner angles
  (`setWallLength`). `walls[i].orientation` is retired and always null; `locked` is set by the user only.
- **Panel edits** go through `panelOptions.js` (`choosePanelOption`, `choosePanelSize`, ...), which
  refuses anything that would leave a wall unbuildable. Do not write `walls[i].windows` directly.
- **Rail heights:** `transomClear` is stored down from the panel's own top, so under a sloped top it is not a
  height. Compare and align transoms by their laid-out `bodyTop`. A width change holds that height
  (`holdTransoms`), and rail drags snap to other panels' rails (`SNAP_REACH` in `resize.js`).
- **Copying a panel** (`copyFormat.js`) moves its cells and rail heights, never its width. Only when the type does
  not fit does a paste change a width, a panel count or a lock, and then it says so.
- `App.vue` provides `wall3d`, `select3d` and `layers3d`, shared by the plan, 3D view, wall drawing and canvas
  controls, plus `canvasShell` and `canvasOverlay` (see `overlay.js`).
- **There is no form.** The small wall drawing in the corner of the 3D view is there on purpose: keep it. Everything is edited on the plan, the 3D view or that drawing. Rarely used
  settings are in the "More" panel (`TopicPanel.vue`). A new feature needs an entry in
  `canvas/features.js`, which feeds "Find anything"; `features.test.js` checks the list.

## Where things are

| Area | Files |
|---|---|
| Plan model, constraints, stored plan shape (header comment) | `src/floorplan/geometry.js` |
| Save / load and phone share link | `src/floorplan/saveLoad.js`, `shareLink.js` |
| Product constants with their sources | `src/sunroom/spec4season.js` |
| Die sections (generated, never hand-edit) | `src/sunroom/data/sections4.json` |
| Panel layout, corners, heights | `src/sunroom/layout.js` |
| Cut list, rules version history | `src/sunroom/cutlist.js`, `glassStops.js`, `cutlistExport.js` |
| Roof panels / A-frame peak joint / framed floor | `roofPanels.js` / `studio.js` / `floor.js` in `src/sunroom/` |
| Rows, drag resize, copy formatting, selection | `rows.js`, `resize.js`, `copyFormat.js`, `drill.js` in `src/sunroom/` |
| 3D model builder | `src/sunroom/build3d.js`, `floor3d.js` |
| 3D presentation only | `look.js`, `renderBatch.js`, `explode.js`, `layers.js`, `assemble.js`, `furnish.js`, `scenery.js`, `timeOfDay.js`, `tour.js`, `walkTour.js` in `src/sunroom/` |
| PDF drawing set | `src/sunroom/report/` (starts at `buildReport.js`) |
| PDF and xlsx writers, no dependencies | `src/export/` |
| Editing on the canvas: tabs under the header (`TopicTabs.vue`), one `*Layer.vue` per topic, drag handles, search | `src/components/canvas/` (read the contract at the top of `overlay.js` first), topics in `src/useCanvasUi.js` |
| Panel edits shared by the panel bar and the wall drawing | `src/sunroom/usePanelEdits.js` |
| Parts list and its tabs | `PartsList.vue`, `PartsRoof.vue`, `PartsFloor.vue` in `src/components/` |
| Largest components | `SunroomViewer3D.vue` (~3,900 lines), `WallElevation.vue` (~1,100), `FloorPlanEditor.vue` (~1,000): search by their `// ----` section headings |

Most modules open with a comment giving their rules and sources. Read it before editing.

## Units and axes

- Stored values and all calculations are **inches**. Millimetres are display and input only.
- Plan: x right, **y down**. World: X = plan x, Z = plan y, Y up, 1 unit = 1 inch.
- Wall-local: `s` runs left to right **seen from outside**, `d` inward from the exterior plane, `z`
  up from the underside of the bottom channel. Panel indexes follow `s`.
- `walls[i]` runs from `vertices[i]` to `vertices[i + 1]`. The house wall has `house: true` and is not built.

## Rules that must hold

1. **Do not invent product values.** Every constant names its source. A gap filled by judgement is
   an *assumption* with a stable id, printed on every cut list row that depends on it.
2. **`'studio'` in code and saved files means the A-frame** (gable, peaked front). The supplier's
   "Studio" is the single-slope roof, called `leanto` in code and stored as *no* `roof` key. The UI
   shows the supplier's names. Never swap or reuse the keys: saved files depend on them.
3. **Changing what the cut list outputs, or an assumption's status or value, needs a new
   `CUTLIST_RULES_VERSION`** and an entry in the table in `cutlist.js`. `FLOOR_RULES_VERSION` is the
   floor's equivalent. Plans that do not use a new feature must keep the same rows and version label.
4. **New plan fields are optional, and absent means the old behaviour.** Add them to `clonePlan` and
   the shape comment in `geometry.js`, and to `validateConfig` in `saveLoad.js`. `clonePlan` copies
   known fields only, so a field missing there is silently lost on undo, save and load.
5. **Visual features stay visual.** Finishes, furniture, scenery, time of day, explode, layers, tour
   and AR never affect the layout, cut list or exports of sizes. View preferences live in
   `localStorage` (`sunroom.*`, `sunroom3d.look`). Only the frame and roof colours are also saved in files.
6. **`Extracted/` is supplier source data.** Keep files as received. Save a changed copy under a new
   name and record it in the manifest.

## Assumptions awaiting supplier confirmation

| Ids | Topic | Defined in |
|---|---|---|
| A45-1..4 | 45° corners (allowance 2.825886", clip, mitre, lengths) | `spec4season.js` `corner45` |
| S180-1..3 | Straight joint between two walls in line | `spec4season.js` `straightJoint` |
| AF-1..3 (ST-1..3 before rules v7) | A-frame shape, default heights, peak joint | `spec4season.js` `studio` |
| SK-1 | Solid knee fill (rules v8, only on plans that use it) | `cutlist.js` |
| no id | Floors other than the supplier's 18' x 12' room | `floor.js` `FLOOR_ASSUMED` |
| no id | Frame glass stops on slider and casement openings | `glassStops.js` |

`status: 'assumed'` builds and exports with flags. For 45° corners, `'provisional'` blocks the
export; for straight joints and A-frames, any status other than `'assumed'` or `'confirmed'` refuses them.

Known gaps: the roof is not in the cut list; glass, sashes and door leaves in 3D are placeholders;
the default 81" x 55" plan in `defaults.js` is a placeholder; there is no pricing.

## Further reading

- `Extracted/john-sunrooms-28-Nov/MANIFEST.md`: the decision log. Supplier files, how each assumption
  was reached, and open questions. **Read it before touching corners, joints, A-frames or glass stops.**
- `Extracted/Sunroom-Drawings/sunroom_build/NEXT_PROJECT.md`: lessons on profile orientation and die files.
- `Extracted/Sunroom-Drawings/sunroom_build/BUILD_REFERENCE.md`: the 225 system, for when it is built.
- `docs/props/PROP-PROMPTS.md`: the brief for the furniture models in `public/props/`.
