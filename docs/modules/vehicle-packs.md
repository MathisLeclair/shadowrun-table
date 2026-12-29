# 3D vehicle packs

A pack is an optional zip of 3D models for vehicles and drones, installed by the server admin and shared by the tables
that are allowed to use it: a picture on the vehicle card, a picture from above on the map, and a « View in 3D » window.
Without a pack, the app works exactly the same. The plan and the next steps (tools for custom packs) are in
[design/vehicle-packs.md](../design/vehicle-packs.md). Models are never committed to git nor put in the Docker image.

| | |
|---|---|
| shared | `shared/vehicle-packs.ts` (format types, `checkManifest`, `resolveModels`, `modelOf`), `shared/vehicle-match.ts` (`matchVehicle`: vehicle → catalogue entry), `shared/heading.ts` (which way a vehicle token faces) |
| server | `server/lib/vehicle-packs/validate.ts` (checks of a folder, also used by the tool), `store.ts` (install, order, access, addresses), `looks.ts` (`view.vehicleLooks`), `admin-routes.ts`; `server/modules/92-vehicle-packs.ts` (list, files, view); `vehicle/paint` in `34-vehicles.ts` |
| client | `client/modules/admin/VehiclePacksAdmin.tsx` (card « 3D vehicle packs » of `/admin`); `client/modules/vehicle3d/`: `VehicleView.tsx` (window), `scene.ts` (three.js, loaded on demand), `info.ts` (reads a model's description); picture on the card in `sheet/vehicles.tsx`; `drawVehiclePic` in `map/renderer.ts` |
| tool | `node tools/vehicle-pack.ts check <folder>` / `build <folder> [out.zip]` |
| tests | `node tools/test-vehicle-packs.ts` (port 3990) |

## Format (`format: 1`)

`pack.json` at the root of the zip (or of the single folder it holds):

```json
{
  "format": 1,
  "id": "my-pack", "name": "My pack", "version": "1.0.0",
  "author": "Me", "licence": "CC BY 4.0", "needsApp": "1.2.0",
  "parts": "parts/parts.json",
  "vehicles": [
    { "id": "van", "name": "GMC Bulldog", "note": "Boxy delivery van.",
      "catalogue": ["<id in data/catalog/vehicles.json>"], "names": ["Bob's Van"],
      "model": "models/van.glb",
      "info": "models/van.json", "token": "tokens/van.webp", "thumb": "thumbs/van.webp", "mounts": "mounts/van.json" }
  ]
}
```

- `id`: small letters, digits and dashes. It is the pack's identity: installing the same id again replaces the pack.
- `author`, `licence`, `needsApp`, `parts` are optional. No author, no licence or a newer `needsApp` only give a warning.
- `vehicles[]`: the vehicles a model is for are catalogue ids (`catalogue`) and / or exact names of homebrew vehicles
  (`names`, case and spacing ignored); at least one. A vehicle can have one model per pack.
- **`model` is the only required file.** `info` (size, seats, lights, moving parts), `token` (top-down picture facing
  right), `thumb` (card picture) and `mounts` ([places for weapon mounts](#weapon-mounts-on-the-model)) are optional.
- `parts` describes add-on parts; their models are the `.glb` files of the same folder, `<part>.glb`.
- `CREDITS.md`, `README.md`, `LICENSE(.md|.txt)` may sit at the root.
- `checksums.json` (`{ "algorithm": "sha256", "files": { path: hex } }`) is written by `build` and checked when present.

`check` says what the server would say; `build` checks, leaves out the files `pack.json` does not name and writes the zip
with its checksums.

## Checks and limits

Packs may come from strangers. A pack with one error is refused as a whole:
- only `.glb`, `.webp`, `.json` and the texts above; names of letters, digits, `.`, `_`, `-`, 3 folders deep at most (so
  no path can leave the folder); no link; no name twice, whatever the capitals. Files Windows and macOS add are ignored;
- zip: 400 MB (`SR_MAX_VEHICLE_PACK_BYTES`), 5,000 files, 800 MB unzipped; one file: `.glb` 60 MB, `.webp` 8 MB and
  4096 px, `.json` 4 MB, texts 0.5 MB (`LIMITS` in `validate.ts`). Names and declared sizes are checked before anything
  is unzipped, real sizes while unzipping;
- `.glb`: header, length, parts and JSON description are read; **every `uri` must be `data:`**, extensions included, so a
  model never loads anything from elsewhere. `.webp`: signature and size. `.json`: an object;
- every file named by `pack.json` is there; checksums match.

Warnings (shown in `/admin`): model above 10 MB or 300,000 triangles, unused files, no licence or author, newer app needed.

## Install, order, access

- Files: `<runtime>/vehicle-packs/<id>/<folder>/…`; list, order and access: `<runtime>/vehicle-packs/library.json`. A zip is
  unzipped and checked in a temporary folder, moved beside the old version, then `library.json` is rewritten: that write is
  the switch. A refused zip or a crash leaves the old version in place; leftovers are removed at the next start.
- A new pack goes last, for every table. A new version keeps the place and the tables of the old one.
- **Order:** the first pack with a model for a vehicle wins, and supplies everything for it: what its model lacks is never
  taken from another pack. Removing a pack brings the next one back.
- **Access**, per table as for the rulebooks: `tables` = `'all'` or a list of table ids. The public demo table is never in
  « all »: it has its own switch (`demo`), off by default, because anyone can download what it shows.

Admin routes (`requireAdmin`): `GET /api/admin/vehicle-packs`, `POST …/upload` (body = the zip), `POST …/order { ids }`,
`PATCH …/:id { tables?, demo? }`, `DELETE …/:id { confirm: id }`.

## What a table gets

`GET /api/vehicle-packs` (logged-in users; not part of the view) → `TablePacks`:
- `packs: [{ id, name, version, author?, licence?, base, parts?, texts? }]`: a file's address is `base` + its path;
- `models: [{ pack, id, name, note?, catalogue?, names?, model, info?, token?, thumb?, mounts? }]`: already resolved, each
  catalogue id and name appears once, in the pack that wins.

`base` = `/api/vehicle-packs/file/<key>/<pack>/<version>-<hash>/`. The hash comes from the content: a changed pack always
has new addresses, so files are cached for good (`immutable`). `<key>` is derived per pack from a random key made once per
server (`<runtime>/vehicle-packs.key`), and only given in this list. The address alone opens the file (three.js and `<img>`
send no login): someone who keeps an address can still read that file after losing access, until the pack changes. Only
the files the pack names are served, `nosniff`, with their own type (texts are plain text); anything wrong gives a 404.
Table displays have no HTTP login, so they cannot ask for the list: the view gives them what they show.

## What the views show

`view.vehicleLooks` (`VehicleLooks` in `shared/types.ts`, built by the module's filters after those of the maps and sheets,
never stored; absent without a pack) covers the vehicles that are in that user's view, and nothing else:
- `vehicles['<actorId>/<vehicleId>']` → key in `models` → `{ name, model, info?, thumb?, mounts?, parts?, entry?, pack, author? }`: for the
  vehicles of the sheets in the view. Not given to table displays;
- `tokens[tokenId]` → address of the picture from above, for every vehicle token in the view: a player gets the picture of
  an NPC's car, never its sheet. **A token with a picture of its own (`token.img`, also copied from a Foundry vehicle) keeps
  it**; the owner's portrait does not count as one.

The models found are remembered per table until a pack changes; any change in `/admin` is broadcast to the open tables.

**Map:** the picture is drawn whole inside the token's circle, on a see-through disc; rings, bars, markers, name and size
are those of any token. It turns to `token.facing` (degrees clockwise, 0 = right), set by the server at each move of a vehicle
token from the last cells of its path; the browser follows the path with the same rule while the token slides.

## Playable cabins

A model may bring its real inside as the vehicle's interior map ([vehicles.md](vehicles.md#interiors)): `cabin` (.json) and
`cabinPicture` (.webp), both or none. The picture is the vehicle from above without its roof, front at the top.

`cabin`: `{ cell, tiles, driver: [col, row], doors: [[col, row]], picture: [x, y, w, h], seats: [[col, row, x, y]] }`
(`readCabin` in `shared/interiors.ts`; a wrong file refuses the pack).
- `cell`: metres per square, 0.25 to 3. Seats are closer than 1 m: about 0.7 in a car, 0.5 on a crew bench.
- `tiles`: at most 60 x 60 of `#` wall, `W` window, `h` seat, `.` floor, `c` cargo, `D` door, `T` table, `=` low wall, space.
- `picture`: where it goes, in squares. `seats`: the real centre of each seat, at most one square from its own. Tokens are
  drawn there, and dropping one on the seat finds its square.
- The map cuts the picture at its edge: crop long wings and hulls to the grid and let them fade out.
- An open boat has `=` for its sides (people see over them). A cabin closed off from the rest needs a `D` to pass.
- Give at least the seats of the rules. An airliner's are its passengers': the crew's come on top.

A new interior uses it. One made before stays as it was; the GM switches with « Use the 3D model's cabin » at the bottom of
the interior window (`vehicle/interior { cabin: true | false }`): what was added to the map goes, the people aboard are seated
again. The map keeps the squares and `interior.cabin`, never the picture's address: `looks.ts` adds the picture and the
seats to each view. Without the pack the same squares are drawn the usual way. Upgrades are not drawn on a real cabin, only
listed in the window.

## Weapon mounts on the model

The mounts of the rules ([vehicles.md](vehicles.md#weapon-mounts)) are shown on the 3D model where the pack says they fit. The
app does no fitting: positions, legs, reasons and aiming limits are in the pack's files. No `mounts` file in the pack that
wins (or no `parts`): the mounts work as before and the window says they are not shown. A pack never borrows another's.

Which mount goes where: `placeMounts` in `shared/mount-places.ts` (pure; the server checks a choice with the same code).
- A mount the vehicle is sold with (`included`, `only`) is part of the model. The others get the place saved in `mod.place`, else
  the first free one that fits, chosen so that as many mounts as possible are shown.
- A saved place that this model does not have, or where the mount does not fit, counts as none. It stays saved.
- Parts tried, in order: `mount-<size>-manual` for a hand-fired one, then `mount-heavy`, or `mount-standard` and `mount-compact`
  (small drones). A hand-fired mount without room for a gunner is shown as a remote one, and the window says so.
- The gun is the one of the part (a rifle, a machine gun), not the exact weapon; a mount without a weapon has none.

`vehicle/mountPlace { actorId, vehicleId, mountId, place: id | null }` (owner's player or GM; null = automatic). It is kept
beside `mount`, not in it, so an update from Chummer leaves it alone.

`mounts` file (metres, the model's axes; `readPlaces`; whatever is malformed is left out, a file without `slots` refuses the pack):

`{ on?, slots: [{ id, name, dir, node?, gunner?, own?, boom?, out?, fits: { <part>: fit } }] }`
- `dir`: `up`, `down` (hung underneath), `left`, `right`, `front`, `back`. `on` / `node`: the moving piece it rides on. Positions
  are for the model at rest.
- `gunner`: `{ kind: 'hatch', free }` or `{ kind: 'stand', floor, post, step?, back? }`. A hatch needs no hole in the model: the
  app leaves the metal out inside its frame and gives it the paint of the roof around it.
- `own: { node: [names], mounts? }`: a gun modelled in the vehicle. Without `mounts` it is the one it is sold with, hidden when
  another mount takes the place. With `mounts` (1 or 2) it is an option, hidden until a mount of that size is there.
- `fit`: `{ error: "why not" }`, or `{ pos, feet: [{ from, to, n }], skirt?, crew?, arc?, max?, air?, under?, near?, clash?, stops? }`.
  `arc` / `max`: lowest / highest elevation for each 5° of heading from -45° to 45° (null = never). `air`: `arc` once the wheels
  are up (animation `gear`). `under`: height above the ground of a hung gun. `near`: `arc` per `<place>/<part>` that is there too.
  `clash`: the `<place>/<part>` it would touch. `stops`: how far a moving part still opens with it on (0 to 1).
  For a place `down`, everything is given for the vehicle turned half a turn about its length.

`parts` file: `{ <part>: { foot?, gun?: { pivot, axis, muzzle, yaw, pitch } } }` (`readParts`). Pieces the app takes from the models, by
node name: `base` and `yaw` › `pitch` › `gun` for each mount; `foot_pad`, `foot_leg`, `foot_top` in `foot`; `hatch_*` in
`gunner-hatch`; `post_*` in `gunner-post`; `pack_*` in `drone-pack`. How they go together: `client/modules/vehicle3d/mount-layout.ts`.

Names and reasons are English text in the pack; the usual ones are translated (`place::…`, `why::…`).

## The 3D window

- Nothing 3D loads before the click: `VehicleView.tsx` imports `scene.ts` (three.js, its own bundle file, a dev dependency)
  and fetches the model when it opens. The model's decoder needs WebAssembly: the page's policy has `'wasm-unsafe-eval'`,
  which does not allow script `eval`.
- One scene at a time. Closing frees geometry, textures and the WebGL context. A frame is drawn only when something moves.
- With « reduce motion » on, nothing turns by itself and parts jump to their position.
- **Paint**: `vehicle/paint { actorId, vehicleId, paint: '#rrggbb' | null }` (owner's player or GM), kept in `vehicle.paint`.
  It colours the materials `paint` and `paint_upper` (a little darker). The card and the map keep the factory colour.
- **Weapon mounts** (`mount-view.ts`): what is on each, its place (those where it cannot go say why), a closer look, and two
  sliders for all the guns, each stopping before it would hit its own vehicle. « From below » appears when something hangs
  underneath. The parts are downloaded the first time one is shown. Not drawn on the card's picture nor on the map.
- Labels of seats and moving parts are English text in the pack. The usual ones are translated (`part::…`, `seat::…` in
  `client/i18n/fr/vehicle3d.json`); the others show as written.

What the window reads in a model (all optional, whatever is malformed is left out):

| | |
|---|---|
| materials | `paint`, `paint_upper`: repainted; names with `glass`: clearer from a seat; `in_…`: inside |
| nodes | `wheel_<n>…`, `roll_…`: turn with « Drive » |
| `info` file | `seats: { name: [eye, point looked at] }`, `lights: [[x, y, z, power]]` (inside, from a seat), `acts: [[animation, label, label to go back]]`, `clash: [[a, b]]` (never both on), `spin: [[node prefix, axis (z = up), turns/s]]`, `spinLabel: [start, stop]`, `aim: { node, label, range?, clip? }`, `scale` (real size of 1 unit, small drones), `sky`, `water` (height of the water), `show: { node: [catalogue ids] }` |

Axes: metres, x to the left, y up, z forward.

## Which model is this vehicle?

`modelOf(vehicle, models, catalogue)`, on top of `matchVehicle(vehicle, catalogue)`, which also answers « is it a drone »
(`catalogDrone`). In order: catalogue id; exact name (English or French, punctuation and accents ignored); name without
the final parenthesis (« Artemis Industries Nightwing » = « … (Glider) »); same last word of 5 letters or more. The last two
find nothing when several entries fit (« Cyberspace Designs Dragonfly » is two drones). A homebrew name written in a pack
beats the last-word guess.
