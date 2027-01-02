# Shadowrun Table — developer docs

Documentation for AI coding agents and humans working on the app (`app/`). Each page answers one kind of question;
read the one you need, not all of them. Repo rules and commands: [AGENTS.md](../AGENTS.md). User guide:
[app/README.md](../app/README.md).

## Start here (agents)

1. [AGENTS.md](../AGENTS.md) — stack, layout, commands, the rules that matter.
2. [architecture.md](architecture.md) — the server module and client contracts; the module map tells you which page
   covers the code you are about to touch.
3. `app/shared/types.ts` — the data model; [data-model.md](data-model.md) explains what the types don't.
4. The feature page of the module you change, and the [rules](rules/README.md) page if you touch SR5 rules.
5. [testing.md](testing.md) — which test file to run and on which ports.

## Core

| page | answers |
|---|---|
| [architecture.md](architecture.md) | process layout, module map, `ServerModule` / `ActionContext`, table scope, views & filters, client contract (`send`, `useGame`, UI kit, UI store, registry), routing, persistence, security |
| [data-model.md](data-model.md) | slices and their owners, ids, units, what players receive, boot normalisation, content packs |
| [testing.md](testing.md) | how to write and run tests, port range of every test file, integration checks |
| [i18n.md](i18n.md) | French keys + English dictionaries, client/server API, translator rules, checker |
| [deploy.md](deploy.md) | VPS (Docker, port 8095), auto-deploy, backups, rollback, environment variables, releases (version, tags, Docker image) |

## Features

| page | answers |
|---|---|
| [modules/core.md](modules/core.md) | config, users, chat, log entries, core actions |
| [modules/onboarding.md](modules/onboarding.md) | GM « Getting started » checklist, players' welcome tour (coach marks), first-visit tab hints, « ? » help of each tab, per-user flags |
| [modules/command-palette.md](modules/command-palette.md) | Ctrl/⌘+K search over everything the user can see, commands, how a module makes its results openable |
| [modules/workspace.md](modules/workspace.md) | multi-view: split pane, floating panels, pop-out windows, dock width, phone layout (bottom tab bar), what modules must handle |
| [modules/characters.md](modules/characters.md) | actor sheet fields, permissions, sheet actions, damage, nested upgrades (accessories, mods, techniques) |
| [modules/dice.md](modules/dice.md) | `dice/roll` payload, `performRoll`, Second Chance, 3D dice |
| [modules/inventory.md](modules/inventory.md) | FR/EN item names, ammunition, firing, reloading, ready weapons, containers, import of locations |
| [modules/gear-actions.md](modules/gear-actions.md) | what items do: definitions, `gear/use` (reach, charges, targets, action cost), medkit uses and restock, drugs, slap patches, syringes, timed effects (`actor.effects`), addiction reminder, Use button |
| [modules/healing.md](modules/healing.md) | First Aid, Medicine, stabilization and bleeding out, natural recovery (downtime hooks), Heal / Stabilize spells, Treat dialog |
| [modules/lifestyles.md](modules/lifestyles.md) | lifestyles and options, homes (apartment layouts), legacy migration, historic Chummer restore |
| [modules/city.md](modules/city.md) | « Seattle » tab: traced districts, homes on the city map, district zoom, invitations, `shop/move` |
| [modules/contacts-sins.md](modules/contacts-sins.md) | fake SINs and their checks, contact dossiers and rolls |
| [modules/social.md](modules/social.md) | opposed social tests: NPC attitudes, Social Modifiers table rows, GM prompt, net hits, social blunders |
| [modules/demolitions.md](modules/demolitions.md) | explosive charges: make, shape, build, place (ground, barrier, vehicle, building) and detonate; car bombs, breaching |
| [modules/modifiers.md](modules/modifiers.md) | catalog effects, conditions and switches, modifier sources, helpers, server authority on rolls |
| [modules/chargen.md](modules/chargen.md) | priority character creator (drafts, approval), enemy generator |
| [modules/maps.md](modules/maps.md) | map state, tile legend, tile art styles (detailed / painted), vision and fog, map actions, drawings and laser pointer, segment walls and image backgrounds |
| [modules/map-library.md](modules/map-library.md) | server-wide fragmaps, instances, publish/update, signed image links, admin |
| [modules/combat.md](modules/combat.md) | bestiary templates, spawning, initiative tracker, Matrix entries |
| [modules/attacks.md](modules/attacks.md) | targeted attacks, grenades and blasts, defense / soak flow, afflictions, map marks |
| [modules/vehicles.md](modules/vehicles.md) | vehicles & drones: control modes, Vehicle Tests, mounted weapons, vehicle tokens, ramming, chase combat |
| [modules/chase.md](modules/chase.md) | the chase screen in the Map tab: road, actions with odds, vehicle interior, shared screens; Rigger 5.0 advanced driving |
| [modules/vehicle-packs.md](modules/vehicle-packs.md) | 3D vehicle packs: format, checks and limits, `/admin` card, order, access per table, file addresses, which model a vehicle uses, pictures on the card and the map, weapon mounts on the model, the « View in 3D » window, `tools/vehicle-pack.ts` |
| [modules/shop.md](modules/shop.md) | shop settings, availability tests, contact search, orders, fencing, catalog files |
| [modules/garage.md](modules/garage.md) | shop « Garage » tab: vehicle parts and weapon mounts on the 3D model, book switches (Rigger 5.0, Run & Gun, Stolen Souls), work order |
| [modules/loot.md](modules/loot.md) | GM loot pools from NPCs: edit, hand out, party claims, item origin |
| [modules/trade.md](modules/trade.md) | certified credsticks (load, pay, get paid), wire transfers, giving items between characters |
| [modules/shop-upgrades.md](modules/shop-upgrades.md) | upgrade catalogs, fitting rules (mounts, capacity, slots), upgrade / martial-art actions |
| [modules/training.md](modules/training.md) | karma advancement requests, downtime |
| [modules/clock.md](modules/clock.md) | campaign clock: time of day, in-world date, sunrise / sunset, time hooks (spirits leave, background counts fade, timed effects), background counts, header chip and GM dialog |
| [modules/matrix.md](modules/matrix.md) | personas, hosts, IC, agents, devices linked to the map, Matrix actions |
| [modules/magic.md](modules/magic.md) | Magic tab (cockpit, GM overview), traditions and drain pool, `state.magic` |
| [modules/audio.md](modules/audio.md) | ambience / music state, music library, standard sfx ids |
| [modules/campaign.md](modules/campaign.md) | acts, quests, sessions, handouts, campaign docs, campaign facts |
| [modules/storylines.md](modules/storylines.md) | storylines: several campaigns on one table (Lazarus, then a quest pack…), one played at a time; what belongs to the table |
| [modules/quest-packs.md](modules/quest-packs.md) | quest packs: built-in library of ready-made runs and campaigns, `.quest.json` export / import (whole campaign, acts, quests), what may be shared |
| [modules/relations.md](modules/relations.md) | relationship board (Campaign « Connections »): cards, links, refs to campaign data, React Flow |
| [modules/notes.md](modules/notes.md) | private / party notes, rights, locks, conflicts, markdown extras |
| [modules/books.md](modules/books.md) | rulebook PDFs: page offsets, search, signed links, viewer, reader, cache |
| [modules/book-refs.md](modules/book-refs.md) | 📖 chips: how items get their book and page |
| [modules/chummer.md](modules/chummer.md) | `.chum5` import / export / 3-way merge |
| [modules/foundry.md](modules/foundry.md) | Foundry VTT world import, uploads, nested-item mapping |
| [modules/assistant.md](modules/assistant.md) | GM assistant (Claude): auth, budget, tools, proposals |
| [modules/shared-runners.md](modules/shared-runners.md) | one runner at several tables: link codes, sync, undo, the hub's files |
| [modules/multi-table.md](modules/multi-table.md) | table registry, migration, setup wizard (first run), auth, admin API, zips |
| [modules/demo-table.md](modules/demo-table.md) | public demo table: logins, refusals, caps, resets |
| [modules/invites.md](modules/invites.md) | player invitations: invite links and QR codes that fill in the login (name, character), the address in the links |
| [modules/display.md](modules/display.md) | table displays: read-only links for a shared screen / projector, party vision, GM-driven panes |
| [modules/house-rules.md](modules/house-rules.md) | table house rules: registry, `houserules/set`, how rules code reads them, adding one, the list |

## Designs

| page | answers |
|---|---|
| [design/vehicle-packs.md](design/vehicle-packs.md) | 3D vehicle packs: goal, steps (pictures, 3D view, mounts, custom packs, release), decisions |
| [design/magic.md](design/magic.md) | magic flow (issue #7, built in #12–#23): plan, decisions, sub-issues |
| [design/relations.md](design/relations.md) | relationship board (issue #112, sub-issues #113–#119): plan, decisions, data model |
| [design/shared-runners.md](design/shared-runners.md) | one runner at several tables of a server: linked copies, three-way merge, steps, decisions |

## SR5 rules

[rules/README.md](rules/README.md) — what the app automates, with book and page, and the « follow Chummer when
ambiguous » rule: [dice & tests](rules/dice-and-tests.md), [combat](rules/combat.md), [vehicles](rules/vehicles.md), [matrix](rules/matrix.md),
[magic](rules/magic.md), [chargen](rules/chargen.md), [availability & shop](rules/availability-and-shop.md),
[advancement](rules/advancement.md), [modifiers stacking](rules/modifiers-stacking.md), [social tests](rules/social.md), [demolitions](rules/demolitions.md), [healing](rules/healing.md), [drugs](rules/drugs.md),
[perception & stealth](rules/perception-and-stealth.md).
