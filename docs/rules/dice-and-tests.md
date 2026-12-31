# Dice pools, limits and tests

Applied by `dice/roll` ([modules/dice.md](../modules/dice.md)) for every roll of the sheet, the attack tray, the shop
and the Matrix. Modifiers on pools and limits: [modifiers-stacking.md](modifiers-stacking.md).

## Limits (SR5 p. 46)

- Default roll limit: `skillDefaultLimit(def, attr)` (shared/sr5.ts) — a skill's own `limit`
  ('physical'|'mental'|'social'|'astral', or null = none, e.g. spellcasting/pilot) overrides its category.
- A computed limit is ≥ 1. Players can neither raise nor remove a computed limit; the GM may set any limit or none.
- Matrix tests use the deck's attributes as limits ([matrix.md](matrix.md)).

## Edge (SR5 p. 56)

- Push the Limit (`explode`): adds EDG to the pool, rule of six, ignores the limit and spends 1 Edge.
- Second Chance (`dice/secondChance`): rerolls every die that is not a hit; no Edge on SIN checks or rolls made by a
  contact.
- No Edge at all on a test made with a skillsoft (SR5 p. 442, 452): `roll.soft`, both refused.

## Skillsofts (SR5 p. 442, 452, 455)

`shared/skillsofts.ts` (`softState`, used by `skillPool()`, the roll action, the sheet):
- A skillsoft is gear (« Activesoft », « Knowsoft », « Linguasoft ») whose `choice` is its skill — an active skill id, or
  the knowledge / language skill's name — picked at purchase (shop, creator). It works while its owner runs it
  (`gear.active`, the sheet's switch).
- Knowsofts and linguasofts need a skilljack; activesofts also need skillwires (without them an activesoft does
  nothing: the « knowledge only » use of p. 452 is not modelled) and never replace a Magic or Resonance skill.
- The jack runs softs up to a total rating of Rating × 2, × 3 with its wireless bonus (`wirelessOff` unset); switching
  one on beyond that is refused. With several skilljacks, the best one works. A soft's rating is capped by the jack's
  Rating, an activesoft's also by the skillwires'.
- The soft's rating replaces the skill when higher (no specialization then, like Chummer's « cyberware rating »);
  a knowsoft with no matching knowledge skill is rolled on its own (`skillId: 'soft:<gear id>'`). The skillwires'
  wireless +1 limit is the existing `skillwires` modifier switch.

## Wound modifiers (SR5 p. 169)

- The wound modifier always applies to a player's skill / attribute roll, except damage resistance tests
  (`RESIST_TESTS`); only the GM can switch it off (`applyWounds`). It also applies to the initiative score.
- Pain tolerance changes it (`derivedWithModifiers`); the « nauseous » affliction doubles it (`woundFactor`,
  [combat.md](combat.md#toxins-and-afflictions)).

## Attribute-only tests (SR5 p. 152)

`test`: 'composure'|'judgeIntentions'|'memory'|'liftCarry'|'defense'|'soak'|'drainResist'|'biofeedback'|'toxinResist' —
accepted only on a roll of that test's attributes (`shared/modifiers.ts TEST_ATTRS` / `checkedTest`), so its
modifiers (`stat` effects: composure, memory, soak…) apply. Defense and soak: [combat.md](combat.md); drain: [magic.md](magic.md);
biofeedback: [matrix.md](matrix.md).
