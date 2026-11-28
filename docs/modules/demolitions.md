# Demolitions

Explosive charges a character makes, shapes, builds, places and detonates (Run & Gun « Advanced Demolitions »). Grenades and
launchers stay in [attacks](attacks.md); a detonation reuses its blast resolution (one soak per token caught, vehicle tokens
through `addVehicleSoak`, a blast marker). The rules, with book and page: [rules/demolitions.md](../rules/demolitions.md).

Server `server/modules/36-demolitions.ts` (owner of `state.demolitions`), pure rules `shared/demolitions.ts`, UI
`client/modules/sheet/charges.tsx` (CSS prefix `chg-`, Gear tab under the vehicles), map marker in
`client/modules/map/renderer.ts` (`CombatMarks.charges`). Types in `shared/types.ts` (« Demolitions »). Test:
`node tools/test-demolitions.ts` (port 3680).

## State

`state.demolitions.charges: Charge[]`, newest first, max 60 (detonated ones dropped first):
`{ id, ts, ownerId, name, explosive, rating, kilos, devices, homemade, shift? (GM), shape?, shaped?, tamped, detonator,
antiRemoval, complexity, build: { hits, threshold, minutes, rolls, elapsed, forged? }, duds, status: 'building' | 'ready' |
'placed' | 'detonated', placed?: { mapId, x, y, target, placeHits?, gasTank?, misplaced?, drone? }, result?, gmOnly? }`.

`target` (`ChargeTarget`): `{ kind: 'ground' }`, `{ kind: 'barrier', material, thickness }`, `{ kind: 'vehicle', actorId,
vehicleId, tokenId, mode: 'bomb' | 'axle' | 'passengers', fuel, armorReduced, thresholdBonus?, thickness?, victims? }`,
`{ kind: 'building', structure, threshold, gasLeak? }`.

Players' view: the charges of their own characters only, without `shift` (a homemade explosive's real rating stays secret).
A hidden NPC's charges are GM only (`gmOnly`), and so are their log lines.

## Actions

| action | who | payload |
|---|---|---|
| `demolitions/create` | owner / GM | `{ actorId, name?, gearId? (an Explosives item: its rating, its kilos consumed) \| explosive + rating, kilos, devices, homemade?, detonator, antiRemoval, tamped, complexity? (raised only), forged? }` |
| `demolitions/shape` | owner / GM | `{ chargeId, direction: 'up' \| 'down', maxHits?, modifier?, explode? }` — once; Demolitions + LOG via `performRoll` |
| `demolitions/build` | owner / GM | `{ chargeId, modifier? }` — Extended Test until the threshold or the pool is spent |
| `demolitions/place` | owner / GM | `{ chargeId, kind, x, y \| tokenId, material, thickness, mode, armorReduced, thresholdBonus (GM), victims, structure, threshold (GM), gasLeak, roll?, blueprints?, drone?, mapId? (GM) }` |
| `demolitions/detonate` | owner / GM | `{ chargeId }` |
| `demolitions/remove` | owner / GM | `{ chargeId }` |
| `demolitions/gm` | GM | `{ chargeId, shift?, duds?, misplaced?, notes?, status: 'ready' (pick a placed charge up) }` |

Players place on the shown map only (vehicle tokens they can see). The barrier / vehicle / axle resistance rolls are
logged under the material's or the vehicle's name. `SR_DEMOLITIONS_TEST=1` adds `demolitions/testDice` (loaded dice for the
tests).

## UI

Gear tab, « Explosive charges » (shown to the GM, to characters with Demolitions, with explosives in their inventory, or
with charges): « New charge » (explosive from the inventory or free, kilos, devices, detonator, anti-removal, complexity,
tamped, homemade, forged signature; preview of the DV and the Extended Test), then on each card « Shape », « Build »,
« Place… » (ground / barrier / vehicle / building, with the numbers the server will use), « Detonate ». The GM sees the
true rating and edits the homemade shift and the duds. Placed charges show on the map as a small blinking square (owner
and GM).
