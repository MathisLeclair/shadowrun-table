# Shadowrun Table — user guide

Real-time web app to run Shadowrun 5E campaigns: the GM runs it on their PC (or a VPS, see [docs/deploy.md](../docs/deploy.md)), players join from their browser (laptop, tablet or phone). One server can host several independent tables. The interface is in **English or French**; tab names below are given as « English / Français ».

## Start a session

1. Double-click **`start.bat`** (or run `npm install`, `npm run build`, then `npm start` in this folder). Node.js 22.18+ is required (24 LTS recommended). `start.bat` updates dependencies, builds the interface and opens the browser.
2. The console prints the addresses:
   - First start: `http://localhost:3000` opens the **setup wizard**. Type the setup code shown in the console, choose an administrator password, then create your table (name, starting content, language, GM password). It ends on « Open my table as GM ».
   - GM, afterwards: `http://localhost:3000` → **Gamemaster / Maître de jeu** with the table's GM password (change it in **Settings / Réglages**).
   - Players: `http://<your-LAN-IP>:3000` (e.g. `http://192.168.1.110:3000`) → they type their name, optionally a PIN, and pick their character.
3. Windows may ask to allow Node.js through the firewall the first time: allow it on **private networks**, otherwise players can't connect.
4. Stop with **Ctrl+C**. Everything is saved continuously in `data/tables/<table>/state.json`, with a backup every 15 minutes in `data/tables/<table>/backups/` (and **Settings → Create a backup** any time). An old `data/state.json` is migrated automatically to the table « lazarus ».

Playing remotely (not on the same Wi-Fi)? Use a tunnel such as Tailscale, ZeroTier or `cloudflared tunnel --url http://localhost:3000` and send players the address it gives.

## What's in it

| Tab | GM | Players |
|---|---|---|
| **Map / Carte** | Live map: fog of war, line of sight, lights, doors (click to open/close/lock), drag tokens, spawn enemies from the bestiary, show a map to players, lock movement, player-view preview, stealth checks, explosives and devices on the map, drawings (arrows, areas, labels; party and GM layers) and a laser pointer | Move their own token (path & distance in metres), open nearby doors, ping (Alt+click / long press), draw and point with the laser (D), attack from the map |
| **Characters / Personnages** · **My sheet / Ma fiche** | Every sheet, editable; end-of-session rewards (karma/nuyen); rest; Chummer import/export | Their full SR5 sheet: click a skill or weapon to roll, condition monitors, Edge, inventory with bags, gear that does something (medkits, drugs, patches), contacts and SINs, lifestyle |
| **Bestiary / Bestiaire** | ~60 NPC templates (gangs, corp security, specialists, IC, critters, campaign cast); spawn onto the map; **enemy generator** (archetype × Professional Rating 0–6, optional lieutenant → bestiary and/or straight onto the map/initiative) | — |
| **Maps / Cartes** | Map list + editor (tiles, walls, doors, lights, rooms, notes, image backgrounds), imported Foundry scenes, the server's map library | — |
| **Seattle** | City map with zoomable districts, every runner's home | Their home on the city map, invite the others over (tab appears once the GM has set up the city) |
| **Matrix / Matrice** | Every persona (Overwatch Score, marks, damage, convergence), hosts and IC to run, NPC PANs, files to hide; decide what a Matrix Perception reveals | Decker cockpit: connection mode (AR / cold / hot sim), ASDF swap, programs, marks, Matrix actions with dice, **agent** that assists (teamwork) or acts on its own |
| **Magic / Magie** | Overview of every awakened character, spirits, sustained spells | Spellcasting (Force, drain), sustained spells, rituals, summoning and binding spirits, astral perception and projection, foci, metamagic (tab shown to awakened characters only) |
| **Creation / Création** | Approval queue for player-made characters (review, approve/send back, create directly), open/close creation | SR5 Priority character creator, checked live, saved as drafts, sent to the GM; approved = a ready sheet |
| **Shop / Boutique** | Approve orders, deals, prices/availability rules | Buy & sell gear from the full Chummer catalogue (English and French names), 'ware grades, weapon accessories and mods, moving to a new lifestyle |
| **Advancement / Progression** | Approve training, advance downtime | Spend karma with SR5 costs & training times (martial arts included) |
| **Notes** | Private and party notes | Private and party notes (markdown) |
| **Rules / Règles** | The server owner's rulebook PDFs (on tables the admin allows): search, open at the right page from any 📖 chip | Same |
| **Ambience / Ambiance** | Synced ambience/music (built-in generative tracks + your playlists), scenes, SFX board | Hear it (click **Enable sound** once) |
| **Campaign / Campagne** · **Files / Dossiers** | Acts, quests & phases, sessions, narrative threads, handouts, campaign docs (incl. Foundry journals), GM notes | Handouts you reveal + the player recap |
| Dock (right) | **Log & dice** (secret rolls, speak as an NPC), **Initiative** (passes, action counter, attack tray), **Sounds**, **Assistant** (optional Claude GM assistant) | Chat, whispers, dice with Edge, initiative |

Any tab can sit next to another: split the screen, float a panel or pop it out to its own window (right-click a tab → **Pop out to a new window**). Optional 3D dice and glitch / Edge effects with sound.

## Table displays (projector / TV)

For games around a real table. **Settings → Table displays** creates a link; open it on a TV, a screen built into the table or a projector. No login: the link is the key. The screen shows a read-only view safe for players: the map as the party sees it (or as one chosen runner sees it), initiative, a handout revealed to everyone, public rolls. Everything is driven live from the GM's laptop: panes side by side or stacked, rotation (90/180°) for a screen laid flat, blank screen during a reveal, an initiative strip during combat, whether this screen plays the sound. In the map, right-click a cell → **Show on the table displays** to centre the screens there. Renew a link to change its address, or delete it to cut it off. Up to 8 per table.

## Playing from a phone

Made for in-person games: the shared screen runs the table display, each player keeps their character on their phone.

- **Bottom bar**: Map · My turn · Sheet · Dice · Initiative · More. Dice and Initiative slide up over the page (✕ or tap again to close). **More** has every other tab, the language, **Keep the screen on** and Log out.
- **My turn**: Physical / Stun monitors, wound modifier, Edge, your initiative and the actions of this pass (« Your turn! » when it comes up), afflictions, ready weapons with ammo and an **Attack** button, and your **pinned rolls**.
- **Pinned rolls**: open any roll from your sheet (a skill, an attribute test, a weapon) and tap **📌**. On **My turn**, one tap rolls it with the usual modifiers; a weapon opens the roll dialog for the target. **Edit** to reorder or unpin.
- **Defending**: when you are attacked, a big **Defend** / **Resist** button pops up above the bar, and the phone vibrates (Android). It also vibrates when your turn comes up.
- The map opens zoomed on your token; pinch to zoom, drag to pan or move your token, long-press for the token / cell menu.
- The screen stays on while the table is open (turn it off in **More**). After the phone sleeps, the table reconnects by itself.
- **Add to home screen** (browser menu): the table then opens full screen, straight into it, with its own icon.

## Language

English and French. Everyone picks their own: the **EN / FR** switch in the top bar (also on the login screen, the table picker and `/admin`). The GM sets the table's default language in **Settings → Table language** (players who never chose follow it). Story content (campaign, handouts, names typed by the GM) is not translated. Missing translations are listed in **Settings → Translations**.

## Several tables

`/` lists the tables, `/t/<table>/` opens one, **`/admin`** is the table manager (admin password chosen in the setup wizard, or `SR_ADMIN_PASSWORD`): create a table (blank content or the Project Lazarus pack, default language, GM password), rename, hide, archive, download/restore a zip, open it as GM, delete (a zip is kept). Each table has its own GM password, players, sheets, maps, uploads and backups. A public demo table (no passwords, reset regularly) can be turned on with `SR_DEMO_TABLE=demo`, see [docs/deploy.md](../docs/deploy.md#4b-public-demo-table).

## Character creator

Tab **Creation**: players build a runner step by step (priorities, metatype, attributes, magic, skills, qualities, gear, contacts), everything checked against SR5 rules as they go, then submit it to the GM. The GM reviews it in the same tab, approves (the sheet is created and assigned to the player, starting nuyen rolled if asked) or sends it back with a note, and can close creation in the queue settings.

## Combat

Tab **Initiative** in the dock: roll initiative, run passes, and count Free / Simple / Complex actions per pass. Attacks go through the attack tray: firing modes, bursts, called shots, cover, grenades and blasts; the target is prompted to defend and soak. Vehicles and drones have their own tests, mounted weapons, ramming and chases.

## Matrix & agents

Tab **Matrix**: a decker connects (AR, cold or hot sim), arranges ASDF, loads programs and rolls Matrix actions against hosts, IC, devices and NPC PANs; the Overwatch Score climbs with illegal actions. With an Agent owned and loaded (cockpit Agent panel), the action window offers to have the agent **assist** (teamwork roll: bonus dice and +1 limit on your next test) or **act** itself (Rating × 2 dice; its Overwatch adds to yours). The GM creates hosts (make them visible to let players target them), launches IC, sees every persona and chooses what a Matrix Perception reveals.

## Foundry VTT

**Settings → Foundry VTT — sync** imports a Foundry world (scenes, actors, journals, playlists). The analysis shows what changed since the last import (per PC: karma, nuyen, attributes, skills, items), then **Import selection**. *Merge* keeps purchases/training done in the app; *Replace* takes Foundry as-is. The importer reads a copy of the world, so Foundry can stay open.

## Chummer5a

On any sheet (GM or the owning player): export to Chummer (`.chum5`) and update from a `.chum5` (shows a diff before applying; bags become sub-inventories). The GM can import new characters from **Characters** and decide whether players may update their own sheet from Chummer without approval. After opening an exported file in Chummer, run *Reapply Improvements* if bonuses look off.

## Story documents

Each table's markdown docs live in its own folder, `data/tables/<table>/docs/` (`runtime/tables/<table>/docs/` on the VPS), and are readable by the GM in **Campaign → Documents** (Foundry journals go to `docs/foundry/`). The original « Project Lazarus » table on the GM's PC reads `../Shadowrun/` instead when that folder exists; it is not in git.

## For developers

See [AGENTS.md](../AGENTS.md) (repo root) and the developer docs in [docs/](../docs/README.md). `npm run dev` = server with hot reload (Vite); `npm run build` = production client bundle, served by `npm start`; `npm run typecheck` = strict TypeScript check. Tests: `node tools/test-<module>.ts` (each starts an isolated server), `node tools/smoke.ts`, translations `node tools/i18n-check.ts`. Regenerate the gear catalogue: `npm run build:catalog`. Re-generate seeds from Foundry: `node tools/foundry-import.ts --write-seeds`.

## Live server

Hosted at **http://152.228.134.90:8095** (admin: `/admin`, public demo: `/t/demo/`). Every push to `main` is deployed automatically by a GitHub Action (about a minute), with a data snapshot before each deploy and an automatic rollback if the new version doesn't start. See [docs/deploy.md](../docs/deploy.md#auto-deploy-on-push-to-main) → « Auto-deploy ».
