# Multi-table hosting & server admin

Core: `server/index.ts`, `server/store.ts`, `server/lib/tables.ts`, `server/lib/admin.ts`, `server/lib/zip.ts`; admin
page `client/modules/admin/AdminPage.tsx` (`/admin`). Tests: `node tools/test-tables.ts` (ports 3500-3599;
`tools/test-modifiers.ts` uses 3500 and `tools/test-bookrefs.ts` 3530-3531 — don't run them at the same time).

One server hosts several **tables** = independent campaigns (own GM password, players, actors, maps, campaign,
shop/training/audio state, uploads, docs, backups). Modules are unchanged: they always receive ONE table's state. How a
request finds its table: [architecture.md](../architecture.md#routing); table scope for module code:
[architecture.md](../architecture.md#table-scope); persistence and backups per table:
[architecture.md](../architecture.md#persistence--robustness).

- **Registry** `<runtime>/server.json` `{ tables: [TableMeta], adminPasswordHash, adminPasswordEnv }`, `TableMeta = {
  id, slug (= id, immutable), name, createdAt, archived, hidden, pack: 'project-lazarus'|'vierge'|'demo', lang,
  legacy?, docsDir?, demo? }`; a copy sits in `tables/<id>/table.json` so a copied/restored folder is adopted at boot.
  `<runtime>` = `SR_RUNTIME_DIR` or `data/`.
- **Name**: `state.config.campaignName` is the table's display name (GM `config/update` → registry follows; admin rename
  → state follows).
- **Migration**: an old `<runtime>/state.json` (+ `backups/`, `uploads/`) becomes table `lazarus` with `legacy: true`
  (keeps `/uploads/…`, `/assets/foundry/…` URLs and the `../Shadowrun` docs folder); the original file is kept as
  `tables/lazarus/backups/legacy-state-<ts>.json`. Empty install: no table, the first visit opens the
  [setup wizard](#setup-wizard-first-run). `SR_BOOTSTRAP_TABLE=<id>` creates a Project Lazarus table instead, GM
  password « lazarus » (tests and scripted installs; `tools/test-client.ts` sets `lazarus`; `none` = nothing).
- **Auth**: sessions stay in each table's `state.sessions`; socket handshake `{ token, table }`; tables never share
  sockets (one socket set + Socket.IO room `table:<id>` per table, per-table 30 ms broadcast). GM/PIN/admin logins are
  rate-limited per IP. A table display link's token (`state.displays[id].token`) is accepted in the same handshake
  and resolves to a read-only `display` user of that table ([display.md](display.md)); it never authenticates HTTP.
  A player invitation (`state.invites`, [invites.md](invites.md)) is not a session: it only fills in and checks a
  player login (`POST /api/login { …, invite }`).
- **Module-level state audited for table isolation**: maps vision cache = `WeakMap` keyed by the map object (OK);
  combat undo stack → `WeakMap` keyed by the table state (was one global array); foundry `audioJob` → `Map` by table
  id, world cache keyed by path + fingerprint (OK), journals/assets per table; chummer mugshots → current table's
  uploads; shop/training catalog indexes, chummer data caches, augment ware index: global read-only catalog data (OK).
- `GET /api/health` → `{ ok, tables, broken: [ids], uptime }` (Docker healthcheck).

## Files

Uploads `tables/<id>/uploads/` served at `/t/<slug>/uploads/…` (legacy table: `/uploads/…`); Foundry imports copy
assets to `tables/<id>/assets/foundry/` → `/t/<slug>/assets/foundry/…` (legacy table: shared `data/assets/foundry/` →
`/assets/foundry/…`).

## Admin API

`server/lib/admin.ts`, separate bearer token from `POST /api/admin/login { password }`, 12 h:
`GET/POST /api/admin/tables`, `PATCH /api/admin/tables/:id { name?, hidden?, lang?, archived? }`, `POST
…/:id/gm-password`, `POST …/:id/gm-session` (open as GM), `POST …/:id/download` → one-time `GET
/api/admin/download/:ticket` (zip: state, uploads, docs, assets; `withBackups`), `DELETE …/:id { confirm: id }` (zip
kept in `<runtime>/deleted/`), `POST /api/admin/restore?slug=&name=&replace=1` (body: table zip or state JSON,
streamed), `POST /api/admin/password`, `POST /api/admin/deleted/:file/download`. The admin password comes from
`SR_ADMIN_PASSWORD` (re-applied whenever it changes) or from the setup wizard; a server that has tables but no
admin password at all generates one and prints it once.
- The per-table GM routes `/api/admin/backup|export|import|reset` act on the GM's own table.
- Admin HTTP errors use `errorBody()` too (`fail(res, status, key, extra, params)` in `server/lib/admin.ts`), so
  `/admin` shows them in English.
- Server-wide panels of `/admin`: rulebooks ([books.md](books.md#admin)), map library
  ([map-library.md](map-library.md#admin)), assistant ([assistant.md](assistant.md)).

## Setup wizard (first run)

`server/lib/setup.ts`, page `client/modules/admin/SetupWizard.tsx` (`/setup`, loaded on demand like `/admin`),
issue #207. Test: `node tools/test-setup.ts` (ports 3980-3982).

- **Open while the server has no table** (`setupNeeded()`): `/` redirects to `/setup`. Once a table exists (archived
  ones count), `GET /api/setup` says `needed: false`, `POST` answers 409 and `/` behaves as before. Deleting every
  table later reopens it.
- **Who may run it** (`setupAdminMode()`):
  - `none` (no `SR_ADMIN_PASSWORD`, no stored hash): the **setup code** printed in a box in the console when the
    server starts listening (`initSetup`, 8 characters without 0/O/1/I/L, shown `ABCD-EFGH`, a new one at each start,
    never stored, compared on hashes; case, dashes and spaces ignored). The wizard then sets the admin password
    (`ADMIN_PASSWORD_MIN` = 12 characters). This is what keeps someone who reaches a fresh Internet-facing server
    first from claiming it.
  - `env` / `stored`: the existing admin password (Docker image with `SR_ADMIN_PASSWORD`, or every table deleted).
  - Failures go through a rate limiter (10 per IP per 15 min, then 429 even with the right code).
- `GET /api/setup` → `{ needed, admin: 'none'|'env'|'stored', adminPasswordMin, packs (without `demo`), langs }`.
- `POST /api/setup { code?, adminPassword, table: { name, slug?, pack, lang, gmPassword } }` → `{ slug, url, token }`
  (a GM session of the new table, stored by the client with `setTableToken` before it opens `/t/<slug>/`). The table
  goes through `createTable()` of `server/lib/admin.ts` (same checks as `/admin` → New table, never hidden); it is
  created **before** the admin password is stored, so a refused table changes nothing.
- Client steps: welcome (language) → access → first table (name, address, starting content with a one-line
  description, table language = the wizard's unless changed, GM password) → review → done (player link with Copy,
  « Open my table as GM »). Refusals about access send the user back to the access step, the rest to the table step.

## Zips

`server/lib/zip.ts`: streamed to disk (`receiveToFile`, size cap), read from the central directory (ZIP64, CRC checked,
entries bigger than declared refused), extraction rejects the whole archive on any dangerous path (absolute, drive
letter, `..`). adm-zip is not used: it loads whole archives in memory.
