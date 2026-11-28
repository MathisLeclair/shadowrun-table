# SR5 rules implemented

What the app automates from Shadowrun 5th Edition, grouped by topic, with the book and page each rule comes from.
References use Chummer book codes and **printed** pages (SR5 = core rulebook, RG = Run & Gun, RF = Run Faster…), the
way the data's `source` / `page` fields do ([book-refs](../modules/book-refs.md)). How each feature uses the rule
(actions, state, UI) is on its feature page, linked from each section.

## Follow Chummer when ambiguous

When a rule is ambiguous or stacking is unclear, do what **Chummer5a** does (its data files are the source of the
catalog and of item effects), so imported characters compute the same numbers in both tools. Cite book and page
(`source`, `page` fields) the way the existing data does. Before implementing a rule, read the page: the server's
rulebook index (`index/<CODE>.json` in the books folder, [books.md](../modules/books.md)) holds the text of every page,
also searchable in the « Règles » tab.

Known places where the app departs from Chummer or from the book (on purpose):
- Dodge also works against ranged attacks (SR5 p. 191; Chummer's data lists it for melee only) —
  [combat.md](combat.md#defense-sr5-p-188).
- Clip change = one Simple Action (SR5 counts remove + insert as a Simple Action each) —
  [combat.md](combat.md#fire-modes-ammunition-and-reloading).
- Moving to another home layout costs one month of rent (house rule, SR5 has none) — [lifestyles](../modules/lifestyles.md#homes).
- The wireless smartgun bonus is a note, not added automatically — [characters](../modules/characters.md#nested-items-accessories-mods-options-techniques).
- House rules of karma advancement are flagged in `shared/advancement.ts` — [advancement.md](advancement.md).
- Drugs follow the book where Chummer's `drugcomponents.xml` differs (Bliss, Deepweed, Kamikaze, Novacoke, Zen) —
  [drugs.md](drugs.md#where-the-book-wins).
- The medkit's limit bonus counts on Medicine too (Chummer; the book says First Aid only), and Physical natural recovery
  has no −1 die per roll (the SR5 p. 207 example) — [healing.md](healing.md).

## Pages

| page | rules |
|---|---|
| [dice-and-tests.md](dice-and-tests.md) | pools, limits, Edge, wound modifiers, attribute-only tests |
| [combat.md](combat.md) | initiative, damage, fire modes & reloading, range & environment, area weapons, toxins, defense, soak |
| [vehicles.md](vehicles.md) | Vehicle Tests, rigging limits and thresholds, gunnery, sensors, vehicle damage, ramming, drones, chase combat; Rigger 5.0 repair, EW, swarms, qualities; Run & Gun vehicle called shots |
| [matrix.md](matrix.md) | Matrix initiative and limits, Overwatch, convergence, IC, agents |
| [magic.md](magic.md) | adept powers, foci, drain, initiation |
| [chargen.md](chargen.md) | Priority creation, NPC Professional Rating |
| [availability-and-shop.md](availability-and-shop.md) | availability test, delivery, overpay, legality, upgrades availability, lifestyle cost, martial arts |
| [advancement.md](advancement.md) | karma costs, training time |
| [modifiers-stacking.md](modifiers-stacking.md) | what stacks: armor, accessories, baked bonuses, monitors, limits |
| [perception-and-stealth.md](perception-and-stealth.md) | Sneaking vs Perception on the map: opposed test, Perception Test Modifiers, visibility and light, teamwork of observers |
| [healing.md](healing.md) | Healing Modifiers, First Aid, medkits, Medicine, stabilization and bleeding out, natural recovery, Heal / Stabilize spells |
| [drugs.md](drugs.md) | the ten SR5 drugs (speed, duration, effects, crash), slap patches, addiction (SR5 pp. 408-414, 451), where the book wins over Chummer |
| [locks.md](locks.md) | door locks: picking, maglock case and anti-tamper, rewiring, sequencer, passkey and forged keycard, extended tests |
| [social.md](social.md) | opposed social tests, Social Modifiers table, attitudes, crowd, Etiquette outcomes, Kinesics / Guts, the Street Cred reading |
| [demolitions.md](demolitions.md) | Run & Gun demolitions: charge DV, shaping, building charges, breaching, buildings, car bombs, disabling vehicles, background count |

Rules documented with their feature: SIN verification (SR5 p. 364) and contacts (SR5 p. 387-389) in
[contacts-sins](../modules/contacts-sins.md); the rule page of each skill / test (`SKILL_PAGES`, `RULE_REFS`) in
[book-refs](../modules/book-refs.md).
