# Attacks (targeted attacks, grenades, blasts, toxins)

| | |
|---|---|
| server | `server/modules/33-attacks.ts` (owner of `state.attacks`) |
| shared | `shared/combat.ts` (range bands, scatter, blast, special actions, defense options) |
| client | `client/modules/combat/AttackTray.tsx` (global) + `attack-common.ts`; RollDialog; map overlays (`renderer.drawCombatMarks`) |
| tests | `node tools/test-attacks.ts` (port 3291, `SR_TEST_PORT` overrides) |

Targeted attacks resolved step by step. Every roll goes through the characters module's `performRoll(ctx, payload,
internal)` ([dice.md](dice.md)) and the damage through `applyDamage(ctx, actor, n, type)` (body of `actor/damage`).
Initiative costs: `spendInitiative(ctx, actorId, cost, label)` (combat module). The SR5 rules applied (range,
environment, scatter, blast, toxins, defense, soak): [rules/combat.md](../rules/combat.md).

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
- `actor.afflictions: [{ id, kind, source, sourceEn, ts, until, nextAction? }]` (characters' actors); `nextAction` (Dirty
  Trick) ends after the actor's next action test (10-characters `performRoll`).
- `attacks.holds: [Hold]` grapples in progress (subdue / clinch, holder, held, net hits); `attacks.calledShots?: [ids]` the
  called shots at characters the GM allows (absent = all). Players see the holds between visible characters.
- Attack fields of called shots / grapples: `calledShot` (a `CALLED_SHOTS` id for a character, a `VEHICLE_CALLED_SHOTS` id
  with `vehicle`), `glitch: 'glitch'|'critical'`, `gel`, `split: { P, S }`, `knockdown`, `superior`.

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
    refused when `calledShotBlock` says so (melee only, Stun weapon, out of combat, the table's list), with the « Called
    Shot » action, an area weapon or a test action; Splitting the Damage needs armor above the AP. −4 line, a Free Action
    `call-shot` on the tracker. Trick Shot: no attack, a log line. Superior Position +2 when the attacker holds the target.
  - `actionId: 'escape'`: only for a held character; hits ≥ the hold's net hits end it (`escaped` in the reply).
- `attack/defend` (owner of the target, GM for NPCs) `{ attackId, options: ['dodge'|'parry'|'block'|'full'|'agile'|
  'acrobatic'|'perceptive'|'pretty'], situations: ['cover-partial'|'cover-good'|'running'|'prone'|'in-melee'|'vehicle'],
  modifier, explode }`: net ≤ 0 → `missed` (net 0 with a cover chip: « the shot hits the cover » log note); no damage
  code → `done`; else `soak` with DV + net hits. Defense prefill: `coverSituation(atk.cover, target token status)`
  (shared/combat.ts) — the cover chip is ticked by default when the target took cover (« à couvert ») or is prone at
  20 m+; the client sends the chips as usual (the defender may untick them). A hit by a
  natural attack logs its element (SR5 170-171) and Engulf's follow-up rule; a melee hit on a materialized critter with
  Energy Aura adds a `soak` attack against the attacker (DV MAG × 2, AP −MAG, « Energy Aura », SR5 396).
  After the defense: the called shot's effect on a hit (`applyCharacterShot`), a glitched Knock Down (`knockDownGlitch`),
  Subduing / Clinch holds (`resolveGrapple`).
- `attack/soak` `{ attackId, modifier, explode }`; a `toxin` attack's soak is the Toxin Resistance Test. Splitting the Damage
  splits the boxes; then the knockdown check (`checkKnockdown`, also after direct spells and `attack/resolve`).
- `attack/grapple { holdId, op: 'damage'|'release' }` (the holder's owner or the GM): Stun DV = STR soak attack (subdue
  holds; a Complex Action counted), or let go. `attack/settings { calledShots: [ids] | null }` (GM).
- Test hook: `SR_ATTACK_TEST=1` enables `attack/testDice { rolls: [[faces]…] }`: the next attack / defense / soak rolls of
  this module use these dice (one list per roll, cycled).
- GM: `attack/auto` (defense then soak without options, the cover situation of `coverSituation` ticked), `attack/resolve { outcome: 'missed'|'damage', amount, type }`,
  `attack/clear { all?, blasts? }`, `attack/removeBlast` (also in the GM's cell menu), `attack/removeAffliction {
  actorId, afflictionId }`; attacker or GM: `attack/cancel`.
- `pruneExpired` (shared/combat.ts) drops ran-out blasts and afflictions at each attack, new Combat Turn and combat end;
  the sheet's Combat tab lists the afflictions (GM ✕).

## Vehicles

A target token with `vehicleId` makes a vehicle attack (`Attack.vehicle`): vehicle defense and soak, damage to the
vehicle's monitor, a jumped-in rigger's biofeedback (`Attack.feedback`); blasts hit vehicle tokens; a mounted weapon
(`weapon.vehicleId`) fires with Gunnery from its vehicle's token. Rules and actions: [vehicles](vehicles.md).

## Views and client

- Player view: no attack on a hidden NPC, a hidden attacker's name is `?`, blasts of the shown map only, `myTurn` =
  their characters' turn record.
- Client: `ui.targetTokenId` (players: click another token; everyone: token menu « Cibler »), `ui.aimPoint` (cell menu
  « Viser ce point »); the map draws `scene.combatMarks` (reticle, aimed point + blast preview ring, attack arrows,
  blasts with DV rings — `renderer.drawCombatMarks`) and a target banner with « Attaquer » (RollDialog). RollDialog:
  « Action » / « Cible » / « Munition » / « Called shot » for weapon attacks → `attack/roll`. The sheet's Combat tab lists the unlocked
  « Actions spéciales » (« Utiliser »). `AttackTray` (global): defend / soak prompts, results, GM shortcuts, and the holds the user takes part in
(`combat/Holds.tsx`: Hurt (STR) / Let go for the holder, Escape for the held). Combat dock (GM): ◎ = called shots allowed.
Map: a held player's token can't be moved (20-maps `doMove`).
