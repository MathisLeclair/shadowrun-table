# Combat rules

Initiative, damage, firing, area weapons, defense and soak as the app resolves them. Code: `shared/combat.ts` (its
header cites range SR5 p. 185, scatter p. 182, blast p. 435, defense modifiers p. 189, special actions from Chummer's
`data/actions.xml`), `shared/sr5.ts`, `client/modules/sheet/inventory.ts`. Features: [combat tracker](../modules/combat.md),
[attacks](../modules/attacks.md), [inventory](../modules/inventory.md).

## Initiative (SR5 p. 159)

- Initiative uses `derive(actor).initiative` (+ wound modifiers apply to the initiative score in SR5).
- SR5 passes: each pass subtracts 10; actors with score > 0 act again.
- A PC rolling `cold` / `hot` initiative with a Matrix persona uses `matrixInitiative()` of shared/matrix.ts (deck as
  configured + modifiers). IC: Host Rating × 2 + 4D6; agents: Data Processing + Rating + 4D6.

## Action Phase (SR5 p. 163-167)

- Each Initiative Pass, a participant's Action Phase allows **2 Simple Actions or 1 Complex Action**, plus **1 Free
  Action** at any point of the pass (p. 163); only **one attack action** per Action Phase (p. 164). Interrupt actions
  cost initiative instead and do not use the Action Phase (p. 167).
- Common actions and their type: `PHASE_ACTIONS` in shared/combat.ts (Combat Actions, p. 163-167). Budget:
  `phaseUsage()` / `overPhase()` / `phaseLeft()` (Simple = 1 slot, Complex = 2, of 2).
- Costs counted by the app: a weapon attack takes its fire option's action (SS/SA/BF/FA 6 Simple; SA burst/LB/FA 10/
  suppressive Complex, p. 165-167), a melee attack is Complex, a thrown weapon Simple; an R&G special action keeps its
  own type. Reloading: the reload plan's action (Simple for a clip, Complex for belt/drum/internal magazine, p. 163).
  Matrix actions: their type from the Matrix Actions table (p. 164); Load / Unload Program and Switch Two Matrix
  Attributes are Free Actions.
- Over-budget actions are never refused (the GM may allow more, p. 164 for Free Actions): they are kept and flagged.

## Movement (SR5 p. 161)

Run rate = AGI × 4 m per Combat Turn, enforced for players' tokens on the map ([maps](../modules/maps.md#segment-walls-and-image-backgrounds)).

**Running** (p. 161-162, `shared/running.ts`): a character who exceeds their Walk rate (AGI × 2 m, every pass added up) is
running until the end of the Combat Turn, even without moving in the later passes. Set by the token's movement, or by the
« Run » action of the tracker (fight without a map). Not for vehicle tokens or astral forms, nor a GM move with Alt
(through walls, not counted).

- −2 dice on their skill tests (p. 162, 178), not on Running tests (Sprint), nor on melee attacks: the charge ignores it
  (p. 186-187). The Charging Attack's +2 is still chosen by the attacker. Resistance, knowledge and attribute-only tests
  are not actions. Pools computed apart (driving, a medkit alone) do not
  count it.
- +2 to defend (p. 190): « Defender running » ticked by default in the defense prompt and counted in the automatic
  defense; also on a Defense test rolled from the sheet.
- **Sprint** (p. 162, Complex Action of the tracker): Running + STR [Physical], each hit +2 m (dwarfs, trolls +1 m) to the Run rate of
  the Combat Turn; at most half the Running skill tests per turn (minimum 1); refused while Slowed (Run & Gun p. 112). The
  character is running, and « Defender sprinting » +4 replaces the +2.
- Not automated: the Free Action per pass while running, and the fatigue of long sprints (p. 172).

## Damage (SR5 p. 169)

Stun overflow rolls into Physical; Physical overflow into `overflow`. An `actor.monitors` override of 0 = no such track
(grunts, drones: stun damage goes to Physical; hosts), see [modifiers-stacking.md](modifiers-stacking.md#monitors).

## Implant weapons in a cyberlimb (SR5 p. 456)

A cyberlimb has its own Strength and Agility: 3 each, a customization (its Rating is the new value), + its Agility /
Strength enhancements; no other augmentation counts for it. A cyber implant weapon (`weapon.augId`) whose implant is, or
sits in, a cyberlimb (hand razors in a cyberforearm, spurs, a cybergun…) attacks with the limb's Agility and hits with
its Strength in a « (STR+n) » damage code, like Chummer5a (the attributes of the cyberware the weapon sits in).
`shared/cyberlimbs.ts` (`weaponLimb`, `attackerFor`: the limb's values replace the character's, without its augmentation
bonus; armor encumbrance still applies) is used by the server roll (`10-characters` performRoll, `33-attacks`
weaponDamage) and by the previews (sheet Combat tab, roll dialog, NPC stat block). Limbs and their parts are found by
name (English or French), so hand-typed and imported implants count too. Hand razors in a natural hand use the body's.

## Fire modes, ammunition and reloading

- Rounds per fire mode (`FIRE_OPTIONS`, SR5 p. 179): SS / SA 1, SB semi-auto burst 3, BF 3, LB long burst 6, FA 6
  (Simple) / FAC 10 (Complex), SUP suppressive 20.
- Fewer rounds than the mode (SR5 p. 180): fires what is left; defense modifier `min(0, defense + short)` (short =
  missing rounds); suppressive fire 1 m narrower per 2 missing rounds.
- Reloading (SR5 p. 163, simplified, `reloadPlan`): a spare clip of that weapon = clip change: ONE Simple Action
  (simplification: SR5 counts remove + insert clip as a Simple Action each; drum / belt: Complex); without one (« Fill
  Clip / Belt / Drum ») = AGI rounds per Complex Action; internal magazine / cylinder AGI rounds, break action 2,
  muzzle loader 1 per Complex Action; cylinder + speed loader: Complex, full. When loose rounds leave the weapon not
  full, the log line, the reply (`more`) and the sheet's reload dialog say another Complex Action is needed.
  **House rule** `internalMagazineFull` (off by default, [house rules](../modules/house-rules.md)): a firearm's internal
  magazine (m) fills in one Complex Action. Crossbows and heavy weapons (assault cannons, grenade and missile launchers,
  also `(m)` in the catalogue) keep the book rule. Example: a Beretta Northstar « 6(m) × 2 » (SL p. 39: the second
  magazine is a second built-in tube, not a clip) loads 5 of 6 shells with AGI 5 by the book, 6 with the house rule.
- Unload / load (SR5 p. 163 « remove clip » / « insert clip », a Simple Action each): unloading a clip, drum or belt
  weapon takes the clip out (a spare clip for it, its rounds back in their box) and leaves it with no clip; loading uses
  up one spare clip filled with the ammunition picked (a clip is assumed filled out of combat). Reloading a weapon with
  no clip loads one. Internal magazines, cylinders…: unloading only takes the rounds out.
- Several magazines (Additional Clip/Magazine, SL p. 45; Beretta Northstar « 6(m) × 2 », SL p. 39): one magazine per
  accessory on top of the weapon's own (as Chummer's ammo slots), each with its own rounds and ammunition. Switching the
  magazine fed to the weapon is a Free Action (table ruling); firing and reloading use the magazine in use.

## Recoil (SR5 p. 175-176)

`shared/recoil.ts`, applied by `performRoll` (10-characters) to every firearm roll (`dice/roll` with a weapon, `attack/roll`):
- Compensation = 1 free point + STR/3 (rounded up) + the weapon's RC with its accessories (`weaponRc`: best one of each
  `rcGroup` — Run & Gun p. 52 compatibility table: underbarrel bipod / tripod / gyro mount / foregrip / weight, stock shock
  pad / folding stock / hip pad). A mounted weapon: the vehicle's Body + RC, no free point (p. 176; `recoilMount` from
  `gunneryOptions`).
- Rounds fired: this attack's (all of Multiple Attacks, counted before the pool is split, p. 175) + the **progressive
  count** of the tracker entry (`CombatEntry.recoil`). Compensation − rounds below 0 = the « recoil −n » line. The count
  lasts across passes and Combat Turns; a Simple or Complex Action other than shooting resets it (`recordAction`: every
  action but those flagged `fire` — attacks that fired rounds, the tracker's « Fire weapon » and « Quick draw » (draw and
  fire, p. 165) entries). Free Actions and interrupts (dodge, full defense) keep it. Single Shot (SS) never accumulates
  (p. 176); suppressive fire ignores recoil (p. 179: no penalty, nothing counted). Out of combat every roll starts over. A
  drone firing by itself counts on its own tracker entry (`recoilEntryId`), not its owner's.
- The roll keeps `fire.recoil { comp, fired, penalty, parts }`; the roll dialog previews it (« Recoil: compensation 4,
  6 rounds (3 already fired) → −2 »).
- **Bipod / tripod** (SR5 p. 431, 433): count only deployed (`weapon.deployed`). The roll dialog's « Bipod deployed »
  switch (`payload.deploy`) deploys / folds it with the roll; in combat deploying counts its action — bipod Simple (Free
  with its wireless on: connection ladder and the weapon's own wireless), tripod Free — and a Simple one resets the
  recoil count. It stays deployed until the character's token moves (`maps/moveToken`, a push or throw: `foldDeployed`).
  The posture (prone / sitting / kneeling) is not checked. The sheet's RC column shows « 1 (3) »: folded (deployed), as
  the book prints integral accessories.
- Folding stock and gyro mount: always counted (stock unfolded, harness worn while the weapon is ready — table ruling).
  The gyro mount also neutralizes up to 6 points of movement modifiers: « Gyro mount +2 » against « Firing from a vehicle
  in a chase −2 » (p. 432).

## Take Aim (SR5 p. 166)

- Each « Take aim » of the tracker (+ Action menu, a Simple Action) adds 1 to `CombatEntry.aim`; any other action, a Free
  one included, loses it (`recordAction`). Like any action other than shooting, it also resets the recoil count.
- The next ranged weapon attack (firearm, bow, throwing weapon; `performRoll`) gets +1 die or +1 Accuracy per aim, at most
  half Willpower rounded up (`shared/recoil.ts aimBonus`): the roll dialog chooses the split (« +2 dice », « +1 dice, +1
  Accuracy »…, payload `aimAccuracy`); the attack uses it up (Multiple Attacks: all of them, before the split). Deploying a
  bipod first is another action: the aim is lost. The tracker shows « aim ×n » and « recoil n » on the entry.
- Not done: image magnification / scopes needing a first Take Aim (the app has no image magnification yet).

## Range and environment

- Range (SR5 p. 185): ranged weapon + attacker token on the map → range modifier line « portée moyenne (18 m) −1 ».
- The map ruler ([maps.md](../modules/maps.md#ruler)) uses the same distance (`cellDistance`) and bands
  (`rangeReport` → `rangeFor`), so what it shows is what the roll applies (environment columns aside).
- Environmental modifier (SR5 p. 175, `environmentFor`): columns visibility (map `weather.visibility`, heavy through a
  smoke cloud on the line of fire), light (target cell: `lightLevelAt` from `createVisionContext` litRatio — lit 0,
  light edge 1, dim map 2, dark 3; flash-pak glare 3 when the attacker or target is in it), wind (`weather.wind`), range
  (the band); the worst column, two at that level = one worse, two Heavy = −10 (`combineEnv`).
- Compensation (`attackSenses`): low-light (partial / dim light → 0), thermographic (visibility — not thermal smoke —
  and light one row up), ultrasound (visibility one row up, light ignored ≤ 50 m), flare compensation (glare),
  smartlink + smartgun (wind one row up).
- Range only → the range line as before; else one line « env. (portée, lumière) −N » (ranged weapons only, not
  melee).

## Area weapons

- Area weapon (`isAreaWeapon`: thrown grenade, grenade / missile launcher) + a point (or the target token's cell).
- Scatter (SR5 p. 182): 3 hits = no scatter, else 2D6 direction (7 = beyond the target, 2/12 = back) and (N D6 −
  hits) m (N: 1 grenade, 2 aerodynamic, 3 launcher, 4 missile, 5 rocket), glitch ×2, critical glitch = at the
  thrower's feet.
- Blast (`blastOf`): « −N/m » / « N m Radius » in the damage, else the SR5 p. 435 table by name → a `soak` attack for
  each token with a sheet in reach.
- Area effect (`areaEffectOf`): 'explosion' (blast marker until the end of its Combat Turn, 1 min outside combat),
  'smoke' / 'thermalSmoke' / 'gas' / 'flashpak' (`LASTING_EFFECTS`: a cloud until the end of the fight, 10 min outside;
  radius 10 m when the round gives none). A marker from before `until` existed lasts one minute from its `ts`.

## Toxins and afflictions

- Gas: the toxin the grenade holds (`heldToxin`: the weapon's loaded `toxinId`, else named in its name / notes —
  `toxinFromText` —, else CS) from `TOXINS` (SR5 p. 409-410); only the GM (or a launcher round picked from the catalog,
  which holds no gas) chooses another one at the throw (payload `toxinId`). The gas is bought apart (SR5 p. 435: Toxins
  gear, one dose per grenade) and loaded with `weapon/loadGas` ([inventory](../modules/inventory.md#gas-grenades)). No
  blast damage; a `toxin` attack (status `soak`, dv = Power, ap = Penetration) for each token in the cloud, unless
  `toxinProtection` = immune (chemical seal; gas mask vs an inhalation-only toxin).
- Toxin Resistance Test (BOD + WIL, no wound modifier): left = Power − hits → `toxinOutcome`: Stun / Physical damage
  (no armor) and afflictions — 'disoriented' (−2 dice on every test but resistance tests: modifier type `allTests`),
  'nauseous' (wound modifier ×2: `woundFactor`), 'incapacitated' (left > WIL, 3 Combat Turns; shown only), 'paralyzed'.
- Injection toxins (SR5 p. 410), delivered by a syringe or a chem patch ([gear-actions](../modules/gear-actions.md#slap-patches-and-syringes)),
  never in a grenade: **Narcoject** (Power 15, Stun, immediate) and **Gamma-Scopolamine** (Power 12, paralysis; the truth
  serum that follows is a GM note). `TOXINS` rows carry their `catalogId`.
- **Paralysis** (SR5 p. 409): affliction 'paralyzed' for an hour (the rest of the fight in combat): −2 dice on every test
  but resistance tests; with Power left > Reaction (`toxinOutcome(…, rea).paralyzed`, `affliction.full`) no physical
  action at all (shown on the sheet, the GM enforces it).
- **Antidote patch** (SR5 p. 451): + Rating dice on Toxin Resistance Tests for 20 minutes (timed effect `stat toxinResist`,
  read by `poolModifiers` like `drainResist`). An antidote stabilizing Physical overflow from a toxin (SR5 p. 409) is a
  log reminder when such damage lands while the patch runs.
- Speed is not delayed and Penetration does not lower protection.

## Defense (SR5 p. 188)

REA + INT + `defenseLines()`: one active defense ('dodge'|'parry'|'block'|'full'|'agile'|'acrobatic'|'perceptive'|
'pretty'; turn-long ones paid once), situations ('cover-partial'|'cover-good'|'running'|'prone'|'in-melee'|'vehicle'|'passenger',
SR5 p. 189, 205; a known passenger's own lines replace the cover, vehicle and passenger ticks: [vehicles](vehicles.md#passengers-sr5-p-189-205)), fire mode, action, area −2, reach difference, −1 per defense already made this Combat Turn. Net hits ≤ 0
→ missed. Dodge also works against ranged attacks (SR5 p. 191; Chummer's data lists it for melee only).

**Full Defense variants** (Run & Gun p. 127): Agile Defender (AGI), Too Pretty to Hit (CHA), Acrobatic Defender
(Gymnastics), Perceptive Defender (Perception) are used *in place of* Willpower, so 'full' / 'agile' / 'acrobatic' /
'perceptive' / 'pretty' are one Full Defense: one per Combat Turn (`FULL_DEFENSE_IDS`; the one paid this turn stays, else the
best one ticked), never added together. Unlocked by the quality's name (English, French, Chummer's « Époustouflant »), its
notes or its `catalogId` (`unlockIds`). The sheet's « Full defense » rolls the best of them (`fullDefenseChoices`); the server
recomputes that line (`playerBonus`: « WIL » or the quality's English name). Not applied: the Physical / Mental limit of
Acrobatic / Perceptive Defender.

**Cover read from the map** (SR5 p. 189-190, `shared/vision.ts coverBetween`, a suggestion: the chips stay editable):
- 5 rays from the attacker's cell centre to the target's centre and 4 inset corners (the rays of vision). A ray is
  opaque through a sight-blocking cell (`# o m t`, closed door, void) or sight segment (end cells excluded); low when
  it crosses a low-cover cell (`= T c v b W`) or a move-only segment (window) in the 8 cells around the target —
  obstacles next to the attacker don't count (he leans over them). 3-5 obscured rays: good cover (+4, > 50 %), 2:
  partial (+2, > 25 %), 0-1: none (20 % is below 25 %). Foliage counts as cover (core p. 190, not R&G p. 95).
- A prone target (token status « à terre ») at 20 m or more: at least good cover, no Take Cover needed (p. 190).
- Cover counts only after a **Take Cover** Simple Action (p. 166): `combat/spend take-cover` sets the token status « à
  couvert » (`combat/unspend` and any move of the token clear it; players may also toggle it on their tokens). With it,
  the defense prompt and the GM's `attack/auto` tick the cover chip by default; without it the prompt shows « Cover
  nearby: … — needs Take Cover ».
- 5 opaque rays = no line of sight: **Blind Fire** −6 (p. 178) through the environment's light column (at 3 whatever
  the shooter's vision, not cumulative with Total Darkness): « blind fire −6 » / « env. (range, blind fire) −6 ». It
  does not cancel the defender's cover (p. 190).
- A tie (net 0) with a cover chip ticked logs « the shot hits the cover » (barrier damage, p. 197, stays with the GM).

## Soak (SR5 p. 173)

BOD + max(0, armor + AP) against the modified DV (DV + the attack's net hits); damage = modified DV − hits, Stun when
the DV is below the modified armor (`finalDamageType`). Armor counted: [modifiers-stacking.md](modifiers-stacking.md#armor).

## Called shots at characters (SR5 p. 195-196)

Picked in the roll window (« Called shot », character targets; vehicle components: [vehicles](vehicles.md)). Each costs
**−4 dice** and a **Free Action** (Call a Shot, p. 163: counted by the tracker, `call-shot`); one per attack. Data:
`CALLED_SHOTS` / `calledShotBlock()` in `shared/combat.ts`. The GM chooses which ones the table allows (`attack/settings`,
« Called shots allowed at this table » in the combat dock); all by default.

| id | effect as applied |
|---|---|
| `vitals` | +2 DV (the old « Called Shot (damage) » special action, still accepted from a preset) |
| `blast-out` | no damage; on a hit the target's ready weapon (a gun first, not natural / unarmed) flies (net hits − 1) m away from the shooter and is stowed (`equipped: false`); a « ⚔ weapon » text label of the map drawings marks where it lands (party layer, GM layer for a hidden fight; erase it when picked up) |
| `dirty-trick` | no damage; with 1+ net hit, affliction `dirtyTrick`: −4 dice on the target's next **action** test (modifier type `actionTests`: not defense or resistance tests), dropped after that roll, else at the end of the next Combat Turn |
| `harder-knock` | Stun weapons only: the damage is Physical, same DV |
| `knock-down` | melee only, no damage: STR + net hits > the defender's Physical limit → prone. Attack glitch: the attacker falls too; critical glitch: only the attacker falls (even on a miss) |
| `shake-up` | on a hit: −5 Initiative Score (not counted as an action of the target); below 0, a log note that it loses its last Action Phase |
| `split-damage` | only if the target's armor beats the AP (modified armor > 0, checked at the roll): boxes split Physical / Stun, the odd box to Stun; a modified DV under the modified armor: half the boxes (rounded up), all Stun (`atk.split`) |
| `trick-shot` | out of combat only, no target: a log line « +N dice on the next Intimidation test » (the GM applies the dice) |

Pages checked against the core book: Blast Out of Hands, Dirty Trick, Harder Knock and Knock Down start on p. 195; Shake Up,
Splitting the Damage, Trick Shot and Vitals are on p. 196.

### Run & Gun called shots (R&G p. 110-112)

Same picker, same Free Action. Those marked « martial art » need the technique (`martialArt`: Chummer `martialarts.xml`
names, English and French, matched like action unlocks), or for Reversal any martial art style (R&G p. 112: « requires Martial
Art training »); the GM may make any of them. R&G gives no other modifier for them, so they keep −4 (p. 135: a technique that
the shot needs gives no reduction).

| id | needs | effect as applied |
|---|---|---|
| `break-weapon` | melee, martial art | no damage to the character. The target's ready weapon (a melee one first; not natural, unarmed or an implant) resists as Heavy Material (SR5 p. 197: Structure 6 + Armor 8, the AP modifies the Armor): Stun damage or a DV + net hits not above the Armor do nothing; else the weapon rolls Structure + Armor and, if boxes are left, loses 1 Accuracy (not below 3) or 1 Reach (not below 0), the attacker's choice (`breakWhat`; the other one when the chosen one is spent) |
| `disarm` | Unarmed Combat, martial art | no damage. STR + net hits > the target's Physical limit: its ready weapon (a gun first) moves to the attacker's sheet, not ready (Ready Weapon). Otherwise affliction `looseGrip`: −net hits on its next attack with that weapon (modifier type `weaponPool`). A miss: an opening `counter`, +2 dice on the target's next attack at the attacker with that weapon this Combat Turn |
| `entanglement` | an Exotic Weapon melee whip / chain / rope (chain whip, whip, manriki, kusarigama, rope dart, lariat), martial art | no damage: an `entangle` hold of the net hits and affliction `entangled` (−net hits to Agility-linked tests, `skillAttribute`) until free; Agility at 0 → a log note. Escape: Escape Artist + AGI [Physical], Complex, threshold = net hits |
| `feint` | melee, martial art | no damage: an opening `feint`; the attacker's next attack at the target (not another no-damage called shot) gives it −net hits on its defense (`atk.feint`, line « Feint »). Only the latest Feint counts; it lasts to the end of the next Combat Turn |
| `pin` | Archery or Throwing Weapons, martial art | normal damage; if the modified DV beats the target's worn armor (`armorTotal`, not implants) a `pin` hold of the net hits: −2 on every defense test (« Pinned »). Break free: BOD + STR [Physical], Simple, threshold = net hits; or rip free (Free Action, `attack/grapple op: rip`): 1 unresisted Physical box per net hit, plus what a failed Break Free missed |
| `reversal` | Unarmed Combat, against the opponent who holds or clinches the attacker, any martial art style | no damage: the grapple swaps sides (same kind, the reversal's net hits), the attacker gets Superior Position; a reversed subdue hold makes the old holder subdued |
| `specific` | a location | see below |

**Reversal interrupt** (R&G p. 124, special action `reversal`, any martial art style, −7 Initiative): the held character
rolls Unarmed Combat + AGI [Physical] against a threshold = the hold's net hits; success swaps the grapple. **Defiant Dance**
lowers that threshold by 1 against a subdue hold.

**Technique reductions** (R&G p. 135-141, `CALLED_SHOT_EASE`): +1 die on the called shot (never above 0), shown as its own roll
line: Broken Fang (Break Weapon), Dim Mak (Specific Target at an arm or a leg), Defiant Dance (Reversal of a subdue hold),
Grasping Vines (Entanglement), Hammerfist (Blast Out of Hands), Jiao Di (Knock Down), Releasing Talons (Disarm), Randori (Dirty
Trick / Vitals / Specific Location at the eye), Silken Storm (Splitting the Damage), Soaring Shackles (Pin), Thunder Strike
(Harder Knock), Tricking (Trick Shot), Two-Headed Snake (Feint).

**Quality reductions** (`CALLED_SHOT_QUALITIES`, ranged attacks only): Sharpshooter (R&G p. 127) and Strive For Perfection
(AP p. 17) bring a called shot's penalty to −2 (a line of +2, or less if a technique already eased it; the better quality
wins). Sharpshooter also gives −1 on ranged attacks that are not called shots (`sharpshooterLine`, line « Sharpshooter »;
not for vehicle weapons).

### Ammo-specific called shots (R&G p. 116-118, table p. 118)

Offered only when the weapon's loaded ammunition (`ammoKind`, `ammoTypesOf`: the catalog's English name, EX-Explosive is not
Explosive, a Gyrojet variant not plain Gyrojet) is one the shot names. Each has its own modifier and **DV limit**: the modified DV
(DV + net hits) is capped at it, 0 = no damage. On a hit:

| shot | ammunition | as applied |
|---|---|---|
| Bellringer (−8, DV 4) | Gel | −10 Initiative Score |
| Bulls-Eye Double-Tap/Burst (−4) | APDS | a burst only (2+ rounds): AP × the rounds, ×3 at most |
| Extreme Intimidation! (−4, no damage) | Assault Cannon | Composure (net hits) or −10 Initiative Score |
| Finger Popper (−4, DV 2) / Nasty Finger Prick (−4, DV 2) / Troll Finger Popper (−4, DV 3) | Explosive, Gel, Gyrojet Plus, Hollow Points / Flechette / EX-Explosive | Blast Out of Hands, the item flies 1 / 0 / 2 m further; the weapon's base DV (no net hits), capped, soaked with **Body alone** (`atk.bodyOnly`, `RollInternal.noArmor`) |
| Flash Blind (−6, DV 2) | Flare | Blinded (both eyes, −8 on action tests) for the rest of the Combat Turn |
| Here's Muck in Your Eye! / More Muck, Better Duck! / Spinner (−4; no damage, no damage, DV 2) | Explosive, Frangible, Gyrojet Plus, Hollow Points / EX-Explosive / Gel, Gyrojet | Dirty Trick at −5 / −6 / −4 on the next action |
| Ricochet Shot (−6) | Hi-C, Gyrojet | Composure (2) or affliction `shaken` (−1 on action tests to the end of the Combat Turn; the book gives no duration) |
| Shake, Rattle, and BOOM! / Pop! (−4, no damage) | EX-Explosive / Explosive, Gyrojet Plus | −8 / −6 Initiative Score |
| Shredded Flesh (−4, DV 10) | Flechette | Bleedout when the target took damage |
| Warning Shot (−6, DV 1) | Injection Dart | Composure (4) or a log line: the target's attitude shifts (the GM) |
| Down the Gullet, Hit 'em Where It Counts, Flame On!, Light 'em Up, On Pins and Needles, Tag! | Capsule, Injection Dart, Tracer, Flare / Gyrojet, Flechette, Tracker | modifier and DV limit applied; the effect is a log line for the GM (toxin Power / Speed, fire, rough terrain, a tracker in the armor) |

**With Specific Target**: AV or assault cannon rounds double the location's DV limit (Up the Ante, p. 118); taser,
Stick-n-Shock or AV rounds add a localized effect on damage (That Hit the Spot!, p. 117): eye Blinded, ear Deafened, an arm drops
the item, a leg Agility (2) or prone. Through and Through … and Into (a second target behind the first) stays the GM's.

### Specific Target: « Location, Location, Location » (R&G p. 112-115, table p. 115)

`HIT_LOCATIONS` (16 locations): the location's modifier replaces −4, its **DV limit** caps the DV and the **net hits add no
DV** (`locationDv`). The attacker ticks the effects wanted (`effects`, in order); **each net hit after the first** buys one
(the ticked ones first, then the location's others in table order: `hitEffectsFor`). They apply after the soak, only when the
target took damage. `atk.hitEffects` lists them. « DV » below is the hit's capped DV.

| effect | as applied |
|---|---|
| Stunned | the target rolls BOD + WIL (Knee: Composure, CHA + WIL) against the location's threshold, wound modifiers only (a reflex, not an action); a failure costs 5 or 10 Initiative Score (`loseInitiative`; out of combat a log note) |
| Slowed | affliction `slowed` for DV Combat Turns (R&G gives no duration; the GM handles the movement) |
| Winded | affliction `winded` for DV Combat Turns: a Complex Action recorded on the tracker is flagged « winded: no Complex Action » (the counter flags, never blocks) |
| Deafened / Blinded | affliction for DV Combat Turns; one ear −2 on hearing Perception (the « Auditory Perception » switch), one eye −4 on action tests; a second hit on the other ear / eye (`count` 2) −4 / −8 on all action tests. After both, a hit there no longer deafens / blinds / stuns |
| Broken Grip | affliction `brokenGrip` for DV Combat Turns (`count` = arms): the ready weapon in hand is stowed; −1 per arm on Subduing and Clinch attacks |
| Weak Side | affliction `weakSide` for DV Combat Turns: −1 (forearm, hand) or −2 (shoulder) on melee defense tests |
| Nauseous | BOD + WIL (4): affliction `vomiting` (−4 on action tests) for one Combat Turn per missing hit |
| Buckled | BOD (DV): on a failure prone and affliction `buckled` for DV − hits Combat Turns: Stand Up is refused |
| Knockdown | STR + AGI (DV + 3) or prone |
| Fatigued | Body alone against Stun damage = half the DV (rounded up), applied at once |
| Slow Death | Physical damage from a piercing weapon (ranged or Blades) only: affliction `slowDeath` (shown; 2S a minute until treated is the GM's) |
| Bleedout | affliction `bleedout`: every action the tracker records (but First Aid) costs 1 unresisted Physical box; a First Aid test with 4+ hits stops it |
| Unable to Speak | affliction `mute` for DV hours |
| One-Armed Bandit | affliction `oneArm` for DV Combat Turns (shown; which actions the −6 hits is the GM's call) |

The same effect does not stack: hit again, it lasts longer (the new duration runs from the end of the old one,
`addAffliction` / `extendUntil`).

## Knockdown (SR5 p. 194)

After the soak (and direct combat spells, and the GM's « resolve by hand »): more boxes from one attack (Stun or Physical,
both halves of a split) than the target's Physical limit (with its modifiers), or 10+ boxes, put the token **prone** (status
« à terre », log line, `atk.knockdown`). **Gel rounds** (ammunition named « gel », SR5 p. 434): the limit is 2 lower for this
check. Toxins, biofeedback and astral damage do not knock down.

**Standing up** (tracker « Stand up », SR5 p. 166): clears the prone status. A wounded character (wound modifier < 0) first
rolls Body + Willpower (2), wound modifiers applied; on a failure it stays prone (the action is still spent). A subdued
or buckled character can't stand up.

## Grappling (SR5 p. 195, Run & Gun p. 111-124)

Holds live in `attacks.holds` (`Hold`: holder, held, kind, net hits). A character is in one grapple (`subdue`, `clinch`) at a
time; an `entangle` or a `pin` restraint (the Run & Gun called shots above) can come on top. Any hold stops a player from
moving the token.
- **Subduing** (Complex, melee, no damage): on a hit, STR + net hits > the defender's Physical limit → a `subdue` hold of
  `net` (token status « entravé »). The subdued character can't move its token (players; the GM still can), can't Stand Up,
  and counts as prone: « Defender prone » is ticked by default in its defense.
- **Superior Position** (Run & Gun p. 119): the holder's melee attacks against the held get +2 dice.
- **While holding** (the holder; the Complex Action per Action Phase is a log reminder): tighten = Subduing again (+2, the net
  hits add to the hold; a defense that wins subtracts, 0 frees); hurt = `attack/grapple op: damage`, Stun DV = STR, armor
  applies, no attack test (a soak attack; a Complex Action counted); knock down = the Knock Down called shot (+2 from the
  position); let go.
- **Clinch** (R&G p. 119, unlocked by the technique): on success a `clinch` hold (Superior Position, the target can't move
  its token away). Subduing from a clinch turns it into a subdue hold.
- **Escape** (Complex, R&G p. 120, a common special action): Unarmed Combat + STR [Physical], threshold = the hold's net
  hits; hits ≥ threshold end the hold. From an entanglement: Escape Artist + AGI (Complex); from a pin: BOD + STR (Simple).
  The hold card sends the hold's id (`holdId`) when a character has several.
- **Reversal**: the called shot and the interrupt above.

## Pushes and throws (Run & Gun p. 123-125)

Unarmed Combat special actions (`COMBAT_ACTIONS` with `move`); the target is a character. The token moves along the line from
the attacker through the target, cell by cell, and stops before a wall (tiles, segment walls) or another token (`pushLanding`);
the log gives the meters actually moved. A moved token loses « à couvert ».
- **Push** (Simple, not while in a grapple or a clinch): on a hit, out of the attacker's reach (reach + 1 m, 1 m at least), no
  damage. The Intercept version (−5 Initiative) is the GM's.
- **Shove** (Simple) / **Sacrifice Move** (Complex): running at the target (not checked). A hit with STR (+ BOD for Sacrifice
  Move) + net hits above the target's Physical limit (Rooted Tree: +1) pushes it net hits meters, Sacrifice Move puts both
  down; a hit that does not beat it: nothing moves; a miss (no hit at all included): the attacker falls prone.
- **Throw Person** (Simple, technique Throw Person; or as an interrupt, −10 Initiative, after a successful block — not checked):
  needs the attacker's Clinch or Subduing hold on the target (Superior Position +2). STR + net hits above the Physical limit:
  thrown net hits meters, at most STR − its BOD (`throwDistance`), the hold ends, the target is prone and gets a soak attack
  of DV = net hits (Physical; Stun when the armor beats it). A hit that does not beat it: still held. A miss: it escapes.
- **Sacrifice Throw** (interrupt, −10 Initiative, technique Sacrifice Throw): the same with STR + BOD, 1 + net hits meters, both
  prone; a hit that does not beat the limit: both prone, no damage; a miss: the thrower falls and soaks the opponent's net hits
  over its own Physical limit.
- **Yielding Force (Throw)** (p. 141): +1 die to both throws.

## Strikes with a gun or a blade (Run & Gun p. 22)

A carried weapon can hit as an improvised melee weapon (`shared/strikes.ts`): « 🔨 Rifle butt / Pistol whip / Pommel strike »
under its Attack button (Combat tab, the phone's turn page; the roll window's weapon list offers it too). The strike is a
virtual melee weapon `<weaponId>~strike` (never stored; `findWeapon()` resolves it for `dice/roll` and `attack/roll`), named
« Ares Alpha (Rifle butt) »:

| strike | weapons (category) | skill | Acc | DV | AP |
|---|---|---|---|---|---|
| Rifle butt (R&G p. 22) | assault / sniper / sporting rifles, carbines, shotguns, SMGs, light machine guns | Clubs | 3 | (STR+3)S | 0 |
| Pistol whip (R&G p. 22, « Pistol ») | holdouts, light / heavy / machine pistols, tasers | Clubs | 4 | (STR+1)P | 0 |
| Pommel strike (**house rule**: no published stats) | melee weapons on Blades | Clubs | the blade's | (STR+1)S | 0 |

Categories match `category` or `categoryEn`, in English or French. None for medium / heavy machine guns, cannons, launchers,
bows, implants (`augId`), vehicle mounts and natural weapons. A strike is a melee attack (reach 0: parry, block, reach
difference and melee called shots apply), fires no round and gets none of the gun's accessory dice (smartlink…).

## Multiple Attacks (SR5 p. 196, Run & Gun p. 139)

The roll window's « Multiple attacks » switch (a weapon attack; not an area or vehicle weapon): tick 2 or more targets, at most
half the weapon's skill (`maxMultipleAttacks`). `attack/roll { targets }` checks every target, then makes one roll per target:
each computes its pool with every modifier (its own range and cover) and Edge, and keeps its share (`splitPool`, the first ones
get the odd dice; line « multiple attacks −n »); the Edge point is spent once. The attack and the Free Action « Multiple
attacks » are counted once. No called shot (it would be a second Free Action) and no special action that takes its own action
(Charge and Herding are fine). **Multiple Opponent Combat** (p. 139): +1 die against 2-3 targets, +2 against 4+, before the
split. Each attack then waits for its own defense (`atk.multi`).

Not implemented yet (left to the GM): Through and Through … and Into, the Sharpshooter quality (R&G p. 127) and Miracle Shot
(Edge, R&G p. 125), Push as an Intercept.
