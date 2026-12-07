<div align="center">

# ◢ SHADOWRUN TABLE ◣

**A real-time, self-hosted virtual tabletop built for Shadowrun 5th Edition.**

The GM runs one small Node server. Players join from any browser — laptop, tablet or phone.
Maps, sheets, dice, the Matrix, the shop and the soundtrack stay in sync for everyone.

![Node](https://img.shields.io/badge/node-%E2%89%A522.18-3c873a?style=flat-square&logo=node.js&logoColor=white)
![React](https://img.shields.io/badge/react-19-61dafb?style=flat-square&logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/vite-8-646cff?style=flat-square&logo=vite&logoColor=white)
![TypeScript](https://img.shields.io/badge/typescript-strict-3178c6?style=flat-square&logo=typescript&logoColor=white)
![Socket.IO](https://img.shields.io/badge/socket.io-realtime-010101?style=flat-square&logo=socket.io&logoColor=white)
![Docker](https://img.shields.io/badge/docker-ready-2496ed?style=flat-square&logo=docker&logoColor=white)
![FR / EN](https://img.shields.io/badge/UI-FR%20%7C%20EN-05d9e8?style=flat-square)

**[▶ Try the live demo table](http://152.228.134.90:8095/t/demo/)** — no account, no password: enter as GM or as a player.
<br><sub>A public sandbox, wiped every night and 30 minutes after the last visitor leaves. Plain HTTP for now.</sub>

**[📖 Read the wiki](https://github.com/MathisLeclair/shadowrun-table/wiki)** — every feature explained for GMs and players, with screenshots.

</div>

---

## Why

Generic VTTs make you fight the system: SR5 has dice pools, limits, Edge, three initiative passes, the Matrix, 'ware
grades, availability rolls and a 600-page catalogue. This app knows all of it, so the table spends its time on the run,
not on bookkeeping. It started as the engine for a French campaign, *Project Lazarus*, and grew into a general tool:
one server can host several independent tables.

## Features

<table>
<tr>
<td width="50%" valign="top">

### 🗺️ Live maps
Fog of war, line of sight, lights, doors you can open, close and lock, tokens with path and distance in metres, pings.
A built-in tile editor (walls, rooms, furniture) plus image backgrounds and imported Foundry scenes.

### 🎲 Full character sheets
Click a skill or weapon to roll the right pool with its limit. Condition monitors, Edge, modifiers from qualities,
'ware and spells applied automatically. Optional 3D dice.

### ⚔️ Combat
Initiative tracker with passes and a Free / Simple / Complex action counter per pass, an attack tray (firing modes,
bursts, called shots, cover, switchable weapon accessories and magazines), a bestiary of ~60 NPC templates and an
**enemy generator** by archetype and Professional Rating.

### ✨ Magic
Spellcasting with Force, reckless casting and automatic drain; combat spells through the attack tray, sustained spells
and their penalties, rituals with teamwork. Summoning, binding and banishing spirits that follow their summoner's player
and fight with their natural attacks. Astral perception and projection with astral tokens, foci, metamagic.

### 🧬 Character creation
The SR5 Priority system, validated live. Players build drafts, the GM approves them, and they become ready sheets.

</td>
<td width="50%" valign="top">

### 💻 The Matrix
A decker cockpit (AR / cold sim / hot sim, ASDF swap, programs, marks, Overwatch Score, convergence), hosts and IC on
the GM side, agents that assist or act on their own, devices linked to the map. NPCs carry their own PANs (online,
running silent or offline); the GM decides what a Matrix Perception reveals.

### 🚗 Vehicles
Vehicle tests and damage, tokens on the map, mounted weapons, ramming and chase combat.

### 🛒 Shop & progression
The full Chummer catalogue (French and English names), 'ware grades, availability tests, GM-approved orders. Karma
spending with SR5 costs and training times (martial arts included), downtime advances.

### 🌆 Seattle
A city map with zoomable districts. Each runner's lifestyle gets a real home on it, with its own table map, and players
can invite each other over.

### 📺 Table display
For games around a real table: the GM creates a display link and opens it on a TV, a screen built into the table or a
projector. No login. It shows a read-only, player-safe view: the map as the party sees it (or as one runner sees it),
initiative, a revealed handout, public rolls. The GM drives it live from Settings: split panes, rotation for a flat
screen, blank screen for a reveal, « show on the displays » to centre it on a spot. Links can be renewed or revoked at
any time.

### 📱 Phone at the table
Players keep their character on their phone while the shared screen runs the table display: a bottom tab bar, a
« My turn » screen (monitors, Edge, initiative and actions, ready weapons) with one-tap pinned rolls, a big defend
button when attacked, vibrations on your turn, the screen kept awake, and « Add to home screen » for a full-screen app.

### 🎧 Ambience
Synced music and ambiences for the whole table: built-in generative tracks, your own playlists, scenes and an SFX
board.

### 📜 Campaign tools
Acts, quests, sessions, narrative threads, handouts you reveal to players, GM notes, contacts and SINs, rulebook page
references that open the right PDF page.

</td>
</tr>
</table>

**Also:** multi-view (split panes, floating panels, pop-out windows) · Chummer5a `.chum5` import/export with bags as
sub-inventories · Foundry VTT world import (scenes, actors, journals, playlists) · multi-table hosting with an `/admin`
panel · a public demo table mode · per-user French/English UI · zip backup and restore · an optional Claude-powered
GM assistant that can edit the campaign.

Each feature is explained in detail, with screenshots, in the **[wiki](https://github.com/MathisLeclair/shadowrun-table/wiki)**.

## Try it

The live demo is a **public table** on the author's server: open it, pick **Maître de jeu** (no password) or type a
name and pick one of the four pre-made runners. It comes with a warehouse map, a gang to fight, a Matrix host whose
devices open the map's doors, and a short scenario in the **Campagne** tab. Open it again in a private window to play
the players' side at the same time. Everything is visible to other visitors and wiped at the next reset; the GM
assistant, rulebooks and Foundry import are off there. Run your own with `SR_DEMO_TABLE=demo npm start`
(see [docs/deploy.md](docs/deploy.md#4b-public-demo-table)).

## Quick start

> Requires **Node.js 22.18+** (24 LTS recommended): Node runs the TypeScript server directly.

```bash
cd app
npm install
npm run build   # sub-second Vite build of the browser client
npm start
```

For development, `npm run dev` runs the server with hot reload instead (no build needed).

Then open:

| Who | Where |
|---|---|
| GM | `http://localhost:3000` → the first visit opens the **setup wizard**: the setup code printed in the console, an admin password, then your first table and its GM password |
| Players | `http://<your-LAN-IP>:3000/t/<table>/` → type a name, pick a character |
| Admin | `http://localhost:3000/admin` → the admin password chosen in the wizard |

On Windows you can just double-click **`app/start.bat`**. Playing remotely? Put the server behind a tunnel
(Tailscale, ZeroTier, `cloudflared tunnel --url http://localhost:3000`) or deploy it.

## Deploying

The app ships with a `Dockerfile` and `docker-compose.yml`. All game data lives in a single bind-mounted `runtime/`
folder, so rebuilding the image never touches it. See **[docs/deploy.md](docs/deploy.md)** for the full VPS setup,
push-to-deploy GitHub Action and backup routine.

Released versions are on the [Releases](https://github.com/MathisLeclair/shadowrun-table/releases) page, each with a
ready-made image (`docker pull ghcr.io/mathisleclair/shadowrun-table:<version>`): see
[docs/deploy.md « Releases »](docs/deploy.md#releases).

## Under the hood

```
app/
├── server/            Express + Socket.IO; one action dispatcher, per-user state views
│   ├── modules/       feature modules (maps, combat, shop, matrix, …), auto-loaded in order
│   └── lib/           tables, Chummer, Foundry, rulebooks, assistant
├── shared/            pure SR5 rules used by both server and browser (dice, derive, matrix, chargen…)
├── client/            React + TypeScript UI, bundled by Vite
│   ├── modules/       one folder per tab
│   └── i18n/fr/       French dictionaries (English is the source text)
├── data/              rules catalogue, seed content, content packs
└── tools/             catalogue builders, importers, test suites
```

- **TypeScript end to end.** One data model (`shared/types.ts`) types the server, the rules and the React UI. Node runs
  the server's `.ts` files directly (no server build); Vite bundles the client in under a second.
- **Fast loop.** `npm run dev` runs the server and Vite on one port with hot reload.
- **Rules live in `shared/`**, so the server validates every action with the same code the UI uses to preview it.
- **Ambiguous rules follow Chummer**, so imported characters compute the same numbers in both tools.
- **State is a JSON file per table**, written atomically, with rolling backups every 15 minutes.

The developer docs (module contracts, data model, features, SR5 rules) are in **[docs/](docs/README.md)** and the user
guide in **[app/README.md](app/README.md)**.

## Tests

Each area has its own script in `app/tools/` (they spin up a throwaway server):

```bash
cd app
node tools/test-combat.ts
node tools/test-matrix.ts
```

## Credits

- Rules data derived from **[Chummer5a](https://github.com/chummer5a/chummer5a)**.
- Relationship board icons from **[game-icons.net](https://game-icons.net)** (CC BY 3.0): *spy*, *organigram*, *martyr memorial*, *slalom*, *stairs goal*, *yarn*, *pin* and *newspaper* by **Delapouite**; *cubeforce* and *envelope* by **Lorc**.
- Music packs (not in the repo): **Karl Casey @ White Bat Audio** and **Dan Cramp — *Void*** (CC BY 4.0).

## Legal

This is an unofficial fan project, not affiliated with or endorsed by The Topps Company or Catalyst Game Labs.
*Shadowrun* is a registered trademark of The Topps Company, Inc. No rulebook text, artwork or paid map content is
included in this repository: rulebook PDFs and map images are loaded locally by their owner.
