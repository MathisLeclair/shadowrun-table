// Chase Combat rules shared by the server and the browser (SR5 p. 201-205): the GM's difficulty of the turn, driving every
// Combat Turn, losing control, the Acceleration cap, light and visibility. Vehicle Tests themselves: shared/vehicles.ts.
// Server: server/modules/34-vehicles.ts. UI: client/modules/combat/ChasePanel.tsx.
import { controlOf, type ChaseActionId, type PlanLine } from './vehicles.ts';
import { environmentFor, type AttackSenses } from './combat.ts';
import type { Actor, ActorId, ChaseState, ChaseVehicle, GameMap, Modifier } from './types.ts';

const tk = (s: string): string => s;

/** Default difficulties of a new chase (Vehicle Test Threshold Table, SR5 p. 199): Easy to gain ground, Average for a stunt. */
export const DEFAULT_MANEUVER = 1;
export const DEFAULT_STUNT = 2;

/** Threshold of a chase action before the terrain, set by the GM (SR5 p. 204). */
export const chaseThreshold = (c: Pick<ChaseState, 'maneuver' | 'stunt'>, action: ChaseActionId): number =>
  action === 'stunt' ? c.stunt ?? DEFAULT_STUNT : c.maneuver ?? DEFAULT_MANEUVER;

/** Range Categories a vehicle may still move this Combat Turn: at most its Acceleration over the whole turn (SR5 p. 199). */
export const rangesLeft = (cv: Pick<ChaseVehicle, 'movedThisTurn'>, accel: number): number => Math.max(0, accel - (cv.movedThisTurn || 0));

/** Has somebody (or its Pilot) driven this vehicle in this Combat Turn (one Complex Action, SR5 p. 202)? Out of the chase: nothing to do. */
export const drivenThisTurn = (cv: ChaseVehicle, round: number, vehicle: Parameters<typeof controlOf>[0]): boolean =>
  !!cv.crashed || !!cv.lost || controlOf(vehicle) === 'auto' || cv.droveRound === round;

/**
 * What the end of Combat Turn `round` does to a vehicle (SR5 p. 202):
 * - 'loses': nobody drove it → out of control;
 * - 'autopilot': out of control since an earlier turn and not regained → its Pilot takes over;
 * - 'adrift': the same without a Pilot program → it goes straight on, slows down or crashes (GM);
 * - null: nothing changes. `still`: wrecked or disabled, it does not move.
 */
export type TurnEnd = 'loses' | 'autopilot' | 'adrift' | null;
export function endOfTurn(cv: ChaseVehicle, round: number, v: { vehicle: Parameters<typeof controlOf>[0]; pilot: number; still?: boolean }): TurnEnd {
  if (cv.crashed || cv.lost || v.still) return null;
  if (cv.uncontrolled) return (cv.uncontrolledSince ?? round) >= round ? null : v.pilot > 0 ? 'autopilot' : 'adrift';
  return drivenThisTurn(cv, round, v.vehicle) ? null : 'loses';
}

/** Light and visibility of the road on Vehicle Tests, lowered by the driver's senses as anywhere else (SR5 p. 201, 175). */
export function roadLines(c: Pick<ChaseState, 'light' | 'visibility'>, senses: Partial<AttackSenses> = {}): PlanLine[] {
  if (!c.light && !c.visibility) return [];
  const env = environmentFor({ map: { weather: { visibility: c.visibility || 0 } } as Partial<GameMap>, light: c.light || 0, senses });
  return env.value ? [{ label: env.levels.light && env.levels.visibility ? tk('light and visibility') : env.levels.light ? tk('light') : tk('visibility'), value: env.value }] : [];
}

type ChaseWorld = {
  chase?: ChaseState | null;
  actors?: Record<ActorId, Pick<Actor, 'id' | 'name'> & { vehicles?: Actor['vehicles'] } | unknown> | null;
  /** Vehicle interiors (the server: every map; a player: the ones they see). */
  maps?: Record<string, GameMap> | null;
};
/** The out-of-control vehicle an actor is in: a token inside it, or at its wheel by hand. */
export function unstableVehicle(w: ChaseWorld, actorId: ActorId | null | undefined): ChaseVehicle | null {
  if (!actorId || !w.chase?.active) return null;
  return w.chase.vehicles.find((cv) => {
    if (!cv.uncontrolled || cv.crashed) return false;
    const inside = Object.values(w.maps || {}).some((m) => m?.interior?.actorId === cv.actorId && m.interior.vehicleId === cv.vehicleId && (m.tokens || []).some((x) => x.actorId === actorId && !x.vehicleId));
    if (inside) return true;
    const v = (w.actors?.[cv.actorId] as Actor | undefined)?.vehicles?.find((x) => x?.id === cv.vehicleId);
    return !!v && controlOf(v) === 'manual' && (v.driverId || cv.actorId) === actorId;
  }) || null;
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
