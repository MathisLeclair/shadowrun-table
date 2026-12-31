# Character creation & enemy generator

| | |
|---|---|
| server | `server/modules/15-chargen.ts` (owner of `state.chargen`; also the `npcgen/*` actions) |
| shared | `shared/chargen.ts` (priority creation), `shared/npcgen.ts` (enemy generator) |
| client | `client/modules/chargen/` (ChargenPage, `EnemyGenerator.tsx` opened from the Bestiaire) |
| tests | `node tools/test-chargen.ts` (port 3711), `node tools/test-npcgen.ts` (port 3712) |

Rules (Priority system, NPC Professional Rating): [rules/chargen.md](../rules/chargen.md).

## Character creation

State `chargen` (`ChargenState`, `ChargenDraft`, `DraftData` in types.ts):
```js
chargen: { settings: { method: 'priority', allowPlayers: true, startingKarmaBonus: 0 },
  drafts: [{ id, userId, userName, status: 'draft'|'pending'|'approved'|'rejected', data (normalizeDraft), gmNote, ts, createdTs, submittedTs?, resolvedTs?, actorId?, check: { errors, warnings } }] }
```
- Drafts are checked live client-side and again by the server with `compute(data, { lookup, rules, settings })`; gear
  prices come from `client/modules/shop/rules.ts` (same authority as the shop). The draft data format is documented in
  the header of `shared/chargen.ts`.
- Gear may include weapon accessories and armor mods (`GEAR_FILES` + `accessories`, `armormods`; `CREATION_UPGRADES`):
  a draft gear row `{ ref, file, target: <weapon/armor row id>, mount? }` is priced with its target's value and fitted
  with the shop rules (`accessoryFit`, `armorModFit` of `client/modules/shop/rules.ts`, passed in `ctx.rules`).
  `buildActor()` gives weapons their `mounts` and included accessories (like a shop purchase), armors their
  `capacity`, then installs the upgrades (`paid`, `effects`, armor-mod `bonus`). UI: « Accessoires d’armes » /
  « Modifications d’armure » sections of the gear step, « Sur l’arme / l’armure » + mount pickers.
- Vehicle modifications (`vehiclemods`, target = a vehicle row): `compute()` fits them on a simulated vehicle with its
  factory weapon mounts (`addFactoryMounts`) using the shop rules passed in `ctx.rules` (`vehicleVars`,
  `vehicleModFit`: slots per category, weapon mounts « Body ÷ 3 », `vehicleModMaxRating`: Body / Seats; `mountQuote`
  for a manual operation). The line carries `slots`; availability is relative to the vehicle (or the mount) like a shop
  purchase, then checked against 12 (GM exception possible). `buildActor()` installs them on the built vehicle as a
  shop delivery does (`installMount`, or a mod with `slots`, `category`, `effects`, `paid`). UI: « Modifications de
  véhicule » section, « Sur le véhicule » picker, rating capped by the vehicle.
- Implant subsystems (`shared/implants.ts`, shared with the shop: `hostProblem`, `canHostWare`, `wareCapacity`,
  `needsParent`, `oncePerHost`…; rules in [rules/chargen.md](../rules/chargen.md)): a cyberware row with
  `target: <host implant row id>` is priced with the host's grade, costs no Essence (but what adds to a parent that
  pays Essence), and fills the host's capacity — or, for a cybergun accessory, the capacity of the cybergun's host.
  Subsystem rows are priced after their host at any depth (arm → cybergun → laser sight). Errors (misfit line): host
  gone or wrong (« {item} cannot go into {host} », « … is already included in {host}. »), over capacity, a second
  cyberlimb enhancement of the same kind (« (one per limb) »), customization above the metatype's natural maximum
  (`metaMax`), a part that needs a parent bought alone (« … only goes into an implant… »). A « +N » part raises its
  host line's availability, checked again against 12. `buildActor()` gives the augmentation `parentId` = the host's
  id (the sheet lists it under the host) and builds what the host comes with (`builtInSubsystems`: the image link of
  cybereyes, `included: true`, free). UI: « Installé dans » picker in the item detail (hosts at any depth, plus
  « Seul (Essence) » unless the part needs a parent), capacity badge for hosts with capacity of their own; removing a
  host removes its subsystems.
- Gear in an implant (`canHoldGear`, catalog `stats.allowGear`): a gear row with `target: <implant row id>` (the
  cyberdeck in a cyberdeck implant — itself in a cyberarm or not —, a commlink in a commlink implant, drugs in an
  auto-injector) is priced as usual; one matrix device per implant (« {host} already holds a device. »); a cyberdeck /
  commlink implant without one gets a warning. `buildActor()` sets `gear.implantId` (the sheet shows « in {implant} »);
  the deck is the Matrix device as usual and programs go to `matrix.programs`. UI: « Installé dans » picker for gear
  (implants of the purchases, or « Porté (non implanté) »); removing an implant removes what it holds, at any depth.
- GM exception (`DraftData.gear[].gmAllowed`): the GM can allow one row above the creation limits — availability above
  12, beta / delta grade — with the « Exception du MJ » toggle in the item detail (shown when the item is over a limit;
  the GM's grade list has beta / delta) or on the cart row. `compute()` then gives a warning (« …, exception du MJ »)
  instead of the error, so the draft can be submitted and approved without `force`. Players see the badge but cannot
  set it: `chargen/saveDraft` from a player keeps `gmAllowed` only on a row that already had it, with the same `ref`,
  `rating` and `grade`.
  An implant's exception covers what is in it: its grade, and the « +N » availability its parts add to it.
- Actions: `chargen/saveDraft {draftId?, data}` → `{ draftId, check }`, `chargen/submit`, `chargen/withdraw`,
  `chargen/delete` (owner or GM); GM: `chargen/resolve {draftId, approve, note?, force?, type?}` (approve =
  `buildActor()` → new PC assigned to the player, starting nuyen rolled when asked), `chargen/create {draftId?|data,
  type, assignTo?, force?}`, `chargen/settings`. Players only receive their own drafts. Transient event
  `chargen:resolved { draftId, status, note, actorId? }` to the owner + GM.
- Metatype step (`steps-basics.tsx` StepMetatype): the five metatypes, then « Metavariant » cards for the chosen one
  (« Standard {meta} » + its Run Faster metavariants: special points at the Metatype priority, extra karma or karma
  back, attribute limits with the differences in amber, racial qualities, 📖 chip). `DraftData.metavariant` (English
  id, '' = none; dropped when it doesn't belong to the metatype) → `actor.metavariant`. Rules:
  [rules/chargen.md](../rules/chargen.md#metavariants-run-faster-p-89-104). The sheet shows « Nocturna (Elf) »
  (`metaLabel()` of `client/lib/i18n.ts`); the GM's edit mode has a metavariant select next to the metatype
  (`actor/update { metavariant }`, Chummer imports keep theirs).
- Skills step (`steps-skills.tsx` StepSkills): every allowed active skill, one lean row each, by category (collapsible,
  with the number invested; « Invested only » hides the rest). In a category, a group's skills are gathered under a
  **group header** where the group is bought (points / karma, its free Magic-priority rating as a badge; not offered
  when one of its skills is not allowed); a separate group panel no longer exists. A skill with skill points, a group
  rating, a free Magic rating, karma or a specialization is highlighted (cyan bar, tinted row, filled rating); a
  bought group's header is magenta; untouched skills are faded. A skill raised or specialized on its own inside a
  bought group shows ⚠ (group broken, SR5 p. 89). Setting everything back to 0 drops the skill or group from the draft.
  Each row has an « i » card (`SkillInfo.tsx`, hover or focus: description, attribute, category, group, limit,
  defaulting, common specializations, book page) and a 📖 chip in the Book column (core rulebook: page only).
  Descriptions are written for the app (`skill-info.ts` SKILL_DESC); specializations come from Chummer5.226.0
  `skills.xml` (French: `lang/fr-fr_data.xml`).
- Qualities step (`steps-traits.tsx` StepQualities, `QualityFilters.tsx`): Positive / Negative tabs, then
  - **books** (collapsible): every book that adds qualities, with its description and one 📖 chip per qualities
    section (`QUALITY_BOOKS` of `chargen/quality-tags.ts`: printed pages; a book without sections opens at its first
    quality in the catalog), and « Only this book ». The Core rulebook is selected by default;
  - **tag chips**: the selected tags must **all** match (Adept + Combat = qualities tagged both); each chip shows how
    many qualities it would leave. A row's meta line lists its tags.
  Tags are catalog data, `stats.tags` of `qualities.json`, built by `tools/lib/quality-tags.ts` (`qualityTags()`):
  Chummer requirements (Adept, Magician, Technomancer, metatype, A.I. → Matrix), bonus tags (attributes, essence
  multipliers, toxin resistances, contacts and lifestyle…), skills (by category: Firearms → Ranged + Combat), the
  built effects, whole-word name rules, then hand corrections (`QUALITY_TAGS`: `add` / `remove` / `only`). Tags:
  Social, Combat, Melee, Ranged, Martial Arts, Attributes, Physical & senses, Skills & knowledge, Adept, Magician,
  Technomancer, Matrix, Rigger & vehicles, Gear, Cyberware, Metahuman, Mental & health, Background. The build warns
  about a quality without tag and about a `QUALITY_TAGS` name that matches nothing; `test-chargen` checks both lists.
  Each quality has an « i » card (`QualityInfo.tsx`, `InfoHover.tsx` shared with the skills): on hover or focus it
  fetches the quality's text from the book on this server (`GET /api/books/:code/entry`, [books.md](books.md)) and
  shows it (heading and « COST: … KARMA » removed, 900 characters at most), then what the app applies by itself (its
  catalog effects in words, with their condition), karma (per level), tags and page. A book not on the server, or an
  entry the reader cannot find, says so.
- Martial arts step (`steps-martial.tsx`, step id `martial`, after Qualities): draft `martialArt: { catalogId,
  techniques: [catalog ids] } | null` (`data/catalog/martialarts.json`). Run & Gun p. 128: **one style** at creation,
  bought with karma; the style's karma (`stats.karma`: 7, Way of Unified Mana 15) includes its first technique, each
  further one costs `stats.techniqueKarma` (5), **5 techniques** at most (27 karma). `compute()` adds
  `karma.parts.martialArts` and checks: unknown style, a technique of another style, more than 5 techniques, Way of
  Unified Mana without the adept or mystic adept type (Chummer `<required>`); no technique is a warning.
  `buildActor()` writes `actor.martialArts` in the same shape as a style learned in play (Training,
  [rules/advancement.md](../rules/advancement.md#martial-arts-rg-p-128)).

## Enemy generator

Actions in `15-chargen.ts`, rules in `shared/npcgen.ts`, UI `chargen/EnemyGenerator.tsx` from the Bestiaire.
- Deterministic tiered NPCs (Professional Rating 0–6, grunt rules): `generate()/generateEncounter({ archetype, tier,
  metatype, seed, grunt?, lieutenant? }, { find, rules })` → bestiary Templates (accepted by `sanitizeTemplate()` of
  30-combat). The same input always gives the same template.
- GM actions: `npcgen/preview {…}` → `{ main, lieutenant, unitName }` (nothing stored); `npcgen/create {…,
  saveToBestiary, spawn?: { mapId (null = actors only), count, x?, y?, hidden?, addToCombat? } }` → `{ templateIds,
  actorIds, tokenIds, mapId, unplaced }`. Spawning goes through `bestiary/spawn` ([combat.md](combat.md)); saved
  templates land in folder « Générés ». Generated names/descriptions are stored French data.
