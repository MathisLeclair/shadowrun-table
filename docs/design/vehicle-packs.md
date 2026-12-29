# 3D vehicle packs: plan

An optional download that gives vehicles and drones a picture on their card, a proper map token and a 3D view with paint,
moving parts and weapon mounts. Without a pack the app works as before. The first pack covers the core book (40 models for
41 catalogue entries, about 60 MB); other books can follow with no change to the code. Anyone can make a **custom pack**.

| step | what | state |
|---|---|---|
| 1 | pack format, checks, install and access in `/admin`, serving, « which model is this vehicle? » | done: [modules/vehicle-packs.md](../modules/vehicle-packs.md) |
| 2 | core weapon mounts in the rules (useful without any 3D) | done: [modules/vehicles.md](../modules/vehicles.md#weapon-mounts) |
| 3 | pictures: card and map | done: [modules/vehicle-packs.md](../modules/vehicle-packs.md#what-the-views-show) |
| 4 | the 3D view | done: [modules/vehicle-packs.md](../modules/vehicle-packs.md#the-3d-window) |
| 5 | mounts in 3D | next |
| 6 | custom packs: tools and guide | needs 5 |
| 7 | release | last |

## Facts that shape the work

- Core-pack models use mesh compression (`EXT_meshopt_compression`) and `.webp` textures. The decoder needs WebAssembly:
  `'wasm-unsafe-eval'` in the page's security policy (WebAssembly only, not script `eval`).
- The core book sells two kinds of outside add-ons only: standard and heavy weapon mounts, remote or hand-fired.

## Next steps

**5. Mounts in 3D.** Each installed mount gets a mount point: the first free one that fits, changeable by the owner. The
app reads the positions written in the pack and does no fitting. If the winning pack has none, mounts work in the rules and
are not shown. A saved point missing on a new model falls back to the first free one that fits. The gun shown is generic.

**6. Custom packs.** Three more commands of `tools/vehicle-pack.ts`, Node only: `new` (starts a pack from a `.glb`), `place`
(finds mount points on the whole vehicle; spots edited by hand are kept), `preview` (local page, saves the thumbnail and the
token). A guide and a small example pack made of simple shapes.

**7. Release.** The core pack is a separate file of the GitHub release, never in the app or its image. Models are not in
git, so it is added by hand to a release and reused by the following ones. A pack has its own version.

## Decisions

- The core pack is public and separate from the app. Badges and lettering on its models are invented.
- Custom packs are supported from the first release.
- Several packs, one order: the first with a model for a vehicle supplies everything for it.

Left for later: 3D interiors, tokens in the chosen paint or at true size, exact weapon models, damage on the model, a model
for one single vehicle rather than its type, custom add-on parts, placing mounts with the mouse.
