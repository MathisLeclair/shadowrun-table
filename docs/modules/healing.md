# Healing and recovery (`34-heal`)

First Aid, Medicine, stabilization and bleeding out, natural recovery when days pass, and the Heal / Stabilize spells.
Rules with their pages: [rules/healing.md](../rules/healing.md). Server: `server/modules/34-heal.ts` (`name: 'heal'`),
pure rules: `shared/healing.ts`, downtime hooks: `server/lib/downtime.ts`. Client: `client/modules/sheet/HealDialog.tsx`,
`HealBadges.tsx`, `heal.css`. Tests: `tools/test-healing.ts` (port 3466).

Every healed box goes through `healDamage(ctx, actor, n, 'P'|'S', { source?, silent? })` (exported by `10-characters.ts`
next to `applyDamage`): Physical heals overflow first, then the health markers (`syncHealth`), the `heal` sound and a log
line (`silent`: the caller logs the result). `actor/heal` (the owner / GM manual button) calls it too
([characters](characters.md#actions)).

## State

`actor.treatment` (`Treatment` in `shared/types.ts`), written only by `34-heal`:

| field | meaning |
|---|---|
| `set`, `day` | wound set number and the `training.daysElapsed` it started (First Aid window) |
| `firstAid` | First Aid given on this set (once per set) |
| `magicHeal` | healed by the Heal spell (First Aid refused afterwards, a second Heal too) |
| `medicine` | `{ dice, byName, byActorId?, unattended? }`: the Medicine hits, added to every recovery roll of the set |
| `stabilized`, `stabilizeTries` | stabilization done; attempts so far (−2 per earlier one) |
| `bleedTurns` | Combat Turns since the last bleeding box |
| `skipDays` | rest days lost to recovery glitches |
| `saviorTurns` | Combat Turns left of a Savior Medkit's nanites (a stabilization test every minute) |

- A damage hook (`damageHooks` of `10-characters`) creates the record when an actor takes damage; damage after a
  treatment flag (`firstAid`, `magicHeal`, `medicine`, `stabilized`) starts a new set `{ set: set + 1, day: now }`; more
  overflow clears `stabilized`. A bleeding box and a treatment's own critical glitch (`applyDamage(…, { cause })`) stay in
  the same set.
- The record is deleted when every track is back at 0 (`healDamage`, recovery, `actor/heal all`).
- Players see their own record only (the characters filter drops it from other PCs).
- `state.heal.settings.npcRecovery`: NPCs also recover when days pass (default: PCs only).

## Actions

All tests go through `performRoll` with trusted `internal.bonus` lines (the Healing Modifiers table: conditions, supplies,
remote, uncooperative, Awakened / Emerged patient, implants) and the healer's wound modifiers. With a `gearId` the action
runs through the medkit row of `gear/use` ([gear-actions](gear-actions.md)): reach, the use taken, target (self or an
adjacent token), the combat cost. The rule checks run first (`registerGearHandler(kind, handler, check)`), so a refused
test takes nothing. Without a medkit the same target / cost checks are done in `34-heal`.

| action | payload → result |
|---|---|
| `heal/firstAid` | `{ actorId, targetActorId, gearId, type?: 'P'\|'S', conditions, improvised?, remote?, uncooperative?, fullBodyArmor?, modifier?, explode?, rollConditions?, force? (GM), unattended? }` → `{ actionId, result: { hits, net, boxes, glitch, message }, spent? }` |
| `heal/medicine` | `{ actorId, targetActorId, gearId?, conditions, …, unattended? }` → `{ result: { hits, dice, message } }`; refused in combat |
| `heal/stabilize` | `{ actorId, targetActorId, gearId?, skill: 'first_aid'\|'medicine', conditions, …, unattended? }` → `{ result: { hits, stabilized, message } }` |
| `heal/bleed` (GM) | `{ actorId }`: one bleeding box now (outside combat there is no clock) |
| `heal/rest` (GM) | `{ actorId, days }` → `HealLogInfo`: natural recovery for one actor without moving the calendar |
| `heal/clearMedicine` (GM) | `{ actorId }`: the doctor stopped tending the patient |
| `heal/settings` (GM) | `{ npcRecovery? }` |
| `heal/testDice` | test hook (`SR_HEAL_TEST=1`): `{ faces: number[] }` loads every healing die, cycled |

`unattended` (First Aid, stabilization, Medicine): a wireless medkit with uses left runs the test alone, `medkitAloneRoll` =
Rating × 2 [Rating] as a base pool (no healer skill, modifiers or wounds; `remote` ignored), checked by `aloneCheck` before
the use is taken ([rules](../rules/healing.md#medkit-sr5-pp-208-450)).

`conditions` is the healing condition (`good` · `average` · `poor` · `bad` · `terrible`; default `poor`, `bad` in a
fight). The roll's modifier switches go in `rollConditions` (`gear/use`: `conditions`). The medkit used is switched on
(`active: true`) and the actor's other medkits off, so its catalog effects (+Rating Mental limit, wireless +Rating dice)
count through `actorModifiers`; its `wireless` switch is on unless the GM turned the medkit's wireless off. In combat a
medkit that was not on yet records an extra « Apply medkit » Complex Action (flagged when over budget, never refused).

Exports for other modules: `stabilize(ctx, patient, { pool?, limit?, auto?, source?, note? })` (the trauma patch of #60
and the Stabilize spell), `healSpellKind(spell)`, `checkMagicHeal`, `checkMagicStabilize`, `magicHeal(ctx, caster,
target, hits)`, `magicStabilize`.

## Hooks

- **Bleeding out**: a `combatHooks` `newTurn` hook counts `bleedTurns` for every actor of the fight with overflow who is
  not stabilized, and adds a box (`applyDamage(1, 'P', { cause: 'bleed' })`, logged) every BOD × 20 Combat Turns. The
  Savior Medkit's nanites roll a stabilization test (12 dice [6]) every 20 turns for 100 turns.
- **Natural recovery**: `downtimeHooks` (`server/lib/downtime.ts`) — `training/advanceDays` runs them after its jobs
  (`{ recover: false }` when « Rest and recover » is unticked). For each PC (NPCs with `npcRecovery`), not retired, in
  `actorIds` or all, alive and wounded: `recoveryPlan()` (day by day, rolls from `rollDice`-like loaded or random dice),
  then the condition and one log entry « 🩹 {name} rests {days}: −{s} Stun, −{p} Physical » with `entry.heal`
  (`HealLogInfo`: the rolls, at most 60 kept). NPC entries are `gmOnly`. A patient bleeding out who is not stabilized
  does not heal and gets a log reminder.
- **Magic** (`47-magic`, `magic/cast`): Heal and Stabilize are matched by catalog id (Heal `c09e8bb5-…`, Stabilize
  `6f9b1dd2-…`), else by English / French name. The healing checks run before the cast (no drain for a refused cast);
  after a cast with hits, Heal calls `magicHeal` (Physical boxes = hits) and Stabilize `magicStabilize`. Health spells
  (catalog descriptor « Essence ») get a trusted pool line = target Essence − 6, rounded up, inside `castSpell`.

## UI

- `HealDialog` (opened from « Treat » on the condition monitor, the medkit's « Use ▾ » menu and the combat dock's
  « Gear ▾ » menu): patient (yourself, the targeted token, adjacent tokens), test (First Aid / Stabilize / Medicine,
  refused ones disabled with the reason), medkit with its uses, conditions, damage track, the switches (improvised,
  remote, uncooperative, unattended, the GM's « ignore the one-hour window »), the automatic lines preview, modifier,
  Edge, then the result.
- `HealthBadges` under the condition monitors (summary tab): « Bleeding out: +1 box every {n} min » (red, GM « Bleed »
  button), « Stabilized », « First Aid done », « Healed by magic », « Medicine +n dice » (GM « Stop care »), rest days
  lost, and « Treat ».
- GM Downtime panel (training): « Rest and recover » switch, on by default.
