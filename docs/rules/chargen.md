# Character creation rules

Feature (drafts, approval, actions, UI): [modules/chargen.md](../modules/chargen.md).

## Priority system (SR5 p. 62-107)

- SR5 Priority system, letters A–E for metatype, attributes, magic/resonance, skills, resources (priority table SR5
  65; each creator step carries its page, `CHARGEN_STEP_REFS`, SR5 62-100). Code: `shared/chargen.ts` (`compute(data,
  { lookup, rules, settings })`), the same check on the client (live) and on the server (submit / approval).
- Creation limits on gear (SR5 p. 94, p. 418): availability 12 at most, cyberware / bioware in standard, alpha or used grade
  (`LIMITS.maxAvail`, `CREATION_GRADES`). The GM can waive both for one item (« GM exception », `gear[].gmAllowed`,
  [modules/chargen.md](../modules/chargen.md)).
- Gear prices and availability come from `client/modules/shop/rules.ts` (same authority as the shop,
  [availability-and-shop.md](availability-and-shop.md)); weapon accessories and armor mods are priced with their
  target's value (`WeaponCost`, `ArmorCost`, `Capacity`, « +2R » availability) and fitted with the shop rules (mount
  points incl. the weapon's included accessories, capacity, duplicates).
- Vehicle modifications can be bought at creation (SR5 p. 94: any gear, availability 12, GM approval; Chummer does the
  same): on a vehicle of the purchases, with the shop's rules — modification slots per category = Body (Rigger 5.0
  p. 151), weapon mounts limited to Body ÷ 3, price and availability from the vehicle (`VehicleCost`, « +1 » of a
  manual operation on its mount). Installing them (Rigger 5.0 p. 151: parts, tools, Mechanic test) is assumed done.
- Implant subsystems (SR5 p. 451-458, Chrome Flesh p. 86-89; Chummer `cyberware.xml`, catalog `stats` from
  `tools/build-catalog.ts`): cyberware with a bracketed capacity (`[2]`, `[Rating]`) bought into a host implant uses
  the host's capacity and costs no Essence; it takes the host's grade (price and availability). Hosts and what they
  take come from Chummer `<allowsubsystems>` (`stats.subsystems`): Eyeware → Eyeware, Earware → Earware, cyberlimbs →
  bodyware, headware, cyberlimb accessories and enhancements…, cyberguns → their accessories, the auto-injector → its
  mods. Bought on its own, the same item costs its normal Essence.
  - Parts that only exist in another implant (`<requireparent />`: Enhanced / Customized Agility and Strength, Armor,
    Cyber Holster, Cyberarm Slide, Large Smuggling Compartment, Ocular Drone…) or that name their parents
    (`<required><parentdetails>`: cybergun accessories, Digigrade Legs, Bulk Modification…) are never sold alone
    (`stats.requireParent`, `stats.parent`).
  - Parents with Chummer's `<NONE />` are optional (`stats.parent.optional`): hand razors, hand blade, shock hand (SR5
    p. 458), cyberfins, climbing claws, cyberfangs, cyberfingers, modular connectors… (Chrome Flesh p. 83-91) go in a
    cyberlimb (capacity) or straight into the body (Essence).
  - One enhancement of each kind per limb (SR5 p. 456: category « Cyberlimb Enhancement »).
  - Customization (SR5 p. 456-457): rating = the attribute, from the limb's base 3 + 1 to the metatype's natural
    maximum; no capacity; (rating − 3) × 5,000¥ and + (rating − 3) to the limb's availability. Chosen when the limb is
    bought: in the shop only the GM can add it to a limb the character has.
  - « +N » availability (Bulk Modification +Rating, Digigrade Legs +4, Cyberlimb Optimization +2, customization) is
    added to the limb's (`availRelative`): Obvious Torso (12) + Bulk Modification 1 = 13, refused at creation. Bulk
    Modification « [-Rating] » gives capacity back.
  - Cybergun accessories (SR5 p. 458; `<addtoparentcapacity />`, `<addtoparentess />`): their capacity adds to the
    gun's in its host; their Essence counts only on a gun that pays Essence (a clip port on a lone cybergun: +0.1).
  - What an implant comes with (`<subsystems>`: the image link of cybereyes SR5 p. 453, the sound link of cyberears
    p. 454) is built with it (free, no Essence) and can't be bought into it again.
    An implant the character has without it (older cybereyes, imports) can still get it in the shop, free
    (`lacksIncluded`). On its own, in natural eyes / ears, an image or sound link costs 0.1 Essence.
  - Vision enhancements stay possible both in cybereyes (capacity) and alone (Essence), as in Chummer. A cyberdeck or commlink implant (SR5 p. 451-452) holds the device itself, bought
  at its own price (Chummer `<allowgear>`); the shop follows the same rules
  ([availability-and-shop.md](availability-and-shop.md#legality-and-limits)).
- Settings: `startingKarmaBonus` adds karma; starting nuyen is rolled at approval when asked.
- Skill groups (SR5 p. 88-89): a group bought with group points gives its skills the group rating. Skill points cannot
  raise one of them (the group can't be broken in the skill step: « belongs to the {group} group: skill points cannot
  raise it »); karma can (step 7), and so can a specialization, paid with 7 karma. Either breaks the group: « group
  broken » on the row, `compute().brokenGroups`, and the character's `skillGroups` leave it out (its skills keep their
  ratings, [advancement.md](advancement.md)). Same as Chummer's defaults (`data/settings.xml`: `usepointsonbrokengroups`
  False, strict skill groups off). The « Add a skill » menu offers the group's skills (« in the {group} group »), at 0
  points.

## Metavariants (Run Faster p. 89-104)

`shared/metavariants.ts` (`METAVARIANTS`), from Chummer5a (`data/metatypes.xml`, `priorities.xml`): 17 metavariants of
the five metatypes (Nartaki; Dryad, Nocturna, Wakyambi, Xapiri Thëpë; Gnome, Hanuman, Koborokuru, Menehune;
Hobgoblin, Ogre, Oni, Satyr; Cyclops, Fomorian, Giant, Minotaur).
- A metavariant replaces its metatype's attribute minimums / maximums (`metaMin`, `metaMax`, `attrLimits`) and its
  special attribute points at each Metatype priority (`metaPriority`; absent = not available, « {meta} is not
  available at Metatype priority {letter} »).
- Some cost extra karma at creation (`compute().karma.parts.metavariant`: Wakyambi 12, Fomorian 12, Satyr 10…).
  Chummer gives Hobgoblin −5 and Oni −4 at priority C: that karma is gained, as Chummer does.
- Racial qualities are the metavariant's own list (not the metatype's): catalog qualities written at 0 karma with
  their effects (`Racial trait ({meta})`, choice in the notes: Allergy (Sunlight)…; Gnome's Arcane Arrester at 2),
  outside the 25-karma quality limit. Vision (Low-Light, Thermographic) and the dwarf toxin resistance stay text traits
  (`metaTraits`); dwarf and troll metavariants keep the +20 % / +100 % lifestyle and trolls Reach +1 (Chummer
  `lifestylecost`, `reach`). Troll metavariants have no Dermal Deposits, so no « Dermal armor (troll) ».

## NPCs (SR5 p. 381-385)

The enemy generator (`shared/npcgen.ts`) builds deterministic tiered NPCs by Professional Rating 0–6 with the grunt
rules (core p. 381-385), optionally with a lieutenant.
