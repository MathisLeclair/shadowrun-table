# Painted tile assets (ComfyUI)

Offline pipeline for the « Painted » map tile style (`client/modules/map/painted.ts`): AI-generated ground textures
and prop sprites. Dev tool only, run by hand on a machine with ComfyUI; the app never calls ComfyUI. These scripts are
Python (not TypeScript like the rest of `tools/`) because they need Pillow and numpy for the image work.

Needs: a running ComfyUI (`COMFY_URL`, default `http://127.0.0.1:8188`) with `z_image_turbo_bf16` + `qwen_3_4b` +
`ae` (Z-Image Turbo), `moss_image_base_int8_convrot` + `qwen3.5_9b_int8_convrot` + `flux2-vae` (MOSS-Image), and
`birefnet` (core background-removal node). Python 3 with Pillow and numpy.

## Steps

1. **Generate candidates**: both models, a few seeds each (prompts per theme in `<theme>-jobs.json`):
   `python generate.py <work dir> street-jobs.json --models zimage,moss --seeds 11,42`
   Z-Image is fast (~6 s) and gives the crispest small props; MOSS (~15 s) follows « seen from straight above »
   better (dumpsters) and gives more natural textures. Expect to pick by hand: some outputs come out in
   three-quarter view.
2. **Make picked textures tileable**: `python seamless.py <work dir> <stem> "<short prompt>" …` → `flat_seamless_<stem>.png`
   (MOSS redraws the seam cross, then the lighting is flattened so tiles don't show bands).
3. **Export into the app**: list the picks in `<theme>-picks.json`, then `python export.py <work dir> <theme> <theme>-picks.json`
   → `client/modules/map/painted/<theme>/*.webp` (textures 1024 px; props cut out with their BiRefNet mask, cropped,
   512 px). `street-picks.json` names files of the first exploratory batch (2026-12-03), not `generate.py` output.
4. Add the files to the theme's set in `painted.ts` (`ground`: `exterior` / `sidewalk` / `floor` + `span` in cells;
   `props`: `crate` / `barrel` / `trash` / `dumpster` / `car` variants).

## Rules for new assets

- Props: plain light-grey background, true top-down view, no cast shadow (the renderer adds one). Long props lie
  lengthwise left to right.
- Textures: no markings or objects that would repeat visibly; flat lighting (the map's lights do the lighting).
- Only generated or own art: never Fragmaps or other paid/licensed images (see AGENTS.md « Content »).
