# Testing

Run only the test files for the areas you touched, once — never the whole suite. Each test file starts its own
isolated server (own port, temp state dir, seeds applied).

## Rules (agents and humans)

- **Never** run the server on port 3000 or without `SR_RUNTIME_DIR` while developing in parallel — use
  `tools/test-client.ts`, which starts an isolated server:
  ```ts
  import { startServer, login, client, settle } from './test-client.ts';
  const srv = await startServer({ port: 31xx });
  const gm = await client(srv.url, await login(srv.url, { role: 'gm', password: 'lazarus' }));
  const p1 = await client(srv.url, await login(srv.url, { role: 'player', name: 'Testeur', characterId: '<pc id>' }));
  await gm.send('maps/…', {...}); await settle(); console.log(p1.state.maps);
  srv.stop();
  ```
  Multi-table: `startServer({ port, tables: [{ id, name, pack, gmPassword, state? }] })` (no default table then),
  `login(url, { …, table: 'id' })`, `client(url, token, { table: 'id' })`, `await srv.admin()` → admin token,
  `startServer({ legacyState })` writes an old single-table `state.json`. `test-client.ts` `send()` rejects with the
  French `error` text, so assertions on messages keep working after i18n.
- Put module tests in `tools/test-<module>.ts` (run with `node tools/test-<module>.ts`, exit code ≠ 0 on failure).
  Node 22.18+ runs `.ts` directly; on older 22.x set `NODE_OPTIONS=--experimental-strip-types`.
- Give a new test file its own port range (table below) so it can run next to the others.
- Type check everything: `npm run typecheck` (`tsc`, strict). Shared modules (`shared/*.ts`) and the pure client logic
  files (`.ts`, no JSX) can be imported and unit-tested in Node directly; components (`.tsx`) cannot.
- `node tools/smoke.ts` = quick global smoke test (port 3998).
- i18n: `node tools/test-i18n.ts`, `node tools/i18n-check.ts --area <area>` ([i18n.md](i18n.md#checker)).

## Ports per test file

From the code (`startServer({ port })`; several files take `SR_TEST_PORT`, `test-shop.ts` `SHOP_TEST_PORT`, `test-loot.ts` `LOOT_TEST_PORT`,
`test-sins.ts` `SINS_TEST_PORT`, `test-contacts.ts` `CONTACTS_TEST_PORT` to override). Files that share a port must not
run at the same time.

| test file | ports | area page |
|---|---|---|
| `test-adventure-packs.ts` | no server (runs `tools/adventure-packs.ts build` in a temp folder) | [quest-packs](modules/quest-packs.md#packs-from-your-rulebooks-adventures) |
| `test-assistant.ts` | 3990-3999 (uses 3990-3991) | [assistant](modules/assistant.md) |
| `test-group-attack.ts` | 3327 (`SR_TEST_PORT`) | [attacks](modules/attacks.md#group-attack) |
| `test-attacks.ts` | 3291 — same as `test-restore-lifestyles.ts` | [attacks](modules/attacks.md) |
| `test-audio.ts` | 3912 — same as `test-maplib.ts` | [audio](modules/audio.md) |
| `test-bank.ts` | 3276 | [contacts-sins](modules/contacts-sins.md#bank-accounts) |
| `test-bestiary-lang.ts` | 3715 | [combat](modules/combat.md#seed-bestiary) |
| `test-bookrefs.ts` | 3530-3531 (inside the `test-tables.ts` range) | [book-refs](modules/book-refs.md) |
| `test-books.ts` | 3420-3439 (3420 + pid % 10) | [books](modules/books.md) |
| `test-campaign.ts` | 3913 | [campaign](modules/campaign.md) |
| `test-characters.ts` | 3270 | [characters](modules/characters.md) |
| `test-chargen.ts` | 3711 | [chargen](modules/chargen.md) |
| `test-chummer.ts` | 3271 | [chummer](modules/chummer.md) |
| `test-chummer-migrate.ts` | 3273 | [chummer](modules/chummer.md#migrating-a-foundry-pc-onto-its-chummer-file) |
| `test-city.ts` | 3254 | [city](modules/city.md) |
| `test-combat.ts` | 3103 | [combat](modules/combat.md) |
| `test-contacts.ts` | 3962 (inside the `test-demo.ts` range) | [contacts-sins](modules/contacts-sins.md) |
| `test-crop.ts` | no server | [characters](modules/characters.md#portrait) |
| `test-display.ts` | 3975 | [display](modules/display.md) |
| `test-demo.ts` | 3960-3969 (uses 3960-3961; short reset timers through the `SR_DEMO_*` variables) | [demo-table](modules/demo-table.md) |
| `test-foundry.ts` | 3272 | [foundry](modules/foundry.md) |
| `test-gear.ts` | 3460-3464 (uses 3460; drugs, patches and timed effects #60 on 3461 and door locks on 3463, both with `SR_GEAR_TEST=1`; devices #61 on 3462; 3464 free) | [gear-actions](modules/gear-actions.md) |
| `test-healing.ts` | 3466 | [healing](modules/healing.md) |
| `test-houserules.ts` | 3976 | [house-rules](modules/house-rules.md) |
| `test-home.ts` | no server | [lifestyles](modules/lifestyles.md#homes) |
| `test-i18n.ts` | 3800-3849 | [i18n](i18n.md) |
| `test-i18n-sheet-map.ts` | 3850 | [i18n](i18n.md) |
| `test-integration.ts` | 3971 | below |
| `test-invites.ts` | 3986 | [invites](modules/invites.md) |
| `test-inventory.ts` | 3443-3447 | [inventory](modules/inventory.md) |
| `test-lifestyle.ts` | 3251-3252 | [lifestyles](modules/lifestyles.md) |
| `test-maplib.ts` | 3910-3912 | [map-library](modules/map-library.md) |
| `test-maplib-campaign.ts` | 3940-3941 | [map-library](modules/map-library.md) |
| `test-maps.ts` | 3201 | [maps](modules/maps.md) |
| `test-map-tools.ts` | no server (ruler range bands, line of sight and cover, resolution while panning) | [maps](modules/maps.md#ruler) |
| `test-map-drawings.ts` | 3202 | [maps](modules/maps.md#drawings) |
| `test-maptrace.ts` | no server (3900-3909 stay free) | `tools/maptrace/` |
| `test-layout.ts` | no server | [workspace](modules/workspace.md) |
| `test-markdown.ts` | no server | [architecture](architecture.md#security-rules) |
| `test-share.ts` | no server | [architecture](architecture.md) (client/lib/share.ts) |
| `test-state-patch.ts` | 3978 | [architecture](architecture.md#client-contract) (shared/state-patch.ts) |
| `test-search.ts` | 3216 | [command palette](modules/command-palette.md) |
| `test-setup.ts` | 3980-3982 | [multi-table](modules/multi-table.md#setup-wizard-first-run) |
| `test-magic.ts` | 3650 | [magic](modules/magic.md) |
| `test-clock.ts` | 3656 | [clock](modules/clock.md) |
| `test-matrix.ts` | 3600 | [matrix](modules/matrix.md) |
| `test-modifiers.ts` | 3500 (inside the `test-tables.ts` range) | [modifiers](modules/modifiers.md) |
| `test-news.ts` | 3920 | [campaign](modules/campaign.md#news-feed) |
| `test-notes.ts` | 3150-3199 | [notes](modules/notes.md) |
| `test-npcgen.ts` | 3712 | [chargen](modules/chargen.md#enemy-generator) |
| `test-onboarding.ts` | 3984 | [onboarding](modules/onboarding.md) |
| `test-phone.ts` | 3977 | [workspace](modules/workspace.md#phone-narrow-screens--900px) |
| `test-roll-drama.ts` | no server | [dice](modules/dice.md#roll-drama) |
| `test-running.ts` | 3713 (`SR_TEST_PORT`) | [rules/combat](rules/combat.md#movement-sr5-p-161) |
| `test-runs.ts` | 3274 | [characters](modules/characters.md#run-stamps) |
| `test-runner-file.ts` | 3278 | [characters](modules/characters.md#runner-files) |
| `test-shared-runners.ts` | 3295 | [shared-runners](modules/shared-runners.md) |
| `test-runner-merge.ts` | no server | [shared-runners](design/shared-runners.md#merge-rules) |
| `test-recoil.ts` | 3279 | [rules/combat](rules/combat.md#recoil-sr5-p-175-176) |
| `test-restore-lifestyles.ts` | 3290-3291 | [lifestyles](modules/lifestyles.md#historic-chummer-restore) |
| `test-stealth.ts` | 3220 | [maps](modules/maps.md#sneaking) |
| `test-shop.ts` | 3250 (fencing included) | [shop](modules/shop.md) |
| `test-garage.ts` | 3298 (`SR_TEST_PORT`) | [garage](modules/garage.md) |
| `test-loot.ts` | 3480 (`LOOT_TEST_PORT`) | [loot](modules/loot.md) |
| `test-trade.ts` | 3277 (`TRADE_TEST_PORT`) | [trade](modules/trade.md) |
| `test-questpacks.ts` | 3935 (`SR_TEST_PORT`) | [quest-packs](modules/quest-packs.md) |
| `test-relations.ts` | 3700-3709 (uses 3700, `SR_TEST_PORT`) | [relations](modules/relations.md) |
| `test-storylines.ts` | 3714 | [storylines](modules/storylines.md) |
| `test-social.ts` | 3670 | [social](modules/social.md) |
| `test-demolitions.ts` | 3680 | [demolitions](modules/demolitions.md) |
| `test-sins.ts` | 3960 — same as `test-demo.ts` | [contacts-sins](modules/contacts-sins.md) |
| `test-tables.ts` | 3500-3599 (uses 3501-3505) | [multi-table](modules/multi-table.md) |
| `test-training.ts` | 3105 | [training](modules/training.md) |
| `test-vehicles.ts` | 3295 | [vehicles](modules/vehicles.md) |
| `test-chase.ts` | 3297 | [vehicles](modules/vehicles.md) (chase rules) |
| `test-chase-r5.ts` | 3299 | [chase](modules/chase.md#rigger-50-advanced-driving) (Rigger 5.0 rules) |
| `test-chase-gear.ts` | 3300 | [chase](modules/chase.md#gear-magic-and-deckers) (oil, strips, smoke, powers) |
| `test-vehicle-packs.ts` | 3990 (`SR_TEST_PORT`) — same as `test-assistant.ts` | [vehicle-packs](modules/vehicle-packs.md) |
| `test-interiors.ts` | 3296 | [vehicles](modules/vehicles.md#interiors) |
| `test-wireless.ts` | 3717 | [matrix](modules/matrix.md#wireless-icons-sheet-summary) |
| `test-player-log.ts` | 3718 | [dice](modules/dice.md#player-log) |
| `test-pass-actions.ts` | 3719 (`SR_TEST_PORT`) | [combat](modules/combat.md#behaviour) |
| `smoke.ts` | 3998 | — |

## Integration checks

- `tools/i18n-check.ts` must report 0 missing; every `tools/test-*.ts` and `tools/smoke.ts` pass.
- `tools/test-integration.ts` (port 3971) runs the cross-module flow (two tables at once, EN + FR: admin creates a
  vierge/en table, player creator → GM approval, enemy generator + spawn + combat, Bricks + agent in the Matrix on
  Lazarus, no cross-table leak, keyed errors translated).
