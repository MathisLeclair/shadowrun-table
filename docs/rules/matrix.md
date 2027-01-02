# Matrix rules

Code: `shared/matrix.ts` (its header cites SR5 pp. 214-251 for the Matrix and p. 49 for teamwork, and documents the
modelling choices: ASDF stored as a permutation, hosts and IC use the host rating for every mental attribute, devices
and files inside a host defend with the host). Feature, actions and state: [modules/matrix.md](../modules/matrix.md).
Page references used by the 📖 chips: Matrix initiative SR5 231, Matrix damage 228, biofeedback 229, Matrix actions
237, programs 245, IC 248, complex forms 252, submersion 257.

## Initiative and limits

- `matrixInitiative(actor, persona, mode, mods)`: deck as configured + modifiers; adds matrix initiative dice (max
  5D6). IC: Host Rating × 2 + 4D6; agents: Data Processing + Rating + 4D6 ([combat.md](combat.md#initiative-sr5-p-159)).
- Matrix limits are the deck's attributes: no physical / mental / social modifier applies. Sheet Matrix tests pass
  `matrixLimit` (Matrix skills only), with the sheet's device or another commlink / deck of the gear chosen per roll
  (`matrixDevice`, [dice.md](../modules/dice.md)).
- `actionPool(…, { mods, conditions })` adds skill / linked-attribute / Codeslinger dice; the decker's modifiers count,
  never the agent's.

## Commlinks

- A commlink has only Data Processing and Firewall (`isCyberdeck` false: no Attack / Sleaze, SR5 p. 228). The action's
  attribute is its limit, and `rollDice` reads a limit of 0 as « no limit », so `actionPool` makes an Attack or Sleaze
  action **impossible whenever that attribute is 0**: on a commlink (« A commlink has no Attack / Sleaze… »), and on a
  deck brought down to 0 by IC penalties (« {attr} is at 0 »). The server refuses them, agents included. An Attack or
  Stealth Dongle (Data Trails p. 61-62) gives a commlink the attribute when the sheet's device has it. Legal actions stay
  open, including those that need marks (Enter Host, Control Device, Edit File, Reboot Device…): a commlink cannot place
  marks itself, but an icon can invite it (Invite Mark, SR5 p. 240: a club's host after the cover charge). The GM grants
  such marks with the persona's mark editor (`matrix/setMarks`); the usual « You need N marks » check applies.
- Programs run on a deck (SR5 p. 245). Table reading: a commlink runs **common programs only** — `matrix/loadProgram`
  refuses a hacking program (`isHackingProgram`) and `ensurePersona` unloads any left from an older save or a former
  deck. No ASDF swap.
- Connection (`allowedModes`): VR needs a sim module (SR5 p. 438-439). Cyberdecks have a hot-sim one built in; a commlink
  connects On / in AR, in cold-sim VR with a « Sim Module » in the gear, in hot-sim VR with a « Sim Module, Hot ». The GM
  may still connect anyone in VR.
- PAN mode (`matrix/setPan`): any character with a commlink, on the sheet's Matrix device or only in the gear.

## Connection ladder (house rule)

The table plays one ladder for everyone with a device (`connectionOf`, shared/matrix.ts):

| Step | Stored | Wireless bonuses | PAN on the Matrix | Matrix actions | Initiative |
|---|---|---|---|---|---|
| Off | `online: false`, `pan: 'offline'` | no | no | none | — |
| **On** (default) | `online: true`, `mode: 'on'` | no | yes | legal only (« switch to AR or VR to hack ») | physical |
| AR | `mode: 'ar'` | yes | yes | all | physical |
| Cold / Hot VR | `mode: 'cold' / 'hot'` | yes | yes | all, VR bonuses | Matrix (VR) |

- Running silent (`pan: 'silent'`, a toggle on every online step): −2 dice on Matrix actions (SR5 p. 235), and other
  deckers must find the icon first.
- A character with a device and no persona yet is **On**; jacking out, dumpshock, a forced reboot or convergence drop
  to **Off**; stepping up again (`matrix/connect`) brings the PAN back. Older saves: an offline persona whose PAN was
  on is read as On.
- **Wireless bonuses follow the ladder**: `performRoll` (and the roll dialog) force the `wireless` condition on in AR
  and VR, off in Off and On; items switched to « wireless off » never get them. NPCs: AR unless their sheet's PAN is
  offline (an NPC decker the GM put in VR keeps VR). Only the GM rolling a character with no device keeps the switch.
  Gear actions follow the same rule (`wirelessActive`): autopicker dice, sequencer / passkey +1, the trauma patch's
  automatic stabilization need the user in AR or VR.

## Spotting icons (SR5 p. 235, spotting table p. 240)

- Icons that are not running silent within **100 m of your physical location** are spotted without a test. The physical
  location is the character's token (`actorMapId`: the fight's map, else the active map, else any map with it), the
  distance `cellDistance` × `metersPerCell` (`nearbyIcons`). Inside a host you only see the host's icons.
- The table's **`autoSpot`** setting (Matrix GM bar « Icons within 100 m visible », off by default) decides how that is
  played: on → the PANs and grid devices within 100 m, not silent, are listed in the cockpit's « Nearby » panel and can
  be targeted without a roll (only the commlink's ratings are left to Perception); off → they are revealed by Matrix
  Perception, as before.
- « Look around » (Matrix Perception with no target) offers, for the GM to pick per hit, what is within 100 m: each PAN
  (commlink, devices), each grid device, and « an icon is running silent nearby » for silent ones. Without a token the
  other characters of the running fight (player characters included, hidden NPCs aside) stand in for « around ». A silent icon is then found by Perception on it, opposed by
  Logic + Sleaze (an unowned grid device: Device Rating × 2); the first net hit finds it.

## Grid devices (outside any host)

Cameras, maglocks, drones… placed on a map cell (`matrix.gridDevices`), not slaved to a host. With an owner they are
slaved to the owner's PAN (SR5 p. 233: the owner's attributes and commlink defend them, a mark on them also marks the
owner); without one they use their Device Rating for both the attribute and the Matrix attribute. They can be hacked,
controlled (linked door / light / camera zone follow, as host devices do), spiked, rebooted, formatted; the GM repairs
them. A silent grid device is found like a silent persona.

## Overwatch Score and convergence

- OS over time: +2D6 OS per 15 real minutes online (SR5 p. 232), when the table's `osTimer` setting is on.
- Convergence (SR5 p. 232 / 247) at OS 40 (30 with Wanted by GOD, see below): on the grid, 12 DV resisted with Device Rating + Firewall, forced reboot, marks
  lost, traced. Inside a host: the host puts 3 marks on the decker, goes on alert and launches its next IC; the decker
  stays online (no second convergence) and **leaving the host** triggers the grid convergence at once.

## Hosts and IC

- New Combat Turn: an alerted host with an intruder in the fight launches its next IC (SR5 p. 248; `autoLaunchIc`
  setting).
- IC targets (`pickIcTarget`): Patrol looks for intruders not spotted yet; the others go after spotted /
  most-host-marked intruders that have the marks they need.

## Matrix Perception and Matrix Search (SR5 p. 241)

- Matrix Perception sees icons (SR5 p. 235): one fact per net hit, picked by the GM from what the decker does not know
  yet (or answered freely) — a host's rating, IC, files and devices, a character's commlink and PAN, the NPCs' PANs
  around during a fight. Spotting a host needs no test (p. 235), so finding a hidden host is information: Matrix
  Search. Each decker's knowledge of a host is kept item by item (`host.known`).
- Matrix Search (`SEARCH_LEVELS`, `searchMinutes`): Simple Test against the Matrix Search Table — public 1 (1 min),
  limited interest 3 (30 min), hidden or erased 6 (12 h); protected / secret data only from inside its host, where the
  base time is 1 minute. Dice modifiers: intricate −1, obscure −2, another grid −2. Hits above the threshold divide the
  base time; a failure still costs the full base time. Extra hits never give more facts: the GM answers the topic.

## PANs (characters' devices)

`panMaster`, `panDevices`, `panDefensePool` (shared/matrix.ts), used by `scanPan` / the `pan:` target of 45-matrix.
- The commlink (or deck) is subsumed by its owner's persona (SR5 p. 235): the PAN master *is* the `persona:<id>` target.
  A character without a Matrix device on the sheet defends with their best commlink / cyberdeck from the gear — by
  catalog category, or by name in generic gear (« Commlink (indice 4) ») — (catalog Device Rating / Data Processing /
  Firewall, else the item rating, else 2).
- Slaved devices (SR5 p. 233): only wireless electronics, unless the GM ticked **Wireless off** on the item (sheet
  order; `panDevices(actor, catalog)`, the server's catalog lookup by `catalogId` else by name):
  - **cyberware** with electronics (`isDigitalWare`): not bioware, cosmetic ware, nanoware, bone lacing, dermal plating,
    compartments or implant blades / spurs / fangs (SR5 p. 452-461). A name with « smartlink » always counts.
  - **smart weapons** (`isSmartWeapon`, SR5 p. 433): ranged weapons with a smartgun system — an accessory with the
    smartgun effect or named smartgun / smartlink, the weapon's own name (Ingram Smartgun X), or, for an item with no
    accessories at all (Foundry imports), the catalog's built-in ones (Ares Predator V, Ares Alpha). Other firearms,
    bows, thrown weapons and grenades are analog; implant weapons are covered by their implant.
  - **electronics** in the gear (`isDigitalGear`): catalog categories Vision / Audio Devices, Sensor Housings,
    Electronics / Commlink Accessories, Security Devices, Breaking and Entering Gear, Communications and Countermeasures,
    RCCs, RFID Tags, Cyberterminals, PI-Tac, Reporter Gear (English or French category, the catalog's first), minus their
    analog items (optical binoculars, restraints, mechanical locks, lockpicks, crowbar, miniwelder…) and a commlink's
    built-in hardware as Chummer lists it (music / chip player, credstick reader, GPS, touchscreen, case: part of the
    commlink, SR5 p. 438). Vision / audio enhancements and sensor functions are modules of a device, not icons; a
    Smartlink enhancement (« smartlink » in the name) is kept. Commlinks / decks are the master, not slaves.
  Device Rating (SR5 p. 234): weapons 2; electronics their Rating (max 6), else 2; cyberware by grade, standard / used 2,
  alpha 3, beta 4, delta 5, gamma / omega 6 (Chummer grades).
- PAN mode (`panMode(actor, persona)`): NPCs from `npc.pan` (sheet « PNJ » tab, GM only); characters choose theirs
  on the Matrix tab (commlink card and cockpit, `matrix/setPan {actorId, mode}`, a Simple Action, stored as
  `persona.pan`; offline also jacks the persona out cleanly and blocks `matrix/connect`). Running silent costs
  **−2 dice on every Matrix action** of that icon (`RUN_SILENT_PENALTY`, SR5 p. 235, deckers included). Online by default (the PAN is visible, the
  common case); **offline** = wireless off, nothing on the Matrix — players cannot target the persona or its devices
  and nothing is offered around (only a direct connection would reach it); **running silent** (SR5 p. 235) = a
  perception with no target can only reveal « an icon is running silent nearby » (`silent-icon:`), and finding it is a
  Matrix Perception on the NPC opposed by Logic + Sleaze (a commlink has no Sleaze): the first net hit spots it
  (`persona.silentSpotted`, lost when jacking out), the others go to the GM as usual. Until spotted, other actions on
  it or its devices are refused.
- Matrix Perception on a character, NPC or player character (SR5 p. 235, one piece of information per hit): the GM picks, for each hit, one
  device not seen yet or the commlink's ratings (or answers freely). Only spotted devices can be targeted by players.
- Defense / resistance of a slaved device: for each rating, its own or the master's, whichever is higher — owner's
  attribute or Device Rating, device's or master's Matrix attribute (devices have no Attack / Sleaze) (SR5 p. 233).
- A mark placed on a slave is also placed on the master; a failed Sleaze action against a slave gets you a mark from
  its owner only (SR5 p. 233). Matrix condition monitor 8 + DR/2 (SR5 p. 228); full = bricked. The
  owner and the GM see it on the sheet (Summary, « Wireless icons »).
- What hacking the device does in the fiction (eyes blinded, gun ejecting its clip…) is the GM's call: the app tracks
  marks, damage, bricked / formatted / rebooted and control.

## Jamming noise (SR5 p. 441; noise p. 230-231)

Jammers switched on from the sheet put a zone on the map ([gear-actions](../modules/gear-actions.md#devices-61-zones-jammers-white-noise-biomonitor)).
Noise of a jammer = its Rating, reduced by 1 for every full 5 m from the carrier (area jammer, a sphere) or every full
20 m (directional jammer, a 30° cone toward the aimed point); a headjammer gives its Rating to its wearer only (and
their implants). Distances use the map's `metersPerCell`. SR5 adds noise from different situations but does not say
how two jammers combine: only the **highest** jammer counts (`jamNoise`), the same rule as white noise generators.
A Matrix action gets the highest of the noise at the persona's token and at its target when the target is a host
device linked to the map; it adds to the GM's noise and Faraday Himself (`rawNoise`), noise reduction programs then
apply (Signal Scrub −2), and noise applies to actions only, never to defense or resistance (SR5 p. 231). Walls and the
jammer's wireless « don't jam my devices » option are the GM's (set the persona's noise by hand).

## Agents

The agent shares the deck (ASDF, loaded programs, marks, Overwatch Score) and rolls Rating × 2. Assisting = SR5
teamwork: its hits (≤ the decker's skill) become a bonus for the decker's next action of the same skill. It can also
perform the action itself.

## Data Trails

What the cockpit applies from Data Trails (DT); the rest is shown and left to the GM.

- **Qualities** the cockpit applies itself (`MATRIX_QUALITIES`, matched by catalog id or English / French name):
  Go Big or Go Home (DT 44: 3 marks on Brute Force / Hack on the Fly cost −6, `markPenalty`), Wanted by GOD (DT 49:
  convergence at OS 30, `convergenceAt`; the OS meter and hints follow), Faraday Himself (DT 48: +2 Noise on the
  character's own tests, `deckStats`; others within 10 m: GM), Virtual Stability (DT 151: no extra box from Virtual
  Machine). From Kill Code: Data Hog (KC 99: convergence at OS 30, like Wanted by GOD), Lazy
  Fingers (KC 79: 2 marks cost −6 and 3 marks −15, `MARK_PENALTY_LAZY`), Silence is Golden (KC 76: the character's own
  Noise −2, never below 0, `SILENCE_NOISE`; others within 10 m: GM), Impenetrable Logic (KC 76: Matrix Full Defense adds
  Logic instead of Willpower when higher, line « Full defense (LOG) »). Others go through catalog effects (`tools/lib/effect-overrides.ts`): I C U (+2 Matrix Perception, switch),
  Snooper, Sapper, Online Fame, Nerdrage, Electronic Witness, Decaying Dissonance… The full list with what stays with
  the GM: `data/catalog/qualities-coverage.md`.
- **Programs** (`PROGRAMS`, DT pp. 56-57): `auto` = Crash (+2 limit on Reboot Device), Paintjob (+2 limit on Erase
  Mark), Tarball (Crash Program +1 die and +2 limit; the GM picks the random program), Swerve (+1 Firewall when
  resisting Reboot Device: `defenseBonus`, `personaDefensePool(…, actionId)`). The others (Bootstrap, Shredder, Search,
  Cloudless, Detonator, Smoke and Mirrors, Fly on a Wall, Tantrum, Cat's Paw, Hitchhiker, Nuke-from-Orbit) change the
  outcome or depend on the situation: their text gives the rule and the GM applies it.
- **Biofeedback resistance** (Black / Sparky / Blaster IC): WIL + Firewall + programs + the actor's `stat biofeedback`
  modifiers (`biofeedbackDice`: Natural Hardening, NeuroFilter; Scorched −2 against Black IC).
- **Echoes** (`actor.magic.echoes`, free names; `shared/modifiers.ts ECHOES`, SR5 258 / DT 58-59): NeuroFilter (+1
  biofeedback), Overclocking (+1D6 Matrix initiative in hot-sim only), Mathemagics (+2 Mental limit on scientific /
  technical knowledge, as Chummer), Mind over Machine / MMRI and FFF (shown), Attack / Sleaze / Data Processing /
  Firewall Upgrade (shown: the sheet's Matrix values are the living persona's, entered with the echoes), Resonance
  [Program] (that program becomes available: `availablePrograms`). Other echoes are the GM's call.
- Not implemented: DT's new actions (Garbage In/Garbage Out, Trackback), AI Depth actions, Bloodhound / Catapult /
  Shocker IC, deck modules, deep runs (Foundations).
