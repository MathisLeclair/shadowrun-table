// Chase Combat rules shared by the server and the browser (SR5 p. 201-205): the GM's difficulty of the turn, driving every
// Combat Turn, losing control, the Acceleration cap, light and visibility. Vehicle Tests themselves: shared/vehicles.ts.
// Server: server/modules/34-vehicles.ts. UI: client/modules/chase/.
import { CHASE_RANGES, CHASE_RANGE_METERS, controlOf, isDrone, vehicleSkillId, vehicleStats, type ChaseActionId, type PlanLine } from './vehicles.ts';
import { interiorKind } from './interiors.ts';
import { environmentFor, type AttackSenses } from './combat.ts';
import type { Actor, ActorId, ChaseRoad, ChaseShape, ChaseState, ChaseRange, ChaseVehicle, GameMap, Modifier, Token } from './types.ts';

const tk = (s: string): string => s;

/** Default difficulties of a new chase (Vehicle Test Threshold Table, SR5 p. 199): Easy to gain ground, Average for a stunt. */
export const DEFAULT_MANEUVER = 1;
export const DEFAULT_STUNT = 2;

/** Threshold of a chase action before the terrain, set by the GM (SR5 p. 204). */
export const chaseThreshold = (c: Pick<ChaseState, 'maneuver' | 'stunt'>, action: ChaseActionId): number =>
  action === 'stunt' ? c.stunt ?? DEFAULT_STUNT : c.maneuver ?? DEFAULT_MANEUVER;

/** Ready-made roads: the examples of the Terrain Modifiers Table (SR5 p. 201) with the environment that suits them (p. 203). A GM's starting point. */
export const STARTER_ROADS: ChaseRoad[] = ([
  ['highway', tk('road::Highway'), 'speed', 0],
  ['street', tk('road::Main street'), 'handling', 1],
  ['side', tk('road::Side streets'), 'handling', 2],
  ['alley', tk('road::Back alleys'), 'handling', 4],
  ['docks', tk('road::Docks'), 'handling', 1],
  ['woods', tk('road::Light woods'), 'handling', 2],
  ['water', tk('road::Open water'), 'speed', 0],
  ['sky', tk('road::Clear sky'), 'speed', 0],
  ['low', tk('road::Low altitude'), 'handling', 2],
  ['canyon', tk('road::Between the buildings (flying)'), 'handling', 4],
] as Array<[string, string, ChaseRoad['environment'], number]>).map(([id, name, environment, terrain]) => ({
  id: `std:${id}`, name, environment, terrain, maneuver: DEFAULT_MANEUVER, stunt: DEFAULT_STUNT, light: 0, visibility: 0, wind: 0,
}));
/** Ready-made roads have a translated name, the GM's own keep theirs. */
export const isStarterRoad = (r: { id: string }): boolean => r.id.startsWith('std:');

/** Range Categories a vehicle may still move this Combat Turn: at most its Acceleration over the whole turn (SR5 p. 199). */
export const rangesLeft = (cv: Pick<ChaseVehicle, 'movedThisTurn'>, accel: number): number => Math.max(0, accel - (cv.movedThisTurn || 0));

/** Has somebody (or its Pilot) driven this vehicle in this Combat Turn (one Complex Action, SR5 p. 202)? Out of the chase: nothing to do. */
export const drivenThisTurn = (cv: ChaseVehicle, round: number, vehicle: Parameters<typeof controlOf>[0]): boolean =>
  !!cv.crashed || !!cv.lost || !!cv.stuck || controlOf(vehicle) === 'auto' || cv.droveRound === round;

/**
 * What the end of Combat Turn `round` does to a vehicle (SR5 p. 202):
 * - 'loses': nobody drove it → out of control;
 * - 'autopilot': out of control since an earlier turn and not regained → its Pilot takes over;
 * - 'adrift': the same without a Pilot program → it goes straight on, slows down or crashes (GM);
 * - null: nothing changes. `still`: wrecked or disabled, it does not move.
 */
export type TurnEnd = 'loses' | 'autopilot' | 'adrift' | null;
export function endOfTurn(cv: ChaseVehicle, round: number, v: { vehicle: Parameters<typeof controlOf>[0]; pilot: number; still?: boolean }): TurnEnd {
  if (cv.crashed || cv.lost || cv.stuck || v.still) return null;
  if (cv.uncontrolled) return (cv.uncontrolledSince ?? round) >= round ? null : v.pilot > 0 ? 'autopilot' : 'adrift';
  return drivenThisTurn(cv, round, v.vehicle) ? null : 'loses';
}

/** Moderate smoke at least, in the smoke of a vehicle ahead (Rigger 5.0 p. 163). */
const visibilityOf = (c: Pick<ChaseState, 'visibility'>, cv: ChaseVehicle | null | undefined): number => Math.max(c.visibility || 0, cv?.turn?.smoke ? 2 : 0);
/** Speed by magic (39-chase-gear): on the attribute (Slow Vehicle), and on the current Speed (the Movement power). */
export const slowedBy = (cv: ChaseVehicle | null | undefined): number => (cv?.magic || []).reduce((n, m) => n + (m.kind === 'slow' ? m.speed : 0), 0);
export const movedBy = (cv: ChaseVehicle | null | undefined): number => (cv?.magic || []).reduce((n, m) => n + (m.kind === 'movement' && !m.next ? m.speed : 0), 0);
/** The Speed attribute magic leaves to a vehicle of a core chase, which has no current Speed. */
export const magicSpeed = (cv: ChaseVehicle | null | undefined): number => movedBy(cv) - slowedBy(cv);
/** Light and visibility of the road on Vehicle Tests, lowered by the driver's senses as anywhere else (SR5 p. 201, 175). */
export function roadLines(c: Pick<ChaseState, 'light' | 'visibility'>, senses: Partial<AttackSenses> = {}, cv: ChaseVehicle | null = null): PlanLine[] {
  const visibility = visibilityOf(c, cv);
  if (!c.light && !visibility) return [];
  const env = environmentFor({ map: { weather: { visibility, ...(cv?.turn?.smoke === 'thermalSmoke' ? { thermal: true } : {}) } } as Partial<GameMap>, light: c.light || 0, senses });
  return env.value ? [{ label: env.levels.light && env.levels.visibility ? tk('light and visibility') : env.levels.light ? tk('light') : tk('visibility'), value: env.value }] : [];
}

/** Chance (0-1) of at least `need` hits with `pool` dice under a limit (5 or 6 on a die, SR5 p. 44-46). */
export function hitOdds(pool: number, need: number, limit: number | null = null): number {
  if (need <= 0) return 1;
  if (limit !== null && need > limit) return 0;
  let sum = 0;
  let comb = 1; // C(pool, k)
  for (let k = 0; k <= pool; k++) {
    if (k >= need) sum += comb * (1 / 3) ** k * (2 / 3) ** (pool - k);
    comb = (comb * (pool - k)) / (k + 1);
  }
  return Math.min(1, sum);
}

/** Drawing of a vehicle on the road when no pack has its picture. */
export function vehicleShape(v: Parameters<typeof isDrone>[0]): ChaseShape {
  if (isDrone(v)) return 'drone';
  const skill = vehicleSkillId(v);
  if (skill === 'pilot_aircraft' || skill === 'pilot_aerospace') return 'air';
  if (skill === 'pilot_watercraft') return 'boat';
  const kind = interiorKind((v || {}) as Parameters<typeof interiorKind>[0]);
  return kind === 'bike' ? 'bike' : vehicleStats(v).body >= 14 ? 'truck' : 'car';
}

type ChaseWorld = {
  chase?: ChaseState | null;
  actors?: Record<ActorId, Pick<Actor, 'id' | 'name'> & { vehicles?: Actor['vehicles'] } | unknown> | null;
  /** Vehicle interiors (the server: every map; a player: the ones they see). */
  maps?: Record<string, GameMap> | null;
};
/**
 * The chase vehicle an actor is in: the one whose interior holds their token, else the one they drive by hand (a driver needs
 * no token). Someone sitting in another vehicle is not at the wheel of their own.
 */
export function rideInChase(w: ChaseWorld, actorId: ActorId | null | undefined): ChaseVehicle | null {
  if (!actorId || !w.chase?.active) return null;
  const outside = w.chase.vehicles.find((cv) => cv.outside?.includes(actorId));
  if (outside) return outside;
  const inside = Object.values(w.maps || {}).find((m) => m?.interior && (m.tokens || []).some((x) => x.actorId === actorId && !x.vehicleId));
  if (inside) return w.chase.vehicles.find((cv) => cv.actorId === inside.interior!.actorId && cv.vehicleId === inside.interior!.vehicleId) || null;
  return w.chase.vehicles.find((cv) => {
    const v = (w.actors?.[cv.actorId] as Actor | undefined)?.vehicles?.find((x) => x?.id === cv.vehicleId);
    return !!v && cv.leftBy !== actorId && controlOf(v) === 'manual' && (v.driverId || cv.actorId) === actorId;
  }) || null;
}
/** The vehicles a player's characters are in, the one of the character picked at login first. */
export function ridesOf(w: ChaseWorld, characterIds: ActorId[], played: ActorId | null = null): ChaseVehicle[] {
  const ids = played && characterIds.includes(played) ? [played, ...characterIds.filter((id) => id !== played)] : characterIds;
  return ids.map((id) => rideInChase(w, id)).filter((x) => !!x);
}
/** The out-of-control vehicle an actor is in. */
export function unstableVehicle(w: ChaseWorld, actorId: ActorId | null | undefined): ChaseVehicle | null {
  const cv = rideInChase(w, actorId);
  return cv?.uncontrolled && !cv.crashed ? cv : null;
}
/** −2 on every action of everyone aboard an out-of-control vehicle (SR5 p. 202); not on resistance or defense tests. */
export function unstableModifiers(w: ChaseWorld, actorId: ActorId | null | undefined): Modifier[] {
  const cv = unstableVehicle(w, actorId);
  if (!cv) return [];
  return [{
    id: `vehicle:${cv.id}`, source: { list: 'vehicle', itemId: cv.vehicleId, name: 'Vehicle out of control', nameFr: 'Véhicule hors de contrôle', book: 'SR5', page: 202 },
    type: 'actionTests', target: null, value: -2, condition: null,
  } as Modifier];
}

// ---------------------------------------------------------------------------
// Fighting from vehicle to vehicle, without a map
// ---------------------------------------------------------------------------
/** A chase vehicle as a target: this prefix + its id, wherever a map token's id is expected (attack/roll, vehicle/lock, vehicle/ew). */
export const CHASE_TARGET = 'chase:';
export const chaseTargetId = (cv: Pick<ChaseVehicle, 'id'>): string => CHASE_TARGET + cv.id;
export const chaseTarget = (c: ChaseState | null | undefined, id: unknown): ChaseVehicle | null =>
  (c?.active && typeof id === 'string' && id.startsWith(CHASE_TARGET) ? c.vehicles.find((cv) => chaseTargetId(cv) === id) : null) || null;

/** Range between two chase vehicles: from a pursuer to the quarry only, the book gives none between two pursuers. */
export function rangeBetween(a: ChaseVehicle, b: ChaseVehicle): ChaseRange | null {
  const p = a.role === 'pursuer' && b.role === 'quarry' ? a : b.role === 'pursuer' && a.role === 'quarry' ? b : null;
  return p && !p.lost ? p.range || 'medium' : null;
}
/** Rigger 5.0's single range table (p. 174); core has one per environment (SR5 p. 204). */
export const R5_RANGE_METERS: Record<ChaseRange, string> = { close: '0-2', short: '2-10', medium: '11-50', long: '51-150', extreme: '151-300', spotter: '301-500' };
type Rules = Pick<ChaseState, 'environment' | 'rules'>;
/** The Chase Ranges of this chase, nearest first. */
export const chaseRanges = (c: Pick<ChaseState, 'rules'>): ChaseRange[] => (c.rules === 'r5' ? ['close', 'short', 'medium', 'long', 'extreme'] : CHASE_RANGES);
export const rangeMeters = (c: Rules, r: ChaseRange): string => (c.rules === 'r5' ? R5_RANGE_METERS[r] : CHASE_RANGE_METERS[c.environment][r]) || R5_RANGE_METERS[r];
/** Middle of a Chase Range in metres: what a shot is measured with when the GM gave no exact distance. */
export function middleOfRange(c: Rules, range: ChaseRange): number {
  const [lo, hi] = rangeMeters(c, range).split('-').map(Number);
  return Math.floor((lo + hi) / 2);
}
/** Metres between two chase vehicles: the GM's exact distance, else the middle of the range; null when the chase gives none. */
export function chaseMeters(c: Rules, a: ChaseVehicle | null | undefined, b: ChaseVehicle): number | null {
  if (!a) return null;
  if (a.id === b.id) return 0;
  const range = rangeBetween(a, b);
  return range ? (a.role === 'pursuer' ? a : b).meters ?? middleOfRange(c, range) : null;
}

/** The stand-in token of a chase vehicle. */
export const chaseToken = (cv: ChaseVehicle, x = 0, y = 0): Token => ({
  id: chaseTargetId(cv), actorId: cv.actorId, vehicleId: cv.vehicleId, name: cv.name, x, y, size: 1, disposition: 'neutral', hidden: !!cv.hidden,
});
export interface ChaseField {
  /** A bare road, 1 m per cell, with the shooter's vehicle and the target on it. */
  map: GameMap;
  /** Null: the shooter is in no vehicle of the chase and the GM gave no distance. */
  from: Token | null;
  to: Token;
  meters: number | null;
  /** Light of the road (level 0-3): the road has no lamps to compute it from. */
  light: number;
}
/** Room around the two vehicles, in metres: blasts and scatter stay on the road. */
const FIELD_MARGIN = 300;
/**
 * The road between a shooter and a chase vehicle, as a map: range, visibility, wind, scatter and blasts are then computed by the
 * same code as on a table map. `meters`: a distance given by the GM.
 */
export function chaseField(c: ChaseState, shooter: { actorId: ActorId; ride: ChaseVehicle | null }, target: ChaseVehicle, meters: number | null = null): ChaseField {
  const dist = meters ?? chaseMeters(c, shooter.ride, target);
  const y = FIELD_MARGIN;
  const to = chaseToken(target, FIELD_MARGIN + (dist ?? 0), y);
  const own = shooter.ride?.id === target.id;
  const from: Token | null = dist === null ? null : own ? to : shooter.ride ? chaseToken(shooter.ride, FIELD_MARGIN, y)
    : { id: `${CHASE_TARGET}shooter`, actorId: shooter.actorId, name: '', x: FIELD_MARGIN, y, size: 1, disposition: 'neutral', hidden: false };
  const map = {
    id: 'chase', name: '', width: 2 * FIELD_MARGIN + (dist ?? 0) + 1, height: 2 * FIELD_MARGIN + 1, metersPerCell: 1, lighting: 'bright', tiles: [],
    tokens: from && !own ? [from, to] : [to], weather: { visibility: visibilityOf(c, shooter.ride), wind: c.wind || 0, ...(shooter.ride?.turn?.smoke === 'thermalSmoke' ? { thermal: true } : {}) },
  } as unknown as GameMap;
  return { map, from, to, meters: dist, light: c.light || 0 };
}
