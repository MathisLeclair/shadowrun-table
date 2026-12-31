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
- Implant subsystems (SR5 p. 451-456; Chummer `allowsubsystems`): cyberware with a bracketed capacity (`[2]`,
  `[Rating]`) bought into a host implant (cybereyes, cyberears, cyberlimbs) uses the host's capacity and costs no
  Essence; it takes the host's grade (price and availability). Hosts accept Eyeware → Eyeware, Earware → Earware,
  Cyberlimb → bodyware, headware, cyberlimb accessories and enhancements… (`WARE_SUBSYSTEMS`). Bought on its own, the
  same item costs its normal Essence. A cyberdeck or commlink implant (SR5 p. 451-452) holds the device itself, bought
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
