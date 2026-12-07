# Sunroom props — prompts for the asset agent

How to use: paste **MASTER BRIEF** into the agent first, then paste ONE batch (A, B or C) as its own run.
Everything is self-contained: the agent needs no access to this repo.

Items marked ★ are the core set; do those first if time is short.

> Assumed, not from the client: the style line in the master brief (coastal-modern, light wicker, neutral palette) and the item list.
> If the client requirement names specific furniture, colours or a theme, edit the `STYLE` line and the batch lists before sending.

---

## MASTER BRIEF (paste first)

```
You are making 3D props for a web-based sunroom configurator (three.js, glTF/GLB). The sunroom is a
residential glass-and-aluminium room, about 18 ft x 12 ft (5.5 m x 3.7 m) with a sloped ceiling that is
7 ft (2.1 m) high at the low edge and 8 ft (2.4 m) at the house wall. The props furnish the INSIDE
and dress the OUTSIDE so a customer can picture the finished room. They are seen from a free-orbit
camera, usually 2-6 m away, mostly through glass, so silhouette, proportion and colour matter more
than tiny detail.

STYLE: realistic PBR, coastal-modern / bright and airy. Light natural rattan and pale oak, off-white
and sand fabrics, soft sage/olive greens, matte black metal accents. Everyday home-store quality,
not luxury, not stylised or cartoon. No brand names, logos or text anywhere.

DELIVERABLE FORMAT (hard requirements; a file that breaks one is rejected)
1. One binary glTF 2.0 file (.glb) per prop, named exactly as the id in the list (e.g. int_loveseat.glb).
2. Units: METRES at scale 1.0 (real-world size; we convert to inches on load). Sizes in the list are
   the target bounding box, tolerance +/-3%.
3. Axes: glTF standard, Y up, the prop's FRONT faces +Z. Apply all transforms (position 0, rotation 0,
   scale 1 on every node; no negative scale). One root node named after the id.
4. Origin: bottom-centre of the footprint at y = 0 and x = z = 0 (the prop stands on y = 0).
   Exceptions are written in the item (ceiling-mounted: origin at the ceiling attachment point, the
   prop hangs in -Y; wall-mounted: origin at the centre of the back plate, the prop sticks out in +Z).
5. Materials: glTF metallic-roughness only (baseColor, normal, ORM or separate roughness/metallic/AO).
   No unlit, no baked lighting or baked shadows, no emissive except where the item says so. Allowed
   extensions: KHR_materials_transmission, KHR_materials_ior, KHR_texture_transform ONLY. NO Draco, NO
   meshopt, NO KTX2 (the viewer has no decoders yet). Textures embedded in the GLB as JPG (colour) or
   PNG (alpha/normal), max 1024x1024 each (2048 only for a hero item that says so), power-of-two.
   Use at most 4 materials per prop and name them by ROLE so we can recolour them later, for example
   fabric_main, fabric_accent, frame_wood, frame_metal, leaf, soil, glass. Foliage cut-outs use
   alphaMode MASK (cutoff 0.5), never BLEND; glass uses BLEND or transmission.
6. Geometry: manifold, no hidden/interior faces, no overlapping coplanar faces, correct normals,
   non-overlapping UVs, double-sided only where a thin cut-out needs it. Triangle budget per prop is
   in the list. Name meshes meaningfully (seat_cushion, leg_fl ...).
7. Do NOT include lights, cameras, a ground plane, a backdrop, a turntable or any other scene object.

ALSO DELIVER
- props-manifest.json: an array with one object per prop:
  { "id", "file", "category" ("interior"|"exterior"), "bbox_m": [w,h,d], "bbox_in": [w,h,d],
    "triangles", "materials": [names], "origin": "floor-centre|ceiling-point|wall-back", "front": "+Z",
    "source": "original" | "<url + licence>", "notes" }
- previews/<id>.png: a 1024x1024 render from the front-three-quarter on a plain light-grey background.
- LICENCE: everything must be original work or CC0 / CC-BY. Record every external source in the
  manifest. No scanned or ripped commercial models, no brand-named products.

VALIDATE BEFORE YOU HAND OVER (run it, paste the summary)
- `npx gltf-validator <file>.glb` must report 0 errors.
- `npx @gltf-transform/cli inspect <file>.glb` and confirm the bounding box and triangle count match
  the manifest.
- Open each GLB in a viewer (for example https://gltf-viewer.donmccurdy.com) and confirm: upright,
  front is +Z, sits on the floor, correct size, textures show, nothing inverted.

If an item is ambiguous or you must deviate from the size, say so in the manifest notes. Do not
silently change a size. Work through the list in order and report the finished ids at the end.
```

---

## BATCH A — Interior furnishings (paste after the master brief)

```
Make the following INTERIOR props. Sizes are width x height x depth. Triangle budgets are maximums.

 id                  | what                                                                 | m (w x h x d)        | in (w x h x d) | tris
 ★ int_loveseat      | two-seat loveseat, light rattan frame, off-white seat and back        | 1.52 x 0.86 x 0.84   | 60 x 34 x 33   | 15k
 ★ int_armchair      | matching rattan lounge armchair, sand fabric cushions                 | 0.76 x 0.86 x 0.81   | 30 x 34 x 32   | 12k
 ★ int_coffee_table  | round coffee table, pale oak top, black metal legs                    | 0.91 x 0.46 x 0.91   | 36 x 18 x 36   | 4k
 ★ int_side_table    | small round side table, rattan base, oak top                          | 0.46 x 0.56 x 0.46   | 18 x 22 x 18   | 3k
 ★ int_rug           | flat jute-look area rug, rounded corners, 13 mm thick                 | 2.44 x 0.013 x 1.52  | 96 x 0.5 x 60  | 2k
 ★ int_plant_floor   | tall floor plant (fiddle-leaf or palm) in a ceramic pot               | 0.61 x 1.68 x 0.61   | 24 x 66 x 24   | 25k
 ★ int_floor_lamp    | slim arc or tripod floor lamp, linen shade, black metal                | 0.36 x 1.57 x 0.36   | 14 x 62 x 14   | 5k
 ★ int_ceiling_fan   | 52 in low-profile ceiling fan, 5 wood blades, matte black motor.      | 1.32 x 0.30 x 1.32   | 52 x 12 x 52   | 8k
                     | ORIGIN = ceiling mounting point, fan hangs in -Y (y from 0 down to -0.30)
   int_bistro_table  | round bistro table, 30 in, pale oak top, black pedestal               | 0.76 x 0.76 x 0.76   | 30 x 30 x 30   | 3k
   int_bistro_chair  | slim bistro chair, rattan seat, black metal frame                     | 0.46 x 0.86 x 0.51   | 18 x 34 x 20   | 5k
   int_console       | low media/storage cabinet, pale oak, two doors, black pulls           | 1.22 x 0.76 x 0.41   | 48 x 30 x 16   | 4k
   int_plant_table   | small succulent or snake plant in a ceramic pot, for a table          | 0.20 x 0.30 x 0.20   | 8 x 12 x 8     | 6k
   int_plant_hanging | trailing pothos in a hanging planter. ORIGIN = hook point at the top  | 0.36 x 0.76 x 0.36   | 14 x 30 x 14   | 10k
   int_cushion       | square throw pillow, linen texture, slight puff                       | 0.46 x 0.15 x 0.46   | 18 x 6 x 18    | 2k
   int_throw         | folded knit throw blanket, chunky weave                               | 0.60 x 0.10 x 0.45   | 24 x 4 x 18    | 2k

Make int_loveseat, int_armchair, int_coffee_table, int_side_table and int_floor_lamp read as ONE matching
set (same rattan, same oak, same black metal).
```

---

## BATCH B — Exterior and landscape (paste after the master brief)

```
Make the following EXTERIOR props. Sizes are width x height x depth. Triangle budgets are maximums.

HOUSE (the existing house wall the sunroom attaches to; today it is a flat grey box)
 id                  | what                                                                 | m (w x h x d)        | in (w x h x d) | tris
 ★ ext_house_wall    | 96 in x 96 in module of the house exterior: painted lap siding, 6 in   | 2.44 x 2.44 x 0.15   | 96 x 96 x 6    | 3k
                     | exposure, light grey-white. Must TILE side to side (left and right
                     | edges match). Origin bottom-centre, outside face toward +Z. Texture 2048.
 ★ ext_door_entry    | 36 x 80 in exterior door in a white frame, half-glass, black handle    | 0.99 x 2.10 x 0.12   | 39 x 83 x 5    | 5k
 ★ ext_window        | 36 x 48 in double-hung window, white frame, glass pane (BLEND)          | 0.97 x 1.27 x 0.10   | 38 x 50 x 4    | 3k
   ext_eave          | 96 in run of house soffit + fascia + half-round gutter, white          | 2.44 x 0.35 x 0.40   | 96 x 14 x 16   | 2k

DECK AND PATIO (modular so they can be tiled)
 ★ ext_deck_96       | composite deck platform 96 x 96 in, 6 in thick, grey-brown boards,     | 2.44 x 0.15 x 2.44   | 96 x 6 x 96    | 4k
                     | board direction runs along x, framed edge, no legs needed (sits on y=0)
 ★ ext_deck_stairs   | three-step deck stair, 48 in wide, closed risers                       | 1.22 x 0.53 x 0.76   | 48 x 21 x 30   | 3k
   ext_deck_railing  | 72 in railing section, black metal balusters, wood top rail, 36 in high | 1.83 x 0.91 x 0.08   | 72 x 36 x 3    | 4k
 ★ ext_patio_96      | stone-paver patio 96 x 96 in, 2 in thick, running-bond, slight joints   | 2.44 x 0.05 x 2.44   | 96 x 2 x 96    | 2k
   ext_path_stone    | single irregular stepping stone, 3 visibly different variants in one   | 0.46 x 0.05 x 0.46   | 18 x 2 x 18    | 1k
                     | file are NOT allowed: make ext_path_stone_a/_b/_c as three files

OUTDOOR FURNITURE
 ★ ext_dining_table  | rectangular patio table, slatted teak top, black metal frame           | 1.52 x 0.76 x 0.91   | 60 x 30 x 36   | 4k
 ★ ext_dining_chair  | stackable patio dining chair, black metal frame, slatted seat          | 0.56 x 0.86 x 0.61   | 22 x 34 x 24   | 5k
 ★ ext_umbrella      | open 9 ft patio umbrella, cream canopy, wood pole, round base          | 2.74 x 2.44 x 2.74   | 108 x 96 x 108 | 4k
   ext_adirondack    | adirondack chair, painted off-white slats                              | 0.76 x 0.97 x 0.86   | 30 x 38 x 34   | 5k
   ext_grill         | generic gas BBQ grill on a cart, lid closed, no logos                   | 1.42 x 1.17 x 0.61   | 56 x 46 x 24   | 8k
   ext_lantern       | outdoor wall lantern, black, clear glass. ORIGIN = centre of back plate | 0.15 x 0.36 x 0.20   | 6 x 14 x 8     | 3k

PLANTS AND BOUNDARIES (foliage as alpha-MASK cards plus a real trunk/branch mesh)
 ★ ext_tree_decid    | mature deciduous shade tree, round canopy, summer green                 | 3.66 x 4.57 x 3.66   | 144 x 180 x 144| 40k
 ★ ext_tree_conifer  | conical evergreen, 12 ft                                                | 1.52 x 3.66 x 1.52   | 60 x 144 x 60  | 30k
 ★ ext_shrub_flower  | rounded flowering shrub (hydrangea-like), white blooms                   | 0.91 x 0.91 x 0.91   | 36 x 36 x 36   | 15k
 ★ ext_hedge_48      | 48 in clipped boxwood hedge segment, ends flat so segments butt together | 1.22 x 0.76 x 0.61   | 48 x 30 x 24   | 8k
   ext_planter_large | large terracotta planter with a small ornamental shrub                   | 0.51 x 0.61 x 0.51   | 20 x 24 x 20   | 10k
 ★ ext_fence_72      | 72 in privacy fence section, vertical cedar boards, posts at each end    | 1.83 x 1.83 x 0.05   | 72 x 72 x 2    | 3k
                     | (post-to-post pitch exactly 1.83 m so sections butt together)
```

---

## BATCH C — Tileable surface materials (paste after the master brief)

The master brief's GLB rules do not apply to this batch; use this instead.

```
Make the following seamless, tileable PBR texture sets for a three.js scene. Each set is a folder
textures/<id>/ with: albedo.jpg (sRGB, no baked shadows or lighting), normal.png (OpenGL / +Y up
convention), roughness.jpg (linear, grey), ao.jpg (linear, grey), plus meta.json:
{ "id", "tile_size_m": [w, h], "licence", "source" }. 2048 x 2048, power-of-two, seamless on both
axes (prove it with a 2x2 tiled preview image previews/<id>_2x2.png). Original work or CC0 only
(for example ambientCG or Poly Haven, with the source URL recorded).

 id               | surface                                                          | one tile covers
 ★ tex_grass      | healthy mown lawn, slightly varied                                 | 1.0 m x 1.0 m
 ★ tex_paver      | grey stone pavers, running bond, narrow sand joints                | 1.0 m x 1.0 m
   tex_gravel     | pale pea-gravel                                                    | 1.0 m x 1.0 m
 ★ tex_oak_floor  | pale oak engineered planks, 150 mm wide, matte                     | 1.2 m x 1.2 m
 ★ tex_tile_floor | large-format porcelain tile, warm grey, 600 mm squares, thin grout | 1.2 m x 1.2 m
   tex_concrete   | lightly polished concrete with fine cracks                         | 1.0 m x 1.0 m
 ★ tex_siding     | painted lap siding, 6 in exposure, light grey-white                | 1.0 m x 1.0 m
   tex_deck_board | composite decking, grey-brown, 140 mm boards                       | 1.0 m x 1.0 m
```

---

## Acceptance checklist (for us, when the files come back)

- [ ] every GLB loads, 0 gltf-validator errors, bbox within 3% of the list
- [ ] props-manifest.json present, every row has a licence/source
- [ ] no Draco/meshopt/KTX2, no lights/cameras/ground in any file
- [ ] materials named by role (fabric_main, frame_wood, ...)
- [ ] foliage is alphaMode MASK; total triangles of one furnished room (set + plants + fan) under 150k
- [ ] drop into `public/props/` and tell Claude; the loader, placement and layer toggles come next
