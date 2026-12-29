# Character creation rules

Feature (drafts, approval, actions, UI): [modules/chargen.md](../modules/chargen.md).

## Priority system (SR5 p. 62-107)

- SR5 Priority system, letters A–E for metatype, attributes, magic/resonance, skills, resources (priority table SR5
  65; each creator step carries its page, `CHARGEN_STEP_REFS`, SR5 62-100). Code: `shared/chargen.ts` (`compute(data,
  { lookup, rules, settings })`), the same check on the client (live) and on the server (submit / approval).
- Gear prices and availability come from `client/modules/shop/rules.ts` (same authority as the shop,
  [availability-and-shop.md](availability-and-shop.md)); weapon accessories and armor mods are priced with their
  target's value (`WeaponCost`, `ArmorCost`, `Capacity`, « +2R » availability) and fitted with the shop rules (mount
  points incl. the weapon's included accessories, capacity, duplicates).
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

## NPCs (SR5 p. 381-385)

The enemy generator (`shared/npcgen.ts`) builds deterministic tiered NPCs by Professional Rating 0–6 with the grunt
rules (core p. 381-385), optionally with a lieutenant.
