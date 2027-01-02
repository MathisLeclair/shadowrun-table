# Matrix

| | |
|---|---|
| server | `server/modules/45-matrix.ts` (owner of `state.matrix`) |
| shared | `shared/matrix.ts` (Matrix rules, `nextStepHints`) |
| client | `client/modules/matrix/` (MatrixPage: decker cockpit for players, overview / hosts / IC for the GM) |
| tests | `node tools/test-matrix.ts` (port 3600); `tools/test-integration.ts` covers Bricks + agent |

SR5 rules applied (initiative, limits, Overwatch, convergence, IC, agents): [rules/matrix.md](../rules/matrix.md).
Data Trails qualities, programs and echoes the cockpit applies: [rules/matrix.md](../rules/matrix.md#data-trails).

## State

Types `MatrixState`, `MatrixSettings`, `Persona`, `Host`, `HostIc`, `HostFile`, `HostDevice`, `PlayerHostView`. Facts
the types don't say:
- `settings`: `hideOverwatch` (true: players only see their OS with Baby Monitor loaded), `osTimer` (OS over time,
  applied lazily at the next Matrix action), `autoLaunchIc` (IC launch on a new Combat Turn), `autoSpot` (icons within
  100 m seen without a roll, [rules](../rules/matrix.md#spotting-icons-sr5-p-235-spotting-table-p-240)).
- Connection ladder Off → On → AR → VR ([rules](../rules/matrix.md#connection-ladder-house-rule)): `persona.online`,
  `persona.mode` (`'on'|'ar'|'cold'|'hot'`), `persona.pan` (`'silent'|'offline'`); a new persona starts On.
- `personas: { [actorId]: Persona }` — created on first use (`matrix/ensure`), kept in sync with `actor.matrix`
  (device, programs). `asdf` is a permutation of the `actor.matrix` base values; `overwatch` 0..40; `osClock` = start
  of the current 15-minute OS period; `hostConverged` = converged inside that host.
- `hosts: { [hostId]: Host }` — `alert: 'none'|'active'`, `visible` (players can target it), `perceivedBy` (GM « knows
  the host »: everything), `known: { [actorId]: { stats?, ic?, files?, devices? } }` (what the GM revealed, item by item), `spotted`,
  `spider`, `notes` (GM); devices `{ id, name, rating, damage, offline, formatted, bricked, controlledBy, on
  (lights/cameras), link: null | { mapId, kind: 'door'|'light'|'camera', targetId } }`. Seeded from the pack's
  `matrix.json`.
- `persona.scans: { [actorId]: MatrixScan }` — what Matrix Perception revealed of other characters' PANs (copies of the
  devices' names and Device Rating, the commlink's ratings once revealed); max 60, most recent last.
- `reveals: { [id]: MatrixReveal }` — Matrix Perception / Matrix Search with hits waiting for the GM (`hits`, `options`
  = what the app can reveal); max 40. Players get their own, without options.
- `pans: { [ownerActorId]: { [itemId]: HostDevice } }` — Matrix state (damage, bricked, formatted, offline,
  controlledBy) of PAN devices, created when first targeted. GM only: players get each spotted device's state on
  their scan (`ScannedDevice.state`).
- `gridDevices: { [id]: GridDevice }` — devices on the grid, outside any host: a `HostDevice` plus `mapId`, `x`, `y`
  (cell), `ownerId` (slaved to that character's PAN) and `silent`. Dropped at load when their map is gone.
- `persona.gridSpotted: { [deviceId]: ts }` — grid devices the decker spotted (reveal or opposed Perception).

## Behaviour

- **Convergence**: the host / grid convergence rule is applied by every Matrix action; inside a host the persona keeps
  `hostConverged` (no second convergence) and leaving the host triggers the grid convergence at once.
  `matrix/converge` (GM) follows the same rule.
- **OS over time**: `matrix/osTick { actorId }` (GM) = +2D6 in secret (GM-only log); with `settings.osTimer` every
  Matrix action first applies the 15-minute ticks elapsed since `osClock` (set when the OS starts being tallied, cleared
  on reboot). `matrix/setPersona` accepts `osClock`.
- **Host turn** (GM): `matrix/hostTurn { hostId, launch = true }` — alerted host launches its next IC, then every
  running IC acts on an automatic target (`pickIcTarget`). `matrix/icTurn { hostId, icId, actorId?, entryId? }` = one
  IC (entryId: its combat entry, whose turn then ends), `matrix/launchNextIc { hostId }`, `matrix/spawnSpider { hostId
  }` (the host's spider via `bestiary/spawn`, no token, added to a running fight).

### Combat tracker
After every Matrix action and on the combat hooks (`start`, `add`, `newTurn` — `combatHooks` of 30-combat),
`syncMatrixCombat` keeps in the fight, for each decker who is in it and online: her loaded agent (entry
`kind:'agent'`, `ownerId`), the running IC of the host she is in (`kind:'ic'`, `hostId`, `icId`), and her entry's
initiative mode (VR mode). They leave (`out`) when the IC stops, the agent unloads or she leaves. Entry shapes:
[combat.md](combat.md#state).

### Devices ↔ map
`link` points at a tile door / segment-wall door (`findAnyDoor` of 20-maps), a light, or a region (camera zone:
`region.cams = 'on'|'off'`, drawn « 📷 name » / « 📷✕ name »). Control Device / Spoof Command take `deviceCmd`
(`DEVICE_LINK_KINDS[kind].cmds`: open/close/unlock/lock, on/off) applied on success. Lights and cameras follow the
device (`deviceWorks` && `on`): reboot, format, brick, GM « Hors ligne » / repair. Players get `device.link = { kind,
state }` (no map id).

### Noise sources
`deckStats(actor, persona, { jam })` → `rawNoise` = the GM's `persona.noise` + Faraday Himself + jammers, `noise` =
after the programs' reduction, `jam` = the jammers' share. Jammers come from the device zones of `state.gear.zones`
(35-gear): `jamFor(ctx, actor, target)` in `45-matrix` = max(`jamNoise` at the persona's token — an agent or an NPC
persona: its owner's token —, `jamNoise` at the cell of a target host device linked to the map). It is passed to
`actionPool({ jam })` for the decker's and the agent's actions (`matrix/action`, `matrix/agentAssist`); the pool part
reads « Noise (jammed +n) ». The cockpit computes the persona's share from the view (`viewJam`) for the status chip
« Jammed +n » and the action preview; the roll's breakdown is the server's figure.

### Matrix Perception / Matrix Search: the GM answers
Matrix Perception: one piece of information per net hit (SR5 p. 241), chosen by the GM. Matrix Search (SR5 p. 241): the
dialog asks what is sought (`topic`) and how available it is (`searchLevel` → threshold 1 / 3 / 6, base time 1 min /
30 min / 12 h, 1 min inside a host) with the table's dice modifiers; reaching the threshold finds it in base time ÷ hits
above the threshold (`searchMinutes`), a failure logs the full base time. Either way a successful test creates a pending reveal
(`newReveal`, GM ping) instead of revealing anything. `revealOptions` lists what the decker does not know yet: on a host
its rating and attributes, its devices, and — from inside — its active IC and files (on an IC: that IC); on a character
(NPC or player character) their commlink and PAN devices; a perception with no target and no token on a map, during a
fight: the PANs of the other characters in it (not the hidden NPCs), outside a fight nothing (GM's answer). Perception never reveals hidden hosts: that is information, so a Matrix Search — outside a
host it offers the hidden hosts (where the data is), inside one the file that holds the answer (`answer-file:`). The GM popup (`RevealPrompt`, global component) shows the oldest pending one — perception: options pre-ticked up
to the hits; search: topic, threshold and time, no limit, nothing pre-ticked — plus a free answer: `matrix/reveal { revealId, optionIds,
answer }` applies them (host `known`, IC `detected`, scans, `visible`) and logs « X learns: … » to the decker's owners
and the GM; `matrix/dropReveal` discards it; « Later » hides it for this session. The decker's cockpit shows a « ⏳ »
line while it waits.

### A map's security host
The map card's « Matrix host… » button (`MapHostModal`, GM) creates a host for that map in one go:
`matrix/hostFromMap { mapId, name?, rating, preset, ic, deviceRating, devices: [{ link: 'door:<id>'|'light:<id>'|'camera:<regionId>', name }] }`
→ one slaved device per picked object, already linked (see « Devices ↔ map »), hidden from players, in the map's
folder. Camera zones and lights are pre-ticked, doors left to the GM (the app cannot tell a maglock from a wooden
door); objects already linked to a host are shown and cannot be picked twice. From there it is an ordinary host:
Matrix Search finds it, Perception reveals its devices, Control Device / Spoof Command act on the map.

### Characters' PANs
Rules: [rules/matrix.md](../rules/matrix.md#pans-characters-devices). Matrix Perception on a persona (NPC or player
character) reveals its PAN devices (one per hit, picked by the GM); the cockpit's « PAN spotted » panel lists them per character (persona = master, then the
devices with marks, state and Hack on the Fly / Control Device / Data Spike buttons) and the action dialog offers them
as `pan:<actorId>:<itemId>` targets (🔫 smart weapon, 📟 electronics, ⚙ cyberware). Augmentations, weapons and gear
have a GM « Wireless off » field (`wirelessOff`) that takes them out of the PAN. The GM's Deckers view lists hacked PAN devices with a Repair button (`matrix/panReset`).

### Wireless icons (sheet summary)
`client/modules/sheet/WirelessIcons.tsx`, last section of the sheet's Summary: the commlink / deck (persona, PAN master)
and every device of `wirelessDevices(actor)` (shared: `panDevices` plus the switched-off ones, `off: true`, with their
`list`).
- Owner or GM: a toggle per device (`matrix/wireless`), « Devices off (keep commlink) » and « All back on »
  (`matrix/wirelessAll`). The commlink / deck is never switched there: the ladder's Off and 🔇 stay the way to go dark.
- Cost (SR5 p. 421, Change Device Mode p. 164): `wirelessSwitchAction` = a Free Action through a direct neural
  interface (`hasDni`: trodes, datajack, implanted commlink / deck, control rig, or VR; SR5 p. 222, 452), else a Simple
  Action; one action switches one device or all of them. Recorded on the combat tracker (`recordAction`).
- Owner or GM: the Matrix condition monitor of the commlink / deck (`persona.matrixDamage`) and of each device, with
  bricked / formatted / offline badges, from `view.matrix.pans[actorId]` (players get their own characters' only, with
  `controlledBy`, `notes` and `link` blanked); the GM has a Repair button (`matrix/panReset`). A hacked device that only
  the server's catalog reads as wireless (an imported smart gun with no accessories) is listed too. Bricked gear keeps its
  bonuses: the consequences are the GM's call.
- Another player sees `view.matrix.panStatus[actorId]` (`PanVisibility`, computed in the filter): `online` (icons
  shown), `silent` (running silent, spotted by one of their characters: `silentSpotted`, a scan or a mark on the persona /
  a PAN device — spotting lasts until that persona jacks out, SR5 p. 235), `unspotted` (« Running silent: not spotted »,
  no icon) or `offline` (no icon). Seeing a runner physically does not spot their icons. The section hides the icons; the
  teammate's gear is still on their read-only sheet.
- Every switch is a « Player » log line (GM only, [dice](dice.md#player-log)).

### Nearby icons and grid devices
- `nearbyIcons` (shared) lists the icons within 100 m of a character's token. Players get theirs in `persona.nearby`
  (+ `nearbyOffMap`) when `autoSpot` is on; the GM's cockpit computes them. The cockpit's « Nearby (100 m) » panel has
  « Look around » (Matrix Perception, no target) and, with `autoSpot`, the PANs (devices with Hack / Control / Spike) and
  grid devices around. `pan:` targets of nearby non-silent characters resolve without a scan when `autoSpot` is on.
- Grid devices: target `grid:<id>`; GM « Grid » tab of the Matrix page (per map: name, rating, cell, owner, silent,
  offline, repair, map link via `DeviceLinkRow`), and the map's right-click « Add Matrix device here »
  (`matrix/gridCreate` at that cell; with a link and no cell, the linked object's cell). The GM map draws them (📡).
  Players get the ones they spotted, marked or see nearby (`GridDeviceView`, never the position).
- The connection ladder is the cockpit's header (`LadderSwitch`: Off · On · AR · Cold · Hot + 🔇 running silent) and a
  compact chip in the character sheet's header.

### Paydata and hints
- `matrix/shareFile { actorId, fileId }` (owner/GM) — a player creates a party note ([notes](notes.md), folder
  « Matrice »), the GM a handout revealed to all ([campaign](campaign.md)). Text stored in the table language. Copying
  a file pings the GM (`sfx notify`).
- `nextStepHints({ actor, persona, hosts })` (shared, pure, on the player's filtered view) → the cockpit's « Conseils »
  panel (players only, toggled per browser: `localStorage['sr.matrix.hints']`).

## Actions

- Owner or GM (`ownPersona`): `matrix/ensure|connect {actorId, mode}|disconnect|setASDF {swap|asdf}|loadProgram|
  unloadProgram {name}|configureAgent {rating, name}|agentLoad {loaded}|agentAssist {actorId, actionId}|agentAct
  {actorId, actionId, targetId…}|action {actorId, actionId, targetId?, marks?, assistFromAgent?, fileOp?, edge?, …}|
  setFullDefense|forgetScan {actorId, targetId}|setPan {actorId, mode: 'online'|'silent'|'offline'}` (characters;
  NPCs: their sheet). `connect`, `disconnect` and `setPan` of a character are « Player » log lines (GM only).
- Owner or GM, no Matrix device needed: `matrix/wireless {actorId, list, itemId, on}` (one device) and
  `matrix/wirelessAll {actorId, on}` (every device but the commlink / deck) → `{ on, changed }`, see « Wireless icons ». `connect {mode: 'on'|'ar'|'cold'|'hot'}` steps up the ladder (from Off the PAN comes back),
  `disconnect` / `setPan offline` = Off; `connect`, `disconnect` and `setPan` accept a commlink that is only in the gear
  (`ownPresence`). Commlinks: VR only with a sim module, no Attack / Sleaze actions, no hacking programs
  ([rules/matrix.md](../rules/matrix.md#commlinks)).
- GM: `matrix/hostCreate|hostUpdate|hostDelete|icLaunch|icUpdate|icRemove|icAct|setOverwatch|converge|resetPersona|
  setPersona|setMarks|setMarkOnMe|settings {…, autoSpot}|panReset {actorId, deviceId}|reveal|dropReveal|hostFromMap|
  gridCreate {mapId, x?, y?, name?, rating?, link?, ownerId?, silent?}|gridUpdate {id, patch}|gridReset {id}|gridDelete {id}`, plus `osTick`, `hostTurn`, `icTurn`, `launchNextIc`, `spawnSpider` above;
  `matrix/testDice {mode}` only exists with `SR_MATRIX_TEST=1` (tests; the loaded-dice flag is process-wide).
- Agent: `agentAssist` = teamwork: its hits become `pendingAssist`, consumed by the next `matrix/action` of the same
  skill with `assistFromAgent: true`. `agentAct` = the agent performs the action itself.
- Results return `outcomes` (French) + `msgs` (`{ t, params }` messages); log entries are `kind: 'matrix'` with `i18n`
  (+ `authorI18n`, `roll.labelI18n`) and a GM-only `matrix.gm` block (defense pools) stripped for players.
- Rolls use the decker's modifiers ([modifiers.md](modifiers.md#rolls-server-authority)).

## Player view

Only their own personas; hosts only when `visible`, when inside, or with a mark on them; rating, IC ratings, files and
devices only once revealed to one of their deckers (`known` / `perceivedBy`), IC types when inside, file contents never
listed, GM notes/spider stripped; their own pending reveals without options; no `pans`; with `autoSpot`, `nearby` on
their personas; `gridDevices`: only the spotted / marked / nearby ones, without position, owner or notes; `panStatus`:
the other characters' PANs as their characters see them.
