# Attacks (targeted attacks, grenades, blasts, toxins)

| | |
|---|---|
| server | `server/modules/33-attacks.ts` (owner of `state.attacks`) |
| shared | `shared/combat.ts` (range bands, scatter, blast, special actions, defense options) |
| client | `client/modules/combat/AttackTray.tsx` (global) + `attack-common.ts`; RollDialog; map overlays (`renderer.drawCombatMarks`) |
| tests | `node tools/test-attacks.ts` (port 3291, `SR_TEST_PORT` overrides), `node tools/test-group-attack.ts` (port 3327) |

Targeted attacks resolved step by step. Every roll goes through the characters module's `performRoll(ctx, payload,
internal)` ([dice.md](dice.md)) and the damage through `applyDamage(ctx, actor, n, type)` (body of `actor/damage`).
Initiative costs: `spendInitiative(ctx, actorId, cost, label)` (combat module). The SR5 rules applied (range,
environment, scatter, blast, toxins, defense, soak, recoil): [rules/combat.md](../rules/combat.md); recoil and bipods:
[rules/combat.md](../rules/combat.md#recoil-sr5-p-175-176).

> Combat spells (kind `'spell'`) are created by the magic module after a cast: see [magic.md](magic.md#combat-spells-attacks).
> A resistance roll left with no dice (a badly wounded target) counts as 0 hits instead of blocking the spell.

## State

Types `AttacksState`, `Attack`, `Blast`, `AttackTurnRecord`, `AttacksView` in types.ts.
- `attacks.list`: newest first, max 60. `Attack.status`: 'defense'|'soak'|'missed'|'done'|'cancelled'; `dv: null` = no
  damage code; `kind`: 'ranged'|'melee'|'blast'|'toxin'.
- `attacks.blasts` (max 12): landing cell `x, y` (may be fractional), `meters` (scatter), `dir: [d6, d6]`, `dist:
  [d6…]`, `falloff | radius`, `reach` (m), `hits: [{ actorId, tokenId, name, dv, meters, attackId }]`; record fields
  `effect`, `until` ({ round: 'startedAt:round' } | { combat: startedAt } | { ts }), `toxinId`.
- `attacks.turn: { [actorId]: { key: combatTurnKey, defended, boosts: [defense option ids paid for the turn], once:
  [action ids] } }` — GM only.
- `actor.afflictions: [{ id, kind, source, sourceEn, ts, until, nextAction?, value?, count?, weaponId?, holdId? }]`
  (characters' actors); `nextAction` (Dirty Trick, Disarm's shaken grip) ends after the actor's next action test
  (10-characters `performRoll`). `value` = dice that vary (Entanglement, Disarm, Weak Side), `count` = paired organs / arms,
  `holdId` = the entanglement it ends with. Dice: `afflictionDice()` (shared/combat.ts), read by shared/modifiers.ts.
- `attacks.holds: [Hold]` grapples and restraints in progress (subdue / clinch / entangle / pin, holder, held, net hits,
  `shortfall` of a failed Break Free from a pin); `attacks.calledShots?: [ids]` the called shots at characters the GM allows
  (absent = all). `attacks.openings: [Opening]` a Feint's defense penalty / a failed Disarm's +2, used by the next attack
  between the two (players see their characters' own). Players see the holds between visible characters.
- Attack fields of called shots / grapples: `calledShot` (a `CALLED_SHOTS` id for a character, a `VEHICLE_CALLED_SHOTS` id
  with `vehicle`), `glitch: 'glitch'|'critical'`, `gel`, `split: { P, S }`, `knockdown`, `superior`, `location` /
  `wantEffects` / `hitEffects` / `piercing` (Specific Target), `breakWhat` (Break Weapon), `feint` (the Feint used up),
  `shotEase` (technique lines), `bodyOnly` (an ammo shot soaked with Body alone), `upTheAnte` / `hitTheSpot` (Specific Target
  with AV / assault cannon / stun rounds), `multi: { index, of }` (Multiple Attacks).
- Dropped items (Blast Out of Hands, its ammo versions, Broken Grip, That Hit the Spot!): a `text` drawing « ⚔ weapon » on the
  attack's map (`map.drawings`, by `'gm'`, party layer — GM layer for a hidden fight), within `MAX_MAP_DRAWINGS`.

## Actions

- `attack/roll` (any, owner of the attacker): the `dice/roll` payload + `{ targetTokenId? | targetActorId?, point?: { x,
  y }, actionId?, profileId? (launcher round: a « Minigrenade: … » sheet profile id or a `MINIGRENADES` catalog id),
  mapId? (GM) }`.
  - Grenade launcher: the round fired gives DV / AP / blast (`launcherRounds`: sheet profiles, then the catalog
    minigrenades the sheet does not list, the one matching `ammoKind` first); without `profileId` the loaded or first
    sheet round, none → refused (« Choisis la minigrenade tirée »).
  - Ranged weapon + attacker token on the map → range / environment modifier line.
  - Ranged attack at a character's token, both tokens on the map (not blasts, vehicles or test actions): `Attack.cover =
    { level: 'none'|'partial'|'good', los, obscured, reason }` from `coverBetween` (target prone = token status « à
    terre »); `los: false` → Blind Fire (`environmentFor({ blind })`), see [rules/combat.md](../rules/combat.md#defense-sr5-p-188).
    Combat spells (47-magic → `addSpellAttack`) get no cover.
  - Natural attack (`weapon.natural`, a spirit's powers — [magic.md](magic.md)): `Attack.natural = { power, element }`;
    refused while the spirit is not materialized. Elemental Attack range bands come from `natural.rangeStep` (range class
    `natural` of `rangeFor`).
  - Special action (`COMBAT_ACTIONS`): unlocked by a quality / power / martial art technique of the same name (French,
    English, or the « English name · BOOK page » notes of Foundry imports — `unlockNames`; the GM may use any), dice /
    DV / AP / reach, fewer rounds (Double Tap…), Edge and initiative costs paid after the roll, `once` per Combat Turn.
  - Area weapon + point (or the target token's cell) → scatter, then a `soak` attack for each token with a sheet in
    reach of the blast; gas → a `toxin` attack per token in the cloud. Otherwise: a `defense` attack (0 hits =
    `missed`). Returns the roll + `attackId` / `blast`.
  - Called shot at a character `{ calledShot }` (SR5 p. 195-196, [rules](../rules/combat.md#called-shots-at-characters-sr5-p-195-196)):
    refused when `calledShotBlock` says so (melee only, Unarmed Combat, a whip / chain / rope, a bow or throwing weapon, Stun
    weapon, martial art training for players — `calledShotUnlocked` —, Reversal only against the holder, out of combat, the
    table's list), with the « Called Shot » action, an area weapon or a test action; Splitting the Damage needs armor above
    the AP; Specific Target needs `location` (a `HIT_LOCATIONS` id) and takes `effects` (wanted ones, in order); Break
    Weapon takes `breakWhat: 'accuracy'|'reach'`. Dice lines: `calledShotLines` (the shot's or the location's modifier, a
    +1 line per technique that lowers it), a Free Action `call-shot` on the tracker. Trick Shot: no attack, a log line.
    Superior Position +2 when the attacker holds the target; a Feint opening on the target sets `atk.feint`; a failed Disarm's
    opening adds « Failed disarm +2 »; Broken Grip −1 per arm on Subduing / Clinch.
  - Ammo-specific called shots (`CALLED_SHOTS` with `ammo`, R&G p. 116-118): only with that ammunition loaded
    (`ammoTypesOf(weapon.ammoKind)`); their `dvLimit` caps the modified DV at the defense (0 = no damage); Bulls-Eye needs a
    burst and multiplies the AP; `fx` effects apply on a hit (`applyAmmoShot`).
  - Push / Shove / Sacrifice Move / Throw Person / Sacrifice Throw (`move`): Unarmed Combat only, a character target, the throws
    from the attacker's grapple on it, no Push from a grapple; Yielding Force (Throw) +1. After the defense — and after a roll
    with no hit — `resolveMove` moves the token (`pushLanding`), sets prone, ends or keeps the hold, adds the throw's soak attack.
  - Multiple Attacks `{ targets: [tokenIds] }` (2+, at most half the weapon's skill; no area / vehicle weapon, no called shot,
    no special action but Charge / Herding): `rollMultiple` checks every target, then `rollAttack` once per target with
    `multi` → `performRoll`'s `split` (the share of the pool; Edge spent once), costs and tracker counted once with the Free
    Action « Multiple attacks ». Reply: the first roll + `multi: [{ attackId, targetName, hits, pool, dice, … }]`.
  - `actionId: 'escape'` `{ holdId? }`: only for a held character (the named hold, else its grapple first); the test follows
    the hold (`escapeTestOf`: Unarmed Combat + STR, Escape Artist + AGI, BOD + STR Simple); hits ≥ the hold's net hits end it
    (`escaped` in the reply). `actionId: 'reversal'` (interrupt, −7 Initiative): hits ≥ the grapple's net hits (Defiant
    Dance −1 against a subdue hold) swap it (`reversed`).
- A defense or soak test left with no dice is an automatic failure: 0 hits, and the attack goes on (`RollInternal.zeroOk`).
- `attack/defend` (owner of the target, GM for NPCs) `{ attackId, options: ['dodge'|'parry'|'block'|'full'|'agile'|
  'acrobatic'|'perceptive'|'pretty'], situations: ['cover-partial'|'cover-good'|'running'|'prone'|'in-melee'|'vehicle'],
  modifier, explode }`: net ≤ 0 → `missed` (net 0 with a cover chip: « the shot hits the cover » log note); no damage
  code → `done`; else `soak` with DV + net hits. Defense prefill: `coverSituation(atk.cover, target token status)`
  (shared/combat.ts) — the cover chip is ticked by default when the target took cover (« à couvert ») or is prone at
  20 m+; « running » (or « sprinting ») is ticked while the target runs (`isRunning`, shared/running.ts), « prone » when its
  token is prone and the attack is melee or from 5 m or less (`proneSituation`), and a Dodge / Parry / Block paid from the tracker
  (`turn.prepaid`) is ticked, at no cost; the client sends the chips as usual (the
  defender may untick them). A hit by a
  natural attack logs its element (SR5 170-171) and Engulf's follow-up rule; a melee hit on a materialized critter with
  Energy Aura adds a `soak` attack against the attacker (DV MAG × 2, AP −MAG, « Energy Aura », SR5 396).
  After the defense: the called shot's effect on a hit (`applyCharacterShot`: Break Weapon's barrier roll, Disarm, Entanglement,
  Feint, Pin, Reversal…), a failed Disarm's opening, a glitched Knock Down (`knockDownGlitch`), Subduing / Clinch holds
  (`resolveGrapple`). A pinned defender gets −2 (`defenseLines({ pinned })`), a Weak Side −1/−2 against melee. Specific Target:
  the DV is the location's cap, net hits not added.
- `attack/soak` `{ attackId, modifier, explode }`; a `toxin` attack's soak is the Toxin Resistance Test. Splitting the Damage
  splits the boxes; then the knockdown check (`checkKnockdown`, also after direct spells and `attack/resolve`), then the
  Specific Target effects when the target took damage (`applyHitEffects`: the target's reflex tests — attributes and wound
  modifier only — and the afflictions).
- `attack/grapple { holdId, op: 'damage'|'release'|'rip' }`: the holder's owner or the GM: Stun DV = STR soak attack (subdue
  holds; a Complex Action counted), or let go (a pin only by the GM); the pinned character's owner or the GM: `rip` (a Free
  Action, net hits + shortfall unresisted Physical boxes). `attack/settings { calledShots: [ids] | null }` (GM).
- Hooks: `actionHooks` (server/lib/combat-actions.ts) — Bleedout costs 1P for each action the tracker records but First Aid
  (`actionId: 'firstAid'`); `recordAction` flags a Complex Action of a Winded character. 34-heal: First Aid with 4+ hits
  ends Bleedout. 30-combat: a Buckled character can't Stand Up.
- Test hook: `SR_ATTACK_TEST=1` enables `attack/testDice { rolls: [[faces]…] }`: the next attack / defense / soak rolls of
  this module use these dice (one list per roll, cycled).
- `attack/group` (GM) `{ attackers: [{ actorId, weaponId?, fireMode? }], targetTokenId? | targetActorId?, mapId?, resolve?, endTurns? }`:
  see [Group attack](#group-attack).
- GM: `attack/auto` (defense then soak without options, the cover situation of `coverSituation` ticked), `attack/resolve { outcome: 'missed'|'damage', amount, type }`,
  `attack/clear { all?, blasts? }`, `attack/removeBlast` (also in the GM's cell menu), `attack/removeAffliction {
  actorId, afflictionId }`; attacker or GM: `attack/cancel`.
- `pruneExpired` (shared/combat.ts) drops ran-out blasts and afflictions at each attack, new Combat Turn and combat end;
  the sheet's Combat tab lists the afflictions (GM ✕).

## Second Chance

`dice/secondChance` ([dice.md](dice.md)) on a roll of an attack (SR5 p. 56; the book sets no time limit, a glitch stays a glitch). The attack is
found by `attackLogId` / `defenseLogId` / `soakLogId`: a casting roll moves every target's attack.
- Attack roll: before the defense, `hits` follows; a `missed` attack with no defense rolled goes back to `defense`. After the defense, the
  outcome is worked out again with the new hits (an avoided attack can hit).
- Defense roll, before the soak: `defenseHits`, `net` and `modifiedDv` again with the same DV limits, `missed` at net ≤ 0. Same code as the
  first time: `settleDefense`, `settleVehicleDefense`, `settleAstralDefense`, `settleSpellResistance`.
- Refused before the Edge point is spent (`secondChanceChecks`), since nothing is taken back: damage rolled or dealt (the soak roll itself and a
  direct spell's resistance included), a GM ruling, a cleared or cancelled attack, a blast that has landed, a defense that already avoided
  the attack, and effects applied at the defense or at the miss (`effectsApplied`: called shots other than the damage ones, grapples,
  pushes and throws, touch attacks, rams, Energy Aura). A new effect applied there must be added to `effectsApplied`.
- A combat spell cast with no hit leaves `missed` attacks (not in the reply's `attackIds`), so the casting roll can be rerolled too.
- Not linked to an attack, so only the log changes: Escape, Reversal (the special action) and Trick Shot rolls.

## Group attack

The GM sends several NPCs at one target in one click. SR5 has no mob roll: each NPC makes its own `rollAttack`, one after the
other, so range, cover, ammunition, recoil, the action counter and the target's −1 per previous defense apply as usual.
- Plan: `client/modules/combat/group-plan.ts` (pure, used by the dialog and the server). `groupOptions(actor, { meters, adjacent })`
  lists the ready weapons and their fire modes, best first: (pool + range − 3 for a gun in melee) / 3 + DV, the weapon's first mode.
  No area weapon, no mounted weapon, no suppressive fire. Blocked ones come last with the reason (out of range, magazine empty…).
  `groupRow` adds who can't attack (`block`: down, no usable weapon, a player character) and who is left out by default but can be
  ticked (`warn`: already acted this pass, no Initiative left, no line of sight).
- Server: at most `MAX_GROUP` (30) attackers; without `weaponId` the plan's first weapon. An NPC that can't attack is skipped with its
  reason, the others go on. Returns `{ attacks: [{ id, attackerId, status }], skipped: [{ actorId, name, reason }] }`.
  `resolve`: defense and soak at once without options (as `attack/auto`), stopping once the target drops, plus a summary log line.
  Otherwise each attack waits for its defense. `endTurns`: the attackers' tracker entries are marked `acted`, except the current one.
- Client: `GroupAttack.tsx` (global, `openGroupAttack({ mapId, tokenIds, target })`), from the map (menu of a multiple selection
  « Group attack… », menu of a token « Attacked by a group… », target banner) and ⚔ in the initiative dock. Without a selection: the
  NPCs of the other side. `resolve` is off by default against a player's character, on against an NPC.

## Vehicles

A target token with `vehicleId` makes a vehicle attack (`Attack.vehicle`): vehicle defense and soak, damage to the
vehicle's monitor, a jumped-in rigger's biofeedback (`Attack.feedback`); blasts hit vehicle tokens; a mounted weapon
(`weapon.vehicleId`) fires with Gunnery from its vehicle's token. Rules and actions: [vehicles](vehicles.md).

Passengers ([vehicles](vehicles.md#interiors)): `attack/roll { targetTokenId: <vehicle token>, passengerId }` shoots someone
aboard; a target aboard another interior than the attacker gets `Attack.passenger { ownerId, vehicleId, name, armor, moving }`
(defense lines from `passengerDefenseLines`, the vehicle's Armor added on the soak through `internal.extraArmor`). An
attacker aboard fires from the vehicle's token (range, line of sight), −2 with a handheld weapon in a chase. `attack/defend`
takes `vehicleArmor` with the manual « passenger » situation (`Attack.passenger.manual`).

## Views and client

- Player view: no attack on a hidden NPC, a hidden attacker's name is `?`, blasts of the shown map only, `myTurn` =
  their characters' turn record.
- Client: `ui.targetTokenId` (players: click another token; everyone: token menu « Cibler »), `ui.aimPoint` (cell menu
  « Viser ce point »); the map draws `scene.combatMarks` (reticle, aimed point + blast preview ring, attack arrows,
  blasts with DV rings — `renderer.drawCombatMarks`) and a target banner with « Attaquer » (RollDialog). RollDialog:
  « Action » / « Cible » / « Munition » / « Called shot » for weapon attacks → `attack/roll`. The sheet's Combat tab lists the unlocked
  « Actions spéciales » (« Utiliser »). `AttackTray` (global): defend / soak prompts, results, GM shortcuts, and the holds the user takes part in
(`combat/Holds.tsx`: Hurt (STR) / Let go for the holder; Escape / Break free, Rip free (pin) and Reversal (martial art) for the
held). RollDialog's called shot picker adds the location select and its effect toggles (Specific Target) and the Accuracy /
Reach choice (Break Weapon). Combat dock (GM): ◎ = called shots allowed.
Map: a held player's token can't be moved (20-maps `doMove`).
