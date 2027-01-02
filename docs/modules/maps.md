# Maps & vision

Tile maps, tokens, doors, lights, fog of war and line of sight; Foundry-style segment walls and image backgrounds.

| | |
|---|---|
| server | `server/modules/20-maps.ts` (owner of `state.scene`, `state.maps`) |
| shared | `shared/vision.ts` (line of sight, light) |
| client | `client/modules/map/` (MapView, MapsPage, editor, `renderer.ts`, `MapCanvas`) |
| tests | `node tools/test-maps.ts` (port 3201), `node tools/check-maps.ts` |

Library maps shared by every table: [map-library.md](map-library.md). Combat marks on the map (targets, blasts):
[attacks.md](attacks.md). Device zones (jammers, white noise generators, `game.gear.zones`) are drawn with the combat
marks (`CombatMarks.zones`, `renderer.drawCombatMarks`): a ring around the carrier's token at the distance where the
noise falls to 0 (or the white noise radius), a 30° wedge for the directional jammer, a dotted ring for a headjammer,
labelled « Jammer 6 » / « White noise 4 »; they follow the token as it moves. See
[gear-actions](gear-actions.md#devices-61-zones-jammers-white-noise-biomonitor).

> Tokens may carry `astral: true` (an astral form, 47-magic): players without astral sight do not get them — see [magic.md](magic.md#astral).

## State

`scene: { activeMapId }` (the map players currently see) and `maps: { [id]: GameMap }` — types `SceneState`,
`GameMap`, `Token`, `MapDoor`, `MapLight`, `MapRegion`, `MapNote`, `MapWall`, `MapBackground` in types.ts. Facts the
types don't say:
- `folder` ('Acte 1'…) groups maps in the GM list; `description` is GM only; `regions` are labelled rooms/zones
  (`gmOnly` ones hidden from players); `notes` are GM pins.
- `tiles`: `height` rows of `width` chars, legend below. `doors[]` give the state of `D` cells (`kind: 'door'|'gate'|
  'shutter'|'secret'`); `lights[]` `{ x, y, radius, color: '#ffcc88', on }`; `lighting` = ambient light.
- `weather?: { visibility: 0..3, wind: 0..3 }` = rain / fog and wind levels of the environmental modifier
  ([rules/combat.md](../rules/combat.md#range-and-environment)).
- `explored: { [userId]: string }` = fog-of-war memory (encoding owned by maps module); `fog: false` = players see the
  whole map; `sharedVision` = party shares what any PC sees; `movementLocked` = GM freeze.
- `background?: { url, opacity }` (optional image underlay; full shape below), `theme?: 'street'|'bar'|'corp'|'lab'|
  'industrial'|'residential'|'matrix'|'club'|'vehicle'`, `library?` (GM only, [map-library.md](map-library.md)).
- `interior?` = the inside of a vehicle ([vehicles](vehicles.md#interiors)): players get it in `view.interiors`, not
  `maps`, and may move their tokens and open doors there as on the shown map (`playerMap`). The detailed tile style
  draws it as the vehicle seen from above (`client/modules/map/vehicle-art.ts`): painted body with wheels and lights,
  tinted glass, dashboard and steering wheel at the driver's seat, bucket seats, mats or diamond plate, luggage.
- Token: `x, y` integer cells, `size: 1`, `disposition: 'pc'|'ally'|'neutral'|'hostile'`, `hidden` (GM only),
  `vision?: { lowLight, thermo, darkRange }`, `light?: { radius, color }` (torch/flashlight), `status?: [string]` ('à
  terre', 'inconscient', 'mort', …), `moveBudget` (combat movement).

### Tile legend (one char per cell)

| char | meaning | blocks movement | blocks sight |
|---|---|---|---|
| ` ` | void / outside the map | yes | yes |
| `.` | interior floor | no | no |
| `,` | exterior ground / street / asphalt | no | no |
| `#` | wall | yes | yes |
| `D` | door location (state comes from `doors[]` entry at x,y; no entry = open doorway) | if closed/locked | if closed/locked |
| `W` | window | yes | no |
| `=` | counter / low wall / railing | yes | no |
| `T` | table / furniture | yes | no |
| `c` | crates / cover | yes | no |
| `o` | pillar / column | yes | yes |
| `m` | machinery / server rack / tall shelves | yes | yes |
| `v` | vehicle | yes | no |
| `b` | bed / sofa | yes | no |
| `h` | seat (vehicle interiors) | no | no |
| `s` | stairs / ramp | no | no |
| `e` | elevator | no | no |
| `~` | water | yes | no |
| `g` | grass / vegetation | no | no |
| `r` | rubble / debris (difficult terrain) | no | no |
| `x` | hazard (fire, chemicals, electric) | no | no |
| `t` | trees / dense bushes | no | yes |
| `_` | carpet / special floor (stage, rug, dance floor) | no | no |

## Tile art (client)

The tiles are drawn in the browser (`renderer.ts` → `drawStaticMap`), in one of two styles chosen per browser
(`localStorage` `sr.map.tileStyle`, map toolbar selector; the old flat-colour `classic` style was removed and a saved
`classic` reads as `detailed`): `detailed` (procedural: textured
floors, a rectangle of identical object tiles is one object — 4×2 `v` a car, 1×3 `b` a sofa — `tileart.ts`) and
`painted` (beta): `detailed` plus AI-generated art wherever the map's theme has a painted set (`painted.ts`, images
in `client/modules/map/painted/<folder>/` found by file name, made with ComfyUI by
[tools/tile-assets/](../../app/tools/tile-assets/README.md)). Themes with a set: street and industrial (folders
`street` + `tech`, industrial adds its own wall tops), corp, lab (corp + its own floor, glass wall tops, lab benches),
residential, bar and club (each its own folder; they keep the drawn doors):
- ground textures: `,` asphalt, the `,` strip along buildings a sidewalk with a kerb (a cyan LED strip on the road
  side), `.` concrete / marble / lab floor, `_` carpet, `~` water with a shoreline; seeded **decals** on top (oil, tyre
  marks, cracks, grime, puddles, litter, manholes, drains by the kerb), clipped to the painted ground, so the textures
  don't visibly repeat; now and then a holo ad projected on the sidewalk; a club's carpet is its dance floor, with
  spotlight pools and laser fans on it (a bar's carpet is its checkered floor, a flat's a rug);
- **glows** (light on black, drawn with `lighter`): `x` hazard zones get fire, a chemical spill or live wires (picked
  per zone) over scorched ground, the warning sign stays;
- props: `c` crates / barrels / trash bags (two `c` side by side outdoors may become a dumpster), `v` motorbikes
  (1 wide), cars (2 wide, 3-5 long), vans (3+ wide, 5+ long) — vehicles of all the theme's folders mix; `m` a
  machine per cell or 2×2 block (vending machine, fan, drone dock, server cabinet…) or racks along long runs
  (generators, server racks, shelves), no animated LEDs; `o` a street lamp outdoors, else a column (corp: a planter);
  `T` a small table (one cell or a square block; its chairs spill around), desks along 1-wide runs, a conference /
  dining / pool table on 2+-wide runs; `b` a bed (2+ both ways, head against the wall), a sofa (several along a long
  run) or an armchair (backrest against the wall); a set with only some of crate / barrel / trash uses those for
  every `c` (bar: kegs, flat: moving boxes); sprites vary by mirroring, never by being turned upside down (most
  show a hint of perspective and light from above); straight indoor
  `=` runs a stretched counter (corners keep the drawn one); props get a soft contact shadow and a drop shadow;
- `s` stairs and `e` elevators: one image per flight / cabin, the drawn chevron and arrows on top;
- walls: textured tops and a quieter neon edge; doors and shutters: textured slabs that slide into the wall / roll up
  when open, with a status light on the jamb (green open, amber closed, red locked) — drawn each frame by
  `MapRenderer.drawPaintedDoor`; gates and secret doors keep the drawn look;
- everything else stays procedural, and vehicle interiors keep their own art. Until the images are loaded the
  detailed art shows, then the map redraws. `tools/tile-assets/showcase.py` writes six maps using every kind
  into a test table, to review a new set.

The tile art is pre-rendered into `layers.static` (at most 48 px per cell). When the view shows cells bigger than that,
the renderer redraws just the visible area (+15 % margin) at screen resolution once the view has been still for
160 ms (`MapRenderer.sharp`, `drawStaticMap(…, region)`), so zoomed-in art stays crisp in every style.

Frames are drawn on two stacked canvases (`MapRenderer.draw()`): the map canvas (tile art, light, fog, walls, doors,
labels, drawings, path preview) and a transparent top canvas over it (`.map-canvas-top`, no pointer events) for the
tokens and everything that moves: turn pulse, combat aim and outlines, token slides, pings, lasers. The animation loop
redraws the top canvas alone while only those move (15 frames a second for the ambient marks, every frame for slides);
the map canvas is redrawn when the scene or overlay changed (`dirty`), when the view or size changed, and four times a
second on maps with machinery (its LEDs blink in the map layer). Panels over the canvas use no `backdrop-filter`: the
blur would be recomputed every frame.

Every canvas the map is drawn on or from gets its context from `gpuContext()` (`willReadFrequently: false`). Left out,
Chrome may move a canvas to the CPU, and one is enough to make a pan several times slower: use it for any new layer.
A pan or zoom redraws the whole map every frame, so while the view moves both canvases drop to at most 2.6 million
pixels each (`motionDpr` in `resolution.ts`, never below 0.75 pixel per CSS pixel); the map is redrawn at full
resolution once the view has been still for 180 ms. Smaller canvases keep their resolution.

## Vision

`shared/vision.ts`, maps module: line of sight from a token's cell; closed doors and opaque tiles block. Light:
`bright` → everything in LOS visible; `dim` → visible within 12 cells (24 with lowLight); `dark` → only cells lit by
`lights[]` or token lights (radius ×2 with lowLight), or within `vision.darkRange` (thermographic = 10 cells).
A token's senses (`tokenVision`): the token's `vision` switches, then the actor's, else derived from the metatype (elf / ork
low-light, dwarf / troll thermographic) and the catalog effects of its qualities, implants and powers (flags `lowLightVision` /
`thermographicVision`, hand-written in `tools/lib/effect-overrides.ts`; Chummer has no data for senses). Items the catalog does
not know fall back to their name (« … low-light … », « thermo… »). The metatype senses (SR5 p. 66), hidden in Chummer, get an
effects index entry only. The server
filter removes from players' views: tokens not visible to them (and all `hidden` tokens), GM notes, `gmOnly` regions,
`description`, other maps (players only receive `maps[scene.activeMapId]`), and secret doors (rendered as walls while
`kind:'secret'` and `state !== 'open'`).
A table display ([display.md](display.md)) goes through the same filter as a player without characters; only its eyes
differ: the whole party (every PC in play, every player's explored cells) or one chosen PC (`displayEyes` in
`shared/display.ts`).

## Actions

Player actions: move own tokens (only to cells reachable without passing walls/closed doors; not while
`movementLocked`), open/close unlocked doors within 1 cell (Chebyshev) of one of their tokens, bypass door locks
(below), ping, draw and use the laser pointer ([Drawings](#drawings)). GM: everything.

All actions: `maps/create|update|paint|setTiles|resize|duplicate|delete|import|setActive|resetFog`, tokens
`maps/addToken|updateToken|removeToken|moveToken|moveTokens|placePCs`, doors `maps/toggleDoor|setDoor|addDoor|
removeDoor`, walls `maps/addWall|updateWall|removeWall|setWalls`, lights `maps/addLight|updateLight|removeLight|
toggleLight`, `maps/addRegion|updateRegion|removeRegion`, `maps/addNote|updateNote|removeNote`, drawings
`maps/draw|eraseDrawing|clearDrawings|laser` ([below](#drawings)). Library actions (`maps/fromLibrary`…):
[map-library.md](map-library.md).

## Door locks

A tile door (`MapDoor`) or a segment door (`WallDoor`) may carry `lock?: DoorLock` (`shared/types.ts`, `shared/locks.ts`):
`{ kind: 'key'|'keypad'|'cardreader'|'biometric', rating: 1-6, antiTamper?: 1-4, caseOpen?, progress?, alarm? }`.
- A `locked` door without `lock` behaves as before: only the GM opens it. With a lock, `gear/lock` (35-gear,
  [gear-actions.md](gear-actions.md#locks-gearlock), rules in [rules/locks.md](../rules/locks.md)) bypasses it: the door
  becomes `closed` through `setDoorState(ctx, mapId, ref, state)` (exported by `20-maps`, the code behind
  `maps/setDoor`), then opens as usual. The lock stays, so the GM can lock the door again.
- `cleanDoorLock` sanitizes it (add / import / `maps/update`); `maps/setDoor { lock }` merges a patch (`null` removes
  it; a new kind or rating drops the progress), `{ resetAlarm: true }` clears the alarm. Segment doors: the `door`
  patch of `maps/updateWall`.
- **Player view**: `lock` is `{ kind, caseOpen? }` only (`playerLock`): `rating`, `antiTamper`, `progress` and `alarm`
  are stripped. A locked door still shows as closed.
- **Door menu** (right-click the door, `MapView.tsx`): « Bypass the lock… » for a door with a lock, for the GM or a player
  with a token within reach (`tokenNearDoor`, the rule of `maps/toggleDoor`). It opens `LockDialog`
  (`client/modules/map/locks.tsx`): the character (the user's tokens on the map, nearest first), the lock kind (the
  GM also sees the rating, anti-tamper and alarm), the steps with why one is unavailable (« Needs a lockpick set or an
  autopicker », « Open the case first »), the gear to use when several fit, modifier, Edge, the wireless switch, the
  progress bar of an extended test in combat, the result (dice, Combat Turns, glitch losses).
- **GM door editor** (`editor.tsx`, tile and segment doors) and `LockFields`: lock kind (or none), rating,
  anti-tamper, « Case open », the progress under way, « Reset the alarm ».

## Line of sight and cover

`shared/vision.ts coverBetween(map, from, to, { grid?, targetProne?, metersPerCell? })` → `{ los, obscured: 0..5,
level: 'none'|'partial'|'good', blockers, reason: 'clear'|'obstacle'|'wall'|'prone'|'noLos' }` (rules:
[rules/combat.md](../rules/combat.md#defense-sr5-p-188)). On the live map, between the attacker token (players: their
own; GM: the selected one) and the target (`ui.targetTokenId`): the target banner adds « · partial cover » / « · good
cover » / « · no line of sight », a line attacker → target is drawn green (clear), amber (partial), orange (good) or
dashed grey (no LOS) and the `blockers` cells are tinted (`CombatMarks.cover`, `renderer.drawCombatMarks`). The ruler
panel adds the same line when a measure goes from one token to another. Players compute it on their masked map (a
visible target's surroundings are visible); the server's `atk.cover` is the one the attack uses.

## Sneaking

Owner: `server/modules/26-stealth.ts`; rules: `shared/perception.ts`, [rules/perception-and-stealth.md](../rules/perception-and-stealth.md).
Tests: `tools/test-stealth.ts` (port 3220).

**State** `state.stealth: { checks: StealthCheck[] }` (newest first, at most 30, open ones kept; `init` drops checks of
deleted maps). A check: `{ id, ts, userId, mapId, tokenId, actorId, status: 'gm'|'rolled'|'done'|'dropped', hits,
glitch, critGlitch, logId (the Sneaking roll), candidates?, results?, outcome?: 'hidden'|'spotted', spottedBy? }`
(`shared/types.ts StealthCheck`).

**Actions**
- `stealth/sneak` (owner of the token's actor, or GM) `{ mapId, tokenId, useSpec?, explode?, conditions?, ignore?,
  modifier? (−10…10) }`. Players: the active map, their own token, not while `movementLocked`. One open check per token
  (the previous one is dropped). The server rolls Sneaking + AGI [Physical] with `performRoll` (a normal visible roll,
  `roll.stealth = { checkId, side: 'sneaker' }`; the sneaker's own modifiers apply: Catlike, Chameleon suit, Ruthenium /
  thermal switches…) and lists the **candidates**: every other token with a non-PC character sheet, not `ally` / `pc`,
  not `astral`, not `inconscient` / `mort`, with `sees` (the sneaker's cell is in `computeVisibility(map, [token])`),
  `meters` (`cellDistance`) and `env` (visual modifier, below). The GM hears the `notify` sound.
- `stealth/resolve` (GM) `{ checkId, observers: [{ tokenId, sense: 'visual'|'hearing', mods: [PERCEPTION_MODS ids],
  useSneaking?, pool? (token without sheet) }], teamwork?, leaderId? }`. Any token of the map may observe. Each roll is
  secret: Perception + INT [Mental] with the switch `perception-visual` / `perception-hearing` (active enhancements),
  or Sneaking + INT [Mental] with `useSneaking`; named lines = the ticked rows + « env. (visibility, light) » for a
  visual observer (recomputed from the current positions). Teamwork (2+ observers): assistants first, then the leader
  (the GM's pick, else the highest pool) with `teamwork +N` dice and `teamwork +N` on the limit (`RollInternal.limitBonus`).
  `spotted = hits > check.hits`; with teamwork the team spots or not together. Status `rolled`; nothing changes on the
  map yet.
- `stealth/settle` (GM) `{ checkId, outcome, spottedBy? }` (from `gm` or `rolled`): `hidden` adds the token status
  `'caché'` (« hidden », glyph ◐), `spotted` removes it (`spottedBy` defaults to the observers who spotted). Log for
  everyone: « {name} slips by unnoticed. » / « {name} is spotted by {who}! ». A spotter is named only for the players
  who see its token (not hidden, not astral, in their vision); for the others it is « someone » (one entry per group of
  players, `to: [...]`, plus a GM-only entry with every name). A hidden sneaker's line is GM-only.
- `stealth/drop` (GM, or the player who started it) `{ checkId }`.
- Moving the token afterwards does **not** clear `'caché'`: the GM asks for a new check when the situation changes.

**Views.** GM: everything. Players: the checks of their own characters, without `candidates`, `results` or
`spottedBy`. Observer rolls are GM-only; hidden NPC names never reach a player's view or log.

**Client.** Token menu « 🥷 Sneak » (players: own token; GM: PC / ally tokens) opens `map/StealthModal.tsx` (pool and
Physical limit preview, `RollModifiersPanel` switches, specialization, Edge). The player's map then shows the banner
« 🥷 Sneaking: 4 hits · waiting for the GM » (✕ withdraws). `map/StealthPrompt.tsx` (global component) shows the GM the
oldest open check: candidates (name, metres, 👁 sees / 👂 out of sight, visual env), `sees` ones ticked on sight and the
others unticked on hearing, row chips, « use Sneaking », « Add an observer… » (pool for a token without sheet), Teamwork
toggle (on by default with 2+ ticked) and leader, « Roll Perception », then the results (hits vs the sneaker's, ✓ / ✗)
with « Hidden » / « Spotted ». « Later » hides it for the session. While it is open the candidates are outlined on the
map (`ui.stealthOutline` → `CombatMarks.outlines`). `LogDock` adds « 🥷 Sneaking — 4 hits · waiting for the GM » under a
`roll.stealth` roll (`map/StealthLine.tsx`).

## Ruler

« 📏 » in the GM and player toolbars (next to « ⌖ »), or key `M` (ignored in inputs and modals); `Esc` or a second
click leaves it. Local only (`MapView.tsx` state, nothing sent, nobody else sees it). In ruler mode a press starts a
measure on the pressed cell (on a token: its own cell) and a drag (mouse or touch) moves the end; tokens are not
moved, selected or targeted, and clicks, double-clicks, context menus, long-press pings and the hover-wall overlay are
skipped. The last measure stays until the next press or `Esc`; cells are clamped to the map.

- Distance: `cellDistance` (straight line between cell centres × `metersPerCell`, 0.1 m) — the value attack rolls use
  for the range line, never the movement path length. Drawn with `MapOverlay.segment` and `pathLabel` « 18.5 m ».
- Weapon bands: when the measure starts on a token the user controls with a sheet (GM: any; players: `ownsToken`), the
  `map-ruler-panel` next to the end point lists `rangeReport(actor.weapons, actor, meters)` (`shared/combat.ts`: ready
  ranged weapons, not vehicle-mounted, longest range first, at most 4): « Ares Predator V — medium range −1 », « … —
  too close (min 5 m) », « … — out of range (max 60 m) », and « + environment at the roll » (light depends on the
  target cell, computed by the server). Colours: short green, medium amber, long orange, extreme / out of range red.
- Players measure on their masked map: only coordinates are used, fogged cells stay fogged.

## Drawings

Issue #104. The GM and the players draw on the map to plan a run (« the drone goes in here, we breach this wall ») or
explain a scene. Rules and caps: `shared/drawings.ts`; actions: `20-maps.ts`; client: `MapView.tsx` (draw bar),
`renderer.ts` (layer, lasers); table displays: `DisplayMap.tsx`. Tests: `node tools/test-map-drawings.ts` (port 3202).

**State.** `map.drawings: MapDrawing[]` = `{ id, by (user id, 'gm' for the GM), layer: 'party' | 'gm', kind: 'pen' |
'arrow' | 'line' | 'rect' | 'circle' | 'text', points: [[x, y]…], color, width, fill?, text?, ts }` (`shared/types.ts`).
Points are in cells (floats, rounded to 0.01, kept within 2 cells of the grid), so drawings follow pan / zoom and window
size. pen = the stroke; arrow / line = from, to; rect = two corners; circle = centre, a point on the edge; text = the
anchor (centre of the label). `map.playersDraw` (default true) = players may draw on this map. Drawings stay until
erased (planning between sessions); they follow `maps/resize` (shifted with the content), `maps/duplicate` (new ids)
and `maps/import`, and stay with a library-map instance (`maps/libraryUpdate` leaves them alone; nothing is
published to the library).

**Palette and caps** (`shared/drawings.ts`): colours `DRAW_COLORS` (cyan, magenta, amber, green, red, violet, white),
widths `DRAW_WIDTHS` 2 / 4 / 7 (screen px at 32 px per cell, scaled ×0.5…×2.5 with the zoom), at most 4000 points
sent per stroke and 400 stored (pen strokes are simplified, Ramer–Douglas–Peucker at 0.04 cell, then thinned), 400
drawings per map, 100 per player per map, labels of 120 characters (spaces collapsed). `fill` only on rect / circle.

**Actions** (all `role: 'any'`; players act on the shown map only, any other id is « Map not found »):
- `maps/draw { mapId, drawing: { layer?, kind, points, color, width, fill?, text? } }` → id. Validated by
  `cleanDrawingShape` (known tool, palette colour, points, label). Players: only while `playersDraw`, never on the GM
  layer, at most 100 drawings each.
- `maps/eraseDrawing { mapId, id }` or `{ mapId, drawingIds: [...] }` (eraser sweep) → number erased. `canErase`: the
  GM erases anything, a player their own party-layer drawings (also while drawing is switched off).
- `maps/clearDrawings { mapId, scope: 'all' | 'players' | 'mine' }` → number erased; `all` and `players` (everything not
  drawn by the GM) are the GM's.
- `maps/laser { mapId, id, points, color, done? }` — `transient` (nothing saved, no state broadcast): the server checks
  it and relays it as the `maps/laser` event `{ mapId, id, userId, name, color, points, done }` to every screen of the
  table, displays included. Works while drawing is switched off, like pings.
- `maps/update { patch: { playersDraw } }` (GM) switches player drawing for that map.

**Views.** The player filter keeps the party layer only (whatever the fog: planning shows on unexplored cells too);
the GM layer never leaves the server for players and displays, like GM notes. The GM's « Party view » / player
previews drop it too (`playerSideMap`).

**Rendering** (`renderer.drawDrawings` / `drawShape`): above the fog, the region labels and the GM pins, under the
doors' icons and the tokens. GM-layer drawings are dashed. Labels are drawn on a dark box sized with the width (13 /
16 / 21 px, scaled with the zoom); `textBoxes` keeps the boxes of the last frame for the eraser. Lasers
(`renderer.addLaser`): a glowing stroke with the author's name at its tip (the others' strokes), held 1.6 s after its
last point then faded over 1.4 s; a stroke whose last chunk never comes ends after 4 s.

**Client** (`MapView.tsx`). « ✎ » next to the ruler in the GM and player toolbars, or key `D` (ignored in inputs and
modals); `Esc` or « ✕ » on the banner leaves; draw mode and the ruler exclude each other. The draw bar (left edge,
rows never move: unused ones are disabled): tools pen, arrow, line, rectangle, circle, label, laser, eraser; 7 colours
(GM magenta, players cyan by default); 3 widths; « Fill » (rect / circle); GM: « Party » / « GM » layer; « ↶ Undo »
(your last drawing, also Ctrl+Z); GM: « Clear players », « Clear all », « Players draw » switch; players: « Clear
mine ». Without `playersDraw` a player keeps the laser and the eraser. In draw mode the left button / one finger draws
(the banner says how for the tool), right-drag, Space+drag or two fingers pan, the wheel / a pinch zooms; a still
touch press is not a long press (`MapHandlers.keepHold`). Shift snaps lines and arrows to 45° and makes rectangles
square. A tap draws nothing; the label tool asks for the text where you click (a drag pans). Laser strokes are sent in
chunks every 120 ms while drawn and drawn locally at once (your own echoes are ignored). A drawing sent and not back
yet stays in the overlay (`MapOverlay.drawings`), so nothing flickers. Outside draw mode, right-clicking a drawing you
may erase adds « ⌫ Erase this drawing » to the map menu.

## Segment walls and image backgrounds

Maps imported from Foundry VTT keep their artwork. They use the same Map schema plus:
```js
map.walls = [{                    // thin walls between/through cells, coordinates in CELL units (floats), origin = top-left of the grid
  id, x1, y1, x2, y2,
  move: true, sight: true,        // which things the segment blocks (a window: move true, sight false)
  door: null | { state: 'open'|'closed'|'locked', kind: 'door'|'secret', name? },   // a door segment blocks only when not open
}]
map.background = { url, opacity: 1, mode: 'image' | 'underlay', x: 0, y: 0, w: width, h: height }   // x/y/w/h in cells
```
- `mode: 'image'` → the image IS the floor: the renderer draws it and does not paint tile art (tiles stay for
  movement/vision: usually `.` inside the scene, ` ` outside). `mode: 'underlay'` (default, legacy) → tiles drawn over
  the image at its opacity.
- Segment walls block line of sight, light, and movement exactly like opaque tiles/doors do (a step between two cells
  is blocked if the segment crosses the line between their centres; LOS to a cell is blocked if every sample ray
  crosses a blocking segment).
- Segment doors are toggled with `maps/toggleDoor {mapId, doorId}` where `doorId` is the wall id; players must have a
  token within 1.5 cells of the door segment's midpoint. Same sfx and rules as tile doors, locks included.
- Lights from Foundry: `radius` in cells (= Foundry dim radius in grid units ÷ grid distance).
- Deviation: closed secret wall-doors (`door.kind === 'secret'` and not open) are sent to players as anonymous plain
  walls (no door, no name), so vision/movement stay consistent client-side.
- Player filter: lights are only sent when their glow reaches a known cell, without their `name`; the combat filter
  drops NPC entries whose token is on the shown map but not visible to that player.
- Players can only switch the standard torch (radius 6) on their token (`light` patch); radius is GM-only.
- In combat, `maps/moveToken` enforces the run rate ([rules/combat.md](../rules/combat.md#movement-sr5-p-161)) per
  combat turn for players (`token.moveBudget`). Over the Walk rate, `moveBudget.running` is set until the end of the turn
  ([running](../rules/combat.md#movement-sr5-p-161)).
