# Drugs, slap patches and addiction

The rules behind `shared/drugs.ts` (data) and the timed effects of `server/modules/35-gear.ts`
([gear-actions](../modules/gear-actions.md#timed-effects-actoreffects)). Book: SR5 core rulebook, printed pages.

## Drugs (SR5 pp. 411-412)

Speed: how long before the effects start (1 Combat Turn = 3 seconds, SR5 p. 49). Duration starts when the effects do.
« All limits » = Physical, Mental and Social. HPT = High Pain Tolerance (SR5 p. 74: that many boxes ignored on each
track for wound modifiers, modifier `monitor thresholdOffset`). Attribute and initiative dice bonuses are added to the
sheet while the drug runs (the +4 augmented maximum and the 5 initiative dice maximum apply as usual).

| drug | speed | duration | effect | when it wears off | addiction (SR5 p. 414) |
|---|---|---|---|---|---|
| Bliss | 1 Combat Turn | (6 − BOD) h, min 1 | REA −1, all limits −1, HPT 3, +1 to every threshold (shown, the GM adds it) | — | 5 / 3, both |
| Cram | 10 min | (12 − BOD) h, min 1 | REA +1, +1D6 initiative | 6 Stun unresisted | 4 / 3, psychological |
| Deepweed | immediate | (6 − BOD) h, min 1 | WIL +1, Mental +1, Physical −1; an Awakened user perceives astrally | −1 to all dice pools, all limits −1, same duration | — |
| Jazz | immediate | 10 × 1D6 min | REA +1, Physical +1, +2D6 initiative | Disoriented (−2 dice, SR5 p. 409), same duration | 8 / 3, both |
| Kamikaze | immediate | 10 × 1D6 min | BOD +1, AGI +1, STR +2, WIL +1, Physical +2, +2D6 initiative, HPT 3 | REA −1, WIL −1, all limits −2, same duration; 6 Stun unresisted | 9 / 3, physiological |
| Long Haul | 10 min | 4 days | no need to sleep (text) | sleeps 8D6 h; a second dose: GM (text) | 2 / 1, psychological |
| Nitro | 1 Combat Turn | 10 × 1D6 min | STR +2, WIL +2, Perception +2, Physical +2, HPT 6 | all limits −2, same duration; 9 Stun unresisted | 9 / 3, both |
| Novacoke | 1 Combat Turn | (10 − BOD) h, min 1 | REA +1, CHA +1, Perception +1, Social +1, HPT 1 | CHA and WIL at 1, all limits −1, same duration | 7 / 2, both |
| Psyche | 10 min | (12 − BOD) h, min 1 | INT +1, LOG +1, Mental +1; Awakened: −1 die per sustained spell instead of −2 | — | 6 / 2, psychological |
| Zen | 5 min | 10 × 1D6 min | REA −2, WIL +1, −1 die on physical actions (Combat and Physical Active skills) | — | 3 / 1, psychological |

The roleplay text (Bliss thresholds, Long Haul's sleep, Deepweed's dangers) is shown on the effect card with its 📖
reference. Other drugs of the catalog (Chrome Flesh…) keep the generic « Use one » and the GM's custom effect form.

### Where the book wins

The book is explicit, so `shared/drugs.ts` follows it where Chummer's `drugcomponents.xml` differs (comment at the top of
the file):
- Bliss: Chummer adds REA +1 (the book: REA −1).
- Deepweed: Chummer adds REA and +1D6 initiative (the book: WIL +1, Mental +1, Physical −1).
- Kamikaze: Chummer adds REA.
- Novacoke: Chummer gives Social +2 (the book: +1).
- Zen: Chummer has no physical malus (the book: −1 die on physical actions).

## Slap patches (SR5 p. 451)

A Simple Action (Use Simple Device, SR5 p. 166) on yourself or a willing target. An unwilling one « requires a successful
melee attack (which deals no damage) »: Unarmed Combat + AGI [Physical], a Complex Action; the patch is used only on a hit.

| patch | effect |
|---|---|
| Stim (Rating 1-6) | −Rating Stun now; after Rating × 10 minutes, Rating + 1 Stun unresisted; no rest while it runs. Addiction 2 / 1 (the type is not given: psychological, like Cram) |
| Tranq (Rating 1-10) | Rating Stun, resisted with Body alone (no wound modifiers, no limit) |
| Trauma | on a patient bleeding out: an immediate stabilization test with Body instead of First Aid / Medicine, BOD + LOG [Mental] (3) (SR5 p. 209); wireless: stabilized at once |
| Antidote (Rating 1-6) | + Rating dice on Toxin Resistance Tests for 20 minutes; the right antidote stabilizes Physical overflow from a toxin (SR5 p. 409: a reminder) |
| Chem | a blank patch: load one dose of a toxin or a drug, apply it later |

The Disposable Syringe (SR5 p. 450) works like the chem patch: load a dose, inject it. A drug gives its effect, an
injection toxin (Narcoject, Gamma-Scopolamine, SR5 p. 410) makes the target roll its Toxin Resistance Test
([combat.md](combat.md#toxins-and-afflictions)).

## Addiction (SR5 p. 414)

Not automated: each dose is counted (`actor.substanceUse`) and the GM gets a reminder « Addiction {rating} / threshold
{threshold}, {type}: a test every (11 − rating) weeks of use ». The GM's Addiction Test: LOG + WIL (psychological) and / or
BOD + WIL (physiological, both = two tests) against the threshold. A failure gains Addiction (substance) or one level more
(Mild → Moderate → Severe → Burnout): the quality is changed by hand.
