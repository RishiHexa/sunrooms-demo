# Supplier delivery 2026-11-28 (John, Opticut / Lifestyle Sunrooms)

Received by email on 2026-11-28 and logged on 2026-12-03. Keep these files exactly as received. If a file has to change, save the changed copy under a new name and record it here.

What the email said: "DXF files for the glass stops and the 45 degree 4 season corner post cross section detail. The attached 4SeasonParts-All.dxf has the 45 corners added and the addition of the Glass stop which was missing from the original FreeCad rendition. These glass stop pieces are used on openings that have glass and the attached python files are the drawing components."

## Files

| File | SHA-256 | What it is | Status |
|---|---|---|---|
| `ACE-339-4125.dxf` | `d46e0d3fa66888b3e8d692eabc5bb6dd03b8c10e66e4ef9a29759c6faba35ef3` | Glass stop section, die **ACE-339** (4125 series) | **In use.** Outline is identical to the stop in `gs4.json`: 21 segments, perimeter 6.1080". |
| `ACE-374-225.dxf` | `d4f38b679a84ce5a744c4f07619247a67de105f40baa9fc8348c1657f2faf484` | Glass stop for the 225 (Studio) system | Parked: the 225 system is not modelled yet. |
| `AS35877-45Cornerpost.dxf` | `497e23e9414a29fcc324de74d2b16f37e8efe8d902e6bbfa56a75e989dc07b4a` | 45° corner post section (1.846 × 4.189") | **In use, provisional** (2026-12-03): the 45° corner skin. The extraction checks that this die outline matches the skin drawn in `4SeasonParts-All.dxf`. It is not the same profile as the older 45° post, die A64049 (1.518 × 3.407"). |
| `4SeasonParts-All.dxf` | `1a3af2ac278693d91a412f76853f866da9c5dca18cf4456c5f37418d6ecc088d` | Full 4-season parts sheet | Contains everything in the earlier copy (`../Sunroom-Drawings/Sunroom-Drawings/4SeasonDrawings/4SeasonParts-All.dxf`, 0 entities removed). Adds two 45° corner assemblies (AS35877 plus an inside clip with **no die number**), a mullion joint with ACE-339 stops, a rail section and the "45 Degree corner" text. **In use, provisional**: the source of the 45° corner allowance and of the skin and clip outlines (see below). |
| `gs4.py` | `6bbadac388efc33e90c6e9d436f5f30fae41dae43de0337ee7ca99f99e2b90fe` | Supplier script that places the glass stops in the 216 × 144 room model | Rules source for `src/sunroom/glassStops.js`. **Cannot be rerun here**: it needs `P['GS']`, `gs/gs_instances.json` and `M-F-GlassStop.dxf`, which were not sent. |
| `gs4.json` | `a353bbdbc9108aa62dba75963dce14b3a7c5161dcbca105ca3fce46a7a247fd4` | Output of `gs4.py`: 88 stops in 22 glazed sections | Section source for `sections4.json` (`glassStop`, from member `FRONT P1_S2_GS_B`). **Test fixture** for `glassStops.test.js`. It describes one model room, not a pricing or production rule. |
| `gsbuild4.py` | `ba4b8d64344634d8655845d0216e4132b910dd161a50f3b3daa311c7c74858a1` | FreeCAD macro that loads `gs4.json` into the supplier's model | Not used by us. |
| `225Studio-WALLS.pdf` | `54804938abda006e8278903d974bebdd4d3b51f55047a008b4c6273b8fe2abe3` | Studio (225) room M40294: 192" front, peaked to 120" | Reference for the Studio rooms (later phase). |
| `225Studio-45Corders-WALLS.pdf` | `cf4cd618256f9973d8a5fae09da6675428be713ae6b3af25f51e2eae5b079c34` | Studio room M40467 walls, with 45° corners (title block ticks 3125) | Reference for the 45° corners (later phase). |
| `225Studio-45Corners-FLOOR.pdf` | `b3b2f45495ec899fb0515190d48def723dd0c92c2d54acffdbd8119810dd364e` | M40467 floor: 168 × 136, 18" set-backs, corner walls 25 7/16", front 100" = 47¾ + 4½ + 47¾ | Reference for the 45° corners (later phase). |

## How it is used in the configurator (cut list rules v2, 2026-12-03)

- `scripts/extract-sections4.mjs` reads the glass stop section from `gs4.json` into `src/sunroom/data/sections4.json`. It also checks the face references used by gs4.py: receiver face 1.04462" from the leg tips, and T04 rail faces 1.6696" and 0.625" above the die origin.
- `src/sunroom/glassStops.js` follows the gs4.py rules: four stops per glazed opening. Horizontal stops are butt cut between the vertical faces. Vertical stops run between the horizontal stops. A raked top stop is cut plumb, and the vertical stops under it are cut on the rake.
- `src/sunroom/glassStops.test.js` rebuilds the supplier room and compares all 84 non-door stops in `gs4.json`. Tolerances:
  - Level verticals: within 1e-6".
  - Front horizontals: within 0.013". Side horizontals: within 0.1". These differences come from the opening widths.
  - Raked verticals: within 0.05 × tan. This comes from where each side opening sits along the wall.

## 45° corners (cut list rules v3, 2026-12-03): PROVISIONAL

- The supplier has not given a 45° corner allowance. `scripts/extract-sections4.mjs` measures it from the two "45 Degree corner" assemblies in `4SeasonParts-All.dxf`:
  - Our T02 male and 90° corner post outlines are fitted onto the drawn ones. Every fit is exact.
  - In each male's frame, C = male body − (position of the vertex where the two exterior planes meet).
- **Check against a documented value:** the drawing's two 90° corners measure C at 5.5191 and 5.5122, against the documented 5.514 (PanelCalcs). The two 45° assemblies show the same pattern: 2.8310 and 2.8241.
- **Correction:** taking the 90° offsets off the 45° values side by side gives 2.82591 and 2.82586. These agree within 0.00005", so the stored provisional allowance is **C₄₅ = 2.825886"**, held in `sections4.json` under `corner45`.
- **How the configurator treats a 135° corner:**
  - It lays out and draws walls that end at one, using C₄₅.
  - It lists the AS35877 skin and the clip in the cut list. They run full height to the lower top seat line, the same rule as the 90° post.
  - It warns "NOT FOR PRODUCTION" and **blocks the export**.
  - To lift the block: record the supplier's value and set `status: 'confirmed'` in `spec4season.js`.

## Decision 2026-12-07: 45° corners built on assumed values (cut list rules v4)

John had not answered item 2 below, so the project decided to go ahead on best-judgement values and check them with him afterwards. In `spec4season.js`, `corner45.status` is now `'assumed'`. The measurement record in `sections4.json` stays `'provisional'`.

| Id | Topic | Value assumed |
|---|---|---|
| A45-1 | Corner allowance | 2.825886", measured from `4SeasonParts-All.dxf` |
| A45-2 | Inside clip part | The drawn clip, listed as `Clip45` (a placeholder, not a die number) |
| A45-3 | Channel finish | Mitre on the bisector, 67.5° saw angle, as at 90° corners |
| A45-4 | Skin and clip length | Bottom seat line to the lower top seat line, cut square, as for the 90° post |

- **What changed:** 45° rooms now export. Every row that depends on an assumption shows its ids in the Assumption column:
  - corner skin: A45-1, A45-4;
  - inside clip: A45-1, A45-2, A45-4;
  - every member on a wall that ends at a 45° corner: A45-1;
  - channels cut by the 45° mitre: also A45-3.
- **In the export:** the Notes sheet lists the four assumptions in full.
- **What did not change:** pieces, lengths and angles are the same as v3. Rooms with only 90° corners give byte-identical output.
- **To review:** check each A45 id against John's answer. If he confirms everything, set `status: 'confirmed'`, record his source, and bump `CUTLIST_RULES_VERSION`. If any value differs, set `status: 'provisional'` to bring back the production block until the value is fixed.

## Decision 2026-12-07: straight (180°) joints built as a panel joint (cut list rules v5)

Two walls in line (for example after splitting a wall) used to be refused, and both walls were left out. The user decided to build them as a straight panel joint, the same joint as between two panels of one wall. None of the supplier files cover it. In `spec4season.js`, `straightJoint.status` is `'assumed'`.

| Id | Topic | Value assumed |
|---|---|---|
| S180-1 | Joint position | Joint centred on the plan corner: each wall deducts P/2 (0.75"), so the openings either side are P (1.5") apart |
| S180-2 | Panel hand | The wall before the joint ends on a female (T03), which takes the next wall's first male (T02); no post or other part |
| S180-3 | Channels | Separate bottom and top channels per wall, cut square (plumb on the rake) and butted at the joint |

- **Rows flagged:** every member on a wall with a straight joint shows S180-1. The female and male verticals that meet at the joint also show S180-2, and channels cut at the joint also show S180-3. The Notes sheet lists all three in full.
- **What did not change:** rooms without a 180° joint give the same layout and cut-list rows as v4 (checked in `straightJoint.test.js`).
- **To review:** if John confirms, set `status: 'confirmed'` and bump `CUTLIST_RULES_VERSION`. Any other status refuses 180° joints again, as before v5.

## Decision 2026-12-07: Studio roof built on assumed values (cut list rules v6)

The three "225Studio" drawings show a new room style. The front wall peaks in the middle, the side walls are level, and the roof is a gable whose ridge runs out from the house wall. M40294 is a 225 room, 192" × 144", with a 96" eave, a 120" peak and a 14° pitch (3/12). M40467 is a 3125 room, 136" × 168", with 45° front corners. The supplier has given no 4-Season Studio data: no rules, no heights, no peak member, no ridge or roof sections. The user decided to build it on the 4-Season profiles and panel rules, using the assumed values below. Studio rooms can be exported, and every dependent row is flagged. The plan stores the style as `plan.roof = { style: 'studio', eave, pitch }`. Lean-to plans have no `roof` key, so they are unchanged. In `spec4season.js`, `studio.status` is `'assumed'`.

| Id | Topic | Value assumed |
|---|---|---|
| ST-1 | Roof shape | Gable roof. The ridge runs square to the house wall and is centred on the room width. The side walls are level at the eave height; the other walls rise toward the ridge at the pitch. Built with the 4-Season profiles. |
| ST-2 | Default heights | 96" eave, 3" per foot pitch, from M40294. Used only while the plan stores no eave height or pitch of its own. |
| ST-3 | Peak joint | A straight panel joint on the ridge (S180-1..3), with no post. Both drawings show a narrow peak member, 4 1/2" on M40467 and 3 1/2" on M40294, but neither gives a part number. |

- **Rows flagged:** every row of a Studio room names ST-1, and also ST-2 while the default heights are used. Rows on the two walls that meet at the peak also name ST-3, along with their S180 ids. The Notes sheet lists the assumptions that apply.
- **Peak placement:** a wall's top is one straight rake, so a wall crossing the ridge is an error. Choosing Studio splits the front wall at the ridge. If the room is resized later, "Put the peak joint on the ridge" moves the existing joint (`src/sunroom/studio.js`).
- **3D roof:** visual only and not in the cut list, like the lean-to roof. It uses the lean-to roof sections and overhangs, mirrored about the ridge. The ridge cap is a stand-in. There is no house flashing.
- **What did not change:** the layout, cut list, glass stops and 3D model of lean-to rooms are identical to v5. This was checked by comparing the full output of 8 lean-to rooms before and after the change. The only difference is the rules version number.
- **To review:** if John confirms, set `status: 'confirmed'` and bump `CUTLIST_RULES_VERSION`. Any other status refuses Studio rooms, and lean-to rooms are not affected.

## Correction 2026-12-11: the "Studio" room is the A-frame (cut list rules v7, 2026-12-14)

John wrote on 2026-12-11 that he had the names of the room types the wrong way round. He forwarded Jamie Burnett's (Lifestyle) reply of 2026-12-10, "Studio slopes from house. A-frame is the peek style", with the old order forms attached: `../studio to a-frame.pdf`, SHA-256 `0ec6ca3b527e406ec7a357725a3d3a9c73e701168489285b580b45fa9522ae96`, Lifestyle price binder March 2017, pages 10–12:

- **OF-1 "Sunroom order form Studio":** the side walls slope down from the house, the front wall is rectangular, and the roof is one plane. This is the room the configurator calls **lean-to** (a plan with no `roof` key).
- **OF-2 "Sunroom order form A-frame":** the side walls are level, the front wall is peaked, the roof is in two halves split at the ridge, and the form asks for a **beam size**. This is the room built in v6 as "Studio" (`roof.style 'studio'`).
- Both forms offer series 225, 3125 and 4125, and the roof types 3", 4" and 5-1/2" (aluminium, wood or fire rated). OF-3 lists colours and options per series.

Decision 2026-12-14 (user):

- **Labels only.** The UI, PDF drawing set, cut list and export now say **"Studio"** for the single-slope roof and **"A-frame"** for the peaked roof. The stored key `plan.roof.style = 'studio'` and the internal names (`spec.studio`, `layout.studio`, `studio.js`) stay as they are, so files saved before the correction keep their meaning. **In code and in saved files, `'studio'` always means the A-frame.** It must never be reused for the single-slope roof. `saveLoad.test.js` holds a 2026-12-07 file and checks that it still opens as an A-frame.
- **IDs renamed** ST-1, ST-2, ST-3 → **AF-1, AF-2, AF-3**, with the same values and the same rules. Cut list rules **v7**. Any sheet exported under v6 that names ST-n refers to the same assumption as AF-n.
- **What did not change:** a full before/after dump of 6 lean-to rooms and 4 A-frame rooms (layout, cut list, export workbook, PDF text, 3D notes, saved file) shows no change in any number, piece, quantity, part or saved file. Lean-to rooms differ only in the rules version and the roof label. A-frame rooms also differ in the assumption IDs and the wording of their notes and messages.
- The supplier file names in the table above (`225Studio-*.pdf`) are kept as received. They show A-frame rooms (M40294 is peaked; M40467 is the A-frame floor with 45° corners).

## Open items with the supplier

1. **Assumed:** do slider and casement main openings get frame glass stops? gs4.py has no sashes. These rows are marked "assumed" in the cut list and the export.
2. **For the 45° corners, to lift the production block:**
   - the 45° corner allowance. Our measured value is 2.826"; please confirm it or give the right figure;
   - the die or part number of the inside clip;
   - how the bottom and top channels finish at a 45° corner. We assumed a mitre on the bisector (67.5° saw angle), as at 90° corners;
   - whether the skin and clip run full height, cut flat at the lower top seat line, like the 90° post.
3. **Straight (180°) joint between two walls in line:** is it built as an ordinary panel joint (P = 1.5" between the openings, centred on the line where the walls meet, female to male, no post)? Do the bottom and top channels run through as one piece, or are they butted? Built on S180-1..3 until he answers.
4. **A-frame room in the 4-Season system (built on AF-1..3 until he answers; called "Studio" / ST-1..3 before 2026-12-11):**
   - Is an A-frame room available with the 4-Season profiles? The 2017 A-frame order form (OF-2) offers series 4125. Is that still current, and is it the same 4-Season (GF50) system?
   - The A-frame form asks for a **beam size**. Which ridge beam sizes exist, what are their part numbers, and are there posts under the beam (John mentioned "2 posts and a ridge beam")?
   - What is the member at the peak of the front wall: part or die number, width, and the panel allowance either side? The drawings show 4 1/2" (M40467) and 3 1/2" (M40294).
   - Which eave heights and pitches are standard, and what are the limits? Is the ridge always centred?
   - What are the roof parts: ridge beam or cap, the flashing where the roof meets the house, the panel direction and length, and the eave and gable overhangs?
   - How are the raked top channels and receivers finished at the peak? Is a plumb cut on each half, butted, correct?
