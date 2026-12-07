# Demolitions

What the demolitions flow ([modules/demolitions.md](../modules/demolitions.md)) automates, from Run & Gun « Advanced
Demolitions » (p. 175-191). Data and functions: `shared/demolitions.ts`. Chummer has no demolitions rules; where the book
is unclear, the choice made is written below.

## Charge DV (R&G p. 176-177)

- **DV of a device** = Modified Effective Rating × √(kilograms of that device), **rounded up**: every value of the Base
  Effectiveness Ratings table is that product rounded up (R10 × 10 kg = 31.6 → 32P). `chargeDv(rating, kg)`.
- **Effective rating** = base rating + the GM's secret shift of a homemade explosive (± 0-15; at 0 or less it cannot explode
  and no other modifier applies, p. 177) + the shaping hits. The player sees the rating they believe in (no shift): Tic's
  « Rating 11 » charges are really Rating 8 (p. 183). `effectiveRating(charge, { gm })`.
- **Shaping** (p. 177, 182): one Demolitions + Logic [Mental] Test per charge, each hit ± 1 to the effective rating (the
  player may use fewer hits, or lower it for a precise breaching charge, p. 191). A shaped charge is **directional**.
- **Blast** (p. 176): circular −2 DV per meter, directional −1 per meter (shaped or tamped). Anything near the point of
  blast that the charge is not placed on resists with **AP −2**. All explosive damage is **Physical**, even under the armor
  (p. 187: `Attack.physical`).
- **Placed on what it destroys**: DV × 2 and AP −half its Armor; **tamped** × 4 (p. 176, 181).
- Gas leak +20P (p. 181), fuel ignited +20P (p. 186, 189).

## Background count (R&G p. 177-178)

1 from 35P, +1 per 20 DV above (55P → 2, 75P → 3), capped at 3 for normal explosives (exotic material keeps rising, from 4 at
95P). It radiates to the DV in meters. Temporary (−1 per hour) unless the explosion killed someone. Logged for the GM only
and tracked on the table (Magic tab → Background count): temporary, it fades by 1 point per hour of campaign clock; the GM
makes it permanent if someone died ([clock](../modules/clock.md#background-counts)). The dice pool penalty is applied by the
GM.

## Building charges (R&G p. 178)

A charge = one or several identical devices detonated together. Lowest complexity: an optical detonator, more than 4
anti-removal modifications or a device over 10 kg → complex; a device over 5 kg, any anti-removal modification, a wired
circuit or tamping → average; else simple. The player may pick a higher complexity.

| | threshold | interval |
|---|---|---|
| one device: simple / average / complex | 6 / 12 / 18 | 10 min / 1 h / 1 day |
| several devices: simple / average / complex | number of devices | 30 min / 1 h / 1 day |

Demolitions + Logic [Mental] Extended Test (SR5 p. 48): −1 die per roll; the server rolls until the threshold or the pool
is spent (pressing again after « resting » starts from the full pool). A **glitch**: one device will not go off (several
devices; the GM can set duds). A **critical glitch**: it explodes in the builder's hands (blast at their token, or a soak).
Mimicking another bomb maker's signature doubles the threshold (Erasing Explosive Fingerprints, p. 189; the Forgery test
itself is the GM's).

## Barriers and breaching (R&G p. 177, 179, 191)

Material Damage Value Threshold table (p. 179): Fragile S1/A2 (2P for a 1 m hole), Cheap 2/4 (3), Average 4/6 (6), Heavy 6/8
(9), Reinforced 8/12 (13), Structural 10/16 (16), Heavy structural 12/20 (20), Armored 14/24 (23), Hardened 16/32 (28).

For a thickness *t* meters (`materialAt`): Structure and Armor × *t*, rounded up; a placed charge halves the Armor (rounded
up); threshold to cut through = Structure + the hits bought with Structure + Armor dice (÷ 4, SR5 p. 45). The book's car
door (20 cm reinforced → S2, A2, 3 boxes) and axle (10 cm → S1, A1) come out right.

On detonation the barrier rolls Structure + Armor; boxes = DV × 2 (× 4 tamped) − hits. Boxes ≥ its Structure: a hole of
1 m per Structure's worth of boxes (47 boxes in Structure 8 = 5 m, p. 186); fewer = a partial breach (a lock destroyed).

## Buildings (R&G p. 179-183)

Building / Structure Damage Value Thresholds (p. 179): apartment 75P, medium house 100P, small retail 128P, warehouse 160P,
small office 200P, tunnel 175P, medium office 128-640P, medium factory 200P, large office 256-960P, military 500P, hardened
research 550P, skyscraper 960P+ (ranges: the lowest by default, the GM sets the threshold).

Total = DV of each live device × 2 (× 4 tamped) — not doubled when the structural point test (Demolitions + Logic
[Mental] (6), (4) with blueprints, p. 182) fails — + 20P for a gas leak. No AP, no resistance roll (p. 184).
≥ threshold: collapses; over it by more than 50: collateral damage; under half: stands, repairable; in between:
structurally unsound, falls uncontrolled (p. 181).

## Vehicles (R&G p. 179, 185-190)

- **Vehicle Damage Thresholds** (p. 179): bike 9, car 14, boat 18, limousine 22, truck / van 26. The row comes from the
  vehicle's category / name; drones and aircraft have none (normal Body + Armor soak). The GM raises it for armored
  vehicles; each point of Armor a rigger took off the chassis lowers it (p. 186).
- **Car bomb** (p. 186): the vehicle rolls Body + Armor − half its Armor (Body 8, Armor 1 → 9 dice). DV ≥ threshold:
  destroyed outright (condition monitor filled); else DV − hits boxes. The blast that leaves it = DV − Body − Armor − hits,
  + 20P when a fuel engine goes up with a destroyed vehicle (45P → 52P in the book), circular −2 per meter from the
  vehicle's token. An electric vehicle (name / notes) has no fuel bonus.
- **Under a seat** (p. 187-188): every victim within 1 m (the 60° arc) takes DV − 1 (the seat absorbs a box), others
  DV − 1 − 2 per meter rounded up (19P → 15P at 1.75 m). Tamped in a door panel: × 4. The vehicle then resists DV − 1
  with AP −2; the GM subtracts the passengers' soak hits (they are rolled later). Fire after the blast is the GM's.
- **Disabling** (p. 189): an axle charge, resisted by the component only — heavy material, reinforced on Corpsec / police /
  military vehicles — with the axle's diameter as thickness, DV × 2. Boxes ≥ its Structure: cut (`breakdowns.axle` +
  `disabled`); 5 more: flips onto its side; 10 more: onto its roof, one more roll per box beyond. Placement test
  Demolitions + Logic [Mental] (3); a glitch hits the gas tank (+20P).
- **Drones** (p. 189-190): planting a charge with a drone: −3 dice. Payload: micro / mini none, small / medium Body ÷ 2
  (rounded up), larger its Body in kilos.

## Not automated

Buying homemade explosives (Availability −3, half price, p. 177: the shop), the building estimate test (p. 180), timers
and triggers (the detonator is recorded; the owner or the GM presses « Detonate » when it goes off), radio noise, the
60° arc of a directional blast on the map (every token uses −1 / m).
