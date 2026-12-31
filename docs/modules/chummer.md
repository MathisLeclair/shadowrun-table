# Chummer5a import / export

| | |
|---|---|
| server | `server/modules/85-chummer.ts` (owner of `state.chummer`), `server/lib/chummer/` (`parse.ts`, `export.ts`, `merge.ts`, `data.ts`) |
| client | `client/modules/chummer/` (ChummerActions on the sheet) |
| tests | `node tools/test-chummer.ts` (port 3271); fixture `tools/fixtures/chummer-test.chum5` (made with Chummer 5.226.0) |

## State and actions

Slice `state.chummer = { allowPlayerImport: true, pending: [{ id, ts, actorId, actorName, userId, userName, fileName,
xml, mugshots, diff, summary, warnings, status }] }` (`ChummerState`, `ChummerRequest`).
- Actions: `chummer/settings` (GM `{ allowPlayerImport }`), `chummer/resolve` (GM `{ requestId, approve, note? }`),
  `chummer/cancel` (owner/GM), `chummer/unlink` (GM `{ actorId }`).
- Routes: `POST /api/actors/import-chum5` (GM, new actor), `POST /api/chummer/import` (GM new actor, or `?actorId=` =
  update), `POST /api/chummer/preview`, `POST /api/chummer/update?actorId=` (3-way merge; players create a pending
  request unless allowed), `GET /api/chummer/export/:actorId` (owner/GM; the exported file becomes the merge base).
  `CHUMMER_DATA_DIR` overrides the Chummer data folder (default `../Chummer5.226.0/data`, never in git nor in the
  Docker image). Without it, `data.ts` falls back to `snapshot.json` (skills, metatypes, grades, and the Fake SIN /
  Fake License / Custom Item gear nodes; regenerate with `node server/lib/chummer/build-snapshot.ts`) and builds
  weapon, armor, 'ware and gear nodes from the app catalog (`catalogNode`: sourceid, stats, essence, avail/cost
  formulas, mounts; no `<bonus>`, `<spec>`). Qualities, powers, spells, vehicles, lifestyles, martial arts and
  grenades still export without a sourceid there.
- Actor fields: `actor.chummer = { xml, fileName, importedAt, syncedAt, exportedAt?, updatedAt?, sourceHash, created,
  appVersion, lang?, bags?, mounts?, mugshots? }` (xml stripped from the GM view by `gmFilter`), `item.chummerGuid`, `actor.realName`,
  `actor.metavariant`. Chummer mugshots go to the current table's uploads.

## Import, export, re-import

- Import `.chum5` → Actor (the original XML is kept in `actor.chummer = { xml, fileName, importedAt }`); `parse.ts`
  stores `<source>`/`<page>` on items and nested items ([book-refs.md](book-refs.md)) and the attribute / initiative
  bonuses from `<totalvalue>` and improvements ([rules/modifiers-stacking.md](../rules/modifiers-stacking.md#no-double-counting));
  `select…` effects get `item.choice` from `<extra>`. A child implant (cybereye enhancement…) costs no essence unless
  `<addtoparentess>` is true, as in Chummer's totals.
- Export Actor → `.chum5`: patches the stored original when present (karma, nuyen, attributes, skill ratings,
  condition, new/removed gear by Chummer `sourceid` = catalog id), otherwise generates a new file from the skeleton
  `server/lib/chummer/skeleton.chum5` (a copy of `tools/fixtures/chummer-test.chum5`). After opening an exported file in
  Chummer, run *Réappliquer les améliorations* if bonuses look off.
- Re-import never brings back items deleted in the app since the export, nor duplicates items the app keeps in another
  list (device in `actor.matrix`, shop SIN in gear).
- Inventory locations, bags (gear with contents → sub-inventory), clips and ammo: [inventory.md](inventory.md#imports).

## Nested lists

Parse reads every `<lifestyle>` (+ `<lifestylequalities>`, cost formulas like `25000 div 12`, `<basemultiplier>` of
standard / `<multiplier>` of advanced lifestyles, RF points, primary = `<primarytenant>` else the most expensive),
weapon `<accessories>` (+ `mounts` from the data `accessorymounts`), armor `<armormods>` (capacity evaluated with the
armor's capacity), vehicle `<mods>`, gear options and `<martialarts>/<martialarttechniques>` (`chummerEval()` evaluates
Chummer formulas: Rating, Capacity, Body…, `FixedValues`, `div`, `mod`, `number()`).
- Gear options (`parse.ts isGearOption`): a gear `<children>` node whose source id is in `gearoptions.json` (or whose
  Chummer data has `<requireparent />`) becomes `gear[].options` of its parent (glasses' Flare Compensation, Vision
  Enhancement 2…), not a gear item « in {parent} »; an option's own option children join the same list. Export writes
  them back as `<children><gear>` of the parent node (`SUB_SPECS.gear`). Actors imported before keep their flat items.
- Export: lifestyles and martial arts are ordinary lists; nested nodes are synced by guid in patch mode (removed →
  deleted, new → built from the Chummer data, rating/notes patched) and built in generate mode; new nested guids come
  back in `assigned.sub[subItemId]` (stored by 85-chummer).
- Re-import (merge.ts): nested lists are merged entry by entry by `chummerGuid` like the parent lists (app ids kept;
  entries added in the app since the last sync survive an upload that did not touch them); `sameItem` ignores nested
  ids. Quality `<basemultiplier>` ↔ `baseOnly`. `lifestyle.home` is app-only and kept ([lifestyles.md](lifestyles.md#homes)).
- `runs` (run stamps, [characters.md](characters.md#run-stamps)) and the history line `id`s are app-only: never written
  to the `.chum5`, kept by the merge (`mergeActor` starts from the current actor) and by a Foundry re-import. A run
  reward's history line still becomes exactly one `<expense>` per currency with its « Run: … » text.

## Weapon mounts

`<vehicle><weaponmounts>` ↔ `vehicle.mods[].mount` (`server/lib/chummer/mounts.ts`, [vehicles.md](vehicles.md#weapon-mounts)).
- Import: the core and Rigger 5.0 mounts (options included; drone options and ammo bins are `<mod>` of the mount) and the
  included mounts of the core models; the weapon on each joins `actor.weapons` with `vehicleId` + `mountId`. A mount the app
  has no size for (the drones' Micro) is only named in the vehicle's notes and stays in the file.
- Export: mounts are synced by guid like nested items; weapons are moved into or out of their mount node (a weapon taken off
  before its vehicle is deleted stays in the file).
- Re-import: `vehicleId` / `mountId` are compared as guids (each parse gives new ids), then point at the merged ids.
- `actor.chummer.mounts`: what the import read: `true` the core mounts, `'all'` the Rigger 5.0 ones too. On characters imported
  when only the core ones were read, the last-sync side is parsed the same way (`mounts: 'core'`), so nothing of the file is
  lost and the next re-import adds the others once. On characters imported before (no flag), the last-sync side is parsed without
  mounts (`parseChum5 { mounts: false }`), so an export leaves the file's mounts alone and the next re-import adds them once
  (a mount or weapon added by hand meanwhile takes the file's guid: `adoptMounts`).

## Migrating a Foundry PC onto its Chummer file

The Lazarus PCs came into the app from Foundry, whose Chummer import had lost structure (ware grade and subsystems,
nested gear, vehicles, languages, guids, portraits), while Foundry holds what changed in play after the old Chummer
file. `node tools/migrate-chummer-foundry.ts --actor <id>` merges both (rules in `tools/lib/chummer-foundry-merge.ts`):
- matched items (chummerGuid, catalogId — also across lists —, name, SIN choice, English name in the Foundry notes;
  same-catalog items paired by quantity first) take the Chummer item but keep the app id and play state (`qty`,
  `equipped`, contact ratings, burned SIN, gear rating…); nested entries merged by catalogId / name;
- Chummer-only items are restored (top-level ones with the note « Restauré depuis Chummer (fichier du …) — à vérifier »,
  children and subsystems without), app-only items stay, lifestyles stay the app's;
- karma, nuyen, attributes, skill ratings and condition stay the app's; street cred = Chummer's with the app career
  karma; a GM note and a history line « Migrated from Chummer ({file}, {date}) and Foundry » are added.
- `--seed` rewrites `data/seed/actors/pcs.json` (Chummer link without XML or portraits: `*.chum5` stays out of git);
  `--url <server> [--table] --password` replaces the actor on a running table through `actor/update` (XML stored,
  mugshots uploaded); `--dry-run` prints the report only; an actor already linked to that file is skipped (`--force`).
  The file and its date default to `chummerFile` / `chummerDate` of `data/seed/upgrades-restore.json`.
- Done: Christopher Armingstar (2026-11-28).
