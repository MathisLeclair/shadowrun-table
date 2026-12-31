# Vehicle, rigging and chase rules

Vehicle Tests, vehicle damage, mounted weapons, sensors, ramming, drones and Chase Combat as the app resolves them.
Code: `shared/vehicles.ts` (pure rules: the plans the server rolls and the sheet previews), `server/modules/34-vehicles.ts`,
the vehicle branches of `server/modules/33-attacks.ts`. Feature page: [vehicles](../modules/vehicles.md).

## Stats and condition monitor (SR5 p. 199)

- Effective stats = the sheet's values + the installed mods' `effects` (`vehicleStats`). Handling / Speed `4/3` = on-road /
  off-road (the dialog's « Off-road » switch).
- Condition monitor 12 + ⌈Body / 2⌉, drones 6 + ⌈Body / 2⌉ (`vehicleMonitor`). Vehicles ignore Stun damage, electrical
  damage excepted (an attack whose damage code carries `(e)`). Full monitor = destroyed (token marker « détruit »).
- Damage modifier −1 per 3 boxes, applied to the **Handling** (minimum 1), not to the pilot's dice (SR5 p. 201).
- Drone: the sheet's `drone` flag, else the catalog category « Drones: … » (filled at boot from the catalog, by id or name).

## Vehicle Test (SR5 p. 199-201)

- Pool: Vehicle skill + REA (the skill from the vehicle: `vehicleSkillId`, GM override), with the driver's sheet modifiers
  and wound modifier (Pilot wounded, p. 201). Autopilot: Pilot + [Model] Maneuvering autosoft (p. 269).
- Limit: Handling, or Speed in a Speed environment (p. 204). Interface (p. 201, 266): manual with an AR interface +1;
  remote control AR +1 / VR +2, never above the controlling device's Data Processing (Control Device, SR5 p. 238);
  jumped in VR +2 **and** + control rig rating (both apply: p. 201 « VR +2 » and p. 266 « limits increased by the rating »).
- Threshold: Vehicle Test Threshold Table (Easy 1 … Extreme 4+) + Terrain Modifier (open 0, light +1, restricted +2,
  tight +4); jumped in: − control rig rating, minimum 1 (p. 201).
- Jumped in: + control rig rating in dice on Vehicle skill tests (p. 452), chase actions and ramming included; not on Gunnery,
  sensors, Sneaking or the REA + INT defense, which use no Vehicle skill.
- Control rig booster: + its rating in dice on the same tests; control rig optimization: +1 (Chrome Flesh p. 147, 165). Dice
  only (no limit, no threshold), nothing without an implanted rig; they do not combine (the booster counts).
- Jumped in with hot sim: +1 die to vehicle actions (p. 266).
- Pilot program facing something unexpected: Pilot × 2, threshold set by the GM (p. 269).

## Sensors and stealth (SR5 p. 184, 270)

- Perception through the vehicle: Perception + INT [Sensor] (jumped in: Sensor + control rig); autopilot Pilot + Clearsight [Sensor].
- Stealth: Sneaking + REA [Handling], the Sneaking dice capped at the driver's vehicle skill (p. 184); jumped in Sneaking +
  INT [Handling] (p. 270); autopilot Pilot + [Model] Stealth [Handling].

## Gunnery (SR5 p. 183-184)

- A weapon mounted on a vehicle (`weapon.vehicleId`) always uses Gunnery: manual Gunnery + AGI [Accuracy] (+ LOG
  when its mount has no manual operation: it is fired remotely even from the driver's seat), remote or jumped in Gunnery + LOG [Accuracy] (jumped in: + control rig; remote: max Data Processing). A Complex Action in any fire mode.
- Passive targeting: Gunnery + LOG [Sensor].
- Drone on autopilot: Pilot + [Weapon] Targeting autosoft [Accuracy]; without a Targeting autosoft for that weapon it cannot
  fire (p. 183). An autosoft without a target name fits any mounted weapon.
- Only the one controlling the vehicle fires its weapons when someone else remote-controls or rigs it (control override,
  p. 265); on manual control the owner may man a mount while someone else drives.

## Weapon mounts (SR5 p. 461-462)

- Without Rigger 5.0 at the table ([garage](../modules/garage.md#books)), a vehicle or drone takes unaugmented Body ÷ 3 (round down) mounts; a heavy mount counts as two. The Roto-Drone counts as
  Body + 3 (p. 466). The mounts a model is sold with count too; the Duelist's two sword mounts are on top (p. 466).
  With Rigger 5.0 its slots replace that rule (below).
- Standard (2,500¥, 8F): assault rifle or smaller. Heavy (5,000¥, 14F): any weapon. « Smaller » follows Chummer's category
  lists: sniper rifles, machine guns, cannons, launchers and lasers need a heavy mount. One weapon per mount; melee weapons
  only on a mount made for them, grenades and bows never. Ammunition capacity (250 / 500 rounds) is shown, not counted.
- Manual operation (+500¥, availability +1): on vehicles only, never drones. Without it the mount is fired remotely (LOG).
- A melee weapon on a vehicle uses the vehicle's Body as Strength (as Chummer does).
- Not applied: the 90° arc of fire.

### Rigger 5.0

- Slots (p. 151): a vehicle has one pool per system (Power train, Protection, Weapons, Body, Electromagnetic, Cosmetic) of its
  Body ± the model's bonus; tires, plates and Stolen Souls parts take none. Factory mounts take no slot.
- Vehicle mounts (p. 162-163): Light, Standard, Heavy, plus how it is seen, how it turns and how it is fired; ammo bins (p. 159)
  add 250 rounds for 1 slot. A hand-fired one is **only** fired by hand, by someone aboard.
- Drones (p. 122-126): everything shares one pool of Mod Points (Body, or the model's), with mounts of their own, six sizes from
  Mini to Heavy. A stat upgrade is at most twice the model's.
- What each size holds is the book's list, as in Chummer: a Standard vehicle mount takes no submachine gun.
- « Sensor / Pilot becomes N » upgrades set the stat (the best of the two); they are not added to it.
- Left out: the drones' Micro mount (one bullet or dart), the weight of drone armor, the factory mounts of Rigger 5.0 vehicles.

## Attacks against vehicles (SR5 p. 205)

- A vehicle token is attacked as the vehicle; the attacker may instead aim at someone aboard (see Passengers below).
- Defense: the driver's REA + INT; evasive driving (Free Action): + INT, −10 initiative, not against a ram. A drone on
  autopilot (or remote-controlled) defends with Pilot + Maneuvering [Handling].
- Soak: Body + Armor (Armor modified by AP). **A modified DV below the modified Armor does nothing** (p. 205 « less than »;
  p. 199 says « does not exceed » — the app follows p. 205, consistent with barriers, p. 197). Area attacks hit vehicle
  tokens in their blast; gas grenades do not.
- Jumped-in rigger: half the boxes (rounded up) as biofeedback, plus dumpshock (6 DV) when the vehicle is destroyed under
  them (p. 266); resisted with WIL + Firewall, no armor, Physical in hot sim, Stun in cold sim (p. 229).

## Passengers (SR5 p. 189, 205)

Someone aboard is a character token on the vehicle's interior map ([vehicles](../modules/vehicles.md#interiors)).
- Shot at from outside (the attacker is not in the same interior): Good Cover **+4**, **+3** while the vehicle moves (in an
  active chase unless crashed, or the « Moving » toggle, set by any move of the vehicle token), cramped **−2**; these
  replace the cover / « Inside a moving vehicle » / « Passenger » ticks. The vehicle's **Armor is added to the passenger's
  armor** on the soak (before AP; the Stun check uses the total).
- Without an interior (a highway with no map), the defender ticks « Passenger in a vehicle » (+2: Good Cover +4 and
  cramped −2) and types the vehicle's Armor; « Inside a moving vehicle » adds the +3.
- Area attacks (grenades, rockets, rams) that hit a vehicle hit everyone aboard with the same DV and AP, the vehicle's Armor
  added (rams: AP −6). A crash hits the occupants with DV = Body, AP −6, without the vehicle's Armor (p. 201).
- Firing a handheld (non-mounted) weapon out of a vehicle in a chase at someone outside: −2 (p. 205). Mounted weapons use
  Gunnery instead.
- The driver of a vehicle in a chase can be shot without being placed on an interior map: same rules as someone aboard. They
  are hit with the others by area attacks and crashes.

## Ramming (SR5 p. 203)

- Vehicle skill + REA [Handling] as a melee attack (−3 at running rate) against the target's defense (pedestrians: dodge /
  full defense, no block or parry; a driven vehicle REA + INT [Handling]).
- DV from the Ramming Damage Table: Body/2 (≤ 10 m/turn), Body (≤ 50), ×2 (≤ 200), ×3 (≤ 300), ×5 (≤ 500), ×10; AP −6
  against characters. The rammer resists half the base DV. Each driver then owes a Vehicle Test (rammer 2, rammed 3).

## Movement (SR5 p. 202)

- Vehicle tokens move on the map with the Movement Rates Table: walking 5 / 10 / 20 / 40 … m per turn by Speed, running ×2.

## Drones (SR5 p. 269-270)

- A vehicle on autopilot on the combat map, or in the running chase, has its own initiative entry: Pilot × 2 + 4D6. A driven, rigged or
  remote-controlled vehicle acts on its driver's initiative.
- Autosofts (Maneuvering, Targeting, Clearsight, Evasion, Stealth, Electronic Warfare) are set on the vehicle by the GM;
  RCC sharing is not modelled (give the drone the shared autosoft).

## Crashes (SR5 p. 201-202)

- The vehicle and its passengers resist DV = Body, AP −6; a character takes Stun when the vehicle's Body is below their
  armor, Physical otherwise; Composure (4) for everyone aboard (logged, the GM applies it).

## Chase Combat (SR5 p. 203-205)

- Environment per Combat Turn: Speed (tests limited by Speed) or Handling. Ranges Short / Medium / Long / Extreme
  (0-10 / 11-50 / 51-150 / 151-300 m in Speed, 0-5 / 6-20 / 21-80 / 81-150 m in Handling), measured pursuer → quarry.
- Catch-up / Break away (any range): REA + Vehicle skill [env] against the GM's threshold + terrain; each hit over the
  threshold moves one range, at most the vehicle's Acceleration over the whole Combat Turn (p. 199). Beyond Extreme: the pursuer owes a test to keep the quarry
  in sight (failed = lost).
- Cut-off (Short): opposed REA + skill [Handling]; net hits = the threshold of the target's Vehicle Test, failed = crash.
- Ram (Short): opposed skill + REA [env]; the target takes the rammer's Body + net hits, the rammer half its Body.
- Stunt (quarry, any range): threshold set by the GM + terrain; failed = out of control (crash or the pursuers gain a range:
  GM's call); passed = every pursuer owes a test at the same threshold, failed = falls back one range (from Extreme: escaped).
- Attacks during a chase use the Chase Range, not the map: the GM's exact distance if set, else the middle of the range (5 / 30 /
  100 / 225 m in Speed, 2 / 13 / 50 / 115 m in Handling; the book gives only the brackets). Between two pursuers it gives none:
  no range modifier unless the GM types a distance. Light, visibility and wind of the road apply (p. 175).
- The GM sets the thresholds (driving: gain or lose ground, regain control; stunt), the terrain, the light and the visibility
  of the road. Light and visibility apply to Vehicle Tests (p. 201, table p. 175), lowered by the driver's senses.
- Driving (p. 202-203): each Combat Turn somebody spends a Complex Action on it (chase action, Vehicle Test, ram, or Control
  Vehicle, no test), or the vehicle is out of control at the end of the turn. A vehicle on autopilot drives itself.
- Out of control: −2 to every action of everyone aboard (not defense or resistance) until a Vehicle Test regains control. Not
  regained by the end of the next Combat Turn: the autopilot takes over; without a Pilot rating the GM decides (p. 202). A chase
  action keeps the wheel but does not regain control (the text asks for a Vehicle Test to do so).
- Glitch on a Vehicle Test in a chase: nearly always a crash, critical: always (p. 203). The GM confirms it on the panel, which
  leaves room for Edge. A test owed (stunt, cut-off) is no action: it is not driving.
- A vehicle that joins in the middle of a Combat Turn counts as driven for that turn.
- The other side of an opposed chase test is rolled for the acting player from the target's skill + attribute + wounds
  (no Edge, no sheet modifiers) so the action resolves at once (« vehicle scenes … resolve fast », p. 199).
- Passengers firing a non-mounted weapon at a target outside the vehicle: −2 (p. 205), applied (see Passengers).

## Supplements

### Vehicle called shots (Run & Gun p. 115; tires SR5 p. 205)

A called shot at a vehicle token picks a component (`VEHICLE_CALLED_SHOTS`): engine block −4 (disables), fuel tank /
battery −6 (disables, leak), axle −6 (DV max 6, Speed 1), antenna −8 (DV max 2, no wireless: a remote-controlled vehicle
falls to its autopilot), door lock −6 and window motor −4 (DV 0: the effect alone, no damage), tire −4 (−2 dice per flat
tire on Vehicle Tests). The effect lands only when the vehicle took damage after its soak (DV 0 shots: when they hit).
Effects are kept on the vehicle (`breakdowns`) until a successful repair or the GM clears them. A disabled vehicle makes no
Vehicle Test, chase action or ram.

### Repair (Rigger 5.0 p. 29-30)

Extended Mechanic (Automotive / Aeronautics / Nautical, from the vehicle) + LOG [Mental] test, threshold = boxes to repair,
one die less per interval (SR5 p. 48), interval 4 hours or a day when parts are short. Repair Table: working conditions
+1 … −4, tools superior +1 / unavailable −4, −4 per box of parts lacking; Grease Monkey +1. Parts cost 5 % of the vehicle's
price per box (logged, not charged). A totaled vehicle (full monitor) cannot be repaired. Scavenging parts is the GM's.

### Target locks and electronic warfare (SR5 p. 184; Rigger 5.0 p. 30)

- Active targeting: a Sensor Test (Perception + INT [Sensor], autopilot Pilot + Clearsight) with the Signature modifier of
  the target (metahumans and drones −3, micro-drones −6, Body 16+ vehicles +3) and Subtle Pilot (−2), opposed by the
  target's sensor defense (Sneaking + AGI [Physical]; a driven vehicle Sneaking + REA [Handling]; a drone Pilot + Evasion
  [Handling]). The net hits are the lock: a defense penalty against that vehicle's weapons. Locks are secret.
- Matrix actions of the rigger, limited by Data Processing, + the RCC's Noise Reduction (at most its Device Rating):
  Break Target Lock (EW + INT vs LOG + Sensor of the locker: net hits off the lock), Confuse Pilot (EW + LOG vs Pilot +
  Firewall: the pilot rolls Pilot × 2 against half the net hits, rounded up), Detect Target Lock (Computer + LOG (2): the
  answer is whispered to the player), Suppress Noise (EW + LOG: logged, noise is not modelled), Target Device (EW + LOG vs
  WIL + Firewall, a vehicle Pilot + Pilot: the rigger's own vehicles get the net hits as dice against that token this
  Combat Turn).

### Swarms (Rigger 5.0 p. 31)

Drones of one owner with the same swarm name act as one drone: Pilot = the best Pilot or the RCC's Device Rating, best
Sensor and autosofts, worst Handling / Speed / Acceleration, + (drones − 1) to pools and limits on actions; one initiative
entry for the swarm. Defense and damage stay per drone (they are targeted individually).

### Rigger qualities (Rigger 5.0 p. 33-34)

Chaser +2 on Chase Actions; Stunt Driver +2 on Stunts; Speed Demon +1 on Vehicle Tests at Speed 3+ (aircraft 4+) when aboard
or jumped in (on in a chase, a switch elsewhere); Too Much Data −2 while directing 4+ vehicles in a chase; Subtle Pilot −2 to
the sensor tests locking the vehicle; Accident Prone −2 (catalog effect); Grease Monkey +1 Engineering. Motion Sickness,
operational time and takeoff / landing distances stay with the GM. Steely Eyed Wheelman (Run Faster p. 150): the terrain
modifier of a Vehicle Test the character drives drops by 1, minimum 0 (`controlThreshold`; not on autopilot).

### Advanced driving (optional, Rigger 5.0 p. 173-182)

Off by default, per table. Rules applied and choices: [modules/chase.md](../modules/chase.md#rigger-50-advanced-driving).

### Not applied

Run & Gun's explosive damage thresholds for vehicles (p. 179) are for demolition charges, which the app does not model.

## Gear and powers in a chase (R5 p. 152-161, SR5 p. 293, 394, 399, SG p. 118)

- Oil slick sprayer (R5 p. 161): ground vehicles in pursuit at Short range pass a Vehicle Test (2) or crash; 6 charges.
- Road strips (R5 p. 152-153, ejector p. 161): spikes flatten tires that are not run flat (test or crash, then −2 dice), a zapper does 10 DV
  of electricity, a tracking strip leaves a stealth tag.
- Smoke projector (R5 p. 161-163): moderate smoke (SR5 p. 175) for the vehicles up to 100 m behind.
- Ram plate (R5 p. 161): the damage done, not the damage taken, is one row higher on the ramming table.
- Passenger protection system (R5 p. 159): its rating in dice against crashes and rams, not weapons. Rigger cocoon (p. 155-156): +6 for the
  jumped-in rigger inside. Personal armor (p. 159): its rating on the armor of the people aboard. Gun port (p. 160): +4 recoil compensation.
- Accident (SR5 p. 394): Magic + WIL vs REA + INT, a glitch, critical with 4 net hits. Movement (p. 399): Magic + WIL, threshold half the
  Body (2 at least), Speed ± hits × Acceleration from the next Combat Turn, one at a time on a target.
- Slow Vehicle (SG p. 118): Speed −1 per net hit over the Object Resistance. Ice Sheet (SR5 p. 293): an immediate crash test.

Choices where the books are silent: [modules/chase.md](../modules/chase.md#gear-magic-and-deckers).
