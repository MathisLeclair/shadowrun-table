# Dice rolls & 3D dice

Every skill, attribute and weapon roll goes through `dice/roll` (characters module, `server/modules/10-characters.ts`);
the server rolls (Math.random) and computes pool and limit modifiers itself ([modifiers.md](modifiers.md)). SR5 rules
behind it (limits, Edge, wounds, tests): [rules/dice-and-tests.md](../rules/dice-and-tests.md).

## `dice/roll`

Payload `{ pool, label, actorId?, skillId?, attr?, attr2?, useSpec?, … }` plus:
- `test?` ('composure'|'judgeIntentions'|'memory'|'liftCarry'|'defense'|'soak'|'drainResist'|'biofeedback'|
  'toxinResist'): kept only on an attribute-only roll of that test's attributes (`shared/modifiers.ts TEST_ATTRS` /
  `checkedTest`).
- `weaponId?`: the weapon's skill is used; only the GM may roll it with another `skillId`.
- `matrixLimit?` ('attack'|'sleaze'|'dataProcessing'|'firewall'; Matrix skills only: `MATRIX_LIMIT_SKILLS`).
- `matrixDevice?`: the device of a `matrixLimit` roll — `'main'` (the sheet's Matrix device, default) or the id of another
  commlink / cyberdeck of the gear (#175). `rollDevices(actor, gearMatrixStats)` (`shared/matrix.ts`) lists them with
  their catalog stats (`server/lib/gear-stats.ts`; else Rating: commlink Data Processing = Firewall = Device Rating, no
  Attack / Sleaze). A device without that attribute leaves the skill's own limit; another device than the sheet's shows
  as « Data Processing (Fairlight Caliban) 7 » in the limit breakdown. The roll dialog shows a device selector when there
  are several and remembers the last choice per character (browser tab).
- `conditions?: [switch keys]`, `ignore?: [modifier ids]` ([modifiers.md](modifiers.md)).
- `limit?` (number = that limit; null/0 = none; absent = computed — what players may change:
  [rules](../rules/dice-and-tests.md#limits-sr5-p-46)).
- `applyWounds?` (GM only; for players the wound modifier is forced:
  [rules](../rules/dice-and-tests.md#wound-modifiers-sr5-p-169)).
- `bonus?: [{label, value}]` (players: only « WIL » (older clients « VOL ») of total defense and « Firewall » of Matrix defense /
  biofeedback, recomputed; any other line counts as « mod. »).
- `explode?` (Edge: Push the Limit), `secret?` (GM only: gmOnly log), `modifier?`.
- `skillId` also takes a knowsoft / linguasoft on its own: `soft:<gear id>`. A running skillsoft rated above the skill
  replaces it and sets `roll.soft` (no Edge): [rules](../rules/dice-and-tests.md#skillsofts-sr5-p-442-452-455).
- `fireMode?`, `ammoOverride?` (GM): firing a weapon with a magazine, see [inventory.md](inventory.md#firing).

→ logs `{ kind: 'roll', roll: {..., breakdown, limitLabel?, limitBreakdown?, mods?: [ModLine], conditions?} }` and
emits `sfx { id: 'dice' }` to all. Types: `RollRecord`, `RollModLine`. Other roll records hang extra blocks on
`roll`: `fire` ([inventory](inventory.md)), `avail` ([shop](shop.md)), `sinCheck` / `contactRoll`
([contacts-sins](contacts-sins.md)), `labelI18n` (translatable label).

Stored texts are English: `label` (SR5 skill → its English name with `labelI18n`, free pool → « Roll of {n} dice »),
`breakdown` terms joined by « + » (« Pistols 4 + AGI 5 + spec. +2 + wounds −1 », « armor 9 + AP −5 », « env. (range, light) −6 »),
`limitLabel` (`physical` / `mental` / `social` / `astral` / `accuracy` / Matrix `Attack` / `Sleaze` / `Data Processing` /
`Firewall`) and `limitBreakdown` (« social 9 + … »). `sheet/common.tsx` (`rollLabel`, `rollBreakdown`, `RollBadges`) shows
them in the viewer's language, older French entries (« Pistolets 4 + spé. +2 », `limitLabel: 'sociale'`) included.

The characters module exports the body of `dice/roll` as `performRoll(ctx, payload, internal)` (same modifiers, log
entry, Edge — `internal` = trusted named dice lines, fewer rounds, AP on soak, extra log fields, `limitName` (the
limit to use instead of the skill's own) and `limitBonus` (named lines added to the computed limit)), used by
[attacks](attacks.md), the shop availability test, contact rolls and [social tests](social.md).

`dice/secondChance { logId }` = Edge « Seconde chance »: reroll every die that is not a hit (refused on SIN checks and
on rolls without hits, e.g. contact reach rolls). Modules follow the
reroll with `secondChanceHooks` (`entry`, the hits before) and refuse one that comes too late, before the Edge point is spent, with
`secondChanceChecks` ([attacks](attacks.md#second-chance)).

**Pinned rolls** (#102): the roll dialog's 📌 (owner, presets that name a skill, an attribute test or a weapon, without
caller-made pool lines) saves the preset on the actor (`actor.pinnedRolls`, cleaned by `shared/pinned-rolls.ts`, at most
16). The phone « My turn » screen rolls a skill / attribute pin in one tap with the same `dice/roll` payload as the
dialog (computed limit, wounds, this browser's situational switches); a weapon pin opens the dialog (target, fire mode).

## 3D dice

`client/modules/sheet/Dice3D.tsx` + `dice3d.css`, client only: every new log entry with `roll.dice` is thrown as CSS
3D cubes (`roll.extra` = a second wave; max 40 dice shown), then a banner shows hits / glitch badges (click = next).
Each die is simulated up front (`simulateDie`, exported for checks: fall, bounces, rolling without slipping until it
stops, lifted onto its lowest corner so it rocks over its edges; frames played with requestAnimationFrame, top-down
camera). The spin is computed forward and the orientation backward from the resting pose (the server's value facing
up, random yaw), so the die rolls straight into it — no snap at the end. Per-browser choice `localStorage['sr.dice3d']`
= `'off'` | `'mine'` (own rolls + rolls on own characters) | `'all'` (default: every roll the user can see), set with
`Dice3dPicker` (🎲 button in the Journal & dés bar). Entries present at load are never replayed; a burst keeps the
last 3, the queue at most 4. The banner shows `total` when there are no hits (contact reach rolls).
Dice3D tells the roll drama when an entry's throw starts and lands (`emitThrowing` / `emitLanded` of `roll-drama.ts`).

## Roll drama

`client/modules/sheet/RollDrama.tsx` + `rolldrama.css` (classes `rd-*`), detection in `roll-drama.ts` (pure, tested by
`tools/test-roll-drama.ts`), mounted in `globalComponents` after `Dice3D`. Client only and driven by the log, so a
player only sees what the log already lets them see (no `gmOnly` entries, no others' whispers):
- new roll entry: `roll.explode` (Push the Limit, SR5 p. 56) plays the Edge sting first, then `critGlitch` (a glitch
  with no hits) or `glitch` (more than half the dice show 1, SR5 p. 45-46);
- an existing entry whose `roll.secondChance` appears (`dice/secondChance` mutates it in place) plays the Second Chance
  sting; the glitch is not replayed (Second Chance cannot negate a glitch);
- a system entry with `edgeSpend: { actorId }` (written by `edge/spend`, NPCs stay `gmOnly`) plays the Edge sting.

`DramaTracker` keeps a snapshot of each entry between views: entries present at load are never played, a burst keeps
the dramas of the last 2 entries and the queue holds at most 3. When Dice3D is throwing that entry, the effect waits for
the dice to land (4 s fallback). Effects (CSS keyframes only): glitch ~1 s (amber RGB-split text, scanlines, static
bands), critical glitch ~1.8 s (red flicker, shake of the overlay layer only, broken-terminal text with the roller's
name, vignette), Edge ~0.8 s (gold sweep tinted with the roller's colour `--pc`). `prefers-reduced-motion`: a static
banner that fades in and out. An `aria-live="polite"` text announces each one. Sound: `glitch`, `crit-glitch`, `edge`
through `playSfx()` (per-device mute and volume), never in a pop-out window (no AudioEngine there); the visual plays in
pop-outs too.

Per-browser choice `localStorage['sr.rolldrama']` = `'all'` (default) | `'mine'` (same rule as the 3D dice) | `'off'`, and
`localStorage['sr.rolldrama.sound']` = `'on'` | `'off'`, mirrored in the UI store (`rollDrama`, `rollDramaSound`). ⚡
button (`RollDramaPicker`) next to the 🎲 one: click cycles the mode, right-click toggles the sound.

## Log dock

`client/modules/sheet/LogDock.tsx`. The server keeps up to 600 entries; the dock renders the last 150 of the current
filter (All / Rolls / Messages / Player) and a « Show older » button adds 150 at a time, keeping the entries in view still
(#170). Each entry is a `memo` that renders again only when its entry, `users`, `me` or the actors it shows (roller,
author's and recipients' first characters; `social`/`stealth` slices for those result lines) change, which the
shared state (`lib/share.ts`) makes an identity check: a new chat line renders one entry, not 600.

### Player log

`LogEntry.category: 'player'` (always `gmOnly`): a character's own state switches — wireless on / off
(`matrix/wireless|wirelessAll`), PAN mode (`matrix/setPan`), Matrix connection (`matrix/connect|disconnect`), gear on / off
(`actor/updateItem` `active`, and the « Switch on / off » gear actions). `server/lib/player-log.ts`: `playerLog(ctx, actor,
entry)` and `playerLogTag(actor)` (PCs only; NPCs keep their usual lines). The GM's « Player » filter shows them; « All »
leaves them out, players never get them. The point: a player cannot switch and claim it was so all along.

A player's own sheet edits without a roll are « Player » lines too (`playerActs(ctx, actor)`: a PC, and the user is not the
GM, so the GM's own clicks on a runner stay out):
- item moves between Carried, bags, vehicles and safehouses (`inventory/move`, `actor/updateItem` `location`: « from → to »)
  and containers added, renamed, retyped or removed (`inventory/addContainer|updateContainer|removeContainer`);
- `weapon/reload|load|unload` (rounds loaded and the action it took);
- damage and healing marked by hand: `actor/damage`, `actor/heal` (boxes, or « all »), and a condition monitor edited through
  `actor/update`, each with Physical / Stun (/ Overflow) before → after.

Shop, trade and loot lines are unchanged (owner + GM, in « All »).
