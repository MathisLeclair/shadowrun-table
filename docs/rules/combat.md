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

## Damage (SR5 p. 169)

Stun overflow rolls into Physical; Physical overflow into `overflow`. An `actor.monitors` override of 0 = no such track
(grunts, drones: stun damage goes to Physical; hosts), see [modifiers-stacking.md](modifiers-stacking.md#monitors).

## Fire modes, ammunition and reloading

- Rounds per fire mode (`FIRE_OPTIONS`, SR5 p. 179): SS / SA 1, SB semi-auto burst 3, BF 3, LB long burst 6, FA 6
  (Simple) / FAC 10 (Complex), SUP suppressive 20.
- Fewer rounds than the mode (SR5 p. 180): fires what is left; defense modifier `min(0, defense + short)` (short =
  missing rounds); suppressive fire 1 m narrower per 2 missing rounds.
- Reloading (SR5 p. 163, simplified, `reloadPlan`): a spare clip of that weapon = clip change: ONE Simple Action
  (simplification: SR5 counts remove + insert clip as a Simple Action each; drum / belt: Complex); without one (« Fill
  Clip / Belt / Drum ») = AGI rounds per Complex Action; internal magazine / cylinder AGI rounds, break action 2,
  muzzle loader 1 per Complex Action; cylinder + speed loader: Complex, full.
- Several magazines (Additional Clip/Magazine, SL p. 45; Beretta Northstar « 6(m) × 2 », SL p. 39): one magazine per
  accessory on top of the weapon's own (as Chummer's ammo slots), each with its own rounds and ammunition. Switching the
  magazine fed to the weapon is a Free Action (table ruling); firing and reloading use the magazine in use.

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

- Gas: `toxinId` (payload, else named in the grenade — `toxinFromText`, else CS) from `TOXINS` (SR5 p. 409-410), no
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
'pretty'; turn-long ones paid once), situations ('cover-partial'|'cover-good'|'running'|'prone'|'in-melee'|'vehicle',
SR5 p. 189), fire mode, action, area −2, reach difference, −1 per defense already made this Combat Turn. Net hits ≤ 0
→ missed. Dodge also works against ranged attacks (SR5 p. 191; Chummer's data lists it for melee only).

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
