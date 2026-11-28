# Perception and stealth

Sneaking past NPCs on the map (`server/modules/26-stealth.ts`, pure rules in `app/shared/perception.ts`; feature page:
[modules/maps.md](../modules/maps.md#sneaking)). SR5 core rulebook unless stated.

## Opposed test

- « Using Stealth Skills » (p. 136): an Opposed Test, **Perception + Intuition [Mental]** of the observer vs
  **Sneaking + Agility [Physical]** of the sneaker, with the Perception modifiers of p. 135.
- The observer is the acting side: they need **more** hits than the sneaker; a tie leaves the sneaker unnoticed
  (`isSpotted(perceiverHits, sneakHits)`; net hits, « Using Perception », p. 135).
- The GM may swap Perception for a Stealth skill at no penalty (p. 136): the per-observer « use Sneaking » option rolls
  Sneaking + INT [Mental].
- The sneaker's own modifiers come from `performRoll` (shared/modifiers.ts): Catlike +2, Chameleon suit limit +2 « if
  visible », Ruthenium polymer / thermal dampening switches, « completely naked »…

## Perception Test Modifiers (p. 135)

| id | situation | dice |
|---|---|---|
| `distracted` | perceiver is distracted | −2 |
| `looking` | perceiver is specifically looking or listening for it | +3 |
| `notNearby` | not in the immediate vicinity | −2 |
| `farAway` | far away | −3 |
| `standsOut` | stands out in some way | +2 |
| `interfering` | interfering sight, odor or sound | −2 |

« Not in the immediate vicinity » and « far away » are one row at two distances: ticking both keeps « far away »
(`cleanPerceptionMods`). « Active enhancements +Rating » is not a row: the switches `perception-visual` /
`perception-hearing` of shared/modifiers.ts add the observer's own enhancements (vision / audio enhancement…).

## Visibility and light

Perception Tests involving vision use the Visibility and Light modifiers of attacks (p. 135 → Environmental Modifiers,
p. 173-175). Only those two columns: `visualEnv()` runs `environmentFor` (map weather, smoke clouds on the line of sight,
the light level of the sneaker's cell) after the observer's senses (`attackSenses(actor, tokenVision(token, actor,
effects))`: low-light clears partial / dim light, thermographic lowers light and visibility one level, ultrasound…) and
combines `{ visibility, light }` with `combineEnv` (the worst column; two at the same worst level → one level worse).
Range and wind do not count. A hearing observer gets no environment line.

Which observers « see » the sneaker is `computeVisibility` (line of sight through walls and doors, dim / dark light,
low-light and thermographic ranges): tokens have no facing in the app, so vision is all-around.

## Noise

The core book has no separate noise table for Sneaking, and Run & Gun / Run Faster add none: noise is the « interfering
sound » and « stands out » rows above, at the GM's call.

## Several observers: teamwork (p. 135 → p. 49)

Several people looking for the same thing make a Teamwork Test (p. 135). Same function as ritual spellcasting
(`teamwork()` in shared/magic.ts):

- leader = the GM's pick, else the highest pool;
- each assistant hit is +1 die to the leader, at most the leader's skill rating (Perception, or Sneaking with « use
  Sneaking »; a token without sheet: its typed pool);
- +1 limit per assistant with at least one hit, none from a glitching assistant, and no limit bonus at all if any
  assistant critically glitched.

The team spots the sneaker or not together (the leader's hits vs the sneaker's).

## What the app leaves to the GM

The outcome (`stealth/settle`): the GM reads the rolls and decides « hidden » (token status `caché`) or « spotted ».
Moving afterwards does not clear the status: the GM asks for a new check when the situation changes.
