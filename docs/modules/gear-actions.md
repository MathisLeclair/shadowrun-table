# Gear actions: what items do

What an inventory item can DO: restock a medkit, take one dose of a drug, bypass door locks (`gear/lock`), forge a
keycard, switch devices on and off (jammers, white noise generator, biomonitor), and (with #59–#60) First Aid with a medkit,
patches and drugs. Definitions in `shared/gear-actions.ts` (pure, shared by the server and the sheet);
server `server/modules/35-gear.ts` (`name: 'gear'`, slice `state.gear.zones`: [device zones](#devices-61-zones-jammers-white-noise-biomonitor)); UI `client/modules/sheet/gear-actions.tsx`
(+ `gear-actions.css`), used by `tab-inventory.tsx` and `combat/CombatDock.tsx`. Tests: `node tools/test-gear.ts`
(ports 3460-3464).

## Definitions (`shared/gear-actions.ts`)

`GEAR_USES: GearUseDef[]` — one row per kind of item: `{ key, catalogIds, names, maxUses?(rating), rating?, supplyIds?,
supplyNames?, supplyLabel?, actions }`. Each action is a `GearActionDef`:

| field | meaning |
|---|---|
| `id`, `label` | `'firstAid'`, English label (dictionary key) |
| `kind` | `consume` · `restock` · `firstAid` · `stabilize` · `medicine` · `patch` · `drug` · `inject` · `device` · `lock` |
| `cost`, `phaseId?` | what it costs in combat (`PhaseActionType`), the `PHASE_ACTIONS` id shown on the chip |
| `target` | `self` · `touch` · `selfOrTouch` · `none` · `door` |
| `consume?` | `'qty'` one unit of the stack, `'uses'` one use before a restock |
| `allowEmpty?` | usable with 0 uses (First Aid without supplies, SR5 p. 205: −3) |
| `inCombat?` | `false` = refused while the user is in the running fight |
| `source`, `page` | book reference |

`gearActions(item)` → `{ def, actions } | null`. Matching, in order:
1. `catalogId` in a row's `catalogIds`;
2. the stored, English or French name against the row's `names`, also without a trailing « (…) » or « R4 » (Foundry
   imports, like the modifiers lookup);
3. category fallback: catalog categories `Drugs` / `Toxins` (`Drogues` / `Toxines`) without a row get
   `GENERIC_CONSUMABLE` = the « Use one » action (`CONSUME_ACTION`: Simple, Use Simple Device, SR5 p. 166).

Rows shipped:

| row | catalog | uses | supplies |
|---|---|---|---|
| Medkit, Medkit (Bullets & Bandages) | `ae9c37df…`, `2efb1c56…` | `maxUses = rating` (SR5 p. 450: « restocked after every (Rating) uses ») | Medkit Supplies `76aca45d…` |
| Savior Medkit | `4752d8ab…` | works as Rating 6, `maxUses = 1` (CF p. 154) | Savior Medkit Supplies `4f4f8801…` |
| Keycard Copier | `dcab11fa…` | action « Forge a keycard » (`kind: 'lock'`, Complex, `inCombat: false`, SR5 p. 447) | — |

Device rows (#61, « Switch on / off », `kind: 'device'`, Simple, Use Simple Device SR5 p. 166, `target: 'none'`):

| row | catalog | `device` |
|---|---|---|
| Jammer, Area | `6576cfa9…` | `jam`, sphere, `falloffM: 5` (SR5 p. 441) |
| Jammer, Directional | `f47ee634…` | `jam`, cone 30°, `falloffM: 20`, needs an aim |
| Headjammer | `3447ab94…` | `jam`, `self` (the wearer and their implants); `target: 'selfOrTouch'` (put on a prisoner) |
| White Noise Generator | `7e887224…` | `whiteNoise`, sphere of Rating m, ×3 wireless on |
| Biomonitor | `e97c478c…` | `biomonitor` (« Wireless on / off », SR5 p. 450): no zone, health alerts |

Helpers: `gearRating`, `maxUsesOf`, `usesLeft` (absent = full, clamped), `isSupplyFor`, `qtyOfGear`.

## State

`Gear.uses?: number` — uses left before a restock; absent = full (`maxUses(rating)`). Players lower it only through
`gear/use` (it is not in `PLAYER_ITEM_FIELDS`); the GM edits it (`actor/updateItem`, `null` = full again). Kept by
Foundry re-imports (`INVENTORY_FIELDS.gear`); the Chummer export ignores it.

## `gear/use`

`{ actorId, gearId, actionId, targetActorId?, mapId?, options?, modifier?, explode?, conditions?, ignore? }` →
`{ actionId, roll?, result, spent? }`. Owner or GM. In order (nothing changes before every check passed):
1. The item exists and `gearActions(item)` has `actionId`, else « {item} cannot do that ».
2. **Reach**: the rule of `weapon/fire` (`requireReach`): carried or in a bag; vehicle, safehouse or other place →
   « out of reach » for players. An item in a bag is taken out (`location: 'on'`) once the use is validated.
3. **Charges**: `consume: 'qty'` needs `qty ≥ 1` (the item is kept at 0, like ammunition boxes); `consume: 'uses'`
   needs `uses ≥ 1` unless `allowEmpty`. Taken before the roll: a failed test still uses it.
4. **Target**: `self` = the user. `touch` / `selfOrTouch`: `targetActorId` must have a token adjacent to the user's on
   the same map (`shared/combat.ts isAdjacent`: Chebyshev ≤ max(1, sizes), also used by Touch spells in `47-magic`);
   when either has no token on that map, allowed (downtime, play off the map). Players: a hidden NPC is « not found »,
   a hostile one (token disposition, else actor disposition) is refused « {name} won’t let you: it takes a melee
   attack » (#60 adds that path). The GM may target anyone. Map: `mapId`, else the fight's, else the shown one.
5. `inCombat: false` while the user is in the running fight → refused.
6. **Cost** (in combat only): `recordAction(ctx, { actorId }, { type: cost, label: { t: '{action} ({item})' }, auto })`;
   over-budget actions are kept and flagged (`spent.over`), as for reloads.
7. **Handler** by `kind` (`HANDLERS`): `consume` and `restock` live in `35-gear`; the healing kinds (`firstAid`,
   `stabilize`, `medicine` on the medkit rows) are registered by `34-heal` with `registerGearHandler(kind, handler,
   check)` — `check` runs before the charge is taken, since a refusal does not roll the state back
   ([healing](healing.md)); the others come with #60–#62. A handler gets `GearUseContext` and returns `{ message?, roll?, …data }`.
8. **Log**: `kind: 'combat'` in a fight, else `'system'` (a roll keeps its own `'roll'` entry): `{actor} uses {item}`
   / `… on {target}`, with `: {result}` when the handler returns a message. Items named with `biName(item)`. `gmOnly`
   when the user is a hidden NPC (hidden sheet, token or tracker entry).

Generic `consume`: `qty − 1` and « {n} left — 📖 {ref} » with the item's `source` / `page` (e.g. Ank’Lay’s Hurlg, CF p.
181). The effects are the GM's for now; #60 adds effect data and a GM form.

## Devices (#61): zones, jammers, white noise, biomonitor

**State** — `state.gear.zones: GearZone[]` (`shared/types.ts`), owned by `35-gear`:
`{ id, kind: 'jam' | 'whiteNoise', actorId (carrier: the token followed; a headjammer: its wearer), ownerId (whose gear
holds the item), gearId, tokenId, mapId, shape: 'sphere' | 'cone' | 'self', rating, falloffM?, radiusM?, aim? }`.

- **Switch on / off** (`gear/use` action `device`, `options: { on?, aim?: { x, y } }`; without `on` it toggles): sets
  `gear.active` and adds / replaces / removes the item's zone. A spatial zone needs the carrier's token on the map
  (`mapId`, else the fight's / shown map); the directional jammer needs an aimed cell (the client sends `ui.aimPoint`,
  cell menu « Aim at this point »). Re-aim = the same action with a new `aim` while on. A headjammer's zone is on its
  target (`targetActorId`, touch) and works on any map or none. These checks run before the action is counted.
- **Position**: the zone follows the carrier's token; the client draws it from the token's current cell.
- **Cleanup** (`pruneZones`): a zone is dropped when its item is stowed (moving it off the body clears `active`),
  sold, removed or switched off, its actor removed, or its token leaves the map. Run by `init`, every `gear/use`,
  every Matrix action (noise) and every view build (`filter` / `gmFilter`).
- **Player view**: zones whose carrier token the player sees (the maps filter already dropped hidden tokens; never a
  hidden NPC's), plus their own (owner or carrier). The GM sees all.

**Jammers** (SR5 p. 441; noise SR5 p. 230-231) — `jamNoise(zones, map, at)` in `shared/matrix.ts` (`at` = a cell or an
actor id): the **highest** jammer at that point (SR5 does not say how two jammers combine: like white noise
generators, the highest counts). Area: Rating − 1 per full 5 m; directional: inside the 30° cone toward `aim`, −1 per
full 20 m (`zoneNoiseAt`); headjammer: Rating on its wearer only. `45-matrix` (`jamFor`) takes max(noise at the
persona's token, noise at the target when it is a host device linked to the map) and passes it to
`actionPool({ jam })` → `deckStats(…, { jam })` adds it to `rawNoise`; noise reduction programs then apply; defense
and resistance never get noise. NPC personas and agents use their owner's token; IC and hosts are not on the map.

**White noise generator** (SR5 p. 441) — `zoneModifiers(zones, mapId)` (shared) returns one `skill perception −Rating`
modifier (the highest generator of the map) with the condition `white-noise` (a roll switch, off by default:
« Overhearing a conversation in a white noise field »). `actorModifiers(actor, { state })` (server, `dice/roll`) and
`useModifiers(actor, { game })` (client, `RollDialog`) append it for actors on that map (`actorMapId`: the fight's
map, the shown one, then any map with their token). The client only sends the switch; the server applies −Rating.

**Biomonitor and DocWagon** (SR5 p. 450) — carried and on (`active !== false`, wireless not off: on by default).
`10-characters syncHealth` runs `server/lib/health-hooks.ts` hooks on a status or overflow change; `35-gear` registers
`biomonitorAlert`: when the wearer becomes « hors de combat » (or dead) or their overflow starts, a log line « 🫀
Biomonitor: {name} is down (overflow {o}/{om}) » goes to the wearer's players (`to`) and the GM, with a `gear/alert`
toast for those players (`GearAlerts`, a global component). With a DocWagon contract (Basic / Gold / Platinum /
Super-Platinum, best one: `docWagonContract`), a GM-only line « DocWagon {tier} alerted: trauma team in < 10 min » with
the tier's terms. The arrival is the GM's.

## `gear/restock`

`{ actorId, gearId, supplyId?, free? (GM) }` → `{ uses, max, supplyId, supplyLeft }`. The item must have `maxUses`,
be within reach and not full. Takes one `qty` from a matching supply carried or in a bag (GM: anywhere; `supplyId`
picks one, else the nearest), sets `uses = maxUses(rating)`. With none: « No {supply} within reach ». GM `free`:
without supplies. Logged.

## Locks: `gear/lock`

`{ actorId, mapId, doorId | wallId, step, gearId?, modifier?, explode?, wireless? }` → `{ result, roll?, spent? }`.
Owner or GM. Rules and book pages: [rules/locks.md](../rules/locks.md); lock data and the door menu:
[maps.md](maps.md#door-locks). Pure helpers in `shared/locks.ts` (`lockToolOf`, `stepsFor`, `stepBlocker`,
`stepThreshold`, `cleanDoorLock`, `playerLock`).
1. **Reach**: players need the map shown and the actor's token within reach of the door (`tokenNearDoor`: Chebyshev ≤ 1
   of a tile door, the segment rule for a wall door). The GM acts from anywhere.
2. The door must be `locked` and have a `lock` (« It isn't locked », « Only the GM can open this lock »).
3. `stepBlocker(lock, step, tools)`: the step fits the lock kind and its case, the needed gear is carried or in a bag
   (a bag item is taken out). `gearId` picks the tool, else the best (autopicker before lockpick set, the highest
   Rating; a forged keycard counts double).
4. **Cost** in combat: Complex Action (Use Skill) for `pick` / `case` / `rewire`, Simple (Use Simple Device) for
   `sequence` / `passkey`, recorded with `recordAction`.
5. **Steps** through `performRoll` (trusted lines): `pick`, `case`, `rewire` are extended Locksmith + AGI [Physical]
   tests (`extendedStep`: out of combat rolled at once with the Combat Turns counted; in combat one roll per use, the hits
   in `lock.progress`); after `case`, the anti-tamper test (a failure sets `alarm`, a GM-only log line and the `alarm`
   sfx for the GM). `sequence` / `passkey`: the device's dice against the maglock's, both rolled by the server, the
   maglock's roll GM-only. The `wireless` switch (default on) adds the wireless bonuses (autopicker dice, +1 Rating).
6. **Success**: `setDoorState(…, 'closed')`, the log « 🔓 {actor} opens the lock of {door} ». Otherwise
   « {actor} — {step} ({door}): {result} ». `gmOnly` when the user is a hidden NPC. Players never get `alarm` nor the
   tripped anti-tamper in the reply; the GM gets `netHits` of opposed tests.

« Forge a keycard » (`gear/use` on a Keycard Copier, out of combat): needs a Hardware Tool Kit within reach
(`isHardwareKit`), Hardware + LOG [Mental] (2); with 2 hits the actor gets « Forged keycard (Rating n) », n = the
copier's Rating (`forgedKeycardItem`), which `passkey` accepts.

Test hook: `SR_GEAR_TEST=1` enables `gear/testDice { rolls: faces[][] }` (loaded dice, one list per roll).

## UI

- Inventory rows (`tab-inventory.tsx`): « 4/6 uses » for items with `maxUses`; `GearUseButton` « Use ▾ » (owner or GM,
  item within reach) = a native select of the item's actions plus « Restock » when `uses < max` (GM: « Restock
  without supplies »). Restock is sent at once; an action opens `GearUseDialog`.
- `GearUseDialog`: the cost chip (« Simple Action · Use simple device »), quantity / uses and supplies, 📖 reference,
  the target (yourself, the targeted token `ui.targetTokenId`, the adjacent tokens; hidden for `self` actions),
  modifier and Edge for actions that roll, then the result (dice, message).
- Combat dock (`CombatDock.tsx`): `GearDockMenu` « Gear ▾ » on the acting (or holding) entry, owner or GM, grouped by
  item, same choices.
- Devices: « On / Off » badge on the row (`DeviceBadge`); the menu says « Switch on » / « Switch off » (« Wireless
  on / off » for a biomonitor), plus « Re-aim » for a directional jammer that is on. The dialog asks for the aimed point
  of a directional jammer and shows the headjammer's removal test (Hardware + LOG or Locksmith + AGI (8, 1 Complex)
  extended; on oneself Escape Artist + AGI (4)). The map draws the zones (`renderer.drawCombatMarks`, `zones`),
  the Matrix cockpit shows « Jammed +n ».
