# Vehicles, drones and chases

| | |
|---|---|
| server | `server/modules/34-vehicles.ts` (vehicle actions, owner of `state.chase`); vehicle targets in `33-attacks.ts`; `server/lib/chase-targets.ts` (a chase vehicle as a target without a token) |
| shared | `shared/vehicles.ts` (rules and test plans), `shared/chase.ts` (driving every turn, losing control, difficulties, light), `server/lib/vehicles.ts` (driver, controller, catalog drone flag), `shared/vehicle-match.ts` (which catalogue entry a vehicle is) |
| client | `client/modules/sheet/vehicles.tsx` (vehicle card + dialog, the sheet's Vehicles tab; wide two-sided card `.sh-cards-wide` / `.sh-card-split` from `sheet.css`: state on the left, controls / tests / weapons on the right), `chase/` (the chase screen: [chase.md](chase.md)), `combat/VehicleAttack.tsx` (attack tray), `sheet/interior.tsx` (interior window) |
| interiors | `shared/interiors.ts` (layouts, passenger defense lines), `server/lib/interiors.ts` (who is aboard, driver's seat, player views) |
| tests | `node tools/test-vehicles.ts` (port 3295, `SR_TEST_PORT` overrides), `node tools/test-chase.ts` (port 3297), `node tools/test-interiors.ts` (port 3296) |

Vehicles stay items of their owner's sheet (`actor.vehicles`). The SR5 rules applied: [rules/vehicles.md](../rules/vehicles.md).

## Data

`Vehicle` (types.ts) gains: `damage` (boxes), `control` ('manual' default | 'remote' | 'rigged' | 'auto'), `driverId`
(the actor at the controls; absent = the owner), `ar` (manual AR interface), `drone`, `skill` (vehicle skill override),
`riggerInterface`, `autosofts: [{ id, kind, rating, target? }]`, `swarm`, `breakdowns` (called-shot effects). A weapon of the sheet with `vehicleId` is mounted on that
vehicle, on the weapon mount `mountId` (see [Weapon mounts](#weapon-mounts)). A token with `vehicleId` (and `actorId` = the owner) is the vehicle on the map. `CombatEntry.kind 'drone'`
(`ownerId`, `vehicleId`) = a vehicle on autopilot in the initiative order. `Attack.vehicle` = an attack on a vehicle,
`Attack.ram` = a ram, `Attack.feedback` = a rigger's biofeedback, `Attack.electric`. `RollRecord.vehicle` = the vehicle,
test, threshold and outcome of a vehicle roll. `state.chase`: `ChaseState` (vehicles, pending tests, events). `state.rigging`: `RiggingState` (target locks, Target
Device designations; players see only their own characters').

## Actions

Who may act for a vehicle (`mayControl`): the GM, the owner's player, the driver's player.
- `vehicle/control { actorId, vehicleId, control?, driverId?, ar?, moving? }` (`moving`: the vehicle is under way, passengers +3): players put one of their own runners at the controls;
  jumping in needs a control rig and a rigger interface, autopilot a Pilot rating (GM: no check). Switching to / from
  autopilot during a fight adds / takes out the drone entry.
- `vehicle/damage { actorId, vehicleId, damage }` (owner or GM): boxes set by hand (the GM raising them goes through
  `damageVehicle`: log, marker, rigger biofeedback).
- `vehicle/roll { actorId, vehicleId, test: 'control'|'perception'|'stealth'|'pilot', threshold?, terrain?, env?, offRoad?, modifier?, explode?, secret? }`
  → the roll with `roll.vehicle { threshold, success, net }`. A Vehicle Test records a Complex Action and regains control of
  an uncontrolled chase vehicle. In a chase a player's `threshold`, `terrain` and `env` are ignored: the GM's apply.
- `vehicle/mount { actorId, weaponId, vehicleId | null, mountId? }` (owner or GM): put a weapon on a mount (without `mountId`:
  the first free one that fits) or take it off. The GM can also put a ranged weapon on a vehicle without a mount.
- `vehicle/paint { actorId, vehicleId, paint: '#rrggbb' | null }` (owner or GM): paint of its 3D model ([vehicle-packs.md](vehicle-packs.md)).
- `vehicle/configure { actorId, vehicleId, patch: { drone?, skill?, riggerInterface?, autosofts?, mount?: { id, manual } } }` (GM).
- `vehicle/factoryMounts { actorId, vehicleId }` (GM) → `{ added }`: what the model is sold with and the sheet is missing.
- `vehicle/place { actorId, vehicleId, mapId?, x?, y? }` / `vehicle/unplace`: the vehicle's token (players: on the shown
  map, next to the driver's token; size 1 for drones, 2 for vehicles, 3 from Body 16).
- `vehicle/ram { actorId, vehicleId, targetTokenId, metersPerTurn, running?, modifier?, explode? }` → a melee `Attack` with
  `ram`, resolved by the attack tray; when it hits, the rammer's vehicle gets a soak attack of half the DV.
- `vehicle/crash { actorId, vehicleId, passengerIds? }` (GM): soak attacks for the vehicle and the chosen passengers.
- Firing a mounted weapon is `attack/roll` with its `weaponId` (+ `passive` for passive targeting): the attacks module
  takes the attribute, pool and limit from the control mode (`gunneryPlan`), fires from the vehicle's token.
- `vehicle/lock { actorId, vehicleId, targetTokenId, modifier? }`: target lock (Simple Action) stored in `state.rigging.locks`;
  `vehicle/unlock { lockId }`. A mounted weapon of that vehicle firing at the locked token lowers its defense by the lock.
- `vehicle/ew { actorId, action: 'breakLock'|'confusePilot'|'detectLock'|'suppressNoise'|'targetDevice', lockId?, targetTokenId?, noiseReduction?, modifier?, explode? }`:
  the rigger's electronic warfare (Rigger 5.0); Target Device stores `state.rigging.designations` (+dice for the rigger's
  vehicles against that token this Combat Turn).
- `vehicle/repair { actorId, vehicleId, mechanicId, boxes, conditions, tools, partsShort, skillId? }` → `{ success, rolls, hours, cost }`.
- `vehicle/swarm { actorId, vehicleId, swarm }` (owner or GM), `vehicle/breakdown { actorId, vehicleId, patch }` (GM).
- `attack/roll` takes `calledShot` (a `VEHICLE_CALLED_SHOTS` id) against a vehicle token.
- Chase (GM): `chase/start { environment, terrain, maneuver?, stunt?, light?, visibility?, wind?, vehicles: [{ actorId, vehicleId, role, range?, hidden? }] }`,
  `chase/update { environment?, terrain?, maneuver?, stunt?, light?, visibility?, wind? }` (`maneuver`, `stunt`: thresholds before the
  terrain; `light`, `visibility`, `wind`: levels 0-3), `chase/add`, `chase/set { id, patch: { role?, range?, lost?, uncontrolled?, crashed?, hidden?, glitch?: false, meters? } }`
  (`meters`: a pursuer's exact distance to the quarry, `null` clears it, any change of range drops it),
  `chase/remove`, `chase/end`, `chase/dismiss { pendingId }`, `chase/round` (next Combat Turn; refused while a fight runs: a
  `combatHooks` entry turns the chase with the initiative tracker).
- A vehicle of the running chase is a target without a token: `chase:<ChaseVehicle.id>` goes wherever a token id does
  (`targetTokenId` of `attack/roll`, `vehicle/lock`, `vehicle/ew`; several targets too). `passengerId: 'driver'` = whoever is at
  the wheel. `chaseField()` (`shared/chase.ts`) lays the two vehicles on a virtual road of 1 m cells, so range, light, wind,
  scatter and blasts use the same code as on a map, in the preview and on the server. The GM may send `meters`; a player's is
  ignored. Hidden and lost vehicles can't be targeted by players. Locks on a map token and on the chase id of the same
  vehicle are the same lock (`targetKey`); those on chase ids go with the chase.
- Chase (drivers): `chase/action { id, action: 'catchUp'|'breakAway'|'cutOff'|'ram'|'stunt', targetId?, modifier?, explode? }`,
  `chase/drive { ids }` (Control Vehicle, no test; the GM may send several) and `chase/resolve { pendingId }` for a Vehicle Test the chase gave them (follow a stunt, keep the quarry in sight, a cut-off).

## Weapon mounts

Pure rules in `shared/mounts.ts` ([rules](../rules/vehicles.md#weapon-mounts-sr5-p-461-462)). A mount is an entry of `vehicle.mods[]` with
`mount: { size, manual?, armored?, hide?, turn?, ammo?, bins?, only? }` (`size`: core 'standard' | 'heavy', else Rigger 5.0 'r5-…' or 'drone-…',
whose options are in `MOUNT_ROWS`; `manual`: fired by hand; `only`: the one weapon a model's special
mount holds), so the shop, resale and the GM's sub-item editing treat it like any modification. `weapon.mountId` is its id.
- Built in the shop's [garage](garage.md), or bought in the catalog: « Weapon Mount (Standard / Heavy) » (`stats.mount`) and « Manual Operation » (`stats.manualMount`), which
  is part of one mount (`installMount`; the cart line's `mount` = the mount's id, by default the first remote one).
- Factory mounts: `stats.mounts / weapons / autosofts` of the vehicle catalog, added as `included` by `addFactoryMounts`
  wherever a vehicle is created (shop, creator, NPC generator, GM's catalog picker). The Ares Duelist also gets its two
  swords (`weapon.factory`: never taken off nor sold apart) and their Targeting autosoft.
- `releaseWeapons(actor)` runs after a vehicle or a mount left: its weapons come back in hand, factory ones disappear.
- Weapons with a `vehicleId` and no `mountId` (saves from before mounts, or the GM's choice) keep firing with the control
  mode's attribute; the card shows « no mount » and offers a free mount.
- On the 3D model: `mod.place`, set by `vehicle/mountPlace` ([vehicle-packs.md](vehicle-packs.md#weapon-mounts-on-the-model)). Looks only.
- `.chum5` files: [chummer.md](chummer.md#weapon-mounts).

## Interiors

Every vehicle that is not a drone can get an **interior**: a small real map (`GameMap.interior { actorId, vehicleId,
driverSeat, seated?, shown? }`, back-linked by `Vehicle.interiorMapId`, folder « Vehicles ») with seat tiles `h`. It is
made from a template by kind (`shared/interiors.ts interiorKind / interiorLayout`): bike (seats in a row), car (hood,
windshield, front pair, rear bench, rear window, trunk), cabin for vans, trucks and anything with more than 6 seats or Body
14+ (short nose, cab, a partition door, benches, free floor that grows with Body for the GM to furnish, rear doors). Theme
`vehicle`; the map is drawn as the vehicle seen from above, front at the top (`client/modules/map/vehicle-art.ts`).
Its upgrades show on it: each view gets `interior.fittings` (34-vehicles `filter`/`gmFilter`, never stored) from the mods
and the weapons mounted on it (`shared/interiors.ts vehicleFittings`, matched on the English mod name). Equipment takes free
floor cells against a side wall from the back (stretcher for a Valkyrie Module, oxygen bottles for Life Support, a minibar
or a cooler for Amenities, workbench, drone rack; a car without free floor uses its trunk); harnesses (Passenger Protection),
seat screens, the rigger's cable or cocoon go on the seats; the rest goes on the body (armor plates, ram plate, smoke
launchers, searchlight, light bar, dish, sensor dome, antenna, copper shielding, chameleon weave, hood scoop or exhausts,
gun ports, a turret for mounted weapons). Hidden mods (concealed armor, smuggling compartments, tracking strip, plates)
show nothing. The interior window lists the vehicle's upgrades. Seats come from the sheet, else the catalog
(`catalogInteriorInfo`), else 2. The GM edits it like any map (Maps tab); a duplicated interior is a plain map.

- `vehicle/interior { actorId, vehicleId, shown?, cabin? }` → `{ mapId }`: makes the interior (owner, driver or GM); the GM's
  `shown` lets players see an NPC vehicle's inside, `cabin` switches to the real cabin of its 3D model or back
  ([vehicle-packs.md](vehicle-packs.md#playable-cabins)).
- `vehicle/board { actorId, vehicleId, passengerId, x?, y? }`: the character's token (same id: initiative keeps it) moves
  from the street (or another interior) to a free seat, the driver's seat last unless asked; a character without a token
  gets one. A vehicle and a runner can have tokens on several maps (an older scene keeps them), so boarding takes the
  runner's own tokens (not an astral form) off every street map holding the vehicle's token and off the shown map
  (`takeOffStreet`): no runner is left standing next to the vehicle for anyone. The token moved aboard is the one in the
  initiative order, else the shown map's; combat entries on the others now point at it. `vehicle/leave { passengerId }` →
  `{ mapId, tokenId }`: back next to the vehicle's token (on the shown map when the vehicle is there, else another map
  holding it), or nowhere when the vehicle is not on a map.
- Moving a token inside (`maps/moveToken`) works for players on an interior they see (`playerMap` in 20-maps). Whoever sits
  on the driver's seat is put at the controls (`syncDriverSeat`: `driverId`, cleared when the seat empties).
- Players receive `view.interiors` (`interiorsFor`): their runners' vehicles, those they are aboard, and NPC vehicles the GM
  shows, without GM notes, hidden tokens, GM regions or locked-door states.
- `maps/placePCs` (« Place PCs ») puts the **vehicle** of the runners aboard on the map instead of a second token for them,
  one token per vehicle; for a chosen PC with `move`, the vehicle already there moves.
- Client: the interior window (`InteriorWindow`, a global component) floats over any tab and opens from a vehicle token's
  double-click, the « Interior » button of the vehicle card, or the 🚘 button of a chase row: no street map needed.
  Right-click (touch: long press) someone aboard for their token menu (`InteriorTokenMenu`; menu, disposition and status
  chips shared with the map in `client/modules/map/TokenMenu.tsx`): the map's entries that work inside, plus « Get out ».

Passenger rules (cover, vehicle armor on the soak, blasts, rams and crashes for everyone aboard): [rules](../rules/vehicles.md#passengers-sr5-p-189-205).

## Attacks module hooks

`33-attacks` exports `damageVehicle(ctx, owner, vehicle, boxes)`, `addVehicleSoak(...)`, `addPassengerSoaks(...)` (one
soak per occupant: blasts, rams, chase rams), `pushAttack`, `logAttack`. An
attack whose target token has `vehicleId` carries `vehicle`; `attack/defend` and `attack/soak` then use the vehicle rules
(`doVehicleDefend`, `doVehicleSoak`); `feedback` attacks are soaked with WIL + Firewall. Blasts damage vehicle tokens.
`performRoll` (10-characters) takes trusted `internal.basePool` (a drone's Pilot + autosoft: no actor modifiers or wounds),
`internal.limitAdjust` (Handling / Speed / Sensor limit, + control rig, max Data Processing) and `internal.author`.

## Views and client

- Players see the chase without its hidden vehicles, their pending tests and GM-only events.
- Sheet (Vehicles tab, shown when the actor has vehicles or in edit mode): one card per vehicle, with « Interior » and who is aboard — stats with the damage modifier, clickable condition monitor, control mode /
  driver / AR, buttons for the tests, ram (needs a target picked on the map), place / remove on the map, weapon mounts
  (Fire / mount / dismount, hand-fired), autosofts (GM editor). The dialog previews the pool (driver's sheet modifiers and wounds
  included), the limit and the threshold with the same `shared/vehicles.ts` plans.
- Map: a vehicle token shows the vehicle's damage bar (amber) instead of its owner's tracks, and the « détruit » marker.
- The −2 aboard an out-of-control vehicle is an `actionTests` modifier (`shared/chase.ts` `unstableModifiers`), added by
  `actorModifiers(actor, { state })` on the server and `useModifiers(actor, { game })` in the previews.
- The chase: in the Map tab while it runs, see [chase.md](chase.md). Attack tray: `VehicleAttackDialog` (defense with evasive driving, vehicle soak) and `FeedbackDialog`.
