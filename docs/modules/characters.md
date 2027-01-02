# Characters & sheet

PC and NPC sheets: the `actors` slice, item lists, nested upgrades and who may change what.

| | |
|---|---|
| server | `server/modules/10-characters.ts` (owner of `state.actors`), `server/lib/augment.ts` (baked item bonuses) |
| shared | `shared/sr5.ts` (attributes, SKILLS, `derive()`, `skillPool()`, `armorTotal()`), `shared/types.ts` (`Actor` and item types) |
| client | `client/modules/sheet/` (SheetView, MySheet, CharactersPage, LogDock, `sheet-data.ts`, `common.tsx`) |
| tests | `node tools/test-characters.ts` (port 3270) |

Related pages: [dice](dice.md) (`dice/roll`), [inventory](inventory.md) (weapons, ammo, containers),
[lifestyles](lifestyles.md), [contacts & SINs](contacts-sins.md), [modifiers](modifiers.md), [training](training.md),
[book references](book-refs.md).

## State

`actors: { [id]: Actor }` — PCs and spawned NPCs share this schema (`Actor` in types.ts). Facts the type doesn't say:
- `skills[].id` is a `sr5.SKILLS` id (`'pistols'`) or a custom slug; `knowledge[].type` is street / academic /
  professional / interest / language.
- `augmented` = bonuses from 'ware/adept powers (cap +4 applied by `sr5.attr`); `initiative` = extra dice (wired
  reflexes…) and flat bonus; `monitors` = overrides (grunts/critters), default from `derive()`; `edge.current` (max =
  `attributes.EDG`).
- `notes` = owner + GM, `gmNotes` = GM only (stripped for players); `hidden` NPC: players don't see it in lists;
  `retired` PC no longer played (Ank'Lay).
- `vision` (`lowLight`, `thermo`, `darkRange` in cells) is used by the map; `npc` (professional rating, grunt, tactics,
  loot) for NPCs only.
- `training` is owned by the training module, `magic` is written by training ([training.md](training.md)).
- `history: [{ id, ts, text, i18n?, karma?: delta, nuyen?: delta, account?, chummer? }]` = money/karma ledger,
  appended only through `server/lib/history.ts addHistory(actor, entry, now, { account })`: a stable `id` (`h_…`),
  the last 500 lines kept, and on nuyen lines the `account` they went through; `normalizeActor` gives an id to older
  lines at boot. The Chummer export ignores `id` and `account`. `bankPrimary?` = default payment account. Both:
  [contacts-sins.md](contacts-sins.md#bank-accounts). A GM direct edit of `nuyen` writes a « GM correction » line.
- `runs: RunStamp[]` = the runner's « passport » of completed runs (app-only, never written to the `.chum5`), see
  [Run stamps](#run-stamps).
- Extra fields: `realName?`, `metavariant?` (Chummer), `chummer?` ([chummer.md](chummer.md)), items may carry
  `chummerGuid`, `source?` / `page?` on every item and nested item ([book-refs.md](book-refs.md)),
  `foundry: { id, world, importedAt }` (Foundry import), `afflictions` ([attacks.md](attacks.md)).
- `augmentations[].bonus` / `powers[].bonus` / `qualities[].bonus` = attribute / initiative bonus actually stored on the
  actor (`{ attributes: { REA: 1 }, initiativeDice: 1, initiative: 6 }`, from the catalog effects —
  `server/lib/augment.ts bakeItemBonus` — reversed on removal/sale, re-applied on a rating / level / choice change).
- `weapons[].augId` = implant weapon of that augmentation (removed with it, never sold separately).
- `gear[].paid` = unit price paid in the shop; map tokens carry `moveBudget: { key, meters }` (combat movement, maps
  module).

Derived values: `import { derive, skillPool, rollDice, attr, SKILLS, SKILL_BY_ID } from '/shared/sr5.ts'` — never store
derived numbers (with modifiers: `derivedWithModifiers` / `deriveFull`, [modifiers.md](modifiers.md)).
Default roll limit: `skillDefaultLimit(def, attr)` (shared/sr5.ts) — a skill's own `limit`
('physical'|'mental'|'social'|'astral', or null = none, e.g. spellcasting/pilot) overrides its category.

## Permissions

Player permissions on their own actor: condition, edge.current, armor equipped/location, gear qty (lower only — only
the GM raises a quantity)/notes/active/location, weapon notes/equipped/location/ammoLoaded (lower only), containers
(inventory/*), fire & reload (weapon/*), gear actions (gear/use, gear/restock — `Gear.uses`, the uses left before a
restock, is lowered by players only through these actions; the GM edits it, see [gear-actions.md](gear-actions.md)),
notes, portrait, bio, color, contacts notes, pinned rolls (`pinnedRolls`, the phone « My turn » screen: see
[workspace.md](workspace.md#phone-narrow-screens--900px)). Attributes/skills/karma/nuyen/
qualities change only via GM edit, shop, or training.

Players' view of actors: own PCs without `gmNotes` and NPC tactics/loot, run stamps without `questId` / `sessionId`; other PCs also without `notes`, `history` (empty) and `bankPrimary`; visible NPCs
as `NpcStub` (`{ id, type, name, portrait, color, metatype, templateId, status }`); hidden NPCs removed.

## Actions

Sheet: `actor/create { type, name, ...fields } → id`, `actor/update { actorId, patch }`, `actor/delete { actorId } |
{ actorIds }`, `actor/duplicate { actorId, name? } → id`, `actor/import { file, userId? } → { id, spirits }` ([runner files](#runner-files)), `actor/adjust { actorId | actorIds, karma?, nuyen?, reason, account? }`
(end-of-session rewards), `actor/setPrimaryAccount { actorId, account }`, `actor/heal { actorId, amount, type: 'P'|'S'|'all' }` (owner / GM manual healing through
`healDamage()`: Physical heals overflow first, sound and log line; `all` clears the tracks and the treatment record —
[healing](healing.md)), `edge/spend { actorId }` → remaining
Edge, `edge/refresh { actorId } | { all: true }`. Items: `actor/addItem|updateItem|removeItem` and the sub-item actions
below. Removing an augmentation takes its subsystems with it, at any depth (`parentId`: cybereye enhancements, the
cybergun in a cyberarm…), detaches their bonuses, gives back their Essence too when `adjustEssence`, and clears the
`implantId` of the gear it held. The sheet's edit mode lists subsystems under their implant (↳) and asks before
removing them; the row buttons stay in view when a wide table scrolls. Rolls: [dice.md](dice.md); `weapon/*`, `inventory/*`: [inventory.md](inventory.md); `actor/sinCheck|sinBurn|
contactRoll|giveContact`: [contacts-sins.md](contacts-sins.md).

Damage: `'actor/damage'` `{ actorId, amount, type: 'P'|'S' }` (overflow rules: [rules/combat.md](../rules/combat.md#damage-sr5-p-169)). The combat UI calls it; the attacks module uses its body `applyDamage(ctx, actor, n, type, { cause? })`. After the
boxes are filled, `damageHooks` run (34-heal: wound sets of `actor.treatment`, [healing](healing.md)).

## Run stamps

`actor.runs` (`RunStamp` in types.ts, helpers in `shared/runs.ts`): one stamp per runner and run; the runners of one
reward share a `runId` and list each other in `team`. A stamp never stores money: `historyIds` link the
`actor.history` lines the reward created, and `runPayout(stamp, history)` sums their `nuyen` / `karma` (a line trimmed
by the 500 cap shows « payout not in the ledger any more »; without the runner's ledger the amounts are not shown).

| action | who | payload |
|---|---|---|
| `actor/adjust` | GM | optional `run: { title, questId?, sessionId?, dateLabel?, outcome?, moments?: string[] }`: each actor gets its history line (reason « Run: {title} », a stored i18n key, unless a reason is typed) and a stamp linked to it. With `run`, karma = nuyen = 0 is allowed (stamp without a history line). Hidden NPCs get no stamp. |
| `actor/addRun` | GM | `{ actorIds, run, historyIds?: { [actorId]: string[] } }` → runId: retroactive stamp; linked ids must exist in that actor's history and not be linked by another stamp. |
| `actor/updateRun` | GM | `{ runId, patch: { title?, questId?, sessionId?, dateLabel?, outcome? } }`: every stamp of the run. |
| `actor/removeRun` | GM | `{ runId, actorId? }`: removes the stamps (and the runner from the teams); the history is untouched. |
| `actor/runMoment` | owner / GM | `{ actorId, runId, text }` → moment id, or `{ actorId, runId, remove: momentId }` (players: their own moments only). |

Checks: non-empty `title` (≤ 120), `questId` / `sessionId` exist or are '', `outcome` in `clean | messy | hot`
(default `clean`), `dateLabel` ≤ 40, moments trimmed, ≤ 200 characters, ≤ 10 per stamp; « Run not found ».
`day` = `state.training.daysElapsed` when stamped. `actor/duplicate` resets `runs`; a bestiary template drops it.

UI: sheet tab « Runs » (`client/modules/sheet/tab-runs.tsx` + `runs.css`, after « History », shown when the actor has
stamps or to the GM): a grid of ink stamps (double ring, tilt from a hash of `runId`, cyan / amber / red by outcome,
« HOT » band), a detail with the moments, the team, the linked ledger lines and, for the GM, Edit / Remove and « Add a
past run ». The rewards dialog (`RewardsDialog`, Characters page, also opened preset from a done quest in the Quests
view) and the single-runner adjustment have a « Record as a completed run » section.

## Portrait

The sheet header's portrait (owner / GM: click to pick a file, ✂ to recrop the current one), chargen's Concept step and
the NPC template editor all go through `usePortraitCrop(onUploaded)` (`client/lib/ImageCrop.tsx`): picking a file opens a
square crop dialog (drag to move, wheel / slider / `+` `−` to zoom, arrows to nudge; the round guide is the map
token), then uploads a square WebP of at most 512 px (`OUTPUT_SIZE`; PNG where the browser cannot encode WebP; no
upscaling of smaller crops) through `/api/upload` and sets the URL (`actor/update { portrait }`). « Keep original »
uploads the picked file untouched (animated GIFs). « Recrop » opens the current portrait (same-origin uploads; a
picture from another site without CORS cannot be read back and is refused with a message). Geometry is pure in
`client/lib/crop.ts` (`node tools/test-crop.ts`).

## Runner files

Move a runner between tables and servers with everything this app keeps (`server/lib/runner-file.ts`, client
`sheet/runner-file.tsx`). Not the Chummer export: nothing is lost (ammo, containers, effects, pinned rolls, history…).

- **Export**: `GET /api/actors/:id/runner` → « <name>.runner.json »: the GM (sheet toolbar « Export »), or the runner's
  player (« Export runner » under the sheet header). A spirit has none (it travels with its summoner).
  ```
  { format: 'shadowrun-table/runner', version: 1, exportedAt, from: { table },
    actor,                       // the whole character; the player's copy has no gmNotes
    spirits: [actor],            // bound spirits (spirit.summonerId = the runner)
    files: { [url]: { name, data: base64 } } }   // uploads it shows: portrait, images in notes / bio / history
  ```
  Left out (`portableActor`): spells sustained on / by others (`magic.sustaining`, `magic.spellEffects`), the run log's
  `questId` / `sessionId` (titles, dates, rewards stay). The Chummer file (`chummer.xml`) travels. Images: 100 MB at
  most together (`RUNNER_FILES_MAX`, else 413).
- **Import** (GM): Characters › « Import a runner » takes a runner file (or, as before, a .chum5 or JSON sheet: the
  Chummer import). The dialog shows the runner (name, metatype, karma, nuyen, where from, spirits, images, Chummer
  file) and the player who gets it (the only player without a runner by default; « nobody yet »). The client uploads
  each embedded file (`/api/upload`), writes the new URLs where the old ones were, then sends
  `actor/import { file, userId? } → { id, spirits }`: a **new** character (new id; nothing on the table is replaced),
  built field by field as a GM edit builds one (`actorFrom`: `sanitizeTop`, `normalizeActor`), « Imported from
  {table} » in its history, its bound spirits created and re-linked, given to `userId`. Refused: not a runner file, a
  file from a newer version (`version` > `RUNNER_VERSION`), an unknown player.

**Back and forth** (a runner at several tables, `shared/runner-sync.ts`):

- `actor.runnerId`: the runner's permanent id, given at its first export and kept by every import (a duplicate, or an
  « import as a new character », gets a new one). `actor.runnerSync { at, from, summary }`: what the runner held at its
  last export or import on this table (`runnerSummary`: karma, total karma, nuyen, item ids and names of the main
  lists, history entry ids). Every export and import sets it.
- Import of a file whose `runnerId` is a runner of this table: the dialog offers « Update {name} from the file » (or a
  copy). It shows what the file brings (`runnerDiff` between the runner here and the file) and, when the runner changed
  here since its last sync (`localChanges`: karma, nuyen, items; history is merged, so not counted), what the update
  undoes, in an amber box; « Replace anyway » must be switched on first. `actor/import { file, targetId }` →
  `runnerUpdate()`: the character comes from the file; kept from this table: its id, player, tokens (their name /
  portrait follow), GM notes, retired / hidden, and its run stamps' quest / session links (by stamp id); history and
  run log are merged by id (nothing lost); its bound spirits are replaced by the file's; « Updated from {table} ».
- Players: « Update from a runner file » under their sheet header (once the runner has a `runnerId`). The images are
  uploaded, then `actor/importRequest { actorId, file }` stores a request (`state.runnerRequests`: one pending per
  runner, with `changes { file, local }`; the file itself stays on the server: `filter` / `gmFilter` drop it). The GM
  approves or denies it in « Runner files awaiting approval » on the Characters page (`actor/importResolve { requestId,
  approve }`: approve = `runnerUpdate`); the player sees its status, `actor/importCancel` withdraws it. Pending
  requests + the 10 most recent resolved are kept.

Tests: `node tools/test-runner-file.ts` (two tables: export with a portrait, a notes image and a bound spirit; the
player's copy; import on the other table; played there, brought back as an update; a conflict and a player's request
approved by the GM; copies get a new runner id).

## Nested items (accessories, mods, options, techniques)

Nested lists restore what the characters had in Chummer (upgrades lost on the way Chummer → Foundry → app). Sub-items
keep the English Chummer/catalog `name` and the French `nameFr` (display with `itemName()`), `catalogId` = Chummer
GUID, `chummerGuid` once synced. Types: `Accessory`, `ArmorMod`, `VehicleMod`, `LifestyleQuality`,
`MartialArtTechnique`. Facts the types don't say:
- `Accessory.mount`: 'Top'|'Under'|'Barrel'|'Stock'|'Side'|'Internal'|''; `included` = built in; `equipped: false` = off;
  `effects { accuracy?, rc?, rcGroup? (same group: best one only), dicePool?, smartgun? }`.
- `ArmorMod.capacity` may be < 0 (YNT Softweave adds room); `effects { armor? }`.
- `VehicleMod`: `slots`, `category`.
- `GearOption` (`gear[].options`): what is fitted inside a gear item — glasses' vision enhancements, a microphone's
  audio enhancements (catalog `data/catalog/gearoptions.json`: the Chummer gear with `<requireparent />`); `capacity`
  used in the parent. Its catalog effects count while the gear item is `active` (`shared/modifiers.ts`), and an option
  with effects gives the item its worn / on toggle (`gearHasEffects`). Combat senses (smartlink, flare compensation)
  read option names too. The GM picker offers the option categories the item takes (gear catalog `stats.addons`,
  Chummer `<addoncategory>`).
- Weapons: `mounts?: ['Top'|'Under'|'Barrel'|'Stock'|'Side']`, `accessories`; `accuracy` / `rc` are BASE values,
  accessories add. Armor: `capacity?`, `mods`.
- Martial arts: `martialArts: [{ id, catalogId?, name, rating (1), techniques: [{ id, catalogId?, name, nameFr?, notes?,
  chummerGuid? }], notes?, chummerGuid? }]`. Lifestyles: [lifestyles.md](lifestyles.md).

Pure helpers (`client/modules/sheet/sheet-data.ts`): `SUB_LISTS` (`weapons → accessories`, `armor → mods`,
`vehicles → mods`, `gear → options`, `lifestyles → qualities`, `martialArts → techniques`), `weaponMods(w)` → `{ accuracy, rc, dicePool,
smartgun }`, `armorMods(ar)` → `{ used, total, bonus }`, `vehicleSlots(v)` (total used) / `vehicleSlotsByCategory(v)`
(per R5 pool, labels `VEHICLE_MOD_CATEGORIES`), `catalogToItem()` / `subFromCatalog(catalog, entry, rating)` for the
catalogs `lifestyles`, `martialarts`, `lifestylequalities`, `accessories`, `armormods`, `vehiclemods`, `gearoptions`. `normalizeActor`
gives every actor `lifestyles: []` / `martialArts: []`, ids to nested items, one primary lifestyle (legacy migration:
[lifestyles.md](lifestyles.md)).

Players switch weapon accessories on / off and move them between mounts with `shop/setAccessory`
([shop-upgrades.md](shop-upgrades.md#actions)).

Actions (GM; players read-only): `actor/addItem|updateItem|removeItem` accept the lists `lifestyles` and `martialArts`
(lifestyle: `monthlyCost` is always recomputed, `primary: true` moves the primary flag) and sanitize nested arrays
passed with an item; `actor/addSubItem { actorId, list, itemId, sub: 'accessories'|'mods'|'options'|'qualities'|'techniques',
item } → subId`, `actor/updateSubItem { …, subId, patch }`, `actor/removeSubItem { …, subId }` (`sub` must match
`SUB_LISTS[list]`, else « Sous-liste inconnue : {sub} »). Sanitizing (`sanitizeSub`) keeps the shop-only fields on GM
edits: `paid`, `choice`, accessory `extraMount` / `effects`, armor-mod `effects.armor` / `bonus`, vehicle-mod `effects`.

Display: the sheet shows the accuracy / RC of a weapon WITH its accessories (`weaponMods`), a « smartgun » badge
(« smartgun +2 », cyan, while its wireless dice apply; the tooltip says why they are off: no smartlink, wireless off
on the weapon, PAN not in AR / VR), the smartgun Accuracy +2 and dice in the Pool / Acc. columns
([modifiers](modifiers.md#helpers) `smartgunModifiers`), accessory `dicePool` added to the attack roll; armor
rows show their mods, « Capacité used/total » and the mods' armor bonus (`+2` from Gel Packs — counted:
`shared/sr5.ts armorTotal()` adds Σ `mods[].effects.armor` of equipped mods to each equipped armor, `armorValue(a)` /
`armorModBonus(a)`; armor `rating` is the BASE value: Chummer `<armor>`, Foundry `armor.base` — a Foundry rating taken
from `armor.value` (mods included) gets no `effects.armor`, nor do restored mods with `ratingIncludesMods`); vehicles
their mods and slots (« 9 emplacements utilisés (Protection 6 · Carrosserie 3) »); « Contacts & SIN » the lifestyles
(cost breakdown, options); « Combat » the « Arts martiaux ». GM edit mode: a « Accessoires / Modifications / Options /
Techniques (n) » button on each row of the list editor opens the nested editor (blank or from the catalog; techniques
from the martial art's `stats.techniques`). A catalog pick gets the values that depend on the parent item from
`rules.ts upgradeFields()` (the parent's catalog entry is loaded): capacity with its Capacity (YNT Softweave), slots
with its Body (Gecko Tips), price with its value (« Weapon Cost »…; left at the catalog price when the parent's value
is unknown).

Gear tab (`client/modules/sheet/subrows.tsx`): weapon accessories, armor mods and gear options are indented rows under
their item (mount, rating, effect, built-in, off, book reference, notes; the owner / GM switches an accessory on / off
there with `shop/setAccessory`), and so are implant subsystems under their implant (nested to any depth, « Subsystem of
X » left out of the note). A « ▾ n » before a parent folds its rows; « Show upgrades » at the top of the tab folds them
all (unfolding one parent then opens only that one). Both are kept per browser (`localStorage 'sr.gear.subs'`:
`{ hide?, closed?: [parentId] }`). Other tabs (Combat, Inventory) keep their chips / one row per item.

Implant subsystems are not a nested list: they stay `augmentations[]` rows with `parentId` = the implant's id
(cybereye enhancements in their cybereyes, cyberlimb parts…). The Chummer parse sets it from `<children>`;
`linkSubsystems()` (`sheet-data.ts`, run by `normalizeActor` and after `fillItemNames`, so the parent's catalog
`nameEn` / `nameFr` is known) drops a link to a missing implant or a loop, and links an implant with no `parentId`
whose note starts with « Subsystem of X » / « Sous-système de X » (imports before `parentId`) to the closest implant
named X (name, `nameEn`, `nameFr`) listed before it. The note is kept (the Foundry merge tool and the Chummer migration
read it).
Gear held by an implant (the cyberdeck in a cyberdeck implant, bought in the creator or the shop) keeps its `gear[]` row
with `implantId` = the implant's id; the Gear tab shows « in {implant} » (nothing when the implant is gone).

Buying, fitting and selling upgrades: [shop-upgrades.md](shop-upgrades.md). Chummer and Foundry mapping of nested
lists: [chummer.md](chummer.md#nested-lists), [foundry.md](foundry.md#nested-lists).
