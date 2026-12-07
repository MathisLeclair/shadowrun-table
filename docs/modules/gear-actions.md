# Gear actions: what items do

What an inventory item can DO: restock a medkit, First Aid / Medicine with it ([healing](healing.md)), take a drug, apply a
slap patch, load and inject a syringe (timed effects in `actor.effects`), bypass door locks (`gear/lock`), forge a
keycard, switch devices on and off (jammers, white noise generator, biomonitor). Definitions in `shared/gear-actions.ts`
(pure, shared by the server and the sheet);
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
| the ten SR5 drugs (`drug:<id>`) | `shared/drugs.ts` `DRUGS` | « Take a dose » (`kind: 'drug'`) | — |
| Stim, Tranq, Trauma, Antidote patches | `320bd9e3…`, `5e4f9fdf…`, `5de1956f…`, `47e12d78…` | « Apply » (`kind: 'patch'`) | — |
| Chem patch, Disposable Syringe | `d1c0cab8…`, `6cf42a40…` | « Load a dose », « Apply » / « Inject » (`kind: 'inject'`) | — |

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
   attack », except for patches and loaded patches / syringes: they become a melee touch attack (« Unwilling target »
   below). The GM may target anyone. Map: `mapId`, else the fight's, else the shown one.
5. `inCombat: false` while the user is in the running fight → refused.
6. **Cost** (in combat only): `recordAction(ctx, { actorId }, { type: cost, label: { t: '{action} ({item})' }, auto })`;
   over-budget actions are kept and flagged (`spent.over`), as for reloads.
7. **Handler** by `kind` (`HANDLERS`): `consume` and `restock` live in `35-gear`; the healing kinds (`firstAid`,
   `stabilize`, `medicine` on the medkit rows) are registered by `34-heal` with `registerGearHandler(kind, handler,
   check)` — `check` runs before the charge is taken, since a refusal does not roll the state back
   ([healing](healing.md)); `drug`, `patch` and `inject` are registered the same way in `35-gear` (below); devices come with #61. A handler gets `GearUseContext` and returns `{ message?, roll?, …data }`.
8. **Log**: `kind: 'combat'` in a fight, else `'system'` (a roll keeps its own `'roll'` entry): `{actor} uses {item}`
   / `… on {target}`, with `: {result}` when the handler returns a message. Items named with `biName(item)`. `gmOnly`
   when the user is a hidden NPC (hidden sheet, token or tracker entry).

Generic `consume`: `qty − 1` and « {n} left — 📖 {ref} » with the item's `source` / `page` (e.g. Ank’Lay’s Hurlg, CF p.
181). The effects are the GM's: drugs with rules have their own row (« Drugs » below), the others get the GM's custom
effect form (`gear/addEffect`).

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

## Timed effects (`actor.effects`)

Drugs, slap patches, crashes and the GM's custom effects. `35-gear` is their only writer; the engine is
`server/lib/gear-effects.ts` (used only by `35-gear`). Type `ActiveEffect` (`shared/types.ts`):
`{ id, kind: 'drug'|'patch'|'crash'|'custom', defId ('jazz', 'jazz:crash', 'stimPatch', 'custom'), name: BiName, source,
page, effects: [{ type, target?, value }], bonus?, phase: 'onset'|'active', until, duration: { ms? | days? }, then?,
onEnd?: { stun }, noRest?, astral?, notes?, byActorId?, ts }`.

- **Modifiers**: `collectModifiers` reads them as the source list `effects` while `phase: 'active'` (types `limit`,
  `allTests`, `skill`, `skillCategory`, `monitor` (`thresholdOffset` = High Pain Tolerance), `stat` (`toxinResist`), `info`).
  `attribute` and `initiativeDice` are **baked** when the effect becomes active (`actor.augmented`, `actor.initiative`;
  the dice change really made, within 1-5, is recorded in `effect.bonus`, which `settleBaked` reads) and taken back off when
  it ends. `stat sustainedPenalty` (Psyche) turns the −2 per sustained spell into −1. `setTo` in a definition (Novacoke's
  crash: CHA and WIL at 1) becomes the change it makes at that moment.
- **Time**: `until` is `{ ts }` out of combat (real time, like afflictions), `{ paused: msLeft }` while a
  fight runs, `{ day }` (against `training.daysElapsed`) for a day or more. Combat hooks: `start` sweeps then turns every
  `{ ts }` into `{ paused }`; each `newTurn` takes 3 000 ms off (a Combat Turn is 3 s, SR5 p. 49) then sweeps; `end`
  (fired by `combat/end`) turns them back into `{ ts: now + msLeft }`. A downtime hook (`training/advanceDays`, run before
  natural recovery) ends every `ts` / `paused` effect, crash included, and counts the `day` ones (with `actorIds` the
  calendar does not move: their `day` effects are brought closer).
  The GM advancing the campaign clock (`clock/advance`, a time hook with `source: 'clock'`, [clock](clock.md#time-hooks))
  brings every `ts` / `paused` effect that many seconds closer (`shiftEffects`), then sweeps; the clock moving at the end of
  a fight or for downtime does not (already counted).
- **`sweepEffects(ctx)`** runs at each `gear/*` action, each combat hook and each day advance; the sheet also sends
  `gear/sweep` when a card's time ran out. It moves `onset` → `active` (bonus baked, `until` from the duration) and ends
  what ran out: bonus off, `onEnd.stun` unresisted (`applyDamage`), `then` started for the same duration (from the real
  end time out of combat), a log line. Deepweed's `astral`: `effectHooks.astral` (47-magic) puts an Awakened user in
  astral perception and back.

Actions:
- `gear/endEffect { actorId, effectId, crash? }` (owner or GM): « wears off now ». The GM may pass `crash: false` (no
  crash, no Stun).
- `gear/addEffect { actorId, name, minutes | days, effects: [{ type: 'limit'|'allTests'|'skill'|'monitor'|'attribute'|
  'initiativeDice', target?, value }], onEndStun?, notes? }` (GM) → `{ effectId }`: kind `custom`, validated (limits,
  attributes, monitors, ±12).
- `gear/addictionTest { actorId, defId, modifier? }` (GM) → `{ tests: [{ kind, hits, threshold, passed }], failed }`:
  LOG + WIL (psychological) and / or BOD + WIL (physiological) against the threshold (SR5 p. 414), logged.
- `gear/sweep` (anyone) → `{ changed }`.
- Test hook (`SR_GEAR_TEST=1`): `gear/testTime { ms }` moves every effect's clock forward, then sweeps.

## Drugs

One `GEAR_USES` row per drug of `shared/drugs.ts` (`DRUGS`, keyed by catalog id, names for Foundry imports), action
« Take a dose » (`DRUG_ACTION`: `kind: 'drug'`, Simple, Use Simple Device SR5 p. 166, `selfOrTouch`, `consume: 'qty'`).
The handler starts the effect: duration from the target's BOD (`10 × 1D6` minutes through the dice), `speedMs` onset,
`then: '<id>:crash'`, `onEnd.stun`, Deepweed's astral perception and Psyche's sustained spells for Awakened users only.
A second dose of a drug already running is refused for players (« only the GM can give another dose »), allowed for the
GM. Each dose updates `actor.substanceUse[defId] = { doses, lastDay }` (stripped from the players' view) and writes a
GM-only reminder « Addiction {rating} / threshold {threshold}, {type}: a test every {weeks} weeks of use (SR5 p. 414) ».
Drugs without data keep « Use one » and the GM's custom effect form. Rules and the drug table: [rules/drugs.md](../rules/drugs.md).

## Slap patches and syringes

Rows `stimPatch`, `tranqPatch`, `traumaPatch`, `antidotePatch` (`PATCH_ACTION` « Apply », `kind: 'patch'`, Simple,
`selfOrTouch`, `consume: 'qty'`), `chemPatch` and `syringe` (« Load a dose » `LOAD_ACTION` + « Apply » / « Inject »,
`kind: 'inject'`). SR5 pp. 450-451:
- **Stim**: `healDamage(S, Rating)`, then an effect of Rating × 10 min with `onEnd.stun = Rating + 1` and `noRest`
  (34-heal's natural recovery skips the actor while it runs). Counted for addiction (2 / 1).
- **Tranq**: the target rolls BOD alone (`performRoll attr: 'BOD'`, no wounds, no limit, rolled for the target) and takes
  Rating − hits Stun.
- **Trauma**: refused unless the target is bleeding out; `gearHooks.stabilize` (34-heal's `stabilize()`): wireless switch
  on (default, `options.wireless`) → stabilized at once, else BOD + LOG [Mental] (3).
- **Antidote**: an effect `{ type: 'stat', target: 'toxinResist', value: Rating }` for 20 minutes, read by `poolModifiers`
  on `test: 'toxinResist'` (33-attacks `doToxin`).
- **Chem patch / Disposable Syringe**: « Load » (`options.sourceGearId`: a carried Toxins or Drugs item, `qty − 1`) sets
  `gear.loaded = { catalogId, name, nameEn?, nameFr? }` (written only by `35-gear`); « Apply / Inject » takes one unit,
  clears `loaded` and gives the drug's effect, or a `toxin` attack on the target (`33-attacks addToxinAttack`, resolved by
  its Toxin Resistance Test) for an injection toxin of `TOXINS` (Narcoject, Gamma-Scopolamine), else « its effects are the
  GM's ».

**Unwilling target** (SR5 p. 451): a patch or a loaded patch / syringe used on a hostile target (its token disposition,
else the NPC's, unless the user is hostile too) or on a target the GM marks unwilling (`options.unwilling`) becomes a
melee touch attack: Unarmed Combat + AGI [Physical], a Complex Action (`attack: true`), a `melee` attack with `noDamage`
and `onHit = { kind: 'gear', actorId, gearId, actionId, options? }` resolved through `attack/defend` / `attack/auto` /
`attack/resolve`. On a hit, `33-attacks` runs `attackHitHooks` (registered by `35-gear`, no import cycle): the item's
charge is taken then, its check and handler run, the use is logged; a refusal is logged instead. A miss uses nothing.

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

Test hook: `SR_GEAR_TEST=1` enables `gear/testDice { rolls: faces[][] }` (loaded dice, one list per roll: lock tests,
drug durations, the tranq patch's Body roll, the touch attack, the addiction test) and `gear/testTime { ms }`.

## UI

- Inventory rows (`tab-inventory.tsx`): « 4/6 uses » for items with `maxUses`; `GearUseButton` « Use ▾ » (owner or GM,
  item within reach) = a native select of the item's actions plus « Restock » when `uses < max` (GM: « Restock
  without supplies »). Restock is sent at once; an action opens `GearUseDialog`.
- `GearUseDialog`: the cost chip (« Simple Action · Use simple device »), quantity / uses and supplies, 📖 reference,
  the target (yourself, the targeted token `ui.targetTokenId`, the adjacent tokens; hidden for `self` actions),
  modifier and Edge for actions that roll, then the result (dice, message).
- Combat dock (`CombatDock.tsx`): `GearDockMenu` « Gear ▾ » on the acting (or holding) entry, owner or GM, grouped by
  item, same choices; `EffectIcons` shows an icon per running effect on the entry (owner / GM), its name, time and
  modifiers in the tooltip.
- `GearUseDialog` for drugs and patches: « Load a dose » picks a carried Toxins / Drugs item; the trauma patch has a
  wireless switch; on someone else, the modifier and Edge of a possible touch attack, and the GM's « Unwilling target »
  switch; the loaded dose is shown.
- Sheet, Combat tab (`client/modules/sheet/effects.tsx` + `effects.css`): « Effects » next to the afflictions, one
  card per effect (name, 📖, « takes effect in 10 min » / « ~38 min » / « 3 days » / « paused: combat », modifier chips,
  crash preview and Stun, notes, ✕ = `gear/endEffect`; GM ⊘ = without crash). GM: « + Effect » (custom effect form)
  and « Addiction test » (substance, modifier).
- Devices: « On / Off » badge on the row (`DeviceBadge`); the menu says « Switch on » / « Switch off » (« Wireless
  on / off » for a biomonitor), plus « Re-aim » for a directional jammer that is on. The dialog asks for the aimed point
  of a directional jammer and shows the headjammer's removal test (Hardware + LOG or Locksmith + AGI (8, 1 Complex)
  extended; on oneself Escape Artist + AGI (4)). The map draws the zones (`renderer.drawCombatMarks`, `zones`),
  the Matrix cockpit shows « Jammed +n ».
