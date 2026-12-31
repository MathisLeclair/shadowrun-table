// Vehicle equipment with an effect in a chase (Rigger 5.0 p. 152-161), in core and Rigger 5.0 chases alike. Pure: what a vehicle
// carries, whom it catches. Used by the server (39-chase-gear.ts, 33-attacks, 34-vehicles) and by the cards. What the book leaves
// open is marked [open] and listed in docs/modules/chase.md.
import { rangeBetween } from './chase.ts';
import { followers } from './chase-r5.ts';
import { controlOf, vehicleSkillId } from './vehicles.ts';
import type { ChaseState, ChaseVehicle, RoadStripKind, SpeedClass, Vehicle, VehicleMod } from './types.ts';

const tk = (s: string): string => s;
type V = Partial<Vehicle> | null | undefined;

const nameOf = (m: { name?: string; nameEn?: string }): string => `${m.nameEn || ''} ${m.name || ''}`;
const modsLike = (v: V, re: RegExp): VehicleMod[] => (v?.mods || []).filter((m) => m && re.test(nameOf(m)));
/** Best rating of the mods of this name; 1 for one without a rating. */
const ratingOf = (v: V, re: RegExp): number => Math.max(0, ...modsLike(v, re).map((m) => Math.max(1, Math.round(Number(m.rating) || 0))));

// ---------------------------------------------------------------------------------------------------------------------
// Dropped behind the vehicle (Free Action)
// ---------------------------------------------------------------------------------------------------------------------

export type DropKind = 'oil' | 'strip' | 'smoke' | 'thermalSmoke';
export interface DropDef {
  kind: DropKind;
  match: RegExp;
  label: string;
  text: string;
  /** Uses before a refill (none given for the smoke). */
  charges?: number;
  page: number;
}
/** Smoke hangs over the vehicles up to this far behind (R5 p. 163). */
export const SMOKE_METERS = 100;
export const DROPS: DropDef[] = [
  { kind: 'oil', match: /oil slick/i, label: tk('Oil slick'), text: tk('Ground vehicles behind you at Short range: Vehicle Test (2 + terrain) or crash.'), charges: 6, page: 161 },
  { kind: 'strip', match: /road strip ejector/i, label: tk('Road strip'), text: tk('Across the road, for the ground vehicles behind you at Short range.'), charges: 6, page: 161 },
  { kind: 'thermalSmoke', match: /smoke projector.*thermal|thermal.*smoke projector/i, label: tk('Thermal smoke'), text: tk('Moderate smoke for the vehicles up to 100 m behind you this turn; thermographic vision does not help.'), page: 161 },
  { kind: 'smoke', match: /smoke projector/i, label: tk('Smoke'), text: tk('Moderate smoke for the vehicles up to 100 m behind you this turn.'), page: 161 },
];
/** What an ejector drops (R5 p. 152-153). */
export const STRIPS: Array<{ kind: RoadStripKind; label: string; text: string }> = [
  { kind: 'spike', label: tk('Spike strip'), text: tk('Flat tires (−2 on Vehicle Tests) and a Vehicle Test or a crash; nothing on run flat tires.') },
  { kind: 'zapper', label: tk('Zapper strip'), text: tk('10 DV of electricity on the vehicle.') },
  { kind: 'tracking', label: tk('Tracking strip'), text: tk('A stealth tag sticks to the vehicle.') },
];
/** Damage of a zapper strip (R5 p. 153). */
export const ZAPPER_DV = 10;
/** Threshold of the test on an oil slick, before the terrain (R5 p. 161). */
export const OIL_THRESHOLD = 2;

export interface Drop { def: DropDef; mod: VehicleMod; left: number | null }
/** The droppers installed on a vehicle, with the uses left. */
export function dropsOf(v: V): Drop[] {
  return (v?.mods || []).flatMap((mod) => {
    const def = mod ? DROPS.find((d) => d.match.test(nameOf(mod))) : null;
    return def ? [{ def, mod, left: def.charges ? Math.max(0, def.charges - (Math.round(Number(mod.used)) || 0)) : null }] : [];
  });
}
/** The vehicles a drop catches: behind it, on the ground for what lies on the road. */
export function caughtBy(c: ChaseState, cls: (cv: ChaseVehicle) => SpeedClass, cv: ChaseVehicle, kind: DropKind): ChaseVehicle[] {
  if (kind === 'smoke' || kind === 'thermalSmoke') return followers(c, cv, SMOKE_METERS);
  return followers(c, cv, Infinity).filter((x) => cls(x) === 'ground' && rangeBetween(cv, x) === 'short');
}

// ---------------------------------------------------------------------------------------------------------------------
// Always on
// ---------------------------------------------------------------------------------------------------------------------

/** Tires to burst: no hovercraft, walker or tracks. */
export const hasTires = (v: V): boolean => vehicleSkillId(v) === 'pilot_ground_craft' && !/hover|\btank\b|track(ed|s)\b/i.test(`${v?.categoryEn || ''} ${v?.name || ''} ${v?.nameEn || ''}`);
/** Off-road tires are run flat too (R5 p. 153). */
export const hasRunFlat = (v: V): boolean => modsLike(v, /run.?flat|off.?road tires/i).length > 0;
export const hasRamPlate = (v: V): boolean => modsLike(v, /ram plate/i).length > 0;
/** Gun port: 4 points of recoil compensation for a handheld weapon fired out of the vehicle (R5 p. 160). */
export const GUN_PORT_RC = 4;
export const gunPortRc = (v: V): number => (modsLike(v, /gun port/i).length ? GUN_PORT_RC : 0);
/** Personal Armor: armor of the people aboard against attacks from outside (R5 p. 159). */
export const personalArmor = (v: V): number => ratingOf(v, /^\s*(personal armor\s*){1,2}/i);
/**
 * Dice of the people aboard against a crash, a ram or anything that is not a weapon: Passenger Protection System (R5 p. 159), and
 * 6 for the rigger in a cocoon, jumped in (R5 p. 156).
 */
export function safetyDice(v: V, actorId: string, driverId: string | null | undefined): number {
  return ratingOf(v, /passenger protection/i) + (actorId === driverId && controlOf(v) === 'rigged' && modsLike(v, /rigger cocoon/i).length ? 6 : 0);
}

// ---------------------------------------------------------------------------------------------------------------------
// Powers and spells on a vehicle
// ---------------------------------------------------------------------------------------------------------------------

export type ChasePower = 'accident' | 'movement';
export const CHASE_POWERS: Record<ChasePower, { label: string; page: number; text: string }> = {
  accident: { label: tk('Accident'), page: 394, text: tk('Magic + Willpower against the driver\'s Reaction + Intuition: a glitch at the wheel, a critical one with 4 net hits.') },
  movement: { label: tk('Movement'), page: 399, text: tk('Magic + Willpower, threshold half the vehicle\'s Body: Speed ± hits × Acceleration from the next turn, in the spirit\'s own domain.') },
};
/** Powers of this actor that act on a vehicle (spirits, critters). */
export const chasePowersOf = (a: { powers?: Array<{ name?: string; nameEn?: string }> | null } | null | undefined): ChasePower[] =>
  (['accident', 'movement'] as const).filter((id) => (a?.powers || []).some((p) => [p?.nameEn, p?.name].some((n) => String(n || '').trim().toLowerCase() === id)));
/** Threshold of Movement on a vehicle (SR5 p. 399). */
export const movementThreshold = (body: number): number => Math.max(2, Math.ceil(body / 2));

export type ChaseSpellKind = 'slow' | 'ice';
/** Slow Vehicle (SG p. 118), Ice Sheet (SR5 p. 293). */
export function chaseSpellKind(s: { name?: string; nameEn?: string; nameFr?: string } | null | undefined): ChaseSpellKind | null {
  const n = `${s?.nameEn || ''} ${s?.name || ''} ${s?.nameFr || ''}`.toLowerCase();
  return /slow vehicle|ralentissement de v[ée]hicule/.test(n) ? 'slow' : /ice sheet|couche de glace/.test(n) ? 'ice' : null;
}
