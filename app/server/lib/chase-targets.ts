// Targets of a chase (34-vehicles, 33-attacks): a vehicle of the chase is targeted by `chase:<id>` where a map token's id is
// expected, so attacks, target locks and electronic warfare need no map. Rules and distances: shared/chase.ts.
import { aboardOf } from './interiors.ts';
import { vehicleOf } from './vehicles.ts';
import { CHASE_TARGET, chaseTarget, chaseTargetId, chaseToken, rideInChase } from '../../shared/chase.ts';
import type { Actor, ActorId, ChaseVehicle, GameMap, TableState, Token, Vehicle } from '../../shared/types.ts';

/** The entry of a vehicle in the running chase (null: not in it). */
export const chaseVehicleOf = (state: TableState, actorId: ActorId, vehicleId: string): ChaseVehicle | null =>
  (state.chase?.active ? state.chase.vehicles.find((x) => x.actorId === actorId && x.vehicleId === vehicleId) : null) || null;

/** The vehicle of the running chase a user may target with this id: players not the hidden ones, nor those out of sight. */
export function chaseTargetFor(state: TableState, id: unknown, isGM: boolean): ChaseVehicle | null {
  const cv = chaseTarget(state.chase, id);
  return cv && (isGM || (!cv.hidden && !cv.lost)) ? cv : null;
}

const findToken = (state: TableState, id: string): Token | null => {
  for (const m of Object.values(state.maps || {})) {
    const hit = (m.tokens || []).find((x) => x.id === id);
    if (hit) return hit;
  }
  return null;
};
/** The chase vehicle a map token stands for (null: not a vehicle of the chase). */
export const chaseVehicleOfToken = (state: TableState, tok: Token | null): ChaseVehicle | null =>
  tok?.vehicleId && tok.actorId ? chaseVehicleOf(state, tok.actorId, tok.vehicleId) : null;

/** One key for a vehicle whether it was targeted on the map or in the chase (a lock taken on one serves on the other). */
export function targetKey(state: TableState, id: string): string {
  if (id.startsWith(CHASE_TARGET)) return id;
  const cv = state.chase?.active ? chaseVehicleOfToken(state, findToken(state, id)) : null;
  return cv ? chaseTargetId(cv) : id;
}

/** Owner of what a target id names (a lock's victim), null when it is gone. */
export const targetOwner = (state: TableState, id: string): ActorId | null =>
  (id.startsWith(CHASE_TARGET) ? chaseTarget(state.chase, id)?.actorId : findToken(state, id)?.actorId) || null;

/** The token a user targets: on this map, or a vehicle of the chase (a stand-in token). Null when it can't be targeted. */
export function targetTokenFor(state: TableState, map: GameMap | null | undefined, id: string, isGM: boolean): Token | null {
  const cv = chaseTargetFor(state, id, isGM);
  const tok = cv ? chaseToken(cv) : (map?.tokens || []).find((x) => x.id === id) || null;
  return tok && (isGM || !tok.hidden) && tok.actorId && state.actors[tok.actorId] ? tok : null;
}

/** Target locks and designations on vehicles that left the chase. */
export function dropChaseLocks(state: TableState): void {
  const r = state.rigging;
  if (!r) return;
  const live = (id: string) => !id.startsWith(CHASE_TARGET) || !!chaseTarget(state.chase, id);
  r.locks = (r.locks || []).filter((l) => live(l.targetTokenId));
  r.designations = (r.designations || []).filter((d) => live(d.targetTokenId));
}

/** The vehicle a character is in: a token on its interior, else at the wheel of a chase vehicle driven by hand. */
export function rideOf(state: TableState, actorId: ActorId | null | undefined): { owner: Actor; vehicle: Vehicle; hidden: boolean } | null {
  const ab = aboardOf(state, actorId);
  if (ab) return { owner: ab.owner, vehicle: ab.vehicle, hidden: !!ab.token.hidden };
  const cv = rideInChase(state, actorId);
  const owner = cv ? state.actors[cv.actorId] : null;
  const vehicle = cv && owner ? vehicleOf(owner, cv.vehicleId) : null;
  return owner && vehicle ? { owner, vehicle, hidden: false } : null;
}
