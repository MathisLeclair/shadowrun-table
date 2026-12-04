# Painted tile assets (ComfyUI)

Offline pipeline for the « Painted » map tile style (`client/modules/map/painted.ts`): AI-generated ground textures
and prop sprites. Dev tool only, run by hand on a machine with ComfyUI; the app never calls ComfyUI. These scripts are
Python (not TypeScript like the rest of `tools/`) because they need Pillow and numpy for the image work.

Needs: a running ComfyUI (`COMFY_URL`, default `http://127.0.0.1:8188`) with `z_image_turbo_bf16` + `qwen_3_4b` +
`ae` (Z-Image Turbo), `moss_image_base_int8_convrot` + `qwen3.5_9b_int8_convrot` + `flux2-vae` (MOSS-Image), and
`birefnet` (core background-removal node). Python 3 with Pillow and numpy.

## Steps

1. **Generate candidates**: both models, a few seeds each (prompts per batch in `*-jobs.json`: `textures`, `props`,
   and `decals` — flat dark marks generated on white):
   `python generate.py <work dir> rework-jobs.json --models zimage,moss --seeds 11,42`
   Z-Image is fast (~6 s) and gives the crispest small props; MOSS (~15 s) follows « seen from straight above »
   better and gives more natural textures. Expect to pick by hand: some outputs come out in three-quarter view.
   The models draw flat marks badly (twigs for cracks, whole tyres for tyre marks): `python decals.py <work dir> 1 2 3`
   draws oil stains, tyre marks, cracks, grime and puddles procedurally instead (`proc_decal_<kind>_<seed>.png`, on white).
2. **Look**: `python sheet.py <work dir> sheet.jpg [tex|prop|decal]` → one row per asset, one column per model × seed
   (props cut out, decals keyed, textures tiled 2×2).
3. **Make picked textures tileable**: `python seamless.py <work dir> <stem> "<short prompt>" …` → `flat_seamless_<stem>.png`
   (MOSS redraws the seam cross, then the lighting is flattened so tiles don't show bands).
4. **Export into the app**: list the picks in `<folder>-picks.json`, then `python export.py <work dir> <folder> <folder>-picks.json`
   → `client/modules/map/painted/<folder>/`: `tex-<surface>.webp` (1024 px), `prop-<kind>-<n>.webp` (cut out, 512 px,
   slightly brightened so cover stands out), `decal-<kind>-<n>.webp` (cut out, or keyed by darkness for the kinds in
   `luma`). painted.ts finds the files by name: no code change for new variants. A theme reads its folders in order
   (`THEME_FOLDERS`; industrial = street + industrial), a later folder replacing a key.

Surfaces: `exterior` (asphalt), `sidewalk`, `floor`, `water`, `walltop`, `door`, `shutter`. Props: `crate`, `barrel`,
`trash`, `dumpster`, `car`, `van`, `bike`. Decals: `oil`, `tyre`, `crack`, `grime`, `puddle`, `litter`, `manhole`, `drain`.

## Rules for new assets

- Props: plain light-grey background, true top-down view, no cast shadow (the renderer adds one). Long props lie
  lengthwise left to right.
- Textures: plain and calm — no stains, markings or objects that would repeat visibly (the decals add those); flat
  lighting (the map's lights do the lighting).
- Only generated or own art: never Fragmaps or other paid/licensed images (see AGENTS.md « Content »).
- Glows (`glows` in a jobs file): light only, on pure black; meant to be drawn additively (brightness = opacity).
- No text, letters or real brands (generated cans and signs can come out looking like real ones: drop those).

## Sets in the app

| Folder | Picks | Used by |
|---|---|---|
| `street` | `street-picks.json` | street, industrial |
| `tech` | `tech-picks.json` (renders of `tech-street-jobs.json`) | street, industrial, on top of `street` |
| `industrial` | `industrial-picks.json` | industrial |
| `corp` | `corp-picks.json` (renders of `corp-jobs.json`, glows copied from the tech batch) | corp, lab |
| `lab` | `lab-picks.json` (benches and office floor from `fixes-jobs.json`) | lab, on top of `corp` |
| `residential` | `residential-picks.json` | residential |
| `bar` | `bar-picks.json` | bar |
| `club` | `club-picks.json` | club |

Z-Image draws upright things (barrels, columns, kiosks, plants, vending machines) at a 3/4 angle: take MOSS for
those, Z-Image for flat ones (cars, desks, docks, generators). Prompting "only the top of the object visible, no
front or side faces" helps MOSS more than Z-Image.

To review a set on maps, stop the test server and run `python showcase.py <runtime>/tables/<table>/state.json`: it
writes « Showcase: street / corp / lab / apartment / bar / club » (every tile kind the painted art covers) into the « Painted showcase » folder.

Batches take about 25 min per 100 images on an RTX 4080 (Z-Image ~6 s, MOSS ~15–30 s an image).
