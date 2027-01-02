# Bestiary & combat tracker

| | |
|---|---|
| server | `server/modules/30-combat.ts` (owner of `state.bestiary`, `state.bestiaryRemoved`, `state.combat`) |
| client | `client/modules/combat/` (BestiaryPage, CombatDock, StatBlock, TemplateEditor) |
| tests | `node tools/test-combat.ts` (port 3103) |

Targeted attacks: [attacks.md](attacks.md). Initiative and damage rules: [rules/combat.md](../rules/combat.md).
Generated NPCs: [chargen.md](chargen.md#enemy-generator).

## State

Types `Template`, `CombatState`, `CombatEntry` in types.ts.
- `bestiary: { [templateId]: Template }` — Template = Actor schema minus id-specific runtime fields, plus `{ folder:
  'Project Lazarus'|'Gangs'|'Sécurité corpo'|'Spécialistes'|'Créatures'|..., description?: md }`. Every template goes
  through `sanitizeTemplate()` (also at init for stored templates). GM only.
  A template keeps what its NPCs must start with: `npc.pan` (`'silent'` / `'offline'`; online = absent, as on the actors)
  and `magic` — the tradition (a catalog id / name, or the copy an actor carries), `initiation`, `submersion`, `extraPP`,
  `metamagics`, `echoes`. Sustained spells (`magic.sustaining`, `magic.spellEffects`) are runtime and never stored on a
  template. The editor sets them in « Identity » (PAN) and « Powers & spells » (tradition).
- `combat: { active, mapId, round, pass, turn (index into entries = current actor), entries }`; an entry is `{ id,
  actorId, tokenId?, name, base, dice, score (current initiative), rolls: [], acted, delayed?, hidden? (GM only until
  revealed), out? }`.
- Matrix entries (no sheet, `isVirtual`): `kind: 'ic'` `{ actorId: null, hostId, icId, matrixKey, nameI18n }` and
  `kind: 'agent'` `{ actorId: null, ownerId, … }`. Rolled like NPCs, never wounded, owned by `ownerId` for players.
  Managed by the matrix module through `upsertVirtualEntry`, `setVirtualOut`, `endTurnOf`, and `combatHooks` (fn(ctx,
  combat, 'start'|'add'|'newTurn'|'end'); `end` is fired by `combat/end` with the fight that ends — the timed gear effects
  run in real time again, [gear-actions](gear-actions.md#timed-effects-actoreffects)), see [matrix.md](matrix.md#combat-tracker).

### Seed bestiary

At every boot `init` adds the templates of the pack's `bestiary/*.json` that the table does not have yet (a deleted one
stays out: `bestiaryRemoved`). Pack templates are written in French. `bestiary/<lang>/<file>.json` holds their text in
another language, keyed by template id; stats are not repeated (`server/lib/bestiary-lang.ts`):
`{ [templateId]: { name?, concept?, description?, gmNotes?, npc?: { tactics?, loot? }, matrix?: { device?, programs? },
<list>?: { [itemId]: { name?, category?, notes?, spec?, range? } } } }`, `<list>` = `skills`, `knowledge`, `weapons`,
`armor`, `gear`, `vehicles`, `qualities`, `augmentations`, `spells`, `powers`.
- A table whose `config.lang` has such a file gets the translated text when the template is first stored.
- A template stored before the translation existed is translated field by field, only where the field still equals the
  pack's French: the GM's edits stay. Idempotent.
- Stored codes stay French whatever the language — `folder` (« Gangs », « Sécurité corpo »…) and `metatype` (« Humain »,
  « Créature »…) are translated on display.
- `blank` has `bestiary/en/generic.json` (all 26 generic templates; the `demo` pack builds on it). Item names come from
  the catalog's English `name` / `category` where the item has a `catalogId`; weapon categories use the catalog's English
  names (`Heavy Pistols`, `Assault Rifles`…), which the strikes read like the French ones.

## Behaviour

- `'bestiary/spawn'` `{ templateId, mapId, x, y, count = 1, hidden? }` creates NPC actors (copy of template, new id,
  `type:'npc'`, `templateId`, names numbered « Nettoyeur AG Chemie 2 ») **and** tokens on the map (Token schema,
  `disposition:'hostile'`). Returns the new actor ids.
- Initiative: `derive(actor).initiative`, passes of −10, Matrix initiative for personas in cold / hot sim
  ([rules](../rules/combat.md#initiative-sr5-p-159)); initiative dice, incapacitation and wounds use `deriveFull()`.
- Initiative costs of actions: `spendInitiative(ctx, actorId, cost, label)` (used by [attacks](attacks.md)).
- Action counter ([rules](../rules/combat.md#action-phase-sr5-p-163-167)): `entry.spent` lists the actions of the
  current Initiative Pass (`{ id, type: free|simple|complex|interrupt, label, attack?, auto?, cost?, over? }`), emptied
  at every pass and Combat Turn. `recordAction(ctx, { actorId | entryId | matrixKey }, spec)` of
  `server/lib/combat-actions.ts` appends to it (no import cycle: the characters module records reloads, attacks the
  weapon attacks, matrix the Matrix actions, `spendInitiative` / `combat/adjust` the interrupts). Over-budget actions
  are kept with `over: true`, never refused; so is a Complex Action of a Winded character (« winded: no Complex Action »,
  Run & Gun p. 112). Spells, spirits, astral moves (47-magic `countAction`), readying a weapon, switching a focus on, jumping into
  a vehicle are recorded too. `actionHooks` run after each recorded action (33-attacks: Bleedout's 1P, Run & Gun p. 114). Multiple Attacks (SR5 p. 196) records its Free Action and the attack once, from the first of its rolls. Visible to every player who sees the entry. Dock:
  `client/modules/combat/ActionCounter.tsx` (pips, chips — click to take back — and the « + Action » menu on the
  acting / holding / opened entry; « End my turn » glows once every Simple / Complex Action is used).
- « + Action » menu (`client/modules/combat/ActionMenu.tsx`): an action the app can play for this character (marked ›) opens its
  dialog or page — attack, reload / clip, spell, summoning, banishing, astral, Matrix, vehicles — and the server counts it once it
  is done; nothing is counted if the dialog is closed. The others go through `combat/spend`. Without what it needs (no ready
  weapon, no deck…) a › action is only counted, as before.
- Effects of `combat/spend`: `take-aim` (`entry.aim`), `take-cover`, `drop-prone` / `stand-up` (token status), `run`
  (`entry.ranPass`), `sprint` (rolls Running + STR, `entry.sprint`: [rules](../rules/combat.md#movement-sr5-p-161)). `combat/unspend`
  undoes the cover, the prone status (`SpentAction.applied`) and the run; a Sprint already rolled stands.
- Interrupts (`combat/interrupt`, `INTERRUPT_ACTIONS`; dock buttons and menu): `full-defense` adds the best Full Defense variant to
  `attacks.turn[actor].boosts`, `active-defense` adds 1 to `attacks.turn[actor].prepaid` (the next Dodge / Parry / Block costs nothing),
  `intercept` only costs. The record is the one the defense tests read (`turnRecord()`, server/lib/combat-actions.ts). Badges « Full
  defense » / « defense paid » on the entry (owner and GM). `combat/unspend` on an interrupt paid by hand gives its initiative
  back, refused once a defense test used it.
- Running ([rules](../rules/combat.md#movement-sr5-p-161)): « Running » badge on the entry and on « My turn » (`isRunning(game, entry)`,
  shared/running.ts). The « Run » action sets `entry.ranPass` (its pass), cleared at the new Combat Turn or when that action is taken
  back in the same pass.
- Damage: `actor/damage` of the characters module ([characters.md](characters.md#actions)).
- Player view: hidden entries stay hidden until revealed; NPC entries whose token is on the shown map but not visible
  to that player are dropped.

## Actions

Bestiary: `bestiary/create|update|delete|duplicate|fromActor|import|renameFolder|spawn`. Combat: `combat/start|add|
remove|roll|rollAll|setScore|adjust|interrupt|next|prev|newTurn|delay|act|seize|setMode|reveal|setOut|end`.
Action counter (owner or GM): `combat/spend` `{ entryId, actionId }` (a `PHASE_ACTIONS` id) or `{ entryId, type, label? }`
→ `{ spent, over }`, logged; `combat/unspend` `{ entryId, actionId }` (the counted action's id).
`stand-up` clears the token's prone status, after a Body + Willpower (2) test when the character is wounded, and is refused
for a subdued or buckled character ([rules](../rules/combat.md#knockdown-sr5-p-194)). `loseInitiative()` lowers a score without
counting an action (Shake Up, a Stunned hit location).
