// Demolitions (Run & Gun « Advanced Demolitions », p. 175-191): explosive charges a character builds, places and detonates.
// Effective rating and DV (Base Effectiveness Ratings, p. 176-177), charge complexity and the building Extended Test
// (Time Frame for Building Charges, p. 178), barriers and breaching (Material Damage Value Threshold p. 179, Determine DV
// for Materials p. 177, Breaching Charges p. 191), buildings (p. 179-183), vehicles (Vehicle Damage Thresholds p. 179,
// car bombs p. 185-188, disabling vehicles p. 189, drones p. 189-190) and background count (p. 177-178).
// Pure; used by server/modules/36-demolitions.ts (authority) and the sheet's charges panel (preview).
//
//   chargeDv(rating, kilos)            → DV of one device (Modified Effective Rating × √kg, rounded up like the table)
//   effectiveRating(charge, { gm })    → rating + homemade shift (GM only) + shaping hits; 0 = cannot explode
//   minComplexity(spec), buildTest(c)  → complexity, Extended Test threshold / interval
//   materialAt(id, thickness, placed)  → Structure / Armor at that thickness, DV threshold to cut through
//   vehicleThreshold(v, …), carBomb(…) → car bomb outcome; disableOutcome(…) → axle charge; buildingOutcome(…)
import type { BarrierMaterialId, Charge, ChargeComplexity, DetonatorKind, VehicleClassId } from './types.ts';

/** Marker for the i18n checker: UI keys, rendered by the client with t(label). */
const tk = (s: string): string => s;
const num = (v: unknown, d = 0): number => (Number.isFinite(Number(v)) ? Number(v) : d);

// ---------------------------------------------------------------------------------------------------------------------
// Explosive, rating, DV
// ---------------------------------------------------------------------------------------------------------------------

/**
 * DV of a device: Modified Effective Rating × √(kilograms), rounded up (R&G p. 176: « Modified Effective Rating x the square
 * root of the number of kilograms used »; every value of the Base Effectiveness Ratings table is that product rounded up).
 */
export function chargeDv(rating: number, kilos: number): number {
  const r = Math.max(0, num(rating));
  const kg = Math.max(0, num(kilos));
  if (!r || !kg) return 0;
  return Math.ceil(Math.round(r * Math.sqrt(kg) * 1000) / 1000);
}

/** Kilograms per device of a charge. */
export const kilosPerDevice = (c: { kilos: number; devices: number }): number => Math.max(0, num(c.kilos)) / Math.max(1, Math.round(num(c.devices, 1)));

/**
 * Effective rating (Effective Rating Modifiers, R&G p. 177): base rating, the GM's secret shift of a homemade explosive
 * (± 0-15; at 0 or less it cannot explode and no other modifier applies), the Demolitions + Logic hits used to shape it
 * (each hit ± 1). `gm: false` = what the character believes (no shift).
 */
export function effectiveRating(c: Pick<Charge, 'rating' | 'shift' | 'shape'>, { gm = true }: { gm?: boolean } = {}): number {
  const base = Math.max(0, num(c.rating)) + (gm ? num(c.shift) : 0);
  if (base <= 0) return 0;
  return Math.max(0, base + num(c.shape));
}

/** A shaped (Demolitions Test done) or tamped charge makes a directional blast (R&G p. 177, 181, 183). */
export const isDirectional = (c: Pick<Charge, 'shaped' | 'tamped'>): boolean => !!c.shaped || !!c.tamped;

/** Blast Value (R&G p. 176): circular −2 DV per meter, directional −1 per meter. */
export const blastFalloff = (directional: boolean): number => (directional ? 1 : 2);

/** AP of a blast on anything near it that it was not placed on (R&G p. 176). */
export const NEAR_AP = -2;

/** DV multiplier of a charge placed on the object it destroys: × 2, tamped × 4 (R&G p. 176, 177, 181). */
export const placedMultiplier = (tamped: boolean): number => (tamped ? 4 : 2);

/** Situational DV additions (Effective Rating Modifiers, R&G p. 177; vehicles p. 186, 189). */
export const GAS_LEAK_DV = 20;
export const FUEL_DV = 20;

/**
 * Background count of an explosion (R&G p. 177): 1 from 35P, +1 per 20 DV above; normal explosives stop at 3 (exotic
 * material keeps rising, from 4 at 95P). Radiates to its DV in meters around the point of explosion.
 */
export function backgroundCount(dv: number, { exotic = false }: { exotic?: boolean } = {}): { count: number; radius: number } {
  const d = Math.max(0, Math.floor(num(dv)));
  if (d < 35) return { count: 0, radius: 0 };
  const raw = 1 + Math.floor((d - 35) / 20);
  return { count: exotic ? raw : Math.min(3, raw), radius: d };
}

// ---------------------------------------------------------------------------------------------------------------------
// Building charges (Time Frame for Building Charges, R&G p. 178)
// ---------------------------------------------------------------------------------------------------------------------

export const COMPLEXITIES: ChargeComplexity[] = ['simple', 'average', 'complex'];
export const COMPLEXITY_LABEL: Record<ChargeComplexity, string> = { simple: tk('Simple'), average: tk('Average'), complex: tk('Complex') };

/** Detonators (Demolitions Supplies and Equipment, R&G p. 190; triggers p. 183, 187). */
export const DETONATORS: { id: DetonatorKind; label: string }[] = [
  { id: 'radio', label: tk('Radio (remote)') },
  { id: 'timer', label: tk('Timer') },
  { id: 'wire', label: tk('Wired circuit (det cord, safety fuse)') },
  { id: 'ignition', label: tk('Electrical (ignition)') },
  { id: 'pressure', label: tk('Pressure / pull / push') },
  { id: 'optical', label: tk('Optical (smart trigger)') },
];
export const DETONATOR_IDS = DETONATORS.map((d) => d.id);

/**
 * Lowest complexity a charge can have (R&G p. 178): an optical detonator, more than 4 anti-removal modifications or a device
 * over 10 kg → complex; a device over 5 kg, any anti-removal modification, a wired circuit or tamping → average; else simple.
 */
export function minComplexity(c: { kilos: number; devices: number; detonator: DetonatorKind; antiRemoval?: number; tamped?: boolean }): ChargeComplexity {
  const kg = kilosPerDevice(c);
  const anti = Math.max(0, num(c.antiRemoval));
  if (c.detonator === 'optical' || anti > 4 || kg > 10) return 'complex';
  if (kg > 5 || anti > 0 || c.tamped || c.detonator === 'wire') return 'average';
  return 'simple';
}
export const complexityRank = (c: ChargeComplexity): number => COMPLEXITIES.indexOf(c);

const SINGLE: Record<ChargeComplexity, { threshold: number; minutes: number }> = {
  simple: { threshold: 6, minutes: 10 }, average: { threshold: 12, minutes: 60 }, complex: { threshold: 18, minutes: 24 * 60 },
};
const MULTIPLE_MINUTES: Record<ChargeComplexity, number> = { simple: 30, average: 60, complex: 24 * 60 };

/**
 * The Demolitions + Logic [Mental] Extended Test that builds the charge (R&G p. 178): one device → threshold 6 / 12 / 18,
 * intervals 10 min / 1 h / 1 day; several devices → threshold = number of devices, intervals 30 min / 1 h / 1 day.
 * Mimicking another bomb maker's signature doubles the threshold (Erasing Explosive Fingerprints, p. 189).
 */
export function buildTest(c: { devices: number; complexity: ChargeComplexity }, { forged = false }: { forged?: boolean } = {}): { threshold: number; minutes: number } {
  const n = Math.max(1, Math.round(num(c.devices, 1)));
  const base = n > 1 ? { threshold: n, minutes: MULTIPLE_MINUTES[c.complexity] } : SINGLE[c.complexity];
  return { threshold: base.threshold * (forged ? 2 : 1), minutes: base.minutes };
}

/** « 3 h », « 40 min », « 2 days » parameters for a duration in minutes. */
export function durationParts(minutes: number): { n: number; unit: 'min' | 'h' | 'd' } {
  const m = Math.max(0, Math.round(num(minutes)));
  if (m >= 24 * 60 && m % (24 * 60) === 0) return { n: m / (24 * 60), unit: 'd' };
  if (m >= 60 && m % 60 === 0) return { n: m / 60, unit: 'h' };
  return { n: m, unit: 'min' };
}

// ---------------------------------------------------------------------------------------------------------------------
// Barriers and breaching (R&G p. 177, 179, 191)
// ---------------------------------------------------------------------------------------------------------------------

export interface BarrierMaterial {
  id: BarrierMaterialId;
  label: string;
  structure: number;
  armor: number;
  /** Minimum DV for a 1-meter hole (Material Damage Value Threshold, R&G p. 179). */
  minDv: number;
}
/** Material Damage Value Threshold (R&G p. 179; Structure / Armor as SR5 p. 197). */
export const MATERIALS: BarrierMaterial[] = [
  { id: 'fragile', label: tk('Fragile'), structure: 1, armor: 2, minDv: 2 },
  { id: 'cheap', label: tk('Cheap'), structure: 2, armor: 4, minDv: 3 },
  { id: 'average', label: tk('Average'), structure: 4, armor: 6, minDv: 6 },
  { id: 'heavy', label: tk('Heavy'), structure: 6, armor: 8, minDv: 9 },
  { id: 'reinforced', label: tk('Reinforced'), structure: 8, armor: 12, minDv: 13 },
  { id: 'structural', label: tk('Structural'), structure: 10, armor: 16, minDv: 16 },
  { id: 'heavyStructural', label: tk('Heavy structural'), structure: 12, armor: 20, minDv: 20 },
  { id: 'armored', label: tk('Armored / reinforced'), structure: 14, armor: 24, minDv: 23 },
  { id: 'hardened', label: tk('Hardened'), structure: 16, armor: 32, minDv: 28 },
];
export const MATERIAL_BY_ID: Record<string, BarrierMaterial> = Object.fromEntries(MATERIALS.map((m) => [m.id, m]));
export const isMaterial = (v: unknown): v is BarrierMaterialId => typeof v === 'string' && !!MATERIAL_BY_ID[v];

/**
 * Structure and Armor of `thickness` meters of a material, and the DV needed to cut through it (Determine DV for Materials,
 * R&G p. 177; Breaching Charges p. 191): both ratings × thickness, rounded up; a charge placed on it halves the Armor
 * (−half AP, rounded up); threshold = Structure + the hits the barrier buys with Structure + Armor dice (÷ 4, rounded down,
 * SR5 p. 45). A 1-meter barrier keeps the table's minimum DV as its reference (`tableDv`).
 */
export function materialAt(id: BarrierMaterialId, thickness = 1, placed = true): { structure: number; armor: number; threshold: number; tableDv: number } {
  const m = MATERIAL_BY_ID[id] || MATERIAL_BY_ID.average;
  const t = Math.max(0.01, num(thickness, 1));
  const structure = Math.max(1, Math.ceil(Math.round(m.structure * t * 1000) / 1000));
  const fullArmor = Math.max(0, Math.ceil(Math.round(m.armor * t * 1000) / 1000));
  const armor = placed ? Math.ceil(fullArmor / 2) : Math.max(0, fullArmor + NEAR_AP);
  return { structure, armor, threshold: structure + Math.floor((structure + armor) / 4), tableDv: m.minDv };
}

/**
 * A charge against a barrier: boxes = DV − the barrier's hits (Structure + Armor dice). As many boxes as the Structure cut
 * through it; a hole of 1 meter per Structure's worth of boxes (24 boxes = 3 m in Structure 8, R&G p. 186); fewer boxes =
 * a partial breach (a lock destroyed, the other side intact, p. 191).
 */
export function breachOutcome(dv: number, mat: { structure: number }, hits: number): { boxes: number; breached: boolean; holeMeters: number } {
  const boxes = Math.max(0, Math.floor(num(dv)) - Math.max(0, Math.floor(num(hits))));
  const s = Math.max(1, mat.structure);
  return { boxes, breached: boxes >= s, holeMeters: Math.floor(boxes / s) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Buildings (Building / Structure Damage Value Thresholds, R&G p. 179; Rules for Taking Down Buildings p. 180-183)
// ---------------------------------------------------------------------------------------------------------------------

export interface BuildingDef { id: string; label: string; dv: number; dvMax?: number }
/** Minimum DV to bring down a structure (R&G p. 179). Ranges: the GM picks inside it (lowest by default). */
export const BUILDINGS: BuildingDef[] = [
  { id: 'apartment', label: tk('Apartment'), dv: 75 },
  { id: 'house', label: tk('Medium house'), dv: 100 },
  { id: 'retail', label: tk('Small retail store'), dv: 128 },
  { id: 'warehouse', label: tk('Warehouse'), dv: 160 },
  { id: 'smallOffice', label: tk('Small office building (< 5 stories)'), dv: 200 },
  { id: 'tunnel', label: tk('Tunnel, overpass'), dv: 175 },
  { id: 'mediumOffice', label: tk('Medium office building (5-15 stories)'), dv: 128, dvMax: 640 },
  { id: 'factory', label: tk('Medium factory'), dv: 200 },
  { id: 'largeOffice', label: tk('Large office building (16-25 stories)'), dv: 256, dvMax: 960 },
  { id: 'military', label: tk('Military installation'), dv: 500 },
  { id: 'research', label: tk('Secret research facility (hardened)'), dv: 550 },
  { id: 'skyscraper', label: tk('Skyscraper / arcology (26+ stories)'), dv: 960 },
];
export const BUILDING_BY_ID: Record<string, BuildingDef> = Object.fromEntries(BUILDINGS.map((b) => [b.id, b]));

/** Structural point test threshold (R&G p. 182): Demolitions + Logic [Mental] (6), (4) with blueprints. */
export const structuralThreshold = (blueprints: boolean): number => (blueprints ? 4 : 6);

export type BuildingResult = 'collapse' | 'collateral' | 'damaged' | 'standing';
/**
 * A building's fate (R&G p. 182, 183): total DV ≥ threshold → it collapses; more than 50 over → collateral damage around;
 * under half the threshold → it stands and can be repaired; in between → structurally unsound, falls uncontrolled.
 */
export function buildingOutcome(total: number, threshold: number): BuildingResult {
  const t = Math.max(1, num(threshold));
  const d = Math.max(0, num(total));
  if (d >= t) return d > t + 50 ? 'collateral' : 'collapse';
  return d < t / 2 ? 'standing' : 'damaged';
}
export const BUILDING_RESULT_LABEL: Record<BuildingResult, string> = {
  collapse: tk('the building collapses on itself'),
  collateral: tk('the building collapses, with collateral damage around it (over the threshold by more than 50)'),
  damaged: tk('the building is structurally unsound and may fall uncontrolled'),
  standing: tk('the building stands and can be repaired'),
};

// ---------------------------------------------------------------------------------------------------------------------
// Vehicles (R&G p. 179, 185-190)
// ---------------------------------------------------------------------------------------------------------------------

type VehicleLike = { name?: string; nameEn?: string; category?: string; categoryEn?: string; categoryFr?: string; notes?: string; body?: number | string; armor?: number | string; drone?: boolean } | null | undefined;

/** Vehicle Damage Thresholds (R&G p. 179): minimum DV of a charge to destroy an average vehicle. */
export const VEHICLE_THRESHOLDS: Record<VehicleClassId, number> = { bike: 9, car: 14, boat: 18, limousine: 22, truck: 26 };
export const VEHICLE_CLASS_LABEL: Record<VehicleClassId, string> = { bike: tk('Bike'), car: tk('Car'), boat: tk('Boat'), limousine: tk('Limousine'), truck: tk('Truck / van') };
export const VEHICLE_CLASSES = Object.keys(VEHICLE_THRESHOLDS) as VehicleClassId[];

const vtext = (v: VehicleLike): string => `${v?.categoryEn || ''} ${v?.category || ''} ${v?.categoryFr || ''} ${v?.name || ''} ${v?.nameEn || ''}`.toLowerCase();
const isDroneLike = (v: VehicleLike): boolean => (typeof v?.drone === 'boolean' ? v.drone : /drone/.test(vtext(v)));

/** Row of the Vehicle Damage Thresholds table for a vehicle (null: drones, aircraft — no row; normal soak). */
export function vehicleClass(v: VehicleLike): VehicleClassId | null {
  if (!v || isDroneLike(v)) return null;
  const s = vtext(v);
  if (/limo/.test(s)) return 'limousine';
  if (/aircraft|rotor|vtol|ltav|wing|copter|plane|blimp|a[ée]ronef|avion|h[ée]lico/.test(s)) return null;
  if (/\bbikes?\b|moto|motorcycle|scooter|\bdirt\b/.test(s)) return 'bike';
  if (/boat|submarine|hovercraft|bateau|sous-marin|yacht|ship/.test(s)) return 'boat';
  if (/truck|\bvan\b|municipal|construction|camion|fourgon|bus\b/.test(s)) return 'truck';
  return 'car';
}

/** Security / military vehicles are « heavily armored »: their components are reinforced material (R&G p. 189). */
export const isArmoredVehicle = (v: VehicleLike): boolean => /corpsec|police|military|militaire|s[ée]curit/.test(vtext(v));

/**
 * DV that destroys a vehicle outright (R&G p. 179, 186): the table value, raised by the GM for heavier armor (`bonus`),
 * lowered by each point of Armor a rigger took off the chassis. null = no row for this vehicle.
 */
export function vehicleThreshold(v: VehicleLike, { armorReduced = 0, bonus = 0, cls }: { armorReduced?: number; bonus?: number; cls?: VehicleClassId | null } = {}): number | null {
  const c = cls === undefined ? vehicleClass(v) : cls;
  if (!c) return null;
  return Math.max(1, VEHICLE_THRESHOLDS[c] + Math.round(num(bonus)) - Math.max(0, Math.round(num(armorReduced))));
}

/**
 * Armor left after a rigger weakens the chassis (Automotive Mechanic + Logic [Mental], each hit −1 Armor, never under 1,
 * R&G p. 186).
 */
export const weakenedArmor = (armor: number, reduced: number): number => (num(armor) <= 1 ? Math.max(0, num(armor)) : Math.max(1, num(armor) - Math.max(0, num(reduced))));

/** Dice of a vehicle against a bomb in it: Body + Armor minus half the Armor (rounded down: Body 8, Armor 1 → 9 dice, R&G p. 186). */
export const carBombPool = (body: number, armor: number): number => Math.max(0, num(body)) + Math.max(0, num(armor)) - Math.floor(Math.max(0, num(armor)) / 2);

/**
 * A bomb in a vehicle (Car Bombs for Property Damage, R&G p. 186): DV ≥ the threshold destroys it outright, else it takes
 * DV − hits boxes; the blast that leaves the vehicle is DV − Body − Armor − hits, + 20 when a fuel engine goes up with a
 * destroyed vehicle (52P = 45 − 9 − 4 + 20 in the book's example).
 */
export function carBomb(o: { dv: number; body: number; armor: number; hits: number; threshold: number | null; fuel: boolean }): { destroyed: boolean; boxes: number; outsideDv: number } {
  const dv = Math.max(0, Math.floor(num(o.dv)));
  const hits = Math.max(0, Math.floor(num(o.hits)));
  const destroyed = o.threshold !== null && dv >= o.threshold;
  const boxes = Math.max(0, dv - hits);
  const outside = dv - Math.max(0, num(o.body)) - Math.max(0, num(o.armor)) - hits + (destroyed && o.fuel ? FUEL_DV : 0);
  return { destroyed, boxes, outsideDv: Math.max(0, outside) };
}

/** Electric engine (no fuel to ignite): its name / notes say so. */
export const isElectricVehicle = (v: VehicleLike): boolean => /electric|[ée]lectrique|\bev\b/.test(`${v?.name || ''} ${v?.nameEn || ''} ${v?.notes || ''}`.toLowerCase());

/**
 * A charge on an axle / transaxle (Disabling Vehicles, R&G p. 189): resisted by the component's material only (heavy, or
 * reinforced on armored vehicles), the axle's diameter as the thickness. Boxes ≥ its Structure: cut, the vehicle is disabled;
 * 5 more → it flips onto its side, 10 more → onto its roof, one more roll per box beyond.
 */
export function disableOutcome(boxes: number, structure: number): { disabled: boolean; excess: number; flip: 'none' | 'side' | 'roof'; rolls: number } {
  const b = Math.max(0, Math.floor(num(boxes)));
  const s = Math.max(1, num(structure));
  const disabled = b >= s;
  const excess = disabled ? b - s : 0;
  const flip = excess >= 10 ? 'roof' : excess >= 5 ? 'side' : 'none';
  return { disabled, excess, flip, rolls: excess > 10 ? 1 + (excess - 10) : flip === 'roof' ? 1 : 0 };
}

/** Axle placement test threshold (R&G p. 189): Demolitions + Logic [Mental] (3); a glitch hits the gas tank (+20 DV). */
export const AXLE_THRESHOLD = 3;
/** Planting charges with a drone without articulated arms: −3 dice (R&G p. 189). */
export const DRONE_PLANT_MOD = -3;

/**
 * Kilos of explosives a drone can carry inside (R&G p. 190): micro / mini none, small / medium Body ÷ 2 rounded up, large
 * and bigger its Body. null = not a drone.
 */
export function dronePayload(v: VehicleLike): number | null {
  if (!v || !isDroneLike(v)) return null;
  const s = vtext(v);
  const body = Math.max(0, num(v.body));
  if (/micro|mini/.test(s)) return 0;
  if (/small|medium|petit|moyen/.test(s)) return Math.ceil(body / 2);
  return body;
}

/**
 * Damage of a passenger-compartment bomb at `meters` (R&G p. 187): a barrier between it and the victims (the seat) absorbs
 * one box; in the 60° arc (≤ 1 m) the rest, outside it a circular blast, −2 per meter rounded up (19P → 15P at 1.75 m in
 * the book's example).
 */
export function passengerDv(dv: number, meters: number, { barrier = true }: { barrier?: boolean } = {}): number {
  const d = Math.max(0, Math.floor(num(dv)) - (barrier ? 1 : 0));
  const m = Math.max(0, num(meters));
  if (m <= 1) return d;
  return Math.max(0, d - 2 * Math.ceil(m));
}

/** What the sheet shows of a charge (both sides compute it; the server with the GM's shift). */
export function chargeSummary(c: Charge, { gm = true }: { gm?: boolean } = {}): { rating: number; dv: number; directional: boolean; falloff: number; kgPerDevice: number; dud: boolean } {
  const rating = effectiveRating(c, { gm });
  const kg = kilosPerDevice(c);
  const directional = isDirectional(c);
  return { rating, dv: chargeDv(rating, kg), directional, falloff: blastFalloff(directional), kgPerDevice: kg, dud: rating <= 0 };
}
