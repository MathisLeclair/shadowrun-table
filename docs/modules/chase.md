# The chase screen

| | |
|---|---|
| client | `client/modules/chase/`: `ChaseView.tsx` (the view, `ChaseBar`), `RoadStrip.tsx` (the road, `ChaseBoard` for shared screens), `ChaseSetup.tsx` (GM: new chase), `Roads.tsx` (roads of the coming turns, prepared roads), `QuickNpcs.tsx` (NPCs made with a vehicle), `ChaseDock.tsx` (line in the Initiative dock and in « My turn »), `drive.ts` (dice of a driver's test), `chase-common.tsx`, `chase.css` (`.chase-`, `.chr-`) |
| server, rules | `server/modules/34-vehicles.ts`, `shared/chase.ts`: see [vehicles.md](vehicles.md) and [rules/vehicles.md](../rules/vehicles.md) |
| tests | `node tools/test-chase.ts` (port 3297: odds, shapes, views, roads, NPCs made for the chase), `node tools/test-display.ts` (the TV), `node tools/test-vehicle-packs.ts` (pictures) |

**No tab of its own.** `map/MapView.tsx` shows the chase in the Map tab while `game.chase.active`, with a « Chase / Map » switch
(`ui.chaseMap` = the `startedAt` of the chase whose map this browser looks at, so a new chase shows again). The map comes
back when the chase ends. The Map tab carries 🏁. Map-only pop-ups and floating maps go through the same component.

## What each person sees

- **Road** (`RoadStrip`): Extreme → Short, the quarry at the right; condition, out of control, crashed, lost, hidden (GM), an
  amber dot = not driven yet this turn. The picture is the vehicle pack's (`vehicleLooks.tokens['chase:<id>']`), else a shape
  drawn from `ChaseVehicle.shape`. `shape` and `wrecked` exist in views only (`onTheRoad` in `34-vehicles.ts`): the
  sheet of an NPC's vehicle never reaches the players, except to the one who drives it: `chase.driven` holds that vehicle alone
  (no notes, nothing else of the NPC), read with `vehicleKnown()` (`client/modules/sheet/vehicle-known.ts`). HTML and CSS only, no canvas; reduced motion stops it.
- **Click a vehicle**: players target it (`ui.targetTokenId` = `chaseTargetId`), or open its panel when it is theirs. The GM
  opens its panel, then a click on a range moves it (`chase/set`); the GM targets with 🎯.
- **Panel** of the vehicle my runner is in (the runner picked at login first, `playedCharacter()` in `lib/net.ts`, when a player has
  several; else the one I drive): chase actions, weapons, the mounted ones too. GM: any
  vehicle, with the state toggles, the exact distance, Crash, Remove, and a suggested action (amber border) for an NPC driver
  who has not driven yet. It is never rolled by itself.
- **Odds** (`hitOdds`, binomial with the limit): only for one's own tests against a known threshold. Catch-up and break away
  count one hit **over** it (the first range). Cut-off and ram say « opposed »: the opponent's dice are not sent to players.
  Edge, glitches and house rules on dice are not in the odds.
- **A disabled action says why** (« Short range only », « No range left this turn »).
- **Inside**: `InteriorBody` of `sheet/interior.tsx`, the same as the window: click someone then a seat, or drag. Folded on
  phones. A runner in no vehicle gets « gets in » buttons for the runners' vehicles.
- **Tests owed** and the last public events (hidden ones for the GM only).

## Setup

« Start a chase » in the Initiative dock: the road, then every vehicle of the shown map, of the runners and of the others (with a
search). « hidden »: the players do not see it. With « Everyone in these vehicles joins the initiative », a combat
starts with the people aboard; those of a hidden vehicle stay out until the GM adds them (NPCs made for the chase join by
themselves when their vehicle is shown). « + Vehicles » in the bar opens the same window while a chase runs.

## Roads

The GM decides the road, turn by turn (SR5 p. 201): no book has a rule for preparing or announcing it, this is presentation only.

- **Prepared roads** `state.chaseRoads` (`ChaseRoad`: name, environment, terrain, difficulties, light, visibility, wind; 40 at
  most) belong to the table and stay from one chase to the next. `STARTER_ROADS` (`shared/chase.ts`, ids `std:…`) are ready-made
  ones after the Terrain Modifiers Table; their names are translated.
- **Coming turns** `chase.ahead` = [next turn, the one after], copies of the roads. A new Combat Turn takes the first one
  (`takeRoad`); with nothing planned the road stays. `chase.road` names the one of the turn; its settings can still be changed.
- Players get the name of the current road and the coming ones that are `shown`; a hidden one is `null` for them (« unknown » when
  the one after is shown). They never get `chaseRoads`.
- `chase/road { op: 'now', road } | { op: 'ahead', slot, road | null } | { op: 'show', slot, shown }`, `chase/roads { op: 'save', road } |
  { op: 'delete', id }`: GM. 🎲 picks at random in the browser.

## NPCs made for a chase

`chase/quick { driver: { templateId } | { archetype, tier, seed? }, vehicle, count, crew, skill, name?, role?, range?, hidden? }`, or `quick: […]` in
`chase/start` (`quickVehicles` in `34-vehicles.ts`). Same code as the bestiary's spawn and the enemy generator, without a map;
the vehicle is built like a purchase, with its factory mounts. The first NPC of each vehicle owns and drives it, the others sit
inside. `skill` is the least rating the driver has in the skill of that vehicle: most generated NPCs have none and would default.
Vehicles of the same model are numbered. Everything is checked before anything is made. No drones: they need a rigger.

`chase.made` (GM only) lists them: « End the chase » offers to delete them with their vehicles (`chase/end { deleteNpcs: true }`). The
inside of a vehicle where somebody else still sits is kept as an ordinary map.

## Gear, magic and deckers

Core and Rigger 5.0 chases alike. Rules: `shared/chase-gear.ts` (gear recognised by its catalogue name). Server:
`server/modules/39-chase-gear.ts`. Client: `chase/Gear.tsx`. Test: `node tools/test-chase-gear.ts` (port 3300).

- **Dropped behind** (Free Action), `chaseGear/drop { id, modId, strip? }`: oil slick (6 uses: Vehicle Test 2 + terrain, or a crash), road
  strip (6: spike, zapper or tracking, one type until the refill), smoke (moderate visibility for the vehicles up to 100 m behind,
  `cv.turn.smoke`, on their Vehicle Tests and attacks). Oil and strips catch ground vehicles behind at Short range. Uses are counted
  on the mod (`used`, `strip`); `chaseGear/refill` from the vehicle's sheet, out of a chase, without taking the money.
- **Always on**: run flat (and off-road) tires against spikes, ram plate, passenger protection system and rigger cocoon (`attack.safety`,
  dice on the soak of a crash or a ram), personal armor (on the armor of the people aboard), gun port (+4 recoil compensation).
- **Accident, Movement** of a spirit or a critter (`actor.powers`), `chaseGear/power { actorId, power, targetId, dir? }`: its player or the
  GM. Accident sets `cv.glitch`: the GM confirms the crash. Movement is an entry of `cv.magic`, from the next turn, until ended
  (`chaseGear/endMagic`).
- **Slow Vehicle, Ice Sheet**: `magic/cast { chaseVehicleId }`. Slow Vehicle has 15 dice of Object Resistance against it and ends with
  the sustained spell. Ice Sheet asks for a Vehicle Test or a crash.
- **GM** `chaseGear/effect { id, effect }`: a test or a crash, a glitch, a reboot (`cv.stuck.how = 'offline'`, until the end of the next turn).
  Matrix actions keep their own rules: the GM applies the result. For « Control Device » or « Spoof Command » the GM plays that
  vehicle's own card.

| the books leave open | here |
|---|---|
| ram plate in a core chase, which has no Speed | the row after « Body »: twice the Body |
| terrain on the oil slick's threshold (2) | added, as on any Vehicle Test |
| how long the smoke lasts | the Combat Turn |
| threshold of the spike strip and Ice Sheet tests | the road's « Recovery difficulty » + terrain |
| Movement in a core chase, which has no current Speed | on the Speed limit of the Vehicle Tests |
| who the ice catches | the vehicle aimed at; « Test or crash » for the others |
| Accident on a vehicle on autopilot | Pilot × 2 resists |
| line of sight, the spirit's domain, the port's 90° | the GM's call |

## Shared screens

A display shows `ChaseBoard` in its map pane while a chase runs, unless its `chase` setting is off
([display.md](display.md)). It turns with the display's `rotation`.

## Rigger 5.0 advanced driving

Optional rules of Rigger 5.0 p. 173-182, per table, off by default: `advancedDriving` ([house-rules.md](house-rules.md)). Read when a chase
starts and kept in `chase.rules = 'r5'`; without it, everything above applies unchanged. Test: `node tools/test-chase-r5.ts` (port 3299),
with the examples of the book.

| file | what |
|---|---|
| `shared/chase-r5.ts` | pure: action list, thresholds (`r5Check`), range ladder, ram damage, stunt benefits, attack lines |
| `server/modules/38-chase-r5.ts` | actions `chase/maneuver`, `chase/speed`, `chase/approve`, `chase/aid`, `chase/person` |
| `client/modules/chase/R5Actions.tsx` | Speed, cards, stunt row, dialogs, people, GM approvals |

- **Speed**: each vehicle has a current Speed, changed up to its Acceleration per turn. Ranges run from Close to Extreme (Spotter for a
  pursuing aircraft), and a pursuer can be in front of the quarry.
- **Control**: a maneuver is not the Control Vehicle action. Somebody controls the vehicle every turn as well, or it is out of control
  (Zen Control: 1 Edge, jumped in).
- **Terrain**: a player's maneuver that changes it asks the GM first (`chase.approvals`); the player then rolls.
- **Turn effects** are in `cv.turn` and end with the turn: terrain, Handling, Speed, dice for weapons, soak, dodge.
- **Stunts** (p. 180): `stunt: { rating, benefit, targetId? }` alone or on another maneuver. The rating is added to the threshold. A failure
  adds a pending Vehicle Test at −rating dice, or a crash. Never on autopilot.
- **People** (p. 179), `chase/person`: `bailout`, `board` (Close range; the person then hangs outside, `cv.outside`), `in` (whoever drives,
  or the GM, opens). Hanging on is a Strength test each turn and against a Break away; the player of that character rolls it.
- **Nobody at the wheel**: when the driver leaves, `cv.leftBy` blocks driving until somebody takes the driver's seat or the control mode changes.
- **Attacks** (p. 176-181): size and Speed of the vehicle aimed at, Strafe, Swarm, Driveby; melee from a vehicle at Close range adds the Speed to
  the damage and may cost the weapon.

### What the book leaves open

| question | here |
|---|---|
| Speed at the start of a chase | 2, as in most of its examples; the GM changes it |
| Bootleg Turn: the text (p. 174) gives Extreme range for 1 net hit, the example (p. 182) is one range closer | the text |
| threshold of the test after a failed stunt, and of a landing | the road's « Recovery difficulty » + terrain |
| mode of movement: only rotor and jet for aircraft | drones, VTOL and airships count as rotor |
| size of a drone the data does not name | from its Body |
| Swarm: the text counts the drones, the example (p. 180) leaves out the leader | the threshold counts the others only; the dice go to all |
| Pickup of somebody unwilling, benefits on a Social Test, « something crazy » | shown or logged; the GM applies them |
| Capsize against something that is not a vessel | the GM only |
