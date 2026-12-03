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

## Open items with the supplier

1. **Assumed:** do slider and casement main openings get frame glass stops? gs4.py has no sashes. These rows are marked "assumed" in the cut list and the export.
2. **For the 45° corners, to lift the production block:**
   - the 45° corner allowance. Our measured value is 2.826"; please confirm it or give the right figure;
   - the die or part number of the inside clip;
   - how the bottom and top channels finish at a 45° corner. We assumed a mitre on the bisector (67.5° saw angle), as at 90° corners;
   - whether the skin and clip run full height, cut flat at the lower top seat line, like the 90° post.
