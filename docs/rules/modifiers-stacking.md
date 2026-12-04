# What stacks: modifiers, armor, baked bonuses

How item effects combine on rolls, limits and derived values. The pipeline (catalog effects, conditions, helpers, UI)
is in [modules/modifiers.md](../modules/modifiers.md). When stacking is unclear, do what Chummer does
([README](README.md#follow-chummer-when-ambiguous)).

## Armor

- One outfit at a time (`armorWorn()` / `armorTotal()` in `shared/sr5.ts`, as Chummer's armor rating): the worn non-« + »
  piece that gives the best total, plus what stacks over it: the « + » pieces (`stack`: helmet, shield) and the stack value
  of the other worn pieces that have one (`stackRating`, Custom Fit (Stack), Run & Gun p. 59: Argentum Coat « 12 / +4 »
  gives 12 alone, +4 over another armor). Each with the armor bonus of its equipped mods (computation:
  [characters](../modules/characters.md#nested-items-accessories-mods-options-techniques)). Any worn armor takes the stack
  bonus (table ruling; Chummer pairs a piece with the outfit named on its Custom Fit (Stack) mod). Effects count for the
  outfit and the stacking pieces only.
- Stacked bonuses count up to STR at most; **armor encumbrance** (SR5 p. 169): every 2 full points over STR are −1 AGI and
  −1 REA (Chummer: `(STR − bonus) / 2` when the bonus exceeds STR + 1), applied in `attr()` (pools, initiative, limits),
  never below 1. Implanted / natural armor stored as a stacking piece (`natural`, or named dermal plating / natural armor:
  NPC templates) adds in full, uncapped, without encumbrance. The Combat tab lists what each worn piece adds and warns
  when the cap or the encumbrance applies. Carrying encumbrance (SR5 p. 420, weight) is not tracked: the data has no
  weights.
- Imports: Chummer `<armoroverride>` « +4 » is the stack value (`stackRating`), `<armor>` the piece's value; items stored
  before as a « + » piece get their catalog values back at boot (`fillItemNames`).
- Armor `rating` is the BASE value (Chummer `<armor>`, Foundry `armor.base`); armor « Rating » formulas of effects use
  `armor.itemRating`.
- Implants and powers (Mystic Armor) add through `armor` effects (`derivedWithModifiers`).

## Attributes and accessories

- Attribute bonuses from 'ware / powers (`actor.augmented`) are capped at +4 (`sr5.attr`).
- Weapon accessories with the same `rcGroup`: the best one only (Run & Gun p. 52); a bipod / tripod only deployed —
  [recoil](combat.md#recoil-sr5-p-175-176).
- Smartgun with a smartlink (SR5 p. 433): Accuracy +2, wired or wireless; a laser sight's +1 Accuracy does not stack with
  it (SR5 p. 434). Wireless Smartgun (SR5 p. 178): +1 die with a worn smartlink (glasses, contacts), +2 implanted; the
  best smartlink only (Chummer: highest Smartlink improvement). A wireless bonus: on while the PAN is in AR / VR, none
  when the weapon's wireless is off.
- Wireless bonuses need the « Bonus sans fil actifs » switch; conditional bonuses need their switch (unknown conditions
  are never applied silently).

## No double counting

Attribute bonuses and initiative dice / score bonuses (`attribute`, `initiativeDice`, `initiative`) are already STORED
on the actor — `actor.augmented` / `actor.initiative`, filled by `server/lib/augment.ts` (shop, sheet, training:
`augmentations[].bonus`, `powers[].bonus`), by the Foundry import (active effects + known boosts, `convert-actor.ts`)
and by the Chummer import (`<totalvalue>` and improvements, `parse.ts`). They are `baked: true` only when really
stored: the item records it (`item.bonus`: `server/lib/augment.ts bakeItemBonus` from the catalog effects — sheet
`actor/addItem` / `updateItem` of augmentations, powers, qualities; shop; training; creator; enemy generator —
initiative score and « select attribute » included), the item comes from an import (`fvtt_` id / `chummerGuid`:
`importedItem()`), or the stored value still has room for it (hand-made templates). Otherwise `unbaked: true`: shown
« non compté (à reporter par le MJ) », never added. Everything else is stored nowhere and is applied: skill ratings,
limits, monitors and armor ratings of both imports are base values (Foundry armor `rating` = `armor.base`; Chummer
monitors are recomputed). Imported unarmed / thrown weapons keep `accuracy: 'Physical'` (± n), never a frozen number.

## Monitors

An `actor.monitors` override wins over monitor bonuses (shown « ignoré : valeur forcée ») and is kept as is: 0 = no
such track (grunts, drones: stun damage goes to Physical; hosts). Damage Compensators (`sharedThresholdOffset`) offset
both tracks together, Physical first.

## Limits and player rolls

- A computed limit is ≥ 1; players can neither raise nor remove it ([dice-and-tests.md](dice-and-tests.md#limits-sr5-p-46)).
- Players may only leave out bonuses (`ignore`); maluses always apply. The GM may leave out anything.
- Matrix limits: [matrix.md](matrix.md#initiative-and-limits).
